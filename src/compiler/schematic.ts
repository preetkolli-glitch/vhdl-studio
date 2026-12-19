import { ConcurrentStmt, Expr, SequentialStmt } from './ast';
import { ElaboratedDesign, ElaboratedInstance, resolveTypeByName } from './elaborator';
import { evalDiscreteRange, evalExpr, EvalEnv } from './evaluator';
import { formatValue } from './libraries';
import { VhdlSimulator } from './simulator';
import { SourceSpan } from './types';

export type SchematicNodeKind =
  | 'input_port'
  | 'output_port'
  | 'const'
  | 'gate_and'
  | 'gate_or'
  | 'gate_nand'
  | 'gate_nor'
  | 'gate_xor'
  | 'gate_xnor'
  | 'gate_not'
  | 'gate_buf'
  | 'mux'
  | 'cmp'
  | 'alu'
  | 'decoder'
  | 'dff'
  | 'component'
  | 'signal_node';

export interface SchematicPin {
  id: string;
  label: string;
  side: 'left' | 'right' | 'top' | 'bottom';
  index: number;
}

export interface SchematicNode {
  id: string;
  kind: SchematicNodeKind;
  label: string;
  sublabel?: string;
  signalId?: string;
  evalExprNode?: Expr;
  evalSignalMap?: Map<string, string>;
  inputs: SchematicPin[];
  outputs: SchematicPin[];
  layer: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SchematicEdge {
  id: string;
  fromNode: string;
  fromPin: string;
  toNode: string;
  toPin: string;
  label: string;
  signalId?: string;
  evalExprNode?: Expr;
  evalSignalMap?: Map<string, string>;
  widthBits?: number;
}

export interface SchematicGraph {
  entityName: string;
  nodes: SchematicNode[];
  edges: SchematicEdge[];
  width: number;
  height: number;
  isEmpty: boolean;
}

const ZERO_SPAN: SourceSpan = { line: 1, col: 1, endLine: 1, endCol: 1, offset: 0, length: 0 };

function makeBinExpr(op: string, left: Expr, right: Expr): Expr {
  return { kind: 'binary', op, left, right, span: ZERO_SPAN };
}

function makeNotExpr(inner: Expr): Expr {
  return { kind: 'unary', op: 'not', expr: inner, span: ZERO_SPAN };
}

function makeIndexExpr(identName: string, idx: number): Expr {
  return {
    kind: 'call_or_index',
    target: { kind: 'ident', name: identName, span: ZERO_SPAN },
    args: [{ actual: { kind: 'int', value: idx, raw: String(idx), span: ZERO_SPAN }, span: ZERO_SPAN }],
    span: ZERO_SPAN,
  };
}

export function extractSchematic(design: ElaboratedDesign, gateLevel = true): SchematicGraph {
  if (!design.topEntity || design.isTestbench) {
    if (design.rootInstance.children.length > 0) {
      return extractComponentOverview(design);
    }
    return {
      entityName: design.topEntity || 'Design',
      nodes: [],
      edges: [],
      width: 640,
      height: 320,
      isEmpty: true,
    };
  }

  const builder = new SchematicBuilder(design, gateLevel);
  return builder.build();
}

function extractComponentOverview(design: ElaboratedDesign): SchematicGraph {
  const nodes: SchematicNode[] = [];
  const edges: SchematicEdge[] = [];
  // Build overview nodes and connect shared nets between sibling UUT instances
  const nodeIdsBySig = new Map<string, { driver?: { nodeId: string; pinId: string }; sinks: { nodeId: string; pinId: string; label: string }[] }>();
  let y = 60;
  for (const ch of design.rootInstance.children) {
    const inputs = ch.ports
      .filter((p) => p.mode === 'in')
      .map((p, i) => ({ id: `in_${p.name}`, label: p.name, side: 'left' as const, index: i }));
    const outputs = ch.ports
      .filter((p) => p.mode !== 'in')
      .map((p, i) => ({ id: `out_${p.name}`, label: p.name, side: 'right' as const, index: i }));
    const h = Math.max(84, Math.max(inputs.length, outputs.length) * 26 + 34);
    const nid = `inst_${ch.label}`;
    nodes.push({
      id: nid,
      kind: 'component',
      label: ch.label,
      sublabel: ch.entityName,
      inputs,
      outputs,
      layer: 1,
      x: 240,
      y,
      width: 190,
      height: h,
    });
    for (const pb of ch.portBindings) {
      if (!pb.signalId) continue;
      const entry = nodeIdsBySig.get(pb.signalId) ?? { sinks: [] };
      if (pb.mode === 'in') {
        entry.sinks.push({ nodeId: nid, pinId: `in_${pb.portName}`, label: pb.actualName });
      } else {
        entry.driver = { nodeId: nid, pinId: `out_${pb.portName}` };
      }
      nodeIdsBySig.set(pb.signalId, entry);
    }
    y += h + 30;
  }
  let edgeIdx = 0;
  for (const [sigId, info] of nodeIdsBySig.entries()) {
    if (!info.driver) continue;
    for (const sink of info.sinks) {
      edges.push({
        id: `ov_edge_${++edgeIdx}`,
        fromNode: info.driver.nodeId,
        fromPin: info.driver.pinId,
        toNode: sink.nodeId,
        toPin: sink.pinId,
        label: sink.label,
        signalId: sigId,
        widthBits: design.signals.get(sigId)?.width,
      });
    }
  }
  return {
    entityName: design.topEntity,
    nodes,
    edges,
    width: 680,
    height: Math.max(300, y + 30),
    isEmpty: nodes.length === 0,
  };
}

interface SourceRef {
  nodeId: string;
  pinId: string;
  signalId?: string;
  expr?: Expr;
  signalMap?: Map<string, string>;
  label: string;
}

class SchematicBuilder {
  private nodes = new Map<string, SchematicNode>();
  private edges: SchematicEdge[] = [];
  private idSeq = 0;

  private signalDrivers = new Map<string, { nodeId: string; pinId: string; expr?: Expr; signalMap?: Map<string, string> }>();
  private bitDrivers = new Map<string, { nodeId: string; pinId: string; expr?: Expr; signalMap?: Map<string, string> }>();
  private inputPortNodes = new Map<string, string>();
  private outputPortNodes = new Map<string, string>();
  private internalSignalNodes = new Map<string, string>();

  constructor(
    private readonly design: ElaboratedDesign,
    private readonly gateLevel: boolean
  ) {}

  private nextId(prefix: string): string {
    return `${prefix}_${++this.idSeq}`;
  }

  public build(): SchematicGraph {
    for (const p of this.design.ports) {
      const sigId = this.design.topScopeSignalMap.get(p.name.toLowerCase()) ?? p.name;
      const widthTag = p.isVector ? ` [${p.left}:${p.right}]` : '';

      if (p.mode === 'in') {
        const nid = `port_in_${p.name}`;
        this.nodes.set(nid, {
          id: nid,
          kind: 'input_port',
          label: p.name,
          sublabel: p.isVector ? `${p.width}-bit${widthTag}` : '1-bit',
          signalId: sigId,
          inputs: [],
          outputs: [{ id: 'out', label: '', side: 'right', index: 0 }],
          layer: 0,
          x: 0,
          y: 0,
          width: 108,
          height: 42,
        });
        this.inputPortNodes.set(sigId, nid);
        this.signalDrivers.set(sigId, { nodeId: nid, pinId: 'out' });
      } else {
        const nid = `port_out_${p.name}`;
        this.nodes.set(nid, {
          id: nid,
          kind: 'output_port',
          label: p.name,
          sublabel: p.isVector ? `${p.width}-bit${widthTag}` : '1-bit',
          signalId: sigId,
          inputs: [{ id: 'in', label: '', side: 'left', index: 0 }],
          outputs: [],
          layer: 1,
          x: 0,
          y: 0,
          width: 108,
          height: 42,
        });
        this.outputPortNodes.set(sigId, nid);
      }
    }

    const arch = this.design.archAst;
    if (arch) {
      this.extractFromConcurrent(arch.statements, this.design.topScopeSignalMap, this.design.rootInstance);
    }

    for (const [sigId, outNid] of this.outputPortNodes.entries()) {
      const drv = this.signalDrivers.get(sigId);
      if (drv) {
        this.addEdge(drv.nodeId, drv.pinId, outNid, 'in', sigId, sigId, drv.expr, drv.signalMap);
      }
    }

    this.computeLayeredLayout();

    const nodeList = [...this.nodes.values()];
    const maxX = nodeList.reduce((m, n) => Math.max(m, n.x + n.width), 500);
    const maxY = nodeList.reduce((m, n) => Math.max(m, n.y + n.height), 260);

    return {
      entityName: this.design.topEntity,
      nodes: nodeList,
      edges: this.edges,
      width: maxX + 50,
      height: maxY + 45,
      isEmpty: nodeList.length === 0,
    };
  }

  private extractFromConcurrent(
    stmts: ConcurrentStmt[],
    signalMap: Map<string, string>,
    inst: ElaboratedInstance
  ): void {
    for (const stmt of stmts) {
      if (stmt.kind === 'concurrent_assign') {
        const rhs = stmt.waveforms[0]?.value;
        if (!rhs) continue;
        const src = this.buildExprCircuit(rhs, signalMap);
        this.bindTargetDriver(stmt.target, src, signalMap);
      } else if (stmt.kind === 'conditional_assign') {
        const muxOut = this.buildConditionalMux(stmt.branches, stmt.elseWaveforms, signalMap);
        if (muxOut) this.bindTargetDriver(stmt.target, muxOut, signalMap);
      } else if (stmt.kind === 'selected_assign') {
        const selOut = this.buildSelectedMux(stmt.selector, stmt.options, signalMap);
        if (selOut) this.bindTargetDriver(stmt.target, selOut, signalMap);
      } else if (stmt.kind === 'process') {
        this.extractFromProcess(stmt, signalMap);
      } else if (stmt.kind === 'component_inst') {
        const child = inst.children.find((c) => c.label.toLowerCase() === stmt.label.toLowerCase());
        this.buildComponentNode(stmt.label, stmt.targetName, stmt.portMap, signalMap, child);
      } else if (stmt.kind === 'for_generate') {
        const env: EvalEnv = {
          libCtx: this.design.topLibCtx,
          currentTimeFs: 0n,
          readSignal: () => undefined,
          readVarOrConst: (name) => this.design.topConstants.get(name.toLowerCase()),
          resolveType: (name) => resolveTypeByName(name, this.design.topTypes),
        };
        const r = evalDiscreteRange(stmt.range, env);
        const step = r.dir === 'downto' ? -1 : 1;
        let iter = 0;
        for (
          let idx = r.left;
          (r.dir === 'downto' ? idx >= r.right : idx <= r.right) && iter < 64;
          idx += step, iter++
        ) {
          this.extractFromConcurrent(stmt.stmts, signalMap, inst);
        }
      } else if (stmt.kind === 'if_generate') {
        const env: EvalEnv = {
          libCtx: this.design.topLibCtx,
          currentTimeFs: 0n,
          readSignal: () => undefined,
          readVarOrConst: (name) => this.design.topConstants.get(name.toLowerCase()),
          resolveType: (name) => resolveTypeByName(name, this.design.topTypes),
        };
        const condVal = evalExpr(stmt.cond, env);
        if (condVal.kind === 'boolean' && condVal.val) {
          this.extractFromConcurrent(stmt.stmts, signalMap, inst);
        }
      }
    }
  }

  private makeGateNode(
    kind: SchematicNodeKind,
    label: string,
    sources: SourceRef[],
    evalExprNode?: Expr,
    evalSignalMap?: Map<string, string>
  ): SourceRef {
    const gid = this.nextId(kind);
    const pins: SchematicPin[] = sources.map((_, i) => ({
      id: `in${i}`,
      label: '',
      side: 'left',
      index: i,
    }));
    this.nodes.set(gid, {
      id: gid,
      kind,
      label,
      evalExprNode,
      evalSignalMap,
      inputs: pins,
      outputs: [{ id: 'out', label: '', side: 'right', index: 0 }],
      layer: 0,
      x: 0,
      y: 0,
      width: kind === 'gate_not' ? 74 : 88,
      height: kind === 'gate_not' ? 46 : Math.max(52, pins.length * 22 + 12),
    });
    sources.forEach((src, i) => {
      this.addEdge(
        src.nodeId,
        src.pinId,
        gid,
        `in${i}`,
        src.label,
        this.exprSignalId(src),
        src.expr,
        src.signalMap
      );
    });
    return { nodeId: gid, pinId: 'out', expr: evalExprNode, signalMap: evalSignalMap, label };
  }

  private buildExprCircuit(expr: Expr, signalMap: Map<string, string>): SourceRef {
    if (expr.kind === 'paren' || expr.kind === 'qualified') {
      return this.buildExprCircuit(expr.expr, signalMap);
    }

    if (expr.kind === 'ident') {
      const sigId = signalMap.get(expr.name.toLowerCase());
      if (sigId) {
        const ref = this.ensureSignalSource(sigId, expr.name);
        return { ...ref, expr, signalMap, label: expr.name };
      }
      const cid = this.nextId('const');
      this.nodes.set(cid, {
        id: cid,
        kind: 'const',
        label: expr.name,
        evalExprNode: expr,
        evalSignalMap: signalMap,
        inputs: [],
        outputs: [{ id: 'out', label: '', side: 'right', index: 0 }],
        layer: 0,
        x: 0,
        y: 0,
        width: Math.max(58, expr.name.length * 8 + 20),
        height: 32,
      });
      return { nodeId: cid, pinId: 'out', expr, signalMap, label: expr.name };
    }

    if (expr.kind === 'char' || expr.kind === 'string' || expr.kind === 'int' || expr.kind === 'bit_string') {
      const text =
        expr.kind === 'char'
          ? `'${expr.value}'`
          : expr.kind === 'string'
          ? `"${expr.value}"`
          : expr.kind === 'int'
          ? expr.raw
          : `${expr.base}"${expr.bits}"`;
      const cid = this.nextId('const');
      this.nodes.set(cid, {
        id: cid,
        kind: 'const',
        label: text,
        evalExprNode: expr,
        evalSignalMap: signalMap,
        inputs: [],
        outputs: [{ id: 'out', label: '', side: 'right', index: 0 }],
        layer: 0,
        x: 0,
        y: 0,
        width: Math.max(52, Math.min(106, text.length * 9 + 20)),
        height: 32,
      });
      return { nodeId: cid, pinId: 'out', expr, signalMap, label: text };
    }

    if (expr.kind === 'unary' && expr.op === 'not') {
      const src = this.buildExprCircuit(expr.expr, signalMap);
      return this.makeGateNode('gate_not', 'NOT', [src], expr, signalMap);
    }

    if (expr.kind === 'binary') {
      const op = expr.op.toLowerCase();
      const gateMap: Record<string, SchematicNodeKind> = {
        and: 'gate_and',
        or: 'gate_or',
        nand: 'gate_nand',
        nor: 'gate_nor',
        xor: 'gate_xor',
        xnor: 'gate_xnor',
      };

      if (op in gateMap) {
        const leaves: Expr[] = [];
        // Only flatten associative gates (and/or/xor); chained xnor is NOT multi-input XNOR for odd arity!
        if (op === 'and' || op === 'or' || op === 'xor') {
          const collectAssoc = (e: Expr): void => {
            if (e.kind === 'binary' && e.op.toLowerCase() === op) {
              collectAssoc(e.left);
              collectAssoc(e.right);
            } else {
              leaves.push(e);
            }
          };
          collectAssoc(expr);
        } else {
          leaves.push(expr.left, expr.right);
        }
        const inputsSources = leaves.map((leaf) => this.buildExprCircuit(leaf, signalMap));
        return this.makeGateNode(gateMap[op], op.toUpperCase(), inputsSources, expr, signalMap);
      }

      if (op === '+' || op === '-' || op === '*' || op === '&') {
        const l = this.buildExprCircuit(expr.left, signalMap);
        const r = this.buildExprCircuit(expr.right, signalMap);
        const aid = this.nextId('alu');
        const label = op === '&' ? 'CONCAT' : op === '+' ? 'ADD +' : op === '-' ? 'SUB -' : 'MUL *';
        this.nodes.set(aid, {
          id: aid,
          kind: 'alu',
          label,
          evalExprNode: expr,
          evalSignalMap: signalMap,
          inputs: [
            { id: 'in0', label: 'A', side: 'left', index: 0 },
            { id: 'in1', label: 'B', side: 'left', index: 1 },
          ],
          outputs: [{ id: 'out', label: 'Y', side: 'right', index: 0 }],
          layer: 0,
          x: 0,
          y: 0,
          width: 100,
          height: 66,
        });
        this.addEdge(l.nodeId, l.pinId, aid, 'in0', l.label, this.exprSignalId(l), l.expr, l.signalMap);
        this.addEdge(r.nodeId, r.pinId, aid, 'in1', r.label, this.exprSignalId(r), r.expr, r.signalMap);
        return { nodeId: aid, pinId: 'out', expr, signalMap, label };
      }

      if (op === '=' || op === '/=' || op === '<' || op === '<=' || op === '>' || op === '>=') {
        const l = this.buildExprCircuit(expr.left, signalMap);
        const r = this.buildExprCircuit(expr.right, signalMap);
        const cid = this.nextId('cmp');
        this.nodes.set(cid, {
          id: cid,
          kind: 'cmp',
          label: `CMP (${op})`,
          evalExprNode: expr,
          evalSignalMap: signalMap,
          inputs: [
            { id: 'in0', label: 'A', side: 'left', index: 0 },
            { id: 'in1', label: 'B', side: 'left', index: 1 },
          ],
          outputs: [{ id: 'out', label: 'EQ', side: 'right', index: 0 }],
          layer: 0,
          x: 0,
          y: 0,
          width: 96,
          height: 62,
        });
        this.addEdge(l.nodeId, l.pinId, cid, 'in0', l.label, this.exprSignalId(l), l.expr, l.signalMap);
        this.addEdge(r.nodeId, r.pinId, cid, 'in1', r.label, this.exprSignalId(r), r.expr, r.signalMap);
        return { nodeId: cid, pinId: 'out', expr, signalMap, label: op };
      }
    }

    if (expr.kind === 'call_or_index' || expr.kind === 'slice') {
      const targetIdent = expr.target.kind === 'ident' ? expr.target.name : undefined;
      if (targetIdent) {
        const sigId = signalMap.get(targetIdent.toLowerCase());
        if (sigId) {
          const lbl =
            expr.kind === 'call_or_index'
              ? `${targetIdent}(${expr.args.map((a) => shortExprText(a.actual)).join(',')})`
              : `${targetIdent}(...)`;
          if (expr.kind === 'call_or_index' && expr.args.length === 1 && expr.args[0].actual.kind === 'int') {
            const bitDrv = this.bitDrivers.get(`${sigId}[${expr.args[0].actual.value}]`);
            if (bitDrv) {
              return { ...bitDrv, signalId: sigId, expr, signalMap, label: lbl };
            }
          }
          const ref = this.ensureSignalSource(sigId, targetIdent);
          return { ...ref, expr, signalMap, label: lbl };
        }
      }
      const args = expr.kind === 'call_or_index' ? expr.args.map((a) => a.actual) : [expr.target];
      if (args.length === 1) {
        const inner = this.buildExprCircuit(args[0], signalMap);
        return { ...inner, expr, signalMap };
      }
      const bid = this.nextId('fn');
      const fnName = targetIdent ?? 'OP';
      const inSrcs = args.map((a) => this.buildExprCircuit(a, signalMap));
      this.nodes.set(bid, {
        id: bid,
        kind: 'gate_buf',
        label: fnName,
        evalExprNode: expr,
        evalSignalMap: signalMap,
        inputs: inSrcs.map((_, i) => ({ id: `in${i}`, label: '', side: 'left', index: i })),
        outputs: [{ id: 'out', label: '', side: 'right', index: 0 }],
        layer: 0,
        x: 0,
        y: 0,
        width: 96,
        height: Math.max(48, inSrcs.length * 22 + 12),
      });
      inSrcs.forEach((s, i) =>
        this.addEdge(s.nodeId, s.pinId, bid, `in${i}`, s.label, this.exprSignalId(s), s.expr, s.signalMap)
      );
      return { nodeId: bid, pinId: 'out', expr, signalMap, label: fnName };
    }

    const bid = this.nextId('expr');
    const deps = collectReadSignalIds(expr, signalMap);
    const inSrcs = deps.map((id) => this.ensureSignalSource(id, id));
    this.nodes.set(bid, {
      id: bid,
      kind: 'gate_buf',
      label: shortExprText(expr),
      evalExprNode: expr,
      evalSignalMap: signalMap,
      inputs: inSrcs.map((s, i) => ({ id: `in${i}`, label: s.label, side: 'left', index: i })),
      outputs: [{ id: 'out', label: '', side: 'right', index: 0 }],
      layer: 0,
      x: 0,
      y: 0,
      width: 108,
      height: Math.max(46, inSrcs.length * 22 + 14),
    });
    inSrcs.forEach((s, i) => this.addEdge(s.nodeId, s.pinId, bid, `in${i}`, s.label, s.signalId));
    return { nodeId: bid, pinId: 'out', expr, signalMap, label: shortExprText(expr) };
  }

  private buildConditionalMux(
    branches: { waveforms: { value: Expr }[]; cond: Expr }[],
    elseWaveforms: { value: Expr }[] | undefined,
    signalMap: Map<string, string>
  ): SourceRef | null {
    if (branches.length === 0) return null;

    if (this.gateLevel && branches.length === 1 && elseWaveforms?.[0]) {
      const b = branches[0];
      const trueExpr = b.waveforms[0]?.value;
      const falseExpr = elseWaveforms[0].value;
      // Only decompose into 1-bit NOT + AND + AND + OR when comparing a 1-bit signal to '0' or '1'
      const condMatch = (() => {
        if (b.cond.kind !== 'binary' || (b.cond.op !== '=' && b.cond.op !== '/=')) return null;
        let selIdent: Extract<Expr, { kind: 'ident' }> | null = null;
        let bitChar: '0' | '1' | null = null;
        if (b.cond.left.kind === 'ident' && b.cond.right.kind === 'char' && (b.cond.right.value === '0' || b.cond.right.value === '1')) {
          selIdent = b.cond.left;
          bitChar = b.cond.right.value;
        } else if (b.cond.right.kind === 'ident' && b.cond.left.kind === 'char' && (b.cond.left.value === '0' || b.cond.left.value === '1')) {
          selIdent = b.cond.right;
          bitChar = b.cond.left.value;
        }
        if (!selIdent || !bitChar) return null;
        const sigId = signalMap.get(selIdent.name.toLowerCase());
        const sigInfo = sigId ? this.design.signals.get(sigId) : undefined;
        if (sigInfo && sigInfo.isVector) return null;
        const isZeroCond = b.cond.op === '=' ? bitChar === '0' : bitChar === '1';
        return { selSigExpr: selIdent, isZeroCond };
      })();

      if (trueExpr && falseExpr && condMatch) {
        const { selSigExpr, isZeroCond } = condMatch;
        const d0Expr = isZeroCond ? trueExpr : falseExpr;
        const d1Expr = isZeroCond ? falseExpr : trueExpr;

        const d0Src = this.buildExprCircuit(d0Expr, signalMap);
        const d1Src = this.buildExprCircuit(d1Expr, signalMap);
        const selSrc = this.buildExprCircuit(selSigExpr, signalMap);

        const notCondAst = makeNotExpr(selSigExpr);
        const and0Ast = makeBinExpr('and', d0Expr, notCondAst);
        const and1Ast = makeBinExpr('and', d1Expr, selSigExpr);
        const orAst = makeBinExpr('or', and0Ast, and1Ast);

        const notNode = this.makeGateNode('gate_not', 'NOT', [selSrc], notCondAst, signalMap);
        const and0Node = this.makeGateNode('gate_and', 'AND', [d0Src, notNode], and0Ast, signalMap);
        const and1Node = this.makeGateNode('gate_and', 'AND', [d1Src, selSrc], and1Ast, signalMap);
        return this.makeGateNode('gate_or', 'OR', [and0Node, and1Node], orAst, signalMap);
      }
    }

    let elseSrc: SourceRef = elseWaveforms?.[0]
      ? this.buildExprCircuit(elseWaveforms[0].value, signalMap)
      : { nodeId: this.makeConstNode("'0'"), pinId: 'out', label: "'0'" };

    for (let i = branches.length - 1; i >= 0; i--) {
      const b = branches[i];
      const trueSrc = b.waveforms[0]
        ? this.buildExprCircuit(b.waveforms[0].value, signalMap)
        : elseSrc;
      let selLabel = shortExprText(b.cond);
      let selSrc: SourceRef;
      let d0 = elseSrc;
      let d1 = trueSrc;

      if (
        b.cond.kind === 'binary' &&
        b.cond.op === '=' &&
        b.cond.left.kind === 'ident' &&
        b.cond.right.kind === 'char' &&
        (b.cond.right.value === '0' || b.cond.right.value === '1')
      ) {
        const sigId = signalMap.get(b.cond.left.name.toLowerCase());
        selSrc = sigId ? this.ensureSignalSource(sigId, b.cond.left.name) : this.buildExprCircuit(b.cond, signalMap);
        selLabel = b.cond.left.name;
        if (b.cond.right.value === '0') {
          d0 = trueSrc;
          d1 = elseSrc;
        }
      } else {
        selSrc = this.buildExprCircuit(b.cond, signalMap);
      }

      const mid = this.nextId('mux');
      this.nodes.set(mid, {
        id: mid,
        kind: 'mux',
        label: '2:1 MUX',
        sublabel: `sel: ${selLabel}`,
        inputs: [
          { id: 'd0', label: '0', side: 'left', index: 0 },
          { id: 'd1', label: '1', side: 'left', index: 1 },
          { id: 'sel', label: 'SEL', side: 'bottom', index: 2 },
        ],
        outputs: [{ id: 'y', label: 'Y', side: 'right', index: 0 }],
        layer: 0,
        x: 0,
        y: 0,
        width: 108,
        height: 82,
      });

      this.addEdge(d0.nodeId, d0.pinId, mid, 'd0', d0.label, this.exprSignalId(d0), d0.expr, d0.signalMap);
      this.addEdge(d1.nodeId, d1.pinId, mid, 'd1', d1.label, this.exprSignalId(d1), d1.expr, d1.signalMap);
      this.addEdge(selSrc.nodeId, selSrc.pinId, mid, 'sel', selLabel, this.exprSignalId(selSrc), selSrc.expr, selSrc.signalMap);
      elseSrc = { nodeId: mid, pinId: 'y', label: 'MUX' };
    }

    return elseSrc;
  }

  private buildSelectedMux(
    selector: Expr,
    options: { waveforms: { value: Expr }[]; choices: { kind: string; expr?: Expr }[] }[],
    signalMap: Map<string, string>
  ): SourceRef | null {
    // Gate-level 4:1 MUX decomposition matching actual choice bit patterns ("00","01","10","11", others)
    if (this.gateLevel && selector.kind === 'ident' && options.length === 4) {
      const selSigId = signalMap.get(selector.name.toLowerCase());
      const sigInfo = selSigId ? this.design.signals.get(selSigId) : undefined;
      if (sigInfo && sigInfo.isVector && sigInfo.width === 2) {
        const mapped = new Array<Expr | undefined>(4).fill(undefined);
        let othersExpr: Expr | undefined;
        let clean = true;
        for (const opt of options) {
          const dataExpr = opt.waveforms[0]?.value;
          if (!dataExpr) {
            clean = false;
            break;
          }
          for (const ch of opt.choices) {
            if (ch.kind === 'others') {
              othersExpr = dataExpr;
            } else if (ch.kind === 'expr' && ch.expr?.kind === 'string' && /^[01]{2}$/.test(ch.expr.value)) {
              const idx = parseInt(ch.expr.value, 2);
              mapped[idx] = dataExpr;
            } else {
              clean = false;
            }
          }
        }
        if (clean) {
          const resolvedExprs = mapped.map((e) => e ?? othersExpr);
          if (resolvedExprs.every((e): e is Expr => Boolean(e))) {
            const msb = sigInfo.left;
            const lsb = sigInfo.right;
            const s1Expr = makeIndexExpr(selector.name, msb);
            const s0Expr = makeIndexExpr(selector.name, lsb);
            const s1Src = this.buildExprCircuit(s1Expr, signalMap);
            const s0Src = this.buildExprCircuit(s0Expr, signalMap);
            const notS1Ast = makeNotExpr(s1Expr);
            const notS0Ast = makeNotExpr(s0Expr);
            const notS1 = this.makeGateNode('gate_not', 'NOT', [s1Src], notS1Ast, signalMap);
            const notS0 = this.makeGateNode('gate_not', 'NOT', [s0Src], notS0Ast, signalMap);

            const andNodes: SourceRef[] = [];
            const andAsts: Expr[] = [];
            const combos = [
              [false, false],
              [false, true],
              [true, false],
              [true, true],
            ];
            resolvedExprs.forEach((dataExpr, i) => {
              const dataSrc = this.buildExprCircuit(dataExpr, signalMap);
              const [b1, b0] = combos[i];
              const p1Src = b1 ? s1Src : notS1;
              const p0Src = b0 ? s0Src : notS0;
              const p1Ast = b1 ? s1Expr : notS1Ast;
              const p0Ast = b0 ? s0Expr : notS0Ast;
              const andAst = makeBinExpr('and', makeBinExpr('and', dataExpr, p1Ast), p0Ast);
              andAsts.push(andAst);
              andNodes.push(this.makeGateNode('gate_and', 'AND', [dataSrc, p1Src, p0Src], andAst, signalMap));
            });

            if (andNodes.length > 0) {
              let orAst = andAsts[0];
              for (let i = 1; i < andAsts.length; i++) orAst = makeBinExpr('or', orAst, andAsts[i]);
              return this.makeGateNode('gate_or', 'OR', andNodes, orAst, signalMap);
            }
          }
        }
      }
    }

    const selSrc = this.buildExprCircuit(selector, signalMap);
    const dataSrcs = options.map((o) =>
      o.waveforms[0]
        ? this.buildExprCircuit(o.waveforms[0].value, signalMap)
        : { nodeId: this.makeConstNode("'0'"), pinId: 'out', label: "'0'" }
    );
    const mid = this.nextId('mux');
    const pinLabels = options.map((o, i) => {
      const c = o.choices[0];
      if (!c) return String(i);
      if (c.kind === 'others') return 'oth';
      if (c.kind === 'expr' && c.expr) return shortExprText(c.expr).replace(/['"]/g, '');
      return String(i);
    });
    const inputs: SchematicPin[] = dataSrcs.map((_, i) => ({
      id: `d${i}`,
      label: pinLabels[i] ?? String(i),
      side: 'left' as const,
      index: i,
    }));
    inputs.push({ id: 'sel', label: 'SEL', side: 'bottom', index: inputs.length });

    this.nodes.set(mid, {
      id: mid,
      kind: 'mux',
      label: `${options.length}:1 MUX`,
      sublabel: `with ${shortExprText(selector)}`,
      inputs,
      outputs: [{ id: 'y', label: 'Y', side: 'right', index: 0 }],
      layer: 0,
      x: 0,
      y: 0,
      width: 116,
      height: Math.max(76, options.length * 22 + 24),
    });

    dataSrcs.forEach((src, i) => {
      this.addEdge(src.nodeId, src.pinId, mid, `d${i}`, src.label, this.exprSignalId(src), src.expr, src.signalMap);
    });
    this.addEdge(selSrc.nodeId, selSrc.pinId, mid, 'sel', selSrc.label, this.exprSignalId(selSrc), selSrc.expr, selSrc.signalMap);
    return { nodeId: mid, pinId: 'y', label: 'MUX' };
  }

  private extractFromProcess(
    proc: Extract<ConcurrentStmt, { kind: 'process' }>,
    signalMap: Map<string, string>
  ): void {
    // 1. Pure combinational signal assignments inside process -> extract directly as gate symbols!
    if (proc.stmts.every((s) => s.kind === 'signal_assign')) {
      for (const s of proc.stmts) {
        if (s.kind === 'signal_assign' && s.waveforms[0]) {
          const src = this.buildExprCircuit(s.waveforms[0].value, signalMap);
          this.bindTargetDriver(s.target, src, signalMap);
        }
      }
      return;
    }

    // 2. Simple 2-branch combinational `if cond then target <= a; else target <= b; end if;` -> MUX gates!
    if (
      this.gateLevel &&
      proc.stmts.length === 1 &&
      proc.stmts[0].kind === 'if' &&
      !exprHasClock(proc.stmts[0].branches[0].cond) &&
      proc.stmts[0].branches.length === 1 &&
      proc.stmts[0].elseStmts?.length === 1 &&
      proc.stmts[0].branches[0].stmts.length === 1 &&
      proc.stmts[0].branches[0].stmts[0].kind === 'signal_assign' &&
      proc.stmts[0].elseStmts[0].kind === 'signal_assign'
    ) {
      const thenAssign = proc.stmts[0].branches[0].stmts[0];
      const elseAssign = proc.stmts[0].elseStmts[0];
      if (
        thenAssign.target.kind === 'ident' &&
        elseAssign.target.kind === 'ident' &&
        thenAssign.target.name.toLowerCase() === elseAssign.target.name.toLowerCase()
      ) {
        const muxOut = this.buildConditionalMux(
          [{ waveforms: thenAssign.waveforms, cond: proc.stmts[0].branches[0].cond }],
          elseAssign.waveforms,
          signalMap
        );
        if (muxOut) {
          this.bindTargetDriver(thenAssign.target, muxOut, signalMap);
          return;
        }
      }
    }

    // 3. Combinational 2-to-4 Decoder pattern -> expand into NOT + AND gate symbols in gateLevel mode!
    if (this.gateLevel && this.tryExpandDecoderProcess(proc, signalMap)) {
      return;
    }

    const readIds = new Set<string>();
    const writeIds = new Set<string>();
    let isClocked = false;
    let isCaseOrDecoder = false;
    let hasMuxIf = false;

    const scan = (stmts: SequentialStmt[]): void => {
      for (const s of stmts) {
        if (s.kind === 'signal_assign') {
          if (s.target.kind === 'ident') {
            const id = signalMap.get(s.target.name.toLowerCase());
            if (id) writeIds.add(id);
          } else if ((s.target.kind === 'call_or_index' || s.target.kind === 'slice') && s.target.target.kind === 'ident') {
            const id = signalMap.get(s.target.target.name.toLowerCase());
            if (id) writeIds.add(id);
          }
          for (const wf of s.waveforms) {
            for (const r of collectReadSignalIds(wf.value, signalMap)) readIds.add(r);
          }
        } else if (s.kind === 'variable_assign') {
          for (const r of collectReadSignalIds(s.value, signalMap)) readIds.add(r);
        } else if (s.kind === 'if') {
          hasMuxIf = true;
          for (const b of s.branches) {
            if (exprHasClock(b.cond)) isClocked = true;
            for (const r of collectReadSignalIds(b.cond, signalMap)) readIds.add(r);
            scan(b.stmts);
          }
          if (s.elseStmts) scan(s.elseStmts);
        } else if (s.kind === 'case') {
          isCaseOrDecoder = true;
          for (const r of collectReadSignalIds(s.expr, signalMap)) readIds.add(r);
          for (const w of s.whens) scan(w.stmts);
        } else if (s.kind === 'while_loop') {
          for (const r of collectReadSignalIds(s.cond, signalMap)) readIds.add(r);
          scan(s.stmts);
        } else if (s.kind === 'for_loop' || s.kind === 'loop') {
          scan(s.stmts);
        }
      }
    };
    scan(proc.stmts);

    // Preserve self-read feedback signals even in unclocked processes
    const inputsList = [...readIds];
    const outputsList = [...writeIds];
    if (outputsList.length === 0) return;

    const pid = this.nextId(isClocked ? 'dff' : isCaseOrDecoder ? 'dec' : 'proc');
    const kind: SchematicNodeKind = isClocked
      ? 'dff'
      : isCaseOrDecoder
      ? 'decoder'
      : hasMuxIf
      ? 'mux'
      : 'decoder';
    const label = proc.label
      ? proc.label.toUpperCase()
      : isClocked
      ? 'REG / D-FF'
      : isCaseOrDecoder
      ? 'CASE / DECODER'
      : 'COMB LOGIC';

    const inPins = inputsList.map((id, i) => ({
      id: `in_${id}`,
      label: shortSigName(id),
      side: 'left' as const,
      index: i,
    }));
    const outPins = outputsList.map((id, i) => ({
      id: `out_${id}`,
      label: shortSigName(id),
      side: 'right' as const,
      index: i,
    }));

    this.nodes.set(pid, {
      id: pid,
      kind,
      label,
      sublabel: isClocked ? 'Sequential Process' : 'Combinational Process',
      inputs: inPins,
      outputs: outPins,
      layer: 0,
      x: 0,
      y: 0,
      width: 138,
      height: Math.max(66, Math.max(inPins.length, outPins.length) * 24 + 32),
    });

    for (const inId of inputsList) {
      const src = this.ensureSignalSource(inId, shortSigName(inId));
      this.addEdge(src.nodeId, src.pinId, pid, `in_${inId}`, shortSigName(inId), inId);
    }

    for (const outId of outputsList) {
      this.registerSignalDriver(outId, pid, `out_${outId}`);
    }
  }

  private tryExpandDecoderProcess(
    proc: Extract<ConcurrentStmt, { kind: 'process' }>,
    signalMap: Map<string, string>
  ): boolean {
    let caseStmt: Extract<SequentialStmt, { kind: 'case' }> | undefined;
    let enExpr: Expr | undefined;
    let enActiveLow = false;

    if (proc.stmts.length === 1 && proc.stmts[0].kind === 'case') {
      caseStmt = proc.stmts[0];
    } else if (
      proc.stmts.length === 1 &&
      proc.stmts[0].kind === 'if' &&
      proc.stmts[0].branches.length === 1
    ) {
      const cond = proc.stmts[0].branches[0].cond;
      // Never mis-decompose a clocked process into a combinational decoder!
      if (exprHasClock(cond)) return false;
      if (proc.stmts[0].elseStmts?.length === 1 && proc.stmts[0].elseStmts[0].kind === 'case') {
        const thenStmts = proc.stmts[0].branches[0].stmts;
        const disabledOk =
          thenStmts.length === 1 &&
          thenStmts[0].kind === 'signal_assign' &&
          thenStmts[0].waveforms[0]?.value.kind === 'string' &&
          thenStmts[0].waveforms[0].value.value === '0000';
        if (!disabledOk) return false;
        if (cond.kind === 'binary' && cond.op === '=' && cond.left.kind === 'ident' && cond.right.kind === 'char') {
          enExpr = cond.left;
          enActiveLow = cond.right.value === '1';
        }
        caseStmt = proc.stmts[0].elseStmts[0];
      } else if (proc.stmts[0].branches[0].stmts.length === 1 && proc.stmts[0].branches[0].stmts[0].kind === 'case') {
        const elseStmts = proc.stmts[0].elseStmts;
        if (elseStmts && !(elseStmts.length === 1 && elseStmts[0].kind === 'signal_assign' && elseStmts[0].waveforms[0]?.value.kind === 'string' && elseStmts[0].waveforms[0].value.value === '0000')) {
          return false;
        }
        if (cond.kind === 'binary' && cond.op === '=' && cond.left.kind === 'ident' && cond.right.kind === 'char') {
          enExpr = cond.left;
          enActiveLow = cond.right.value === '0';
        }
        caseStmt = proc.stmts[0].branches[0].stmts[0];
      }
    }

    if (!caseStmt || caseStmt.expr.kind !== 'ident') return false;
    const selSigId = signalMap.get(caseStmt.expr.name.toLowerCase());
    const selInfo = selSigId ? this.design.signals.get(selSigId) : undefined;
    if (!selInfo || !selInfo.isVector || selInfo.width !== 2) return false;

    // Verify single 4-bit output target driven strictly with 1-hot strings ("0001","0010","0100","1000")
    let outName: string | undefined;
    const oneHotSeen = new Set<string>();
    for (const w of caseStmt.whens) {
      if (w.stmts.length !== 1 || w.stmts[0].kind !== 'signal_assign' || w.stmts[0].target.kind !== 'ident') {
        return false;
      }
      const assign = w.stmts[0];
      const tgtName = assign.target.kind === 'ident' ? assign.target.name : '';
      if (!outName) outName = tgtName;
      else if (outName.toLowerCase() !== tgtName.toLowerCase()) return false;
      const wfVal = assign.waveforms[0]?.value;
      if (wfVal?.kind === 'string' && ['0001', '0010', '0100', '1000'].includes(wfVal.value)) {
        oneHotSeen.add(wfVal.value);
      }
    }
    if (!outName || oneHotSeen.size < 4) return false;
    const outSigId = signalMap.get(outName.toLowerCase());
    const outInfo = outSigId ? this.design.signals.get(outSigId) : undefined;
    if (!outSigId || !outInfo || !outInfo.isVector || outInfo.width !== 4) return false;

    const a1Expr = makeIndexExpr(caseStmt.expr.name, selInfo.left);
    const a0Expr = makeIndexExpr(caseStmt.expr.name, selInfo.right);
    const a1Src = this.buildExprCircuit(a1Expr, signalMap);
    const a0Src = this.buildExprCircuit(a0Expr, signalMap);
    const notA1Ast = makeNotExpr(a1Expr);
    const notA0Ast = makeNotExpr(a0Expr);
    const notA1 = this.makeGateNode('gate_not', 'NOT', [a1Src], notA1Ast, signalMap);
    const notA0 = this.makeGateNode('gate_not', 'NOT', [a0Src], notA0Ast, signalMap);
    let enSrc = enExpr ? this.buildExprCircuit(enExpr, signalMap) : undefined;
    let enAst = enExpr;
    if (enSrc && enExpr && enActiveLow) {
      enAst = makeNotExpr(enExpr);
      enSrc = this.makeGateNode('gate_not', 'NOT', [enSrc], enAst, signalMap);
    }

    const combos = [
      [false, false],
      [false, true],
      [true, false],
      [true, true],
    ];
    combos.forEach(([b1, b0]) => {
      const p1Src = b1 ? a1Src : notA1;
      const p0Src = b0 ? a0Src : notA0;
      const p1Ast = b1 ? a1Expr : notA1Ast;
      const p0Ast = b0 ? a0Expr : notA0Ast;
      const srcs = enSrc ? [enSrc, p1Src, p0Src] : [p1Src, p0Src];
      const gateAst = enAst
        ? makeBinExpr('and', makeBinExpr('and', enAst, p1Ast), p0Ast)
        : makeBinExpr('and', p1Ast, p0Ast);
      const andOut = this.makeGateNode('gate_and', 'AND', srcs, gateAst, signalMap);
      this.registerSignalDriver(outSigId, andOut.nodeId, andOut.pinId, gateAst, signalMap);
    });

    return true;
  }

  private buildComponentNode(
    label: string,
    entityName: string,
    portMap: { formal?: Expr; actual: Expr }[],
    parentSignalMap: Map<string, string>,
    childInst?: ElaboratedInstance
  ): void {
    const cid = this.nextId(`inst_${label}`);
    const inPins: SchematicPin[] = [];
    const outPins: SchematicPin[] = [];
    const inEdges: { pinId: string; actual: Expr }[] = [];
    const outTargets: { pinId: string; actual: Expr }[] = [];

    if (childInst) {
      const childInputs = childInst.ports.filter((p) => p.mode === 'in');
      const childOutputs = childInst.ports.filter((p) => p.mode !== 'in');
      childInputs.forEach((p, idx) =>
        inPins.push({ id: `in_${p.name}`, label: p.name, side: 'left', index: idx })
      );
      childOutputs.forEach((p, idx) =>
        outPins.push({ id: `out_${p.name}`, label: p.name, side: 'right', index: idx })
      );

      portMap.forEach((pm, idx) => {
        const formalName =
          pm.formal?.kind === 'ident'
            ? pm.formal.name.toLowerCase()
            : childInst.ports[idx]?.name.toLowerCase();
        const portObj = childInst.ports.find((p) => p.name.toLowerCase() === formalName);
        if (!portObj || pm.actual.kind === 'open') return;
        if (portObj.mode === 'in') {
          inEdges.push({ pinId: `in_${portObj.name}`, actual: pm.actual });
        } else {
          outTargets.push({ pinId: `out_${portObj.name}`, actual: pm.actual });
        }
      });
    } else {
      portMap.forEach((pm, idx) => {
        const fname = pm.formal?.kind === 'ident' ? pm.formal.name : `p${idx}`;
        inPins.push({ id: `p${idx}`, label: fname, side: 'left', index: idx });
        inEdges.push({ pinId: `p${idx}`, actual: pm.actual });
      });
    }

    this.nodes.set(cid, {
      id: cid,
      kind: 'component',
      label,
      sublabel: entityName.split('.').pop(),
      inputs: inPins,
      outputs: outPins,
      layer: 0,
      x: 0,
      y: 0,
      width: 152,
      height: Math.max(72, Math.max(inPins.length, outPins.length) * 24 + 34),
    });

    for (const ie of inEdges) {
      const src = this.buildExprCircuit(ie.actual, parentSignalMap);
      this.addEdge(src.nodeId, src.pinId, cid, ie.pinId, src.label, this.exprSignalId(src), src.expr, src.signalMap);
    }

    for (const ot of outTargets) {
      this.bindTargetDriver(ot.actual, { nodeId: cid, pinId: ot.pinId }, parentSignalMap);
    }
  }

  private bindTargetDriver(
    target: Expr,
    src: { nodeId: string; pinId: string; expr?: Expr; signalMap?: Map<string, string> },
    signalMap: Map<string, string>
  ): void {
    if (target.kind === 'aggregate') {
      for (const el of target.elements) {
        this.bindTargetDriver(el.value, src, signalMap);
      }
      return;
    }
    const baseName =
      target.kind === 'ident'
        ? target.name
        : (target.kind === 'call_or_index' || target.kind === 'slice') && target.target.kind === 'ident'
        ? target.target.name
        : undefined;
    if (!baseName) return;
    const sigId = signalMap.get(baseName.toLowerCase());
    if (!sigId) return;

    if (target.kind === 'call_or_index' && target.args.length === 1 && target.args[0].actual.kind === 'int') {
      this.bitDrivers.set(`${sigId}[${target.args[0].actual.value}]`, src);
      if (!this.outputPortNodes.has(sigId) && !this.internalSignalNodes.has(sigId)) {
        return;
      }
    }

    this.registerSignalDriver(sigId, src.nodeId, src.pinId, src.expr, src.signalMap);
  }

  private registerSignalDriver(
    sigId: string,
    nodeId: string,
    pinId: string,
    expr?: Expr,
    signalMap?: Map<string, string>
  ): void {
    const existing = this.signalDrivers.get(sigId);
    if (!existing) {
      this.signalDrivers.set(sigId, { nodeId, pinId, expr, signalMap });
      const hubNid = this.internalSignalNodes.get(sigId);
      if (hubNid) {
        this.addEdge(nodeId, pinId, hubNid, 'in0', shortSigName(sigId), sigId, expr, signalMap);
      }
      return;
    }

    let hubNid = this.internalSignalNodes.get(sigId);
    if (!hubNid) {
      hubNid = `sig_${sigId}`;
      this.internalSignalNodes.set(sigId, hubNid);
      this.nodes.set(hubNid, {
        id: hubNid,
        kind: 'signal_node',
        label: shortSigName(sigId),
        signalId: sigId,
        inputs: [{ id: 'in0', label: '', side: 'left', index: 0 }],
        outputs: [{ id: 'out', label: '', side: 'right', index: 0 }],
        layer: 0,
        x: 0,
        y: 0,
        width: 84,
        height: 44,
      });
      this.addEdge(existing.nodeId, existing.pinId, hubNid, 'in0', shortSigName(sigId), sigId, existing.expr, existing.signalMap);
      this.signalDrivers.set(sigId, { nodeId: hubNid, pinId: 'out' });
    }
    const hub = this.nodes.get(hubNid)!;
    const nextPinIdx = hub.inputs.length;
    const newPinId = `in${nextPinIdx}`;
    hub.inputs.push({ id: newPinId, label: '', side: 'left', index: nextPinIdx });
    hub.height = Math.max(44, hub.inputs.length * 18 + 16);
    this.addEdge(nodeId, pinId, hubNid, newPinId, shortSigName(sigId), sigId, expr, signalMap);
  }

  private ensureSignalSource(
    sigId: string,
    label: string
  ): { nodeId: string; pinId: string; signalId: string; label: string } {
    const drv = this.signalDrivers.get(sigId);
    if (drv) {
      return { nodeId: drv.nodeId, pinId: drv.pinId, signalId: sigId, label };
    }
    let hubNid = this.internalSignalNodes.get(sigId);
    if (!hubNid) {
      hubNid = `sig_${sigId}`;
      this.internalSignalNodes.set(sigId, hubNid);
      this.nodes.set(hubNid, {
        id: hubNid,
        kind: 'signal_node',
        label: shortSigName(sigId),
        signalId: sigId,
        inputs: [{ id: 'in0', label: '', side: 'left', index: 0 }],
        outputs: [{ id: 'out', label: '', side: 'right', index: 0 }],
        layer: 0,
        x: 0,
        y: 0,
        width: 84,
        height: 36,
      });
    }
    return { nodeId: hubNid, pinId: 'out', signalId: sigId, label };
  }

  private makeConstNode(label: string): string {
    const cid = this.nextId('const');
    this.nodes.set(cid, {
      id: cid,
      kind: 'const',
      label,
      inputs: [],
      outputs: [{ id: 'out', label: '', side: 'right', index: 0 }],
      layer: 0,
      x: 0,
      y: 0,
      width: 54,
      height: 32,
    });
    return cid;
  }

  private exprSignalId(src: { nodeId: string; signalId?: string; expr?: Expr; signalMap?: Map<string, string> }): string | undefined {
    if (src.signalId) return src.signalId;
    if (src.expr?.kind === 'ident' && src.signalMap) {
      return src.signalMap.get(src.expr.name.toLowerCase());
    }
    const n = this.nodes.get(src.nodeId);
    return n?.signalId;
  }

  private addEdge(
    fromNode: string,
    fromPin: string,
    toNode: string,
    toPin: string,
    label: string,
    signalId?: string,
    evalExprNode?: Expr,
    evalSignalMap?: Map<string, string>
  ): void {
    const sigInfo = signalId ? this.design.signals.get(signalId) : undefined;
    // Mark single-bit indexed expressions like a(0) or gate outputs as 1-bit width
    const isBitSlice =
      evalExprNode?.kind === 'call_or_index' &&
      evalExprNode.args.length === 1 &&
      evalExprNode.args[0].actual.kind === 'int';
    const isGateSource = this.nodes.get(fromNode)?.kind.startsWith('gate_');
    const widthBits = isBitSlice ? 1 : isGateSource && !sigInfo ? 1 : sigInfo?.width;
    this.edges.push({
      id: this.nextId('edge'),
      fromNode,
      fromPin,
      toNode,
      toPin,
      label,
      signalId,
      evalExprNode,
      evalSignalMap,
      widthBits,
    });
  }

  private computeLayeredLayout(): void {
    const adj = new Map<string, string[]>();
    const revAdj = new Map<string, string[]>();
    for (const id of this.nodes.keys()) {
      adj.set(id, []);
      revAdj.set(id, []);
    }
    for (const e of this.edges) {
      adj.get(e.fromNode)?.push(e.toNode);
      revAdj.get(e.toNode)?.push(e.fromNode);
    }

    const visited = new Set<string>();
    const visiting = new Set<string>();
    const backEdges = new Set<SchematicEdge>();
    const edgeByPair = new Map<string, SchematicEdge[]>();
    for (const e of this.edges) {
      const k = `${e.fromNode}->${e.toNode}`;
      const list = edgeByPair.get(k) ?? [];
      list.push(e);
      edgeByPair.set(k, list);
    }

    const dfs = (u: string): void => {
      visiting.add(u);
      for (const v of adj.get(u) ?? []) {
        if (visiting.has(v)) {
          for (const be of edgeByPair.get(`${u}->${v}`) ?? []) {
            backEdges.add(be);
          }
        } else if (!visited.has(v)) {
          dfs(v);
        }
      }
      visiting.delete(u);
      visited.add(u);
    };

    for (const n of this.nodes.values()) {
      if (!visited.has(n.id)) dfs(n.id);
    }

    const acyclicEdges = this.edges.filter((e) => !backEdges.has(e));

    const layer = new Map<string, number>();
    for (const n of this.nodes.values()) {
      layer.set(n.id, n.kind === 'input_port' || n.kind === 'const' ? 0 : 1);
    }

    const nodeCount = this.nodes.size;
    for (let iter = 0; iter < nodeCount + 2; iter++) {
      let changed = false;
      for (const e of acyclicEdges) {
        const uL = layer.get(e.fromNode) ?? 0;
        const vL = layer.get(e.toNode) ?? 0;
        if (vL <= uL) {
          layer.set(e.toNode, uL + 1);
          changed = true;
        }
      }
      if (!changed) break;
    }

    const maxLayer = Math.max(1, ...[...layer.values()]);
    for (const n of this.nodes.values()) {
      if (n.kind === 'output_port') {
        n.layer = maxLayer;
      } else {
        n.layer = layer.get(n.id) ?? 0;
      }
    }

    const byLayer = new Map<number, SchematicNode[]>();
    for (const n of this.nodes.values()) {
      const list = byLayer.get(n.layer) ?? [];
      list.push(n);
      byLayer.set(n.layer, list);
    }

    // Build acyclic reverse adjacency so feedback loops don't scramble barycenter ordering
    const acyclicRevAdj = new Map<string, string[]>();
    for (const id of this.nodes.keys()) acyclicRevAdj.set(id, []);
    for (const e of acyclicEdges) {
      acyclicRevAdj.get(e.toNode)?.push(e.fromNode);
    }

    const rowGap = 28;
    const startX = 36;
    const startY = 36;

    // Dynamic per-layer X coordinates giving generous wire-channel gaps even next to wide components
    const layerX = new Map<number, number>();
    let curX = startX;
    for (let l = 0; l <= maxLayer; l++) {
      layerX.set(l, curX);
      const list = byLayer.get(l) ?? [];
      const maxW = list.reduce((m, n) => Math.max(m, n.width), 88);
      const gap = maxW >= 140 ? 96 : 86;
      curX += maxW + gap;
    }

    // Helper: approximate pin Y on a node given its current node.y
    const approxPinY = (node: SchematicNode, pinId: string, side: 'left' | 'right'): number => {
      const pins = (side === 'left' ? node.inputs : node.outputs).filter((p) => p.side === side);
      const idx = Math.max(0, pins.findIndex((p) => p.id === pinId));
      const count = Math.max(1, pins.length);
      return node.y + (node.height / (count + 1)) * (idx + 1);
    };

    // 1. Order intermediate gate layers (1 .. maxLayer) via acyclic barycenter
    const orderIndex = new Map<string, number>();
    const layer0 = byLayer.get(0) ?? [];
    layer0.forEach((n, idx) => orderIndex.set(n.id, idx));

    for (let l = 1; l <= maxLayer; l++) {
      const list = byLayer.get(l) ?? [];
      list.sort((a, b) => {
        const pa = acyclicRevAdj.get(a.id) ?? [];
        const pb = acyclicRevAdj.get(b.id) ?? [];
        const avgA =
          pa.length > 0
            ? pa.reduce((s, id) => s + (orderIndex.get(id) ?? 0), 0) / pa.length
            : 999;
        const avgB =
          pb.length > 0
            ? pb.reduce((s, id) => s + (orderIndex.get(id) ?? 0), 0) / pb.length
            : 999;
        return avgA - avgB;
      });
      list.forEach((n, idx) => orderIndex.set(n.id, idx));
    }

    // 2. Initial X and balanced Y placement for all columns
    let maxColH = 0;
    const colHeights = new Map<number, number>();
    for (let l = 0; l <= maxLayer; l++) {
      const list = byLayer.get(l) ?? [];
      const totalH = list.reduce((acc, n) => acc + n.height, 0) + Math.max(0, list.length - 1) * rowGap;
      colHeights.set(l, totalH);
      if (totalH > maxColH) maxColH = totalH;
    }

    for (let l = 0; l <= maxLayer; l++) {
      const list = byLayer.get(l) ?? [];
      const colH = colHeights.get(l) ?? 0;
      let curY = startY + Math.max(0, (maxColH - colH) / 2);
      const x = layerX.get(l) ?? startX;
      for (const n of list) {
        n.x = x;
        n.y = Math.round(curY);
        curY += n.height + rowGap;
      }
    }

    // 3. Alternating backward (target-aligned) and forward (source-aligned) refinement
    for (let pass = 0; pass < 2; pass++) {
      for (let l = maxLayer - 1; l >= 1; l--) {
        const list = byLayer.get(l) ?? [];
        const desired = new Map<string, number>();
        for (const n of list) {
          const targets: number[] = [];
          for (const e of acyclicEdges) {
            if (e.fromNode === n.id) {
              const tn = this.nodes.get(e.toNode);
              if (tn) targets.push(approxPinY(tn, e.toPin, 'left'));
            }
          }
          if (targets.length > 0) {
            const avg = targets.reduce((a, b) => a + b, 0) / targets.length;
            desired.set(n.id, avg - n.height / 2);
          } else {
            desired.set(n.id, n.y);
          }
        }
        list.sort((a, b) => (desired.get(a.id) ?? a.y) - (desired.get(b.id) ?? b.y));
        let minY = startY;
        for (const n of list) {
          n.y = Math.round(Math.max(minY, desired.get(n.id) ?? n.y));
          minY = n.y + n.height + rowGap;
        }
      }
      for (let l = 1; l < maxLayer; l++) {
        const list = byLayer.get(l) ?? [];
        const desired = new Map<string, number>();
        for (const n of list) {
          const sources: number[] = [];
          for (const e of acyclicEdges) {
            if (e.toNode === n.id) {
              const fn = this.nodes.get(e.fromNode);
              if (fn) sources.push(approxPinY(fn, e.fromPin, 'right'));
            }
          }
          if (sources.length > 0) {
            const avg = sources.reduce((a, b) => a + b, 0) / sources.length;
            desired.set(n.id, avg - n.height / 2);
          } else {
            desired.set(n.id, n.y);
          }
        }
        list.sort((a, b) => (desired.get(a.id) ?? a.y) - (desired.get(b.id) ?? b.y));
        let minY = startY;
        for (const n of list) {
          n.y = Math.round(Math.max(minY, desired.get(n.id) ?? n.y));
          minY = n.y + n.height + rowGap;
        }
      }
    }

    // 4. Align input_port / const (layer 0) directly to the pins they drive (eliminates unnecessary ups & downs)
    if (layer0.length > 0) {
      const desiredIn = new Map<string, number>();
      for (const n of layer0) {
        const ys: number[] = [];
        for (const e of acyclicEdges) {
          if (e.fromNode === n.id) {
            const tn = this.nodes.get(e.toNode);
            if (tn) ys.push(approxPinY(tn, e.toPin, 'left'));
          }
        }
        if (ys.length > 0) {
          const avg = ys.reduce((a, b) => a + b, 0) / ys.length;
          desiredIn.set(n.id, avg - n.height / 2);
        } else {
          desiredIn.set(n.id, n.y);
        }
      }
      layer0.sort((a, b) => (desiredIn.get(a.id) ?? a.y) - (desiredIn.get(b.id) ?? b.y));
      let minY = startY;
      for (const n of layer0) {
        n.y = Math.round(Math.max(minY, desiredIn.get(n.id) ?? n.y));
        minY = n.y + n.height + 18;
      }
    }

    // 5. Align output_port (maxLayer) directly to the source pins driving them (straight horizontal outputs!)
    const outLayer = byLayer.get(maxLayer) ?? [];
    if (outLayer.length > 0) {
      const desiredOut = new Map<string, number>();
      for (const n of outLayer) {
        const ys: number[] = [];
        for (const e of acyclicEdges) {
          if (e.toNode === n.id) {
            const fn = this.nodes.get(e.fromNode);
            if (fn) ys.push(approxPinY(fn, e.fromPin, 'right'));
          }
        }
        if (ys.length > 0) {
          const avg = ys.reduce((a, b) => a + b, 0) / ys.length;
          desiredOut.set(n.id, avg - n.height / 2);
        } else {
          desiredOut.set(n.id, n.y);
        }
      }
      outLayer.sort((a, b) => (desiredOut.get(a.id) ?? a.y) - (desiredOut.get(b.id) ?? b.y));
      let minY = startY;
      for (const n of outLayer) {
        n.y = Math.round(Math.max(minY, desiredOut.get(n.id) ?? n.y));
        minY = n.y + n.height + 18;
      }
    }
  }
}

export function evaluateSchematicProbe(
  sim: VhdlSimulator,
  signalId?: string,
  expr?: Expr,
  signalMap?: Map<string, string>
): string {
  if (expr && signalMap && expr.kind !== 'ident') {
    const env: EvalEnv = {
      libCtx: sim.design.topLibCtx,
      currentTimeFs: sim.getCurrentTimeFs(),
      readSignal: (name: string) => {
        const id = signalMap.get(name.toLowerCase());
        if (!id) return undefined;
        const val = sim.getSignalValue(id);
        const last = sim.getLastSignalValue(id) ?? val;
        const info = sim.design.signals.get(id);
        if (!val || !last || !info) return undefined;
        return {
          value: val,
          lastValue: last,
          changedThisDelta: sim.wasSignalChanged(id),
          type: info.type,
        };
      },
      readVarOrConst: (name: string) => sim.design.topConstants.get(name.toLowerCase()),
      resolveType: (name: string) => resolveTypeByName(name, sim.design.topTypes),
    };
    return formatValue(evalExpr(expr, env));
  }
  if (expr && expr.kind === 'ident') {
    const constVal = sim.design.topConstants.get(expr.name.toLowerCase());
    if (constVal) return formatValue(constVal);
  }
  if (signalId) {
    const val = sim.getSignalValue(signalId);
    if (val) return formatValue(val);
  }
  return 'U';
}

function collectReadSignalIds(expr: Expr, signalMap: Map<string, string>): string[] {
  const out = new Set<string>();
  const walk = (e: Expr): void => {
    if (e.kind === 'ident') {
      const id = signalMap.get(e.name.toLowerCase());
      if (id) out.add(id);
    } else if (e.kind === 'unary' || e.kind === 'paren' || e.kind === 'qualified') {
      walk(e.expr);
    } else if (e.kind === 'binary') {
      walk(e.left);
      walk(e.right);
    } else if (e.kind === 'call_or_index') {
      walk(e.target);
      for (const a of e.args) walk(a.actual);
    } else if (e.kind === 'slice') {
      walk(e.target);
    }
  };
  walk(expr);
  return [...out];
}

function exprHasClock(e: Expr): boolean {
  if (e.kind === 'call_or_index' && e.target.kind === 'ident') {
    const n = e.target.name.toLowerCase();
    if (n === 'rising_edge' || n === 'falling_edge') return true;
  }
  if (e.kind === 'attribute' && e.attr === 'event') return true;
  if (e.kind === 'binary') return exprHasClock(e.left) || exprHasClock(e.right);
  if (e.kind === 'unary' || e.kind === 'paren') return exprHasClock(e.expr);
  return false;
}

function shortSigName(id: string): string {
  return id.includes('.') ? id.split('.').pop()! : id;
}

function shortExprText(e: Expr): string {
  if (e.kind === 'ident') return e.name;
  if (e.kind === 'char') return `'${e.value}'`;
  if (e.kind === 'string') return `"${e.value}"`;
  if (e.kind === 'bit_string') return `${e.width ?? ''}${e.base}"${e.bits}"`;
  if (e.kind === 'int') return e.raw;
  if (e.kind === 'real') return e.raw;
  if (e.kind === 'paren') return `(${shortExprText(e.expr)})`;
  if (e.kind === 'unary') return `${e.op} ${shortExprText(e.expr)}`;
  if (e.kind === 'binary') return `${shortExprText(e.left)} ${e.op} ${shortExprText(e.right)}`;
  if (e.kind === 'selected') return `${shortExprText(e.target)}.${e.member}`;
  if (e.kind === 'attribute') return `${shortExprText(e.target)}'${e.attr}`;
  if (e.kind === 'qualified') return `${e.typeName}'(${shortExprText(e.expr)})`;
  if (e.kind === 'slice') return `${shortExprText(e.target)}(...)`;
  if (e.kind === 'aggregate') return `(${e.elements.length === 1 && e.elements[0].choices?.[0]?.kind === 'others' ? `others => ${shortExprText(e.elements[0].value)}` : '...'})`;
  if (e.kind === 'call_or_index' && e.target.kind === 'ident') {
    return `${e.target.name}(${e.args.map((a) => shortExprText(a.actual)).join(',')})`;
  }
  return 'expr';
}
