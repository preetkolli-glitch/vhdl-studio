import { ElaboratedDesign, ElaboratedProcess, resolveTypeByName } from './elaborator';
import {
  coerceToTargetType,
  evalDiscreteRange,
  evalExpr,
  EvalEnv,
  indexToPosition,
  matchChoice,
} from './evaluator';
import {
  cloneValue,
  computeRangeLength,
  defaultValueForType,
  formatTimeFs,
  formatValue,
  isStdLogicChar,
  makeVectorType,
  resolveStdLogic,
  TYPE_BIT,
  TYPE_BOOLEAN,
  TYPE_CHARACTER,
  TYPE_INTEGER,
  TYPE_NATURAL,
  TYPE_POSITIVE,
  TYPE_REAL,
  TYPE_STD_LOGIC,
  TYPE_STD_ULOGIC,
  TYPE_TIME,
  valuesEqual,
} from './libraries';
import { Expr, SequentialStmt } from './ast';
import { SourceSpan, StdLogic, VhdlType, VhdlValue } from './types';

export interface SimLogEntry {
  timeFs: bigint;
  timeStr: string;
  severity: 'note' | 'warning' | 'error' | 'failure' | 'stdout';
  message: string;
}

export interface WaveformSample {
  step: number;
  timeFs: bigint;
  timeLabel: string;
  values: Record<string, string>; // signalId -> formatted string
}

export interface TruthTableRow {
  inputs: Record<string, string>;
  outputs: Record<string, string>;
}

export interface TruthTableResult {
  supported: boolean;
  reason?: string;
  inputHeaders: { name: string; width: number }[];
  outputHeaders: { name: string; width: number }[];
  rows: TruthTableRow[];
}

interface PendingTx {
  timeFs: bigint;
  procId: string;
  sigId: string;
  elemIndex: number; // -1 for scalar/whole non-array, >=0 for array position
  value: VhdlValue;
  delayMode?: 'inertial' | 'transport';
  cancelled?: boolean;
}

class TxMinHeap {
  private data: PendingTx[] = [];

  public get length(): number {
    return this.data.length;
  }

  private popRaw(): PendingTx | undefined {
    if (this.data.length === 0) return undefined;
    const top = this.data[0];
    const last = this.data.pop()!;
    if (this.data.length > 0) {
      this.data[0] = last;
      this.siftDown(0);
    }
    return top;
  }

  public peek(): PendingTx | undefined {
    while (this.data.length > 0 && this.data[0].cancelled) {
      this.popRaw();
    }
    return this.data[0];
  }

  public push(tx: PendingTx): void {
    this.data.push(tx);
    this.siftUp(this.data.length - 1);
  }

  public pop(): PendingTx | undefined {
    while (this.data.length > 0) {
      const top = this.popRaw();
      if (top && !top.cancelled) return top;
    }
    return undefined;
  }

  public clear(): void {
    this.data = [];
  }

  private siftUp(i: number): void {
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.data[i].timeFs < this.data[p].timeFs) {
        const tmp = this.data[i];
        this.data[i] = this.data[p];
        this.data[p] = tmp;
        i = p;
      } else {
        break;
      }
    }
  }

  private siftDown(i: number): void {
    const n = this.data.length;
    while (true) {
      let smallest = i;
      const l = 2 * i + 1;
      const r = 2 * i + 2;
      if (l < n && this.data[l].timeFs < this.data[smallest].timeFs) smallest = l;
      if (r < n && this.data[r].timeFs < this.data[smallest].timeFs) smallest = r;
      if (smallest !== i) {
        const tmp = this.data[i];
        this.data[i] = this.data[smallest];
        this.data[smallest] = tmp;
        i = smallest;
      } else {
        break;
      }
    }
  }
}

interface GenResult {
  signal?: 'next' | 'exit' | 'return';
  label?: string;
}

interface WaitCondition {
  onIds?: Set<string>;
  untilExpr?: Expr;
  wakeTimeFs?: bigint;
  nextDelta?: boolean;
  halted?: boolean;
}

interface ProcessRuntime {
  proc: ElaboratedProcess;
  vars: Map<string, VhdlValue>;
  waitState?: WaitCondition;
  generator?: Generator<WaitCondition, GenResult, void>;
}

export class VhdlSimulator {
  private currentTimeFs = 0n;
  private stepCount = 0;
  private callDepth = 0;

  // Signal storage
  private values = new Map<string, VhdlValue>();
  private lastValues = new Map<string, VhdlValue>();
  private changedThisDelta = new Set<string>();
  private activeThisDelta = new Set<string>();

  // Per-signal, per-element (elemIndex: -1 scalar, >=0 array pos), per-driver (procId) values
  private drivers = new Map<string, Map<number, Map<string, VhdlValue>>>();

  // Future & next-delta transaction queues
  private deltaQueue: PendingTx[] = [];
  private futureHeap = new TxMinHeap();
  private activeFutureByKey = new Map<string, PendingTx[]>();

  private procRuntimes: ProcessRuntime[] = [];
  private subscribers = new Map<string, ProcessRuntime[]>();
  private wildcardProcesses: ProcessRuntime[] = [];
  private waitProcesses: ProcessRuntime[] = [];
  private recordWaveforms = true;

  public logs: SimLogEntry[] = [];
  public waveform: WaveformSample[] = [];
  public waveformTruncated = false;
  public assertionFailures = 0;
  public assertionCount = 0;
  public runtimeError: string | null = null;
  public halted = false;

  constructor(public readonly design: ElaboratedDesign, opts?: { recordWaveforms?: boolean }) {
    if (opts?.recordWaveforms === false) this.recordWaveforms = false;
    this.reset();
  }

  public getCurrentTimeFs(): bigint {
    return this.currentTimeFs;
  }

  public getLastSignalValue(sigId: string): VhdlValue | undefined {
    return this.lastValues.get(sigId);
  }

  public wasSignalChanged(sigId: string): boolean {
    return this.changedThisDelta.has(sigId);
  }

  public reset(): void {
    this.currentTimeFs = 0n;
    this.stepCount = 0;
    this.callDepth = 0;
    this.values.clear();
    this.lastValues.clear();
    this.changedThisDelta.clear();
    this.activeThisDelta.clear();
    this.drivers.clear();
    this.deltaQueue = [];
    this.futureHeap.clear();
    this.activeFutureByKey.clear();
    this.procRuntimes = [];
    this.subscribers.clear();
    this.wildcardProcesses = [];
    this.waitProcesses = [];
    this.logs = [];
    this.waveform = [];
    this.waveformTruncated = false;
    this.assertionFailures = 0;
    this.assertionCount = 0;
    this.runtimeError = null;
    this.halted = false;

    // Initialize signals
    for (const [id, info] of this.design.signals.entries()) {
      const init = cloneValue(info.initialValue);
      this.values.set(id, init);
      this.lastValues.set(id, cloneValue(init));
      this.drivers.set(id, new Map());

      // Top-level input ports get an external 'USER_INPUT' driver so interactive mode stays clean
      if (info.scope === '' && info.kind === 'port' && info.mode === 'in') {
        this.setDriverValue('__USER_INPUT__', id, init);
      }
    }

    // Initialize process runtimes and build O(1) sensitivity subscriber index
    for (const proc of this.design.processes) {
      const vars = new Map<string, VhdlValue>();
      const constEnv = this.makeEnv(proc, vars);
      for (const d of proc.decls) {
        if (d.kind === 'variable' || d.kind === 'constant') {
          const t = this.resolveTypeRefInProc(proc, d.typeRef, constEnv);
          const val = d.initExpr ? coerceToTargetType(evalExpr(d.initExpr, constEnv, t), t) : defaultValueForType(t);
          for (const n of d.names) {
            vars.set(n.toLowerCase(), cloneValue(val));
          }
        }
      }
      const rt: ProcessRuntime = { proc, vars };
      this.procRuntimes.push(rt);
      if (proc.sensitivity === null) {
        this.waitProcesses.push(rt);
      } else if (proc.sensitivity === 'all') {
        this.wildcardProcesses.push(rt);
      } else {
        for (const sigId of proc.sensitivity) {
          let list = this.subscribers.get(sigId);
          if (!list) {
            list = [];
            this.subscribers.set(sigId, list);
          }
          if (!list.includes(rt)) list.push(rt);
        }
      }
    }

    // Execute initialization cycle at t = 0 fs
    this.runInitialization();
    this.recordWaveformSample();
  }

  private resolveTypeRefInProc(
    proc: ElaboratedProcess,
    typeRef: { name: string; range?: import('./ast').DiscreteRange },
    env: EvalEnv
  ): VhdlType {
    const clean = typeRef.name.toLowerCase().split('.').pop()!;
    if (clean === 'std_logic') return TYPE_STD_LOGIC;
    if (clean === 'std_ulogic') return TYPE_STD_ULOGIC;
    if (clean === 'bit') return TYPE_BIT;
    if (clean === 'boolean') return TYPE_BOOLEAN;
    if (clean === 'integer') return TYPE_INTEGER;
    if (clean === 'natural') return TYPE_NATURAL;
    if (clean === 'positive') return TYPE_POSITIVE;
    if (clean === 'real') return TYPE_REAL;
    if (clean === 'time') return TYPE_TIME;
    if (clean === 'character') return TYPE_CHARACTER;
    if (clean === 'line' || clean === 'string') {
      return makeVectorType('string', 1, 'to', 0);
    }
    if (
      clean === 'std_logic_vector' ||
      clean === 'std_ulogic_vector' ||
      clean === 'bit_vector' ||
      clean === 'unsigned' ||
      clean === 'signed'
    ) {
      if (typeRef.range) {
        const r = evalDiscreteRange(typeRef.range, env);
        return makeVectorType(clean, r.left, r.dir, r.right);
      }
      return makeVectorType(clean, 0, 'downto', 0);
    }
    const custom = proc.types.get(clean);
    if (custom) {
      if (typeRef.range && custom.kind === 'vector') {
        const r = evalDiscreteRange(typeRef.range, env);
        const len = computeRangeLength(r.left, r.dir, r.right);
        return { ...custom, left: r.left, dir: r.dir, right: r.right, rangeHigh: len };
      }
      return custom;
    }
    return TYPE_INTEGER;
  }

  private setDriverValue(procId: string, sigId: string, val: VhdlValue, elemIndex?: number): void {
    let byElem = this.drivers.get(sigId);
    if (!byElem) {
      byElem = new Map();
      this.drivers.set(sigId, byElem);
    }

    if (elemIndex !== undefined) {
      let byProc = byElem.get(elemIndex);
      if (!byProc) {
        byProc = new Map();
        byElem.set(elemIndex, byProc);
      }
      byProc.set(procId, cloneValue(val));
      return;
    }

    if (val.kind === 'array') {
      for (let idx = 0; idx < val.elements.length; idx++) {
        let byProc = byElem.get(idx);
        if (!byProc) {
          byProc = new Map();
          byElem.set(idx, byProc);
        }
        byProc.set(procId, cloneValue(val.elements[idx]));
      }
    } else {
      let byProc = byElem.get(-1);
      if (!byProc) {
        byProc = new Map();
        byElem.set(-1, byProc);
      }
      byProc.set(procId, cloneValue(val));
    }
  }

  private resolveSignal(sigId: string, excludeDriverId?: string): VhdlValue | undefined {
    const info = this.design.signals.get(sigId);
    const cur = this.values.get(sigId);
    if (!info || !cur) return cur;

    const byElem = this.drivers.get(sigId);
    if (!byElem || byElem.size === 0) {
      if (excludeDriverId) {
        if (cur.kind === 'logic') {
          return { kind: 'logic', type: cur.type, val: 'Z' };
        }
        if (cur.kind === 'array') {
          return {
            ...cur,
            elements: cur.elements.map((oldEl) =>
              oldEl.kind === 'bit'
                ? { ...oldEl, val: '0' as const }
                : oldEl.kind === 'logic'
                ? { kind: 'logic' as const, type: oldEl.type, val: 'Z' as const }
                : oldEl
            ),
          };
        }
      }
      return cur;
    }

    const getVals = (byProc: Map<string, VhdlValue> | undefined): VhdlValue[] => {
      if (!byProc || byProc.size === 0) return [];
      if (!excludeDriverId) return [...byProc.values()];
      const out: VhdlValue[] = [];
      for (const [pid, val] of byProc.entries()) {
        if (pid !== excludeDriverId) out.push(val);
      }
      return out;
    };

    if (cur.kind === 'array') {
      const nextElems = cur.elements.map((oldEl, idx) => {
        const vals = getVals(byElem.get(idx));
        if (vals.length === 0) {
          if (excludeDriverId) {
            return oldEl.kind === 'bit'
              ? { ...oldEl, val: '0' as const }
              : oldEl.kind === 'logic'
              ? { kind: 'logic' as const, type: oldEl.type, val: 'Z' as const }
              : oldEl;
          }
          return oldEl;
        }
        if (vals.length === 1) return cloneValue(vals[0]);
        if (vals.every((v) => v.kind === 'logic' || v.kind === 'bit')) {
          const resolved = resolveStdLogic(
            vals.map((v) => (v.kind === 'logic' || v.kind === 'bit' ? v.val : 'X') as StdLogic)
          );
          return oldEl.kind === 'bit'
            ? { ...oldEl, val: resolved === '1' ? ('1' as const) : ('0' as const) }
            : { kind: 'logic' as const, type: oldEl.type, val: resolved };
        }
        return cloneValue(vals[vals.length - 1]);
      });
      return { ...cur, elements: nextElems };
    }

    const vals = getVals(byElem.get(-1));
    if (vals.length === 0) {
      if (excludeDriverId && cur.kind === 'logic') {
        return { kind: 'logic', type: cur.type, val: 'Z' };
      }
      return cur;
    }
    if (vals.length === 1) return cloneValue(vals[0]);
    if (vals.every((v) => v.kind === 'logic' || v.kind === 'bit')) {
      const resolved = resolveStdLogic(
        vals.map((v) => (v.kind === 'logic' || v.kind === 'bit' ? v.val : 'X') as StdLogic)
      );
      return cur.kind === 'bit'
        ? { ...cur, val: resolved === '1' ? ('1' as const) : ('0' as const) }
        : { kind: 'logic', type: cur.type, val: resolved };
    }
    return cloneValue(vals[vals.length - 1]);
  }

  private runInitialization(): void {
    // Run every process once at t=0
    for (const rt of this.procRuntimes) {
      if (this.halted) break;
      this.executeProcess(rt);
    }
    this.runDeltaCycles();
  }

  private runDeltaCycles(initialWakeTimed: ProcessRuntime[] = []): void {
    const MAX_DELTAS = 2000;
    let delta = 0;
    let pendingTimed = initialWakeTimed;

    while (!this.halted && (this.deltaQueue.length > 0 || pendingTimed.length > 0)) {
      delta++;
      if (delta > MAX_DELTAS) {
        const offender = this.deltaQueue[0]?.sigId ?? 'signal';
        this.runtimeError = `Combinational feedback loop detected (exceeded ${MAX_DELTAS} delta cycles on '${offender}'). Check for unclocked self-assignments like a <= not a;`;
        this.halted = true;
        break;
      }

      const batch = this.deltaQueue;
      this.deltaQueue = [];

      const touchedSignals = new Set<string>();
      this.activeThisDelta.clear();
      for (const tx of batch) {
        this.setDriverValue(
          tx.procId,
          tx.sigId,
          tx.value,
          tx.elemIndex >= 0 ? tx.elemIndex : undefined
        );
        touchedSignals.add(tx.sigId);
        this.activeThisDelta.add(tx.sigId);
      }

      this.changedThisDelta.clear();
      for (const sigId of touchedSignals) {
        const prev = this.values.get(sigId);
        const resolved = this.resolveSignal(sigId);
        if (prev && resolved && !valuesEqual(prev, resolved)) {
          this.lastValues.set(sigId, prev);
          this.values.set(sigId, resolved);
          this.changedThisDelta.add(sigId);
        }
      }

      // Wake timed processes in delta 0 so they observe exact delta-0 'event & rising_edge
      if (pendingTimed.length > 0) {
        const toWake = pendingTimed;
        pendingTimed = [];
        for (const rt of toWake) {
          if (this.halted || rt.waitState?.halted) continue;
          rt.waitState = undefined;
          this.resumeGeneratorProcess(rt);
        }
      }

      // Wake processes waiting with `wait for 0 ns` (nextDelta)
      for (const rt of this.waitProcesses) {
        if (this.halted) break;
        if (rt.waitState && !rt.waitState.halted && rt.waitState.nextDelta) {
          rt.waitState = undefined;
          this.resumeGeneratorProcess(rt);
        }
      }

      if (this.changedThisDelta.size === 0) {
        continue;
      }

      // Indexed O(changed) dispatch for sensitive processes
      const toRun = new Set<ProcessRuntime>(this.wildcardProcesses);
      for (const sigId of this.changedThisDelta) {
        const subs = this.subscribers.get(sigId);
        if (subs) {
          for (const rt of subs) toRun.add(rt);
        }
      }
      for (const rt of toRun) {
        if (this.halted) break;
        if (rt.waitState?.halted) continue;
        this.executeProcess(rt);
      }

      // Trigger waiting processes listening on signals or `wait until`
      for (const rt of this.waitProcesses) {
        if (this.halted) break;
        if (rt.waitState && !rt.waitState.halted && this.shouldWakeWait(rt)) {
          rt.waitState = undefined;
          this.resumeGeneratorProcess(rt);
        }
      }
    }

    this.changedThisDelta.clear();
    this.activeThisDelta.clear();
  }

  private shouldWakeWait(rt: ProcessRuntime): boolean {
    const ws = rt.waitState;
    if (!ws || ws.halted) return false;
    let timeReady = ws.wakeTimeFs !== undefined && this.currentTimeFs >= ws.wakeTimeFs;
    let sigTriggered = false;

    if (ws.onIds && ws.onIds.size > 0) {
      for (const id of ws.onIds) {
        if (this.changedThisDelta.has(id)) {
          sigTriggered = true;
          break;
        }
      }
    } else if (ws.untilExpr) {
      // Implicitly sensitive to any signal change
      sigTriggered = this.changedThisDelta.size > 0;
    }

    if (timeReady) return true;
    if (sigTriggered) {
      if (!ws.untilExpr) return true;
      const env = this.makeEnv(rt.proc, rt.vars);
      const cond = evalExpr(ws.untilExpr, env);
      return cond.kind === 'boolean' && cond.val;
    }
    return false;
  }

  /** Set an interactive input port value and settle delta cycles */
  public setInputValue(portName: string, newBitsOrVal: string | number | boolean): void {
    if (this.halted) return;
    const sigId = this.design.topScopeSignalMap.get(portName.toLowerCase());
    if (!sigId) return;
    const info = this.design.signals.get(sigId);
    if (!info) return;

    const newVal = this.coerceInputPortValue(info.initialValue, newBitsOrVal);
    if (!newVal) return;

    const cur = this.values.get(sigId);
    if (cur && valuesEqual(cur, newVal)) return;

    this.stepCount++;
    this.currentTimeFs += 10_000_000n; // advance 10 ns per interactive user event for clean waveform timeline

    this.scheduleTx({
      timeFs: this.currentTimeFs,
      procId: '__USER_INPUT__',
      sigId,
      elemIndex: -1,
      value: newVal,
    });
    this.runDeltaCycles();
    this.recordWaveformSample();
  }

  /** Batch-set multiple input ports in a single delta settle (used by truth tables & tests) */
  public setInputValuesBatch(updates: Record<string, string | number | boolean>): void {
    if (this.halted) return;
    let changed = false;
    for (const [portName, val] of Object.entries(updates)) {
      const sigId = this.design.topScopeSignalMap.get(portName.toLowerCase());
      if (!sigId) continue;
      const info = this.design.signals.get(sigId);
      if (!info) continue;
      const newVal = this.coerceInputPortValue(info.initialValue, val);
      if (!newVal) continue;
      this.scheduleTx({
        timeFs: this.currentTimeFs,
        procId: '__USER_INPUT__',
        sigId,
        elemIndex: -1,
        value: newVal,
      });
      changed = true;
    }
    if (changed) {
      this.runDeltaCycles();
    }
  }

  private coerceInputPortValue(
    template: VhdlValue,
    newBitsOrVal: string | number | boolean
  ): VhdlValue | null {
    const base = cloneValue(template);
    if (base.kind === 'logic' || base.kind === 'bit') {
      const ch = String(newBitsOrVal).toUpperCase();
      const valid: StdLogic = isStdLogicChar(ch)
        ? (ch as StdLogic)
        : ch === 'TRUE'
        ? '1'
        : '0';
      return base.kind === 'bit'
        ? { ...base, val: valid === '1' ? '1' : '0' }
        : { ...base, val: valid };
    }
    if (base.kind === 'boolean') {
      return {
        ...base,
        val: Boolean(newBitsOrVal) && newBitsOrVal !== '0' && String(newBitsOrVal).toLowerCase() !== 'false',
      };
    }
    if (base.kind === 'integer') {
      const parsed = Number(newBitsOrVal);
      return { ...base, val: Number.isFinite(parsed) ? Math.trunc(parsed) : 0 };
    }
    if (base.kind === 'real') {
      const parsed = Number(newBitsOrVal);
      return { ...base, val: Number.isFinite(parsed) ? parsed : 0 };
    }
    if (base.kind === 'char') {
      const str = String(newBitsOrVal);
      return { ...base, val: str[0] ?? '\0' };
    }
    if (base.kind === 'enum' && base.type.enumLiterals) {
      const needle = String(newBitsOrVal).toLowerCase();
      const idx = base.type.enumLiterals.findIndex((l) => l.toLowerCase() === needle);
      if (idx >= 0) {
        return { ...base, val: base.type.enumLiterals[idx], index: idx };
      }
      return null;
    }
    if (base.kind === 'array') {
      const str = String(newBitsOrVal).padStart(base.elements.length, '0').slice(-base.elements.length);
      return {
        ...base,
        elements: base.elements.map((el, i) => {
          const rawCh = (str[i] ?? '0').toUpperCase();
          const ch: StdLogic = isStdLogicChar(rawCh) ? (rawCh as StdLogic) : 'X';
          if (el.kind === 'bit') return { ...el, val: ch === '1' ? '1' : '0' };
          return { kind: 'logic', type: el.type, val: ch };
        }),
      };
    }
    return base;
  }

  /** Advance clock signal by one edge or full pulse, for interactive sequential circuits */
  public pulseClock(portName: string, edges: 1 | 2 = 2): void {
    const cur = this.getSignalString(portName);
    if (edges === 1) {
      this.setInputValue(portName, cur === '1' ? '0' : '1');
    } else {
      const startHigh = cur === '1';
      this.setInputValue(portName, startHigh ? '0' : '1');
      this.setInputValue(portName, startHigh ? '1' : '0');
    }
  }

  /** Run timed / testbench simulation up to maxTimeFs */
  public runUntil(maxTimeFs: bigint, maxEvents = 5000): void {
    let eventsProcessed = 0;

    while (eventsProcessed < maxEvents && !this.halted) {
      // Find earliest scheduled event (futureHeap or timed waitState)
      let nextTime: bigint | null = this.futureHeap.peek()?.timeFs ?? null;
      for (const rt of this.waitProcesses) {
        if (rt.waitState && !rt.waitState.halted && rt.waitState.wakeTimeFs !== undefined) {
          if (nextTime === null || rt.waitState.wakeTimeFs < nextTime) {
            nextTime = rt.waitState.wakeTimeFs;
          }
        }
      }

      if (nextTime === null || nextTime > maxTimeFs) {
        break;
      }

      this.currentTimeFs = nextTime;
      this.stepCount++;
      eventsProcessed++;

      // Move all futureHeap transactions at currentTimeFs into deltaQueue
      while (true) {
        const peeked = this.futureHeap.peek();
        if (!peeked || peeked.timeFs > this.currentTimeFs) break;
        const tx = this.futureHeap.pop()!;
        const key = `${tx.procId}|${tx.sigId}|${tx.elemIndex}`;
        const list = this.activeFutureByKey.get(key);
        if (list) {
          const idx = list.indexOf(tx);
          if (idx >= 0) list.splice(idx, 1);
          if (list.length === 0) this.activeFutureByKey.delete(key);
        }
        this.deltaQueue.push(tx);
      }

      // Collect timed processes whose wakeTimeFs == currentTimeFs (wake inside delta 0!)
      const wakingTimed: ProcessRuntime[] = [];
      for (const rt of this.waitProcesses) {
        if (
          rt.waitState &&
          !rt.waitState.halted &&
          rt.waitState.wakeTimeFs !== undefined &&
          rt.waitState.wakeTimeFs <= this.currentTimeFs
        ) {
          wakingTimed.push(rt);
        }
      }

      this.runDeltaCycles(wakingTimed);
      this.recordWaveformSample();
    }

    if (eventsProcessed >= maxEvents && !this.halted) {
      this.logs.push({
        timeFs: this.currentTimeFs,
        timeStr: formatTimeFs(this.currentTimeFs),
        severity: 'warning',
        message: `Simulation paused after reaching ${maxEvents} timed events.`,
      });
    }
  }

  private scheduleTx(tx: PendingTx): void {
    const key = `${tx.procId}|${tx.sigId}|${tx.elemIndex}`;
    const existingList = this.activeFutureByKey.get(key);

    // IEEE 1076: ALWAYS cancel future events at >= tx.timeFs even on delta (after 0 ns) writes
    if (existingList && existingList.length > 0) {
      const kept: PendingTx[] = [];
      for (const ex of existingList) {
        if (ex.timeFs >= tx.timeFs) {
          ex.cancelled = true;
        } else if (tx.delayMode !== 'transport' && !valuesEqual(ex.value, tx.value)) {
          // Inertial delay pulse rejection: drop earlier differing transactions
          ex.cancelled = true;
        } else {
          kept.push(ex);
        }
      }
      if (kept.length > 0) {
        this.activeFutureByKey.set(key, kept);
      } else {
        this.activeFutureByKey.delete(key);
      }
    }

    if (tx.timeFs <= this.currentTimeFs) {
      this.deltaQueue.push(tx);
    } else {
      const list = this.activeFutureByKey.get(key) ?? [];
      list.push(tx);
      this.activeFutureByKey.set(key, list);
      this.futureHeap.push(tx);
    }
  }

  private recordWaveformSample(): void {
    if (!this.recordWaveforms) return;
    if (this.waveform.length >= 2500) {
      this.waveformTruncated = true;
      return;
    }
    const values: Record<string, string> = {};
    for (const sigId of this.design.signalOrder) {
      const v = this.values.get(sigId);
      if (v) values[sigId] = formatValue(v);
    }
    this.waveform.push({
      step: this.stepCount,
      timeFs: this.currentTimeFs,
      timeLabel: formatTimeFs(this.currentTimeFs),
      values,
    });
  }

  public getSignalValue(sigId: string): VhdlValue | undefined {
    return this.values.get(sigId);
  }

  public getSignalString(portOrId: string): string {
    const direct = this.values.get(portOrId);
    if (direct) return formatValue(direct);
    const mapped = this.design.topScopeSignalMap.get(portOrId.toLowerCase());
    if (mapped) {
      const v = this.values.get(mapped);
      if (v) return formatValue(v);
    }
    return 'U';
  }

  public getAllSignalStrings(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [id, val] of this.values.entries()) {
      out[id] = formatValue(val);
    }
    return out;
  }

  private makeEnv(proc: ElaboratedProcess, vars: Map<string, VhdlValue>): EvalEnv {
    return {
      libCtx: proc.libCtx,
      currentTimeFs: this.currentTimeFs,
      readSignal: (name: string) => {
        const id = proc.signalMap.get(name.toLowerCase());
        if (!id) return undefined;
        const value = this.values.get(id);
        const lastValue = this.lastValues.get(id);
        const info = this.design.signals.get(id);
        if (!value || !lastValue || !info) return undefined;
        return {
          value,
          lastValue,
          changedThisDelta: this.changedThisDelta.has(id),
          activeThisDelta: this.activeThisDelta.has(id),
          type: info.type,
        };
      },
      readVarOrConst: (name: string) => {
        const lower = name.toLowerCase();
        return vars.get(lower) ?? proc.constants.get(lower);
      },
      resolveType: (name: string) => resolveTypeByName(name, proc.types),
      callUserFunction: (fnName, args) => {
        const fn = proc.functions.get(fnName.toLowerCase());
        if (!fn || !fn.stmts) return undefined;
        return this.execUserFunction(proc, fn, args);
      },
      onRuntimeError: (msg, span) => {
        this.logs.push({
          timeFs: this.currentTimeFs,
          timeStr: formatTimeFs(this.currentTimeFs),
          severity: 'warning',
          message: `Line ${span.line}: ${msg}`,
        });
      },
    };
  }

  private execUserFunction(
    proc: ElaboratedProcess,
    fn: Extract<import('./ast').Declaration, { kind: 'function' }>,
    args: VhdlValue[]
  ): VhdlValue | undefined {
    if (this.callDepth >= 64) {
      this.runtimeError = `Maximum function recursion depth (64) exceeded in '${fn.name}'.`;
      this.halted = true;
      return undefined;
    }
    this.callDepth++;
    try {
      const fnVars = new Map<string, VhdlValue>();
      const baseEnv = this.makeEnv(proc, fnVars);
      let idx = 0;
      for (const p of fn.params) {
        const pt = this.resolveTypeRefInProc(proc, p.typeRef, baseEnv);
        for (const n of p.names) {
          if (idx < args.length) {
            fnVars.set(n.toLowerCase(), coerceToTargetType(cloneValue(args[idx]), pt));
          } else if (p.defaultExpr) {
            fnVars.set(n.toLowerCase(), coerceToTargetType(evalExpr(p.defaultExpr, baseEnv, pt), pt));
          }
          idx++;
        }
      }
      const env = this.makeEnv(proc, fnVars);
      for (const d of fn.decls ?? []) {
        if (d.kind === 'variable' || d.kind === 'constant') {
          const dt = this.resolveTypeRefInProc(proc, d.typeRef, env);
          const val = d.initExpr ? coerceToTargetType(evalExpr(d.initExpr, env, dt), dt) : defaultValueForType(dt);
          for (const n of d.names) fnVars.set(n.toLowerCase(), cloneValue(val));
        }
      }
      const res = this.execSeqListSync(fn.stmts ?? [], proc, fnVars);
      if (res.returnValue) {
        const retType = this.resolveTypeRefInProc(proc, fn.returnType, env);
        return coerceToTargetType(res.returnValue, retType);
      }
      return undefined;
    } finally {
      this.callDepth--;
    }
  }

  private executeProcess(rt: ProcessRuntime): void {
    const proc = rt.proc;

    // Handle port-map bridge process cleanly with separate source & target scopes
    if (proc.bridgeTarget) {
      const b = proc.bridgeTarget;
      const srcEnv: EvalEnv = {
        libCtx: b.sourceLibCtx,
        currentTimeFs: this.currentTimeFs,
        readSignal: (name) => {
          const id = b.sourceScopeSignalMap.get(name.toLowerCase());
          if (!id) return undefined;
          const v = b.excludeDriverId ? this.resolveSignal(id, b.excludeDriverId) : this.values.get(id);
          const lv = this.lastValues.get(id);
          const info = this.design.signals.get(id);
          if (!v || !lv || !info) return undefined;
          return {
            value: v,
            lastValue: lv,
            changedThisDelta: this.changedThisDelta.has(id),
            activeThisDelta: this.activeThisDelta.has(id),
            type: info.type,
          };
        },
        readVarOrConst: (name) => b.sourceConstants.get(name.toLowerCase()),
        resolveType: (name) => resolveTypeByName(name, b.sourceTypes),
        callUserFunction: (fnName, args) => {
          const fn = proc.functions.get(fnName.toLowerCase());
          if (!fn || !fn.stmts) return undefined;
          return this.execUserFunction(proc, fn, args);
        },
        onRuntimeError: (msg, span) => {
          this.logs.push({
            timeFs: this.currentTimeFs,
            timeStr: formatTimeFs(this.currentTimeFs),
            severity: 'warning',
            message: `Line ${span.line}: ${msg}`,
          });
        },
      };
      const dstEnv: EvalEnv = {
        libCtx: b.targetLibCtx,
        currentTimeFs: this.currentTimeFs,
        readSignal: (name) => {
          const id = b.targetScopeSignalMap.get(name.toLowerCase());
          if (!id) return undefined;
          const v = this.values.get(id);
          const lv = this.lastValues.get(id);
          const info = this.design.signals.get(id);
          if (!v || !lv || !info) return undefined;
          return {
            value: v,
            lastValue: lv,
            changedThisDelta: this.changedThisDelta.has(id),
            activeThisDelta: this.activeThisDelta.has(id),
            type: info.type,
          };
        },
        readVarOrConst: (name) => b.targetConstants.get(name.toLowerCase()),
        resolveType: (name) => resolveTypeByName(name, b.targetTypes),
        onRuntimeError: srcEnv.onRuntimeError,
      };
      const targetInfo = this.resolveTargetSignal(b.targetExpr, b.targetScopeSignalMap);
      const val = evalExpr(b.sourceExpr, srcEnv, targetInfo?.expectedType);
      this.assignSignalTarget(proc.id, b.targetExpr, val, 0n, b.targetScopeSignalMap, dstEnv);
      return;
    }

    if (proc.sensitivity === null) {
      // Wait-based testbench process uses generator
      if (!rt.generator) {
        rt.generator = this.execSeqListGen(proc.stmts, proc, rt.vars, true);
      }
      this.resumeGeneratorProcess(rt);
      return;
    }

    this.execSeqListSync(proc.stmts, proc, rt.vars);
  }

  private resumeGeneratorProcess(rt: ProcessRuntime): void {
    if (!rt.generator) return;
    const next = rt.generator.next();
    if (next.done) {
      // Wait-free process reached end: halt cleanly to prevent zero-time spin unless it had waits
      rt.waitState = { halted: true };
    } else {
      rt.waitState = next.value;
    }
  }

  private execSeqListSync(
    stmts: SequentialStmt[],
    proc: ElaboratedProcess,
    vars: Map<string, VhdlValue>
  ): { signal?: 'next' | 'exit' | 'return'; label?: string; returnValue?: VhdlValue } {
    const env = this.makeEnv(proc, vars);

    for (const s of stmts) {
      if (this.halted) return { signal: 'return' };
      switch (s.kind) {
        case 'null':
          break;
        case 'return':
          return {
            signal: 'return',
            returnValue: s.value ? evalExpr(s.value, env) : undefined,
          };
        case 'next':
          if (!s.cond || evalBool(s.cond, env)) return { signal: 'next', label: s.label?.toLowerCase() };
          break;
        case 'exit':
          if (!s.cond || evalBool(s.cond, env)) return { signal: 'exit', label: s.label?.toLowerCase() };
          break;
        case 'signal_assign': {
          const targetInfo = this.resolveTargetSignal(s.target, proc.signalMap);
          for (const wf of s.waveforms) {
            const val = evalExpr(wf.value, env, targetInfo?.expectedType);
            let afterFs = 0n;
            if (wf.after) {
              const tVal = evalExpr(wf.after, env);
              if (tVal.kind === 'time') {
                if (tVal.fs < 0n) {
                  env.onRuntimeError?.('Negative delay in "after" clause is not allowed — clamping to 0 ns.', s.span);
                  afterFs = 0n;
                } else {
                  afterFs = tVal.fs;
                }
              }
            }
            this.assignSignalTarget(proc.id, s.target, val, afterFs, proc.signalMap, env, s.delayMode);
          }
          break;
        }
        case 'variable_assign': {
          const targetVarType =
            s.target.kind === 'ident' ? vars.get(s.target.name.toLowerCase())?.type : undefined;
          const val = evalExpr(s.value, env, targetVarType);
          this.assignVariableTarget(s.target, val, vars, env);
          break;
        }
        case 'if': {
          let taken = false;
          for (const b of s.branches) {
            if (evalBool(b.cond, env)) {
              const res = this.execSeqListSync(b.stmts, proc, vars);
              taken = true;
              if (res.signal) return res;
              break;
            }
          }
          if (!taken && s.elseStmts) {
            const res = this.execSeqListSync(s.elseStmts, proc, vars);
            if (res.signal) return res;
          }
          break;
        }
        case 'case': {
          const selVal = evalExpr(s.expr, env);
          for (const w of s.whens) {
            if (matchChoice(selVal, w.choices, env)) {
              const res = this.execSeqListSync(w.stmts, proc, vars);
              if (res.signal) return res;
              break;
            }
          }
          break;
        }
        case 'for_loop': {
          const r = evalDiscreteRange(s.range, env);
          const step = r.dir === 'downto' ? -1 : 1;
          const paramKey = s.param.toLowerCase();
          const loopLabel = s.label?.toLowerCase();
          const prev = vars.get(paramKey);
          let guard = 0;
          for (
            let idx = r.left;
            (r.dir === 'downto' ? idx >= r.right : idx <= r.right) && guard < 10000;
            idx += step, guard++
          ) {
            vars.set(paramKey, {
              kind: 'integer',
              type: { kind: 'scalar', name: 'integer', scalarKind: 'integer' },
              val: idx,
            });
            const res = this.execSeqListSync(s.stmts, proc, vars);
            if (res.signal === 'exit') {
              if (!res.label || res.label === loopLabel) break;
              if (prev !== undefined) vars.set(paramKey, prev);
              else vars.delete(paramKey);
              return res;
            }
            if (res.signal === 'next' && res.label && res.label !== loopLabel) {
              if (prev !== undefined) vars.set(paramKey, prev);
              else vars.delete(paramKey);
              return res;
            }
            if (res.signal === 'return') {
              if (prev !== undefined) vars.set(paramKey, prev);
              else vars.delete(paramKey);
              return res;
            }
          }
          if (guard >= 10000) {
            env.onRuntimeError?.('for-loop hit 10,000 iteration safety limit.', s.span);
          }
          if (prev !== undefined) vars.set(paramKey, prev);
          else vars.delete(paramKey);
          break;
        }
        case 'while_loop': {
          const loopLabel = s.label?.toLowerCase();
          let guard = 0;
          while (!this.halted && evalBool(s.cond, env) && guard < 10000) {
            guard++;
            const res = this.execSeqListSync(s.stmts, proc, vars);
            if (res.signal === 'exit') {
              if (!res.label || res.label === loopLabel) break;
              return res;
            }
            if (res.signal === 'next' && res.label && res.label !== loopLabel) return res;
            if (res.signal === 'return') return res;
          }
          if (guard >= 10000) {
            env.onRuntimeError?.('while-loop hit 10,000 iteration safety limit.', s.span);
          }
          break;
        }
        case 'loop': {
          const loopLabel = s.label?.toLowerCase();
          let guard = 0;
          while (!this.halted && guard < 10000) {
            guard++;
            const res = this.execSeqListSync(s.stmts, proc, vars);
            if (res.signal === 'exit') {
              if (!res.label || res.label === loopLabel) break;
              return res;
            }
            if (res.signal === 'next' && res.label && res.label !== loopLabel) return res;
            if (res.signal === 'return') return res;
          }
          if (guard >= 10000) {
            env.onRuntimeError?.('Unbounded loop hit 10,000 iteration safety limit.', s.span);
          }
          break;
        }
        case 'assert':
          this.handleAssert(s.cond, s.report, s.severity, env, s.span);
          break;
        case 'report':
          this.handleReport(s.report, s.severity, env);
          break;
        case 'proc_call':
          this.handleProcCall(s.name, s.args, vars, env);
          break;
        case 'wait':
          break;
      }
    }
    return {};
  }

  private *execSeqListGen(
    stmts: SequentialStmt[],
    proc: ElaboratedProcess,
    vars: Map<string, VhdlValue>,
    loopForeverAtTop: boolean
  ): Generator<WaitCondition, GenResult, void> {
    const env = this.makeEnv(proc, vars);
    let topIter = 0;

    do {
      topIter++;
      let sawWait = false;

      for (const s of stmts) {
        if (this.halted) return { signal: 'return' };
        if (s.kind === 'return') {
          return { signal: 'return' };
        }
        if (s.kind === 'exit') {
          if (!s.cond || evalBool(s.cond, env)) {
            return { signal: 'exit', label: s.label?.toLowerCase() };
          }
          continue;
        }
        if (s.kind === 'next') {
          if (!s.cond || evalBool(s.cond, env)) {
            return { signal: 'next', label: s.label?.toLowerCase() };
          }
          continue;
        }
        if (s.kind === 'wait') {
          sawWait = true;
          if (!s.on && !s.until && !s.forExpr) {
            yield { halted: true };
            return {};
          }
          const onIds = s.on
            ? new Set(
                s.on
                  .map((n) => proc.signalMap.get(n.toLowerCase()))
                  .filter((id): id is string => Boolean(id))
              )
            : undefined;
          let wakeTimeFs: bigint | undefined;
          let nextDelta = false;
          if (s.forExpr) {
            const tv = evalExpr(s.forExpr, env);
            if (tv.kind === 'time') {
              if (tv.fs < 0n) {
                env.onRuntimeError?.('Negative delay in "wait for" is not allowed — clamping to 0 ns.', s.span);
                nextDelta = true;
              } else if (tv.fs === 0n) {
                nextDelta = true;
              } else {
                wakeTimeFs = this.currentTimeFs + tv.fs;
              }
            }
          }
          yield { onIds, untilExpr: s.until, wakeTimeFs, nextDelta };
        } else if (s.kind === 'for_loop') {
          const r = evalDiscreteRange(s.range, env);
          const step = r.dir === 'downto' ? -1 : 1;
          const paramKey = s.param.toLowerCase();
          const loopLabel = s.label?.toLowerCase();
          const prev = vars.get(paramKey);
          for (
            let idx = r.left, guard = 0;
            !this.halted && (r.dir === 'downto' ? idx >= r.right : idx <= r.right) && guard < 10000;
            idx += step, guard++
          ) {
            vars.set(paramKey, {
              kind: 'integer',
              type: { kind: 'scalar', name: 'integer', scalarKind: 'integer' },
              val: idx,
            });
            const inner = yield* this.execSeqListGen(s.stmts, proc, vars, false);
            sawWait = true;
            if (inner.signal === 'exit') {
              if (!inner.label || inner.label === loopLabel) break;
              if (prev !== undefined) vars.set(paramKey, prev);
              else vars.delete(paramKey);
              return inner;
            }
            if (inner.signal === 'next' && inner.label && inner.label !== loopLabel) {
              if (prev !== undefined) vars.set(paramKey, prev);
              else vars.delete(paramKey);
              return inner;
            }
            if (inner.signal === 'return') {
              if (prev !== undefined) vars.set(paramKey, prev);
              else vars.delete(paramKey);
              return inner;
            }
          }
          if (prev !== undefined) vars.set(paramKey, prev);
          else vars.delete(paramKey);
        } else if (s.kind === 'while_loop') {
          const loopLabel = s.label?.toLowerCase();
          let guard = 0;
          while (!this.halted && evalBool(s.cond, env) && guard < 10000) {
            guard++;
            const inner = yield* this.execSeqListGen(s.stmts, proc, vars, false);
            sawWait = true;
            if (inner.signal === 'exit') {
              if (!inner.label || inner.label === loopLabel) break;
              return inner;
            }
            if (inner.signal === 'next' && inner.label && inner.label !== loopLabel) return inner;
            if (inner.signal === 'return') return inner;
          }
        } else if (s.kind === 'loop') {
          const loopLabel = s.label?.toLowerCase();
          let guard = 0;
          while (!this.halted && guard < 10000) {
            guard++;
            const inner = yield* this.execSeqListGen(s.stmts, proc, vars, false);
            sawWait = true;
            if (inner.signal === 'exit') {
              if (!inner.label || inner.label === loopLabel) break;
              return inner;
            }
            if (inner.signal === 'next' && inner.label && inner.label !== loopLabel) return inner;
            if (inner.signal === 'return') return inner;
          }
        } else if (s.kind === 'if') {
          let taken = false;
          for (const b of s.branches) {
            if (evalBool(b.cond, env)) {
              taken = true;
              const inner = yield* this.execSeqListGen(b.stmts, proc, vars, false);
              if (inner.signal) return inner;
              sawWait = true;
              break;
            }
          }
          if (!taken && s.elseStmts) {
            const inner = yield* this.execSeqListGen(s.elseStmts, proc, vars, false);
            if (inner.signal) return inner;
            sawWait = true;
          }
        } else if (s.kind === 'case') {
          const selVal = evalExpr(s.expr, env);
          for (const w of s.whens) {
            if (matchChoice(selVal, w.choices, env)) {
              const inner = yield* this.execSeqListGen(w.stmts, proc, vars, false);
              if (inner.signal) return inner;
              sawWait = true;
              break;
            }
          }
        } else {
          this.execSeqListSync([s], proc, vars);
        }
      }

      if (!loopForeverAtTop) return {};
      if (!sawWait) {
        this.logs.push({
          timeFs: this.currentTimeFs,
          timeStr: formatTimeFs(this.currentTimeFs),
          severity: 'warning',
          message: "Process without sensitivity list has no 'wait' statement — halting it after 1 pass.",
        });
        yield { halted: true };
        return {};
      }
    } while (loopForeverAtTop && !this.halted);
    return {};
  }

  private resolveTargetSignal(
    target: Expr,
    signalMap: Map<string, string>
  ): { sigId: string; expectedType?: VhdlType } | undefined {
    if (target.kind === 'ident') {
      const sigId = signalMap.get(target.name.toLowerCase());
      if (!sigId) return undefined;
      const info = this.design.signals.get(sigId);
      return { sigId, expectedType: info?.type };
    }
    if (target.kind === 'call_or_index' && target.target.kind === 'ident') {
      const sigId = signalMap.get(target.target.name.toLowerCase());
      if (!sigId) return undefined;
      const info = this.design.signals.get(sigId);
      return { sigId, expectedType: info?.type.elementType };
    }
    if (target.kind === 'slice' && target.target.kind === 'ident') {
      const sigId = signalMap.get(target.target.name.toLowerCase());
      if (!sigId) return undefined;
      const info = this.design.signals.get(sigId);
      return { sigId, expectedType: info?.type };
    }
    return undefined;
  }

  private assignSignalTarget(
    procId: string,
    target: Expr,
    val: VhdlValue,
    afterFs: bigint,
    signalMap: Map<string, string>,
    env: EvalEnv,
    delayMode?: 'inertial' | 'transport'
  ): void {
    const txTime = this.currentTimeFs + afterFs;

    if (target.kind === 'ident') {
      const sigId = signalMap.get(target.name.toLowerCase());
      if (!sigId) return;
      const info = this.design.signals.get(sigId);
      const coerced = coerceToTargetType(val, info?.type);
      if (coerced.kind === 'array') {
        const cur = this.values.get(sigId);
        if (cur?.kind === 'array' && coerced.elements.length !== cur.elements.length) {
          env.onRuntimeError?.(
            `Width mismatch assigning ${coerced.elements.length} elements to '${target.name}' (${cur.elements.length} elements).`,
            target.span
          );
        }
        const limit = cur?.kind === 'array' ? Math.min(coerced.elements.length, cur.elements.length) : coerced.elements.length;
        for (let idx = 0; idx < limit; idx++) {
          this.scheduleTx({
            timeFs: txTime,
            procId,
            sigId,
            elemIndex: idx,
            value: coerced.elements[idx],
            delayMode,
          });
        }
      } else {
        this.scheduleTx({
          timeFs: txTime,
          procId,
          sigId,
          elemIndex: -1,
          value: coerced,
          delayMode,
        });
      }
      return;
    }

    if (target.kind === 'call_or_index' && target.target.kind === 'ident') {
      const sigId = signalMap.get(target.target.name.toLowerCase());
      if (!sigId) return;
      const info = this.design.signals.get(sigId);
      const cur = this.values.get(sigId);
      if (!info || !cur || cur.kind !== 'array') return;
      const idxVal = target.args[0] ? evalExpr(target.args[0].actual, env) : undefined;
      if (idxVal?.kind === 'integer') {
        const pos = indexToPosition(idxVal.val, cur.left, cur.dir, cur.right);
        if (pos !== null && pos >= 0 && pos < cur.elements.length) {
          this.scheduleTx({
            timeFs: txTime,
            procId,
            sigId,
            elemIndex: pos,
            value: coerceToTargetType(val, info.type.elementType),
            delayMode,
          });
        } else {
          env.onRuntimeError?.(
            `Index ${idxVal.val} out of bounds for '${target.target.name}' (${cur.left} ${cur.dir} ${cur.right}).`,
            target.span
          );
        }
      }
      return;
    }

    if (target.kind === 'slice' && target.target.kind === 'ident') {
      const sigId = signalMap.get(target.target.name.toLowerCase());
      if (!sigId) return;
      const info = this.design.signals.get(sigId);
      const cur = this.values.get(sigId);
      if (!cur || cur.kind !== 'array' || val.kind !== 'array') return;
      const r = evalDiscreteRange(target.range, env);
      if (r.dir !== cur.dir) {
        env.onRuntimeError?.(
          `Slice direction '${r.dir}' does not match '${target.target.name}' direction '${cur.dir}'.`,
          target.span
        );
        return;
      }
      const startPos = indexToPosition(r.left, cur.left, cur.dir, cur.right);
      const endPos = indexToPosition(r.right, cur.left, cur.dir, cur.right);
      if (startPos !== null && endPos !== null && startPos <= endPos) {
        for (let k = 0; k < val.elements.length && startPos + k <= endPos; k++) {
          this.scheduleTx({
            timeFs: txTime,
            procId,
            sigId,
            elemIndex: startPos + k,
            value: coerceToTargetType(val.elements[k], info?.type.elementType),
            delayMode,
          });
        }
      } else {
        env.onRuntimeError?.(
          `Slice (${r.left} ${r.dir} ${r.right}) out of bounds for '${target.target.name}' (${cur.left} ${cur.dir} ${cur.right}).`,
          target.span
        );
      }
      return;
    }

    if (target.kind === 'aggregate' && val.kind === 'array') {
      // VHDL-2008 aggregate LHS: (cout, sum) <= ('0' & a) + ('0' & b);
      let bitOffset = 0;
      for (const el of target.elements) {
        if (el.value.kind === 'ident') {
          const sigId = signalMap.get(el.value.name.toLowerCase());
          const info = sigId ? this.design.signals.get(sigId) : undefined;
          if (sigId && info) {
            if (info.isVector) {
              const sliceBits = val.elements.slice(bitOffset, bitOffset + info.width);
              for (let k = 0; k < sliceBits.length; k++) {
                this.scheduleTx({
                  timeFs: txTime,
                  procId,
                  sigId,
                  elemIndex: k,
                  value: coerceToTargetType(sliceBits[k], info.type.elementType),
                  delayMode,
                });
              }
              bitOffset += info.width;
            } else if (bitOffset < val.elements.length) {
              this.scheduleTx({
                timeFs: txTime,
                procId,
                sigId,
                elemIndex: -1,
                value: coerceToTargetType(val.elements[bitOffset], info.type),
                delayMode,
              });
              bitOffset += 1;
            }
          }
        }
      }
    }
  }

  private assignVariableTarget(
    target: Expr,
    val: VhdlValue,
    vars: Map<string, VhdlValue>,
    env: EvalEnv
  ): void {
    if (target.kind === 'ident') {
      const key = target.name.toLowerCase();
      const existing = vars.get(key);
      vars.set(key, coerceToTargetType(val, existing?.type));
    } else if (target.kind === 'call_or_index' && target.target.kind === 'ident') {
      const key = target.target.name.toLowerCase();
      const arr = vars.get(key);
      if (arr?.kind === 'array' && target.args[0]) {
        const idxVal = evalExpr(target.args[0].actual, env);
        if (idxVal.kind === 'integer') {
          const pos = indexToPosition(idxVal.val, arr.left, arr.dir, arr.right);
          if (pos !== null && pos >= 0 && pos < arr.elements.length) {
            arr.elements[pos] = coerceToTargetType(val, arr.type.elementType);
          } else {
            env.onRuntimeError?.(
              `Variable index ${idxVal.val} out of bounds for '${target.target.name}'.`,
              target.span
            );
          }
        }
      }
    } else if (target.kind === 'slice' && target.target.kind === 'ident') {
      const key = target.target.name.toLowerCase();
      const arr = vars.get(key);
      if (arr?.kind === 'array' && val.kind === 'array') {
        const r = evalDiscreteRange(target.range, env);
        if (r.dir === arr.dir) {
          const startPos = indexToPosition(r.left, arr.left, arr.dir, arr.right);
          const endPos = indexToPosition(r.right, arr.left, arr.dir, arr.right);
          if (startPos !== null && endPos !== null && startPos <= endPos) {
            for (let k = 0; k < val.elements.length && startPos + k <= endPos; k++) {
              arr.elements[startPos + k] = coerceToTargetType(val.elements[k], arr.type.elementType);
            }
          }
        }
      }
    }
  }

  private handleAssert(
    cond: Expr,
    reportExpr: Expr | undefined,
    severityExpr: Expr | undefined,
    env: EvalEnv,
    span: SourceSpan
  ): void {
    this.assertionCount++;
    const ok = evalBool(cond, env);
    if (ok) return;

    this.assertionFailures++;
    const msg = reportExpr ? formatValue(evalExpr(reportExpr, env)) : `Assertion failed at line ${span.line}`;
    const sevRaw = severityExpr ? formatValue(evalExpr(severityExpr, env)).toLowerCase() : 'error';
    const sev =
      sevRaw === 'note' || sevRaw === 'warning' || sevRaw === 'error' || sevRaw === 'failure'
        ? sevRaw
        : 'error';
    this.logs.push({
      timeFs: this.currentTimeFs,
      timeStr: formatTimeFs(this.currentTimeFs),
      severity: sev,
      message: msg,
    });
    if (sev === 'failure') {
      this.halted = true;
    }
  }

  private handleReport(
    reportExpr: Expr,
    severityExpr: Expr | undefined,
    env: EvalEnv
  ): void {
    const msg = formatValue(evalExpr(reportExpr, env));
    const sevRaw = severityExpr ? formatValue(evalExpr(severityExpr, env)).toLowerCase() : 'note';
    const sev =
      sevRaw === 'note' || sevRaw === 'warning' || sevRaw === 'error' || sevRaw === 'failure'
        ? sevRaw
        : 'note';
    this.logs.push({
      timeFs: this.currentTimeFs,
      timeStr: formatTimeFs(this.currentTimeFs),
      severity: sev,
      message: msg,
    });
    if (sev === 'failure') {
      this.halted = true;
    }
  }

  private handleProcCall(
    name: string,
    args: { formal?: Expr; actual: Expr }[],
    vars: Map<string, VhdlValue>,
    env: EvalEnv
  ): void {
    const lower = name.toLowerCase();
    if (lower === 'write' && args.length >= 2) {
      const lineVar = args[0].actual.kind === 'ident' ? args[0].actual.name.toLowerCase() : '';
      const val = evalExpr(args[1].actual, env);
      const prev = vars.get(lineVar);
      const prevStr = prev ? formatValue(prev) : '';
      const appended = prevStr + formatValue(val);
      vars.set(lineVar, {
        kind: 'array',
        type: { kind: 'vector', name: 'string', vectorKind: 'string', left: 1, right: appended.length, dir: 'to' },
        left: 1,
        right: appended.length,
        dir: 'to',
        elements: [...appended].map((ch) => ({ kind: 'char', type: { kind: 'scalar', name: 'character', scalarKind: 'character' }, val: ch })),
      });
    } else if (lower === 'writeline' && args.length >= 2) {
      const lineVar = args[1].actual.kind === 'ident' ? args[1].actual.name.toLowerCase() : '';
      const val = vars.get(lineVar);
      const msg = val ? formatValue(val) : '';
      this.logs.push({
        timeFs: this.currentTimeFs,
        timeStr: formatTimeFs(this.currentTimeFs),
        severity: 'stdout',
        message: msg,
      });
      vars.delete(lineVar);
    }
  }
}

function evalBool(expr: Expr, env: EvalEnv): boolean {
  const v = evalExpr(expr, env);
  if (v.kind === 'boolean') return v.val;
  if (v.kind === 'logic' || v.kind === 'bit') return v.val === '1' || v.val === 'H';
  if (v.kind === 'integer') return v.val !== 0;
  return false;
}

/** Generate complete binary truth table for combinational entities with <= 8 total input bits */
export function generateTruthTable(design: ElaboratedDesign): TruthTableResult {
  if (design.isTestbench) {
    return {
      supported: false,
      reason: 'Truth tables are generated for circuits with input/output ports (not testbenches).',
      inputHeaders: [],
      outputHeaders: [],
      rows: [],
    };
  }

  const inPorts = design.ports.filter((p) => p.mode === 'in');
  const outPorts = design.ports.filter((p) => p.mode === 'out' || p.mode === 'buffer' || p.mode === 'inout');

  if (inPorts.length === 0 || outPorts.length === 0) {
    return {
      supported: false,
      reason: 'Need at least one input port and one output port for a truth table.',
      inputHeaders: [],
      outputHeaders: [],
      rows: [],
    };
  }

  if (design.processes.some((p) => p.isSequentialClocked || p.sensitivity === null)) {
    return {
      supported: false,
      reason: 'Sequential or wait-based circuits depend on clock edges and previous state — use the Clock button and Waveform view!',
      inputHeaders: [],
      outputHeaders: [],
      rows: [],
    };
  }

  const unsupportedIn = inPorts.find(
    (p) =>
      p.type.scalarKind !== 'std_logic' &&
      p.type.scalarKind !== 'std_ulogic' &&
      p.type.scalarKind !== 'bit' &&
      p.type.scalarKind !== 'boolean' &&
      p.type.vectorKind !== 'std_logic_vector' &&
      p.type.vectorKind !== 'std_ulogic_vector' &&
      p.type.vectorKind !== 'bit_vector' &&
      p.type.vectorKind !== 'unsigned' &&
      p.type.vectorKind !== 'signed'
  );
  if (unsupportedIn) {
    return {
      supported: false,
      reason: `Input port '${unsupportedIn.name}' has non-binary type '${unsupportedIn.type.name}'. Use the live input controls instead.`,
      inputHeaders: [],
      outputHeaders: [],
      rows: [],
    };
  }

  const totalInputBits = inPorts.reduce((acc, p) => acc + p.width, 0);
  if (totalInputBits > 8) {
    return {
      supported: false,
      reason: `Circuit has ${totalInputBits} input bits (${Math.pow(2, totalInputBits)} rows). Truth table preview supports up to 8 input bits (256 rows).`,
      inputHeaders: [],
      outputHeaders: [],
      rows: [],
    };
  }

  const totalRows = 1 << totalInputBits;
  const rows: TruthTableRow[] = [];
  const sim = new VhdlSimulator(design, { recordWaveforms: false });

  for (let mask = 0; mask < totalRows; mask++) {
    // Reset cleanly per row so unclocked latches cannot leak state from row k-1 to row k
    if (mask > 0) sim.reset();
    let shift = totalInputBits;
    const inputs: Record<string, string> = {};
    const batch: Record<string, string | boolean> = {};
    for (const p of inPorts) {
      shift -= p.width;
      const valNum = (mask >> shift) & ((1 << p.width) - 1);
      if (p.type.scalarKind === 'boolean') {
        const boolVal = valNum === 1;
        inputs[p.name] = boolVal ? 'true' : 'false';
        batch[p.name] = boolVal;
      } else {
        const bin = valNum.toString(2).padStart(p.width, '0');
        inputs[p.name] = bin;
        batch[p.name] = bin;
      }
    }
    sim.setInputValuesBatch(batch);
    if (sim.halted && sim.runtimeError) {
      return {
        supported: false,
        reason: `Truth table aborted: ${sim.runtimeError}`,
        inputHeaders: [],
        outputHeaders: [],
        rows: [],
      };
    }
    const outputs: Record<string, string> = {};
    for (const p of outPorts) {
      outputs[p.name] = sim.getSignalString(p.name);
    }
    rows.push({ inputs, outputs });
  }

  return {
    supported: true,
    inputHeaders: inPorts.map((p) => ({ name: p.name, width: p.width })),
    outputHeaders: outPorts.map((p) => ({ name: p.name, width: p.width })),
    rows,
  };
}
