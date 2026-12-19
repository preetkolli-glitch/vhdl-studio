import { Choice, DiscreteRange, Expr } from './ast';
import {
  bigIntToBits,
  bitsToBigInt,
  bitsToInteger,
  cloneValue,
  computeRangeLength,
  defaultValueForType,
  formatTimeFs,
  formatValue,
  hasPackage,
  integerToBits,
  isStdLogicChar,
  LibraryContext,
  makeVectorType,
  MAX_VECTOR_WIDTH,
  parseTimeToFs,
  stdAnd,
  stdMatchScalar,
  stdNand,
  stdNor,
  stdNot,
  stdOr,
  stdXnor,
  stdXor,
  toUX01,
  toX01,
  toX01Z,
  TYPE_BOOLEAN,
  TYPE_CHARACTER,
  TYPE_INTEGER,
  TYPE_REAL,
  TYPE_SEVERITY_LEVEL,
  TYPE_STD_LOGIC,
  TYPE_TIME,
  valuesEqual,
  vectorToBits,
} from './libraries';
import { SourceSpan, StdLogic, VhdlType, VhdlValue } from './types';

export interface SignalRuntimeAccess {
  value: VhdlValue;
  lastValue: VhdlValue;
  changedThisDelta: boolean;
  activeThisDelta?: boolean;
  type: VhdlType;
}

export interface EvalEnv {
  libCtx: LibraryContext;
  currentTimeFs: bigint;
  readSignal: (name: string) => SignalRuntimeAccess | undefined;
  readVarOrConst: (name: string) => VhdlValue | undefined;
  resolveType: (name: string) => VhdlType | undefined;
  callUserFunction?: (name: string, args: VhdlValue[], span: SourceSpan) => VhdlValue | undefined;
  onRuntimeError?: (msg: string, span: SourceSpan) => void;
}

export function indexToPosition(
  idx: number,
  left: number,
  dir: 'to' | 'downto',
  right: number
): number | null {
  if (dir === 'downto') {
    if (idx > left || idx < right) return null;
    return left - idx;
  }
  if (idx < left || idx > right) return null;
  return idx - left;
}

export function evalDiscreteRange(
  range: DiscreteRange,
  env: EvalEnv
): { left: number; dir: 'to' | 'downto'; right: number } {
  if (range.kind === 'attr') {
    const targetName = range.target.kind === 'ident' ? range.target.name.toLowerCase() : undefined;
    const vc = targetName ? env.readVarOrConst(targetName) : undefined;
    const sig = !vc && targetName ? env.readSignal(targetName) : undefined;
    const v = vc ?? sig?.value;
    if (v && v.kind === 'array') {
      if (range.reverse) {
        return {
          left: v.right,
          dir: v.dir === 'downto' ? 'to' : 'downto',
          right: v.left,
        };
      }
      return { left: v.left, dir: v.dir, right: v.right };
    }
    return { left: 0, dir: 'downto', right: -1 };
  }

  const lVal = evalExpr(range.left, env, TYPE_INTEGER);
  const rVal = evalExpr(range.right, env, TYPE_INTEGER);
  const left = lVal.kind === 'integer' ? lVal.val : 0;
  const right = rVal.kind === 'integer' ? rVal.val : 0;
  return { left, dir: range.dir, right };
}

function makeLogicArray(
  bits: StdLogic[],
  typeHint?: VhdlType
): VhdlValue {
  const vk =
    typeHint?.kind === 'vector' && typeHint.vectorKind && typeHint.vectorKind !== 'string' && typeHint.vectorKind !== 'array'
      ? typeHint.vectorKind
      : 'std_logic_vector';
  let left = bits.length > 0 ? bits.length - 1 : 0;
  let right = bits.length > 0 ? 0 : -1;
  let dir: 'to' | 'downto' = 'downto';
  if (
    bits.length > 0 &&
    typeHint?.kind === 'vector' &&
    typeHint.left !== undefined &&
    typeHint.right !== undefined &&
    typeHint.dir &&
    computeRangeLength(typeHint.left, typeHint.dir, typeHint.right) === bits.length
  ) {
    left = typeHint.left;
    right = typeHint.right;
    dir = typeHint.dir;
  }
  const elemType = vk === 'bit_vector' ? ({ kind: 'scalar', name: 'bit', scalarKind: 'bit' } as VhdlType) : TYPE_STD_LOGIC;
  const t = makeVectorType(vk, left, dir, right);
  return {
    kind: 'array',
    type: t,
    left,
    right,
    dir,
    elements: bits.map((b) =>
      elemType.scalarKind === 'bit'
        ? { kind: 'bit', type: elemType, val: b === '1' ? '1' : '0' }
        : { kind: 'logic', type: TYPE_STD_LOGIC, val: b }
    ),
  };
}

function makeStringValue(text: string): VhdlValue {
  const len = text.length;
  const t = makeVectorType('string', 1, 'to', len);
  return {
    kind: 'array',
    type: t,
    left: 1,
    right: len,
    dir: 'to',
    elements: [...text].map((ch) => ({ kind: 'char', type: TYPE_CHARACTER, val: ch })),
  };
}

function parseBitStringToBits(
  base: 'B' | 'O' | 'X' | 'D',
  digits: string,
  targetWidth?: number,
  signed?: boolean
): StdLogic[] {
  let rawBits: StdLogic[] = [];
  if (base === 'B') {
    for (const c of digits.toUpperCase()) {
      rawBits.push(isStdLogicChar(c) ? c : 'X');
    }
  } else if (base === 'O') {
    for (const c of digits.toUpperCase()) {
      if (c >= '0' && c <= '7') {
        const bin = parseInt(c, 8).toString(2).padStart(3, '0');
        for (const b of bin) rawBits.push(b as StdLogic);
      } else if (isStdLogicChar(c)) {
        rawBits.push(c, c, c);
      } else {
        rawBits.push('X', 'X', 'X');
      }
    }
  } else if (base === 'X') {
    for (const c of digits.toUpperCase()) {
      if ((c >= '0' && c <= '9') || (c >= 'A' && c <= 'F')) {
        const bin = parseInt(c, 16).toString(2).padStart(4, '0');
        for (const b of bin) rawBits.push(b as StdLogic);
      } else if (c === 'U' || c === 'X' || c === 'Z' || c === 'W' || c === 'L' || c === 'H' || c === '-') {
        rawBits.push(c, c, c, c);
      } else {
        rawBits.push('X', 'X', 'X', 'X');
      }
    }
  } else if (base === 'D') {
    try {
      const n = BigInt(digits);
      if (n >= 0n) {
        for (const b of n.toString(2)) rawBits.push(b as StdLogic);
      } else {
        rawBits = ['X'];
      }
    } catch {
      rawBits = ['X'];
    }
  }

  if (targetWidth !== undefined && targetWidth > 0) {
    if (rawBits.length < targetWidth) {
      const fillBit: StdLogic = signed && rawBits.length > 0 ? rawBits[0] : '0';
      const pad: StdLogic[] = new Array(targetWidth - rawBits.length).fill(fillBit);
      return [...pad, ...rawBits];
    }
    if (rawBits.length > targetWidth) {
      return rawBits.slice(rawBits.length - targetWidth);
    }
  }
  return rawBits;
}

export function coerceToTargetType(val: VhdlValue, targetType?: VhdlType): VhdlValue {
  if (!targetType) return val;
  if (targetType.kind === 'vector' && val.kind === 'array') {
    const vk = targetType.vectorKind ?? 'std_logic_vector';
    if (vk !== 'string' && targetType.left !== undefined && targetType.right !== undefined && targetType.dir) {
      const len = computeRangeLength(targetType.left, targetType.dir, targetType.right);
      if (val.elements.length === len) {
        return {
          kind: 'array',
          type: targetType,
          left: targetType.left,
          right: targetType.right,
          dir: targetType.dir,
          elements: val.elements.map((e) => {
            if (targetType.elementType?.scalarKind === 'bit' && e.kind === 'logic') {
              return { kind: 'bit', type: targetType.elementType, val: e.val === '1' ? '1' : '0' };
            }
            if (
              (targetType.elementType?.scalarKind === 'std_logic' || targetType.elementType?.scalarKind === 'std_ulogic') &&
              e.kind === 'bit'
            ) {
              return { kind: 'logic', type: targetType.elementType, val: e.val };
            }
            return e;
          }),
        };
      }
    }
  }
  if (targetType.kind === 'scalar' && targetType.scalarKind === 'bit' && val.kind === 'logic') {
    return { kind: 'bit', type: targetType, val: val.val === '1' ? '1' : '0' };
  }
  if (
    targetType.kind === 'scalar' &&
    (targetType.scalarKind === 'std_logic' || targetType.scalarKind === 'std_ulogic') &&
    val.kind === 'bit'
  ) {
    return { kind: 'logic', type: targetType, val: val.val };
  }
  return val;
}

export function evalExpr(
  expr: Expr,
  env: EvalEnv,
  expectedType?: VhdlType
): VhdlValue {
  switch (expr.kind) {
    case 'int':
      return { kind: 'integer', type: TYPE_INTEGER, val: expr.value };

    case 'real':
      return { kind: 'real', type: TYPE_REAL, val: expr.value };

    case 'time':
      return { kind: 'time', type: TYPE_TIME, fs: parseTimeToFs(expr.value, expr.unit) };

    case 'char': {
      if (expectedType?.scalarKind === 'bit') {
        return { kind: 'bit', type: expectedType, val: expr.value === '1' ? '1' : '0' };
      }
      if (expectedType?.scalarKind === 'character') {
        return { kind: 'char', type: TYPE_CHARACTER, val: expr.value };
      }
      if (isStdLogicChar(expr.value)) {
        return { kind: 'logic', type: TYPE_STD_LOGIC, val: expr.value };
      }
      return { kind: 'char', type: TYPE_CHARACTER, val: expr.value };
    }

    case 'string': {
      if (expectedType?.kind === 'vector' && expectedType.vectorKind === 'string') {
        return makeStringValue(expr.value);
      }
      if (
        expectedType?.kind === 'vector' &&
        expectedType.vectorKind &&
        expectedType.vectorKind !== 'string'
      ) {
        const bits: StdLogic[] = [];
        for (const ch of expr.value) {
          bits.push(isStdLogicChar(ch) ? ch : 'X');
        }
        return makeLogicArray(bits, expectedType);
      }
      // Infer bit vector if all characters are std_logic chars and no string hint
      if (
        expr.value.length > 0 &&
        [...expr.value].every((ch) => isStdLogicChar(ch)) &&
        expectedType?.vectorKind !== 'string'
      ) {
        return makeLogicArray([...expr.value] as StdLogic[], expectedType);
      }
      return makeStringValue(expr.value);
    }

    case 'bit_string': {
      const targetLen =
        expr.width ??
        (expectedType?.kind === 'vector' &&
        expectedType.left !== undefined &&
        expectedType.right !== undefined &&
        expectedType.dir
          ? computeRangeLength(expectedType.left, expectedType.dir, expectedType.right)
          : undefined);
      const bits = parseBitStringToBits(expr.base, expr.bits, targetLen, expr.signed);
      return makeLogicArray(bits, expectedType);
    }

    case 'ident': {
      const lower = expr.name.toLowerCase();
      if (lower === 'true') return { kind: 'boolean', type: TYPE_BOOLEAN, val: true };
      if (lower === 'false') return { kind: 'boolean', type: TYPE_BOOLEAN, val: false };
      if (lower === 'now') return { kind: 'time', type: TYPE_TIME, fs: env.currentTimeFs };
      if (lower === 'note' || lower === 'warning' || lower === 'error' || lower === 'failure') {
        const idx = ['note', 'warning', 'error', 'failure'].indexOf(lower);
        return { kind: 'enum', type: TYPE_SEVERITY_LEVEL, val: lower, index: idx };
      }

      // Check expected enum type literal first
      if (expectedType?.scalarKind === 'enum' && expectedType.enumLiterals) {
        const idx = expectedType.enumLiterals.findIndex((l) => l.toLowerCase() === lower);
        if (idx >= 0) {
          return { kind: 'enum', type: expectedType, val: expectedType.enumLiterals[idx], index: idx };
        }
      }

      // Innermost lexical scope (variables, constants, loop indices, function params) beats signals
      const vc = env.readVarOrConst(lower);
      if (vc) return cloneValue(vc);

      const sig = env.readSignal(lower);
      if (sig) return cloneValue(sig.value);

      return { kind: 'integer', type: TYPE_INTEGER, val: 0 };
    }

    case 'paren':
      return evalExpr(expr.expr, env, expectedType);

    case 'qualified': {
      const qLower = expr.typeName.toLowerCase();
      const qType =
        qLower === 'string'
          ? makeVectorType('string', 1, 'to', 0)
          : env.resolveType(qLower) ?? expectedType;
      const inner = evalExpr(expr.expr, env, qType);
      return coerceToTargetType(inner, qType);
    }

    case 'aggregate':
      return evalAggregate(expr.elements, env, expectedType);

    case 'selected': {
      // Handle pkg.item e.g. std_logic_1164.rising_edge or work.pkg.const
      const memberLower = expr.member.toLowerCase();
      const val = env.readVarOrConst(memberLower);
      if (val) return cloneValue(val);
      return { kind: 'integer', type: TYPE_INTEGER, val: 0 };
    }

    case 'attribute':
      return evalAttribute(expr.target, expr.attr, expr.arg, env);

    case 'slice': {
      const base = evalExpr(expr.target, env);
      if (base.kind !== 'array') return base;
      const { left, dir, right } = evalDiscreteRange(expr.range, env);
      const isNull = dir === 'downto' ? left < right : left > right;
      if (isNull) {
        return {
          kind: 'array',
          type: { ...base.type, left: 0, right: -1, dir: 'downto' },
          left: 0,
          right: -1,
          dir: 'downto',
          elements: [],
        };
      }
      if (dir !== base.dir) {
        env.onRuntimeError?.(
          `Slice direction '${dir}' does not match array direction '${base.dir}'.`,
          expr.span
        );
        return {
          kind: 'array',
          type: { ...base.type, left: 0, right: -1, dir: 'downto' },
          left: 0,
          right: -1,
          dir: 'downto',
          elements: [],
        };
      }
      const startPos = indexToPosition(left, base.left, base.dir, base.right);
      const endPos = indexToPosition(right, base.left, base.dir, base.right);
      if (startPos === null || endPos === null || startPos > endPos) {
        env.onRuntimeError?.(
          `Slice (${left} ${dir} ${right}) out of bounds (${base.left} ${base.dir} ${base.right}).`,
          expr.span
        );
        return {
          kind: 'array',
          type: { ...base.type, left: 0, right: -1, dir: 'downto' },
          left: 0,
          right: -1,
          dir: 'downto',
          elements: [],
        };
      }
      const elems = base.elements.slice(startPos, endPos + 1).map(cloneValue);
      return {
        kind: 'array',
        type: {
          ...base.type,
          left,
          right,
          dir,
        },
        left,
        right,
        dir,
        elements: elems,
      };
    }

    case 'call_or_index':
      return evalCallOrIndex(expr.target, expr.args, env, expectedType, expr.span);

    case 'unary':
      return evalUnary(expr.op, expr.expr, env, expectedType);

    case 'binary':
      return evalBinary(expr.op, expr.left, expr.right, env, expectedType, expr.span);

    case 'open':
      return { kind: 'logic', type: TYPE_STD_LOGIC, val: 'Z' };
  }
}

function evalAggregate(
  elements: { choices?: Choice[]; value: Expr; span: SourceSpan }[],
  env: EvalEnv,
  expectedType?: VhdlType
): VhdlValue {
  // Determine target array shape
  let left = expectedType?.left ?? elements.length - 1;
  let right = expectedType?.right ?? 0;
  let dir: 'to' | 'downto' = expectedType?.dir ?? 'downto';
  let elemType = expectedType?.elementType ?? TYPE_STD_LOGIC;

  const hasChoices = elements.some((e) => e.choices && e.choices.length > 0);
  if (!hasChoices) {
    // Positional aggregate: ('1', '0', '1') or (a, b, c)
    const vals = elements.map((e) => evalExpr(e.value, env, elemType));
    // Flatten if element type is scalar and expected is vector of scalars? In VHDL, positional aggregate elements match elementType.
    const len = vals.length;
    const targetLeft = expectedType?.left ?? len - 1;
    const targetRight = expectedType?.right ?? 0;
    const targetDir = expectedType?.dir ?? 'downto';
    const expectedLen = expectedType?.kind === 'vector' ? computeRangeLength(targetLeft, targetDir, targetRight) : len;
    const outType = expectedType?.kind === 'vector' && expectedLen === len
      ? expectedType
      : makeVectorType('std_logic_vector', len - 1, 'downto', 0);
    return {
      kind: 'array',
      type: outType,
      left: outType.left ?? len - 1,
      right: outType.right ?? 0,
      dir: outType.dir ?? 'downto',
      elements: vals,
    };
  }

  // Named / others aggregate
  const len =
    expectedType?.kind === 'vector'
      ? computeRangeLength(left, dir, right)
      : inferAggregateLength(elements, env);

  if (expectedType?.kind !== 'vector') {
    left = len - 1;
    right = 0;
    dir = 'downto';
  }

  const arr: (VhdlValue | null)[] = new Array(len).fill(null);
  let othersExpr: Expr | undefined;
  let posCursor = 0;

  for (const el of elements) {
    if (!el.choices || el.choices.length === 0) {
      if (posCursor < len) {
        arr[posCursor] = evalExpr(el.value, env, elemType);
        posCursor++;
      }
      continue;
    }
    for (const ch of el.choices) {
      if (ch.kind === 'others') {
        othersExpr = el.value;
      } else if (ch.kind === 'expr') {
        const idxVal = evalExpr(ch.expr, env, TYPE_INTEGER);
        const val = evalExpr(el.value, env, elemType);
        if (idxVal.kind === 'integer') {
          const pos = indexToPosition(idxVal.val, left, dir, right);
          if (pos !== null && pos >= 0 && pos < len) {
            arr[pos] = val;
          }
        }
      } else if (ch.kind === 'range') {
        const r = evalDiscreteRange(ch.range, env);
        const val = evalExpr(el.value, env, elemType);
        const step = r.dir === 'downto' ? -1 : 1;
        let guard = 0;
        for (
          let idx = r.left;
          (r.dir === 'downto' ? idx >= r.right : idx <= r.right) && guard < MAX_VECTOR_WIDTH;
          idx += step, guard++
        ) {
          const pos = indexToPosition(idx, left, dir, right);
          if (pos !== null && pos >= 0 && pos < len) {
            arr[pos] = cloneValue(val);
          }
        }
      }
    }
  }

  const othersVal = othersExpr ? evalExpr(othersExpr, env, elemType) : defaultValueForType(elemType);
  const finalElements = arr.map((item) => item ?? cloneValue(othersVal));
  const finalType =
    expectedType?.kind === 'vector'
      ? expectedType
      : makeVectorType('std_logic_vector', left, dir, right);

  return {
    kind: 'array',
    type: finalType,
    left,
    right,
    dir,
    elements: finalElements,
  };
}

function inferAggregateLength(
  elements: { choices?: Choice[]; value: Expr }[],
  env: EvalEnv
): number {
  let maxIdx = 0;
  for (const el of elements) {
    for (const ch of el.choices ?? []) {
      if (ch.kind === 'expr') {
        const v = evalExpr(ch.expr, env, TYPE_INTEGER);
        if (v.kind === 'integer' && v.val > maxIdx) maxIdx = v.val;
      } else if (ch.kind === 'range') {
        const r = evalDiscreteRange(ch.range, env);
        maxIdx = Math.max(maxIdx, r.left, r.right);
      }
    }
  }
  return maxIdx + 1;
}

function evalAttribute(
  target: Expr,
  attr: string,
  arg: Expr | undefined,
  env: EvalEnv
): VhdlValue {
  const sig = getSignalArg(target, env);
  const targetName = target.kind === 'ident' ? target.name.toLowerCase() : undefined;

  if (attr === 'event') {
    return { kind: 'boolean', type: TYPE_BOOLEAN, val: sig?.changedThisDelta ?? false };
  }
  if (attr === 'active') {
    return { kind: 'boolean', type: TYPE_BOOLEAN, val: sig?.activeThisDelta ?? sig?.changedThisDelta ?? false };
  }
  if (attr === 'last_value') {
    return sig ? cloneValue(sig.lastValue) : { kind: 'logic', type: TYPE_STD_LOGIC, val: 'U' };
  }
  if (attr === 'image' && arg) {
    const v = evalExpr(arg, env);
    return makeStringValue(formatValue(v));
  }
  const tFallback = targetName ? env.resolveType(targetName) : undefined;
  if (tFallback && tFallback.kind === 'scalar' && arg) {
    const v = evalExpr(arg, env, tFallback);
    if (attr === 'pos') {
      if (v.kind === 'enum') return { kind: 'integer', type: TYPE_INTEGER, val: v.index };
      if (v.kind === 'integer') return v;
      if (v.kind === 'boolean') return { kind: 'integer', type: TYPE_INTEGER, val: v.val ? 1 : 0 };
      if (v.kind === 'char') return { kind: 'integer', type: TYPE_INTEGER, val: v.val.charCodeAt(0) };
    }
    if (attr === 'val' && v.kind === 'integer') {
      if (tFallback.enumLiterals && v.val >= 0 && v.val < tFallback.enumLiterals.length) {
        return { kind: 'enum', type: tFallback, val: tFallback.enumLiterals[v.val], index: v.val };
      }
      if (tFallback.scalarKind === 'boolean') {
        return { kind: 'boolean', type: TYPE_BOOLEAN, val: v.val !== 0 };
      }
      if (tFallback.scalarKind === 'integer') {
        return { kind: 'integer', type: tFallback, val: v.val };
      }
    }
    if ((attr === 'succ' || attr === 'pred') && v.kind === 'integer') {
      return { kind: 'integer', type: tFallback, val: attr === 'succ' ? v.val + 1 : v.val - 1 };
    }
    if ((attr === 'succ' || attr === 'pred') && v.kind === 'enum' && tFallback.enumLiterals) {
      const nextIdx = attr === 'succ' ? v.index + 1 : v.index - 1;
      if (nextIdx >= 0 && nextIdx < tFallback.enumLiterals.length) {
        return { kind: 'enum', type: tFallback, val: tFallback.enumLiterals[nextIdx], index: nextIdx };
      }
    }
  }

  const val = sig?.value ?? evalExpr(target, env);
  const arrLeft = val.kind === 'array' ? val.left : tFallback?.left;
  const arrRight = val.kind === 'array' ? val.right : tFallback?.right;
  const arrDir = val.kind === 'array' ? val.dir : tFallback?.dir;
  const arrLen =
    val.kind === 'array'
      ? val.elements.length
      : arrLeft !== undefined && arrRight !== undefined && arrDir
      ? computeRangeLength(arrLeft, arrDir, arrRight)
      : undefined;

  if (arrLen !== undefined && arrLeft !== undefined && arrRight !== undefined && arrDir) {
    if (attr === 'length') return { kind: 'integer', type: TYPE_INTEGER, val: arrLen };
    if (attr === 'left') return { kind: 'integer', type: TYPE_INTEGER, val: arrLeft };
    if (attr === 'right') return { kind: 'integer', type: TYPE_INTEGER, val: arrRight };
    if (attr === 'high') {
      return { kind: 'integer', type: TYPE_INTEGER, val: Math.max(arrLeft, arrRight) };
    }
    if (attr === 'low') {
      return { kind: 'integer', type: TYPE_INTEGER, val: Math.min(arrLeft, arrRight) };
    }
    if (attr === 'ascending') {
      return { kind: 'boolean', type: TYPE_BOOLEAN, val: arrDir === 'to' };
    }
  }

  if (tFallback && tFallback.kind === 'scalar') {
    if (tFallback.rangeLow !== undefined && tFallback.rangeHigh !== undefined) {
      if (attr === 'left' || attr === 'low') return { kind: 'integer', type: TYPE_INTEGER, val: tFallback.rangeLow };
      if (attr === 'right' || attr === 'high') return { kind: 'integer', type: TYPE_INTEGER, val: tFallback.rangeHigh };
      if (attr === 'ascending') return { kind: 'boolean', type: TYPE_BOOLEAN, val: true };
    }
  }

  return { kind: 'integer', type: TYPE_INTEGER, val: 0 };
}

function evalCallOrIndex(
  target: Expr,
  args: { formal?: Expr; actual: Expr }[],
  env: EvalEnv,
  expectedType: VhdlType | undefined,
  span: SourceSpan
): VhdlValue {
  const rawName =
    target.kind === 'ident'
      ? target.name
      : target.kind === 'selected'
      ? target.member
      : '';
  const name = rawName.toLowerCase();

  // 1. Check innermost variable/constant scope first, then signal array indexing
  const vc = env.readVarOrConst(name);
  const sig = !vc ? env.readSignal(name) : undefined;
  const container = vc ?? sig?.value;

  if (container && container.kind === 'array' && args.length === 1 && !args[0].formal) {
    const idxVal = evalExpr(args[0].actual, env, TYPE_INTEGER);
    if (idxVal.kind === 'integer') {
      const pos = indexToPosition(idxVal.val, container.left, container.dir, container.right);
      if (pos !== null && pos >= 0 && pos < container.elements.length) {
        return cloneValue(container.elements[pos]);
      }
      env.onRuntimeError?.(
        `Index ${idxVal.val} out of bounds for '${rawName}' (${container.left} ${container.dir} ${container.right}).`,
        span
      );
      return defaultValueForType(container.type.elementType ?? TYPE_STD_LOGIC);
    }
  }

  // Evaluate call arguments
  const argVals = args.map((a) => evalExpr(a.actual, env));

  // 2. Built-in IEEE & STD functions
  switch (name) {
    case 'rising_edge': {
      const s = getSignalArg(args[0]?.actual, env);
      if (!s || !s.changedThisDelta) return { kind: 'boolean', type: TYPE_BOOLEAN, val: false };
      const cur = s.value.kind === 'logic' || s.value.kind === 'bit' ? toX01(s.value.val) : 'X';
      const prev = s.lastValue.kind === 'logic' || s.lastValue.kind === 'bit' ? toX01(s.lastValue.val) : 'X';
      return { kind: 'boolean', type: TYPE_BOOLEAN, val: cur === '1' && prev === '0' };
    }

    case 'falling_edge': {
      const s = getSignalArg(args[0]?.actual, env);
      if (!s || !s.changedThisDelta) return { kind: 'boolean', type: TYPE_BOOLEAN, val: false };
      const cur = s.value.kind === 'logic' || s.value.kind === 'bit' ? toX01(s.value.val) : 'X';
      const prev = s.lastValue.kind === 'logic' || s.lastValue.kind === 'bit' ? toX01(s.lastValue.val) : 'X';
      return { kind: 'boolean', type: TYPE_BOOLEAN, val: cur === '0' && prev === '1' };
    }

    case 'std_logic_vector':
    case 'std_ulogic_vector':
    case 'bit_vector':
    case 'unsigned':
    case 'signed': {
      const bits = argVals[0] ? vectorToBits(argVals[0]) : null;
      if (bits) {
        const t = makeVectorType(name, bits.length > 0 ? bits.length - 1 : 0, 'downto', bits.length > 0 ? 0 : -1);
        return coerceToTargetType(makeLogicArray(bits, t), t);
      }
      return argVals[0] ?? makeLogicArray([], expectedType);
    }

    case 'to_integer':
    case 'conv_integer': {
      const v = argVals[0];
      if (!v) return { kind: 'integer', type: TYPE_INTEGER, val: 0 };
      if (v.kind === 'integer') return v;
      if (v.kind === 'logic' || v.kind === 'bit') {
        return { kind: 'integer', type: TYPE_INTEGER, val: v.val === '1' || v.val === 'H' ? 1 : 0 };
      }
      const bits = vectorToBits(v);
      if (bits) {
        const isSigned =
          v.type.vectorKind === 'signed' ||
          (name === 'conv_integer' &&
            v.type.vectorKind === 'std_logic_vector' &&
            hasPackage(env.libCtx, 'ieee.std_logic_signed'));
        const n = bitsToInteger(bits, isSigned);
        if (n === null) {
          env.onRuntimeError?.(
            `Metavalue ('U'/'X'/'Z') detected in ${name}(...) — treating as 0.`,
            span
          );
          return { kind: 'integer', type: TYPE_INTEGER, val: 0 };
        }
        return { kind: 'integer', type: TYPE_INTEGER, val: n };
      }
      return { kind: 'integer', type: TYPE_INTEGER, val: 0 };
    }

    case 'to_unsigned':
    case 'conv_unsigned': {
      const num = argVals[0]?.kind === 'integer' ? argVals[0].val : 0;
      const width = argVals[1]?.kind === 'integer' ? argVals[1].val : 8;
      const bits = integerToBits(num, width, false);
      const t = makeVectorType('unsigned', Math.max(0, width - 1), 'downto', 0);
      return makeLogicArray(bits, t);
    }

    case 'to_signed':
    case 'conv_signed': {
      const num = argVals[0]?.kind === 'integer' ? argVals[0].val : 0;
      const width = argVals[1]?.kind === 'integer' ? argVals[1].val : 8;
      const bits = integerToBits(num, width, true);
      const t = makeVectorType('signed', Math.max(0, width - 1), 'downto', 0);
      return makeLogicArray(bits, t);
    }

    case 'conv_std_logic_vector': {
      const v0 = argVals[0];
      const width = argVals[1]?.kind === 'integer' ? argVals[1].val : 8;
      let num = 0;
      let isSigned = false;
      if (v0?.kind === 'integer') {
        num = v0.val;
        isSigned = num < 0;
      } else if (v0) {
        const b = vectorToBits(v0);
        if (b) {
          isSigned = v0.type.vectorKind === 'signed';
          num = bitsToInteger(b, isSigned) ?? 0;
        }
      }
      const bits = integerToBits(num, width, isSigned);
      return makeLogicArray(bits, makeVectorType('std_logic_vector', Math.max(0, width - 1), 'downto', 0));
    }

    case 'resize': {
      const v = argVals[0];
      const rawSize = argVals[1]?.kind === 'integer' ? argVals[1].val : 0;
      const newSize = Number.isFinite(rawSize) ? Math.max(0, Math.min(4096, Math.trunc(rawSize))) : 0;
      if (!v) return makeLogicArray([]);
      const bits = vectorToBits(v) ?? [];
      const isSigned = v.type.vectorKind === 'signed';
      const padBit: StdLogic = isSigned && bits.length > 0 ? bits[0] : '0';
      let out: StdLogic[];
      if (newSize <= 0) {
        out = [];
      } else if (bits.length > newSize) {
        // IEEE numeric_std: signed resize ALWAYS preserves the MSB sign bit on truncation!
        if (isSigned && bits.length > 0) {
          out = newSize === 1 ? [bits[0]] : [bits[0], ...bits.slice(bits.length - (newSize - 1))];
        } else {
          out = bits.slice(bits.length - newSize);
        }
      } else if (bits.length === newSize) {
        out = [...bits];
      } else {
        out = [...new Array(newSize - bits.length).fill(padBit), ...bits];
      }
      const vk = v.type.vectorKind === 'signed' ? 'signed' : v.type.vectorKind === 'unsigned' ? 'unsigned' : 'std_logic_vector';
      return makeLogicArray(out, makeVectorType(vk, newSize > 0 ? newSize - 1 : 0, 'downto', newSize > 0 ? 0 : -1));
    }

    case 'shift_left':
    case 'shift_right':
    case 'rotate_left':
    case 'rotate_right': {
      const v = argVals[0];
      const count = argVals[1]?.kind === 'integer' ? Math.max(0, argVals[1].val) : 0;
      const bits = v ? vectorToBits(v) ?? [] : [];
      if (bits.length === 0) return v ?? makeLogicArray([]);
      const n = bits.length;
      const c = count % n;
      let out: StdLogic[];
      if (name === 'shift_left') {
        out = count >= n ? new Array(n).fill('0') : [...bits.slice(count), ...new Array(count).fill('0')];
      } else if (name === 'shift_right') {
        const fill: StdLogic = v?.type.vectorKind === 'signed' ? bits[0] : '0';
        out = count >= n ? new Array(n).fill(fill) : [...new Array(count).fill(fill), ...bits.slice(0, n - count)];
      } else if (name === 'rotate_left') {
        out = [...bits.slice(c), ...bits.slice(0, c)];
      } else {
        out = [...bits.slice(n - c), ...bits.slice(0, n - c)];
      }
      return makeLogicArray(out, v?.type);
    }

    case 'std_match': {
      const a = argVals[0];
      const b = argVals[1];
      if (!a || !b) return { kind: 'boolean', type: TYPE_BOOLEAN, val: false };
      const ba = vectorToBits(a);
      const bb = vectorToBits(b);
      if (!ba || !bb || ba.length !== bb.length) {
        return { kind: 'boolean', type: TYPE_BOOLEAN, val: false };
      }
      const match = ba.every((bitA, i) => stdMatchScalar(bitA, bb[i]));
      return { kind: 'boolean', type: TYPE_BOOLEAN, val: match };
    }

    case 'to_x01':
    case 'to_ux01':
    case 'to_x01z':
    case 'to_bit':
    case 'to_stdulogic': {
      const v = argVals[0];
      if (!v) return { kind: 'logic', type: TYPE_STD_LOGIC, val: 'X' };
      const fn =
        name === 'to_ux01'
          ? toUX01
          : name === 'to_x01z'
          ? toX01Z
          : toX01;
      if (v.kind === 'logic' || v.kind === 'bit') {
        const mapped = fn(v.val);
        if (name === 'to_bit') {
          return { kind: 'bit', type: { kind: 'scalar', name: 'bit', scalarKind: 'bit' }, val: mapped === '1' ? '1' : '0' };
        }
        return { kind: 'logic', type: TYPE_STD_LOGIC, val: mapped };
      }
      const bits = vectorToBits(v);
      if (bits) {
        const outType =
          v.type.vectorKind === 'bit_vector'
            ? makeVectorType('std_logic_vector', bits.length > 0 ? bits.length - 1 : 0, 'downto', bits.length > 0 ? 0 : -1)
            : v.type;
        return makeLogicArray(bits.map(fn), outType);
      }
      return v;
    }

    case 'to_bitvector':
    case 'to_stdlogicvector':
    case 'to_stdulogicvector': {
      const v = argVals[0];
      const bits = v ? vectorToBits(v) ?? [] : [];
      const vk =
        name === 'to_bitvector'
          ? 'bit_vector'
          : name === 'to_stdulogicvector'
          ? 'std_ulogic_vector'
          : 'std_logic_vector';
      return makeLogicArray(bits, makeVectorType(vk, bits.length > 0 ? bits.length - 1 : 0, 'downto', bits.length > 0 ? 0 : -1));
    }

    case 'is_x': {
      const v = argVals[0];
      const bits = v ? vectorToBits(v) : null;
      const hasX = bits ? bits.some((b) => b === 'U' || b === 'X' || b === 'Z' || b === 'W' || b === '-') : false;
      return { kind: 'boolean', type: TYPE_BOOLEAN, val: hasX };
    }

    case 'and_reduce':
    case 'or_reduce':
    case 'xor_reduce':
    case 'nand_reduce':
    case 'nor_reduce':
    case 'xnor_reduce': {
      const bits = argVals[0] ? vectorToBits(argVals[0]) ?? [] : [];
      if (bits.length === 0) {
        const emptyVal: StdLogic =
          name === 'and_reduce' || name === 'nor_reduce' || name === 'xnor_reduce' ? '1' : '0';
        return { kind: 'logic', type: TYPE_STD_LOGIC, val: emptyVal };
      }
      let acc = bits[0];
      for (let i = 1; i < bits.length; i++) {
        if (name.startsWith('and') || name.startsWith('nand')) acc = stdAnd(acc, bits[i]);
        else if (name.startsWith('or') || name.startsWith('nor')) acc = stdOr(acc, bits[i]);
        else acc = stdXor(acc, bits[i]);
      }
      if (name.startsWith('n') && !name.startsWith('nor_x')) {
        // nand_reduce / nor_reduce
        acc = stdNot(acc);
      } else if (name.startsWith('xnor')) {
        acc = stdNot(acc);
      }
      return { kind: 'logic', type: TYPE_STD_LOGIC, val: acc };
    }

    case 'to_string':
    case 'to_bstring': {
      const v = argVals[0];
      return makeStringValue(v ? formatValue(v) : '');
    }

    case 'to_hstring': {
      const v = argVals[0];
      const bits = v ? vectorToBits(v) : null;
      if (!bits) return makeStringValue(v ? formatValue(v) : '');
      const padLen = (4 - (bits.length % 4)) % 4;
      const padded = [...new Array<StdLogic>(padLen).fill('0'), ...bits];
      let hex = '';
      for (let i = 0; i < padded.length; i += 4) {
        const nibble = padded.slice(i, i + 4);
        if (nibble.every((b) => b === '0' || b === '1')) {
          hex += parseInt(nibble.join(''), 2).toString(16).toUpperCase();
        } else {
          hex += 'X';
        }
      }
      return makeStringValue(hex);
    }

    case 'ceil':
    case 'floor':
    case 'round':
    case 'sqrt':
    case 'sin':
    case 'cos':
    case 'log2': {
      const x = argVals[0]?.kind === 'real' ? argVals[0].val : argVals[0]?.kind === 'integer' ? argVals[0].val : 0;
      const fnMap: Record<string, (n: number) => number> = {
        ceil: Math.ceil,
        floor: Math.floor,
        round: Math.round,
        sqrt: Math.sqrt,
        sin: Math.sin,
        cos: Math.cos,
        log2: Math.log2,
      };
      return { kind: 'real', type: TYPE_REAL, val: fnMap[name](x) };
    }

    case 'integer': {
      const x = argVals[0];
      if (x?.kind === 'real') return { kind: 'integer', type: TYPE_INTEGER, val: Math.trunc(x.val) };
      if (x?.kind === 'integer') return x;
      return { kind: 'integer', type: TYPE_INTEGER, val: 0 };
    }

    case 'real': {
      const x = argVals[0];
      if (x?.kind === 'integer') return { kind: 'real', type: TYPE_REAL, val: x.val };
      if (x?.kind === 'real') return x;
      return { kind: 'real', type: TYPE_REAL, val: 0 };
    }
  }

  // 3. Check user-defined function
  if (env.callUserFunction) {
    const res = env.callUserFunction(name, argVals, span);
    if (res) return res;
  }

  return makeLogicArray([], expectedType);
}

function getSignalArg(expr: Expr | undefined, env: EvalEnv): SignalRuntimeAccess | undefined {
  if (!expr) return undefined;
  if (expr.kind === 'paren') return getSignalArg(expr.expr, env);
  if (expr.kind === 'ident') {
    return env.readSignal(expr.name.toLowerCase());
  }
  if (expr.kind === 'call_or_index' && expr.args.length === 1 && !expr.args[0].formal) {
    const base = getSignalArg(expr.target, env);
    if (!base || base.value.kind !== 'array') return undefined;
    const idxVal = evalExpr(expr.args[0].actual, env, TYPE_INTEGER);
    if (idxVal.kind !== 'integer') return undefined;
    const pos = indexToPosition(idxVal.val, base.value.left, base.value.dir, base.value.right);
    if (pos === null || pos < 0 || pos >= base.value.elements.length) return undefined;
    const curEl = base.value.elements[pos];
    const prevEl =
      base.lastValue.kind === 'array' && pos < base.lastValue.elements.length
        ? base.lastValue.elements[pos]
        : curEl;
    const elemChanged = base.changedThisDelta && !valuesEqual(curEl, prevEl);
    return {
      value: curEl,
      lastValue: prevEl,
      changedThisDelta: elemChanged,
      activeThisDelta: base.activeThisDelta ?? base.changedThisDelta,
      type: curEl.type,
    };
  }
  return undefined;
}

function evalUnary(
  op: string,
  expr: Expr,
  env: EvalEnv,
  expectedType?: VhdlType
): VhdlValue {
  const val = evalExpr(expr, env, expectedType);
  if (op === 'not') {
    if (val.kind === 'boolean') return { ...val, val: !val.val };
    if (val.kind === 'logic') return { ...val, val: stdNot(val.val) };
    if (val.kind === 'bit') return { ...val, val: val.val === '1' ? '0' : '1' };
    if (val.kind === 'array') {
      return {
        ...val,
        elements: val.elements.map((e) =>
          e.kind === 'logic'
            ? { ...e, val: stdNot(e.val) }
            : e.kind === 'bit'
            ? { ...e, val: e.val === '1' ? '0' : '1' }
            : e
        ),
      };
    }
  }
  if (op === '-') {
    if (val.kind === 'integer') return { ...val, val: -val.val };
    if (val.kind === 'real') return { ...val, val: -val.val };
    if (val.kind === 'time') return { ...val, fs: -val.fs };
  }
  if (op === '+') return val;
  if (op === 'abs') {
    if (val.kind === 'integer') return { ...val, val: Math.abs(val.val) };
    if (val.kind === 'real') return { ...val, val: Math.abs(val.val) };
    if (val.kind === 'time') return { ...val, fs: val.fs < 0n ? -val.fs : val.fs };
  }
  if (op === '??') {
    if (val.kind === 'boolean') return val;
    if (val.kind === 'logic' || val.kind === 'bit') {
      return { kind: 'boolean', type: TYPE_BOOLEAN, val: val.val === '1' || val.val === 'H' };
    }
  }
  return val;
}

function evalBinary(
  op: string,
  leftExpr: Expr,
  rightExpr: Expr,
  env: EvalEnv,
  expectedType: VhdlType | undefined,
  span: SourceSpan
): VhdlValue {
  // Propagate operand type hints symmetrically for relational comparisons (e.g. X"A" = sig8, (others => '0') = count)
  if (op === '=' || op === '/=' || op === '<' || op === '<=' || op === '>' || op === '>=') {
    const leftNeedsHint =
      (leftExpr.kind === 'aggregate' || leftExpr.kind === 'bit_string' || leftExpr.kind === 'string') &&
      rightExpr.kind !== 'aggregate' &&
      rightExpr.kind !== 'bit_string' &&
      rightExpr.kind !== 'string';
    if (leftNeedsHint) {
      const rightVal = evalExpr(rightExpr, env);
      const leftVal = evalExpr(leftExpr, env, rightVal.type);
      return evalRelational(op, leftVal, rightVal, env, span);
    }
    const leftVal = evalExpr(leftExpr, env);
    const rightVal = evalExpr(rightExpr, env, leftVal.type);
    return evalRelational(op, leftVal, rightVal, env, span);
  }

  // Concatenation `&`
  if (op === '&') {
    const l = evalExpr(leftExpr, env);
    const r = evalExpr(rightExpr, env);
    if (
      (l.kind === 'array' && l.type.vectorKind === 'string') ||
      (r.kind === 'array' && r.type.vectorKind === 'string') ||
      (l.kind === 'char' && r.kind === 'char')
    ) {
      return makeStringValue(formatValue(l) + formatValue(r));
    }
    const lb = vectorToBits(l) ?? [];
    const rb = vectorToBits(r) ?? [];
    const combined = [...lb, ...rb];
    const targetKind =
      expectedType?.kind === 'vector' && expectedType.vectorKind
        ? expectedType.vectorKind
        : l.kind === 'array' && l.type.vectorKind
        ? l.type.vectorKind
        : r.kind === 'array' && r.type.vectorKind
        ? r.type.vectorKind
        : 'std_logic_vector';
    return makeLogicArray(
      combined,
      makeVectorType(targetKind, combined.length > 0 ? combined.length - 1 : 0, 'downto', combined.length > 0 ? 0 : -1)
    );
  }

  // Do NOT push outer target expectedType into arithmetic/logic operands (prevents widening X"1" to LHS width)
  const l = evalExpr(leftExpr, env);
  const r = evalExpr(rightExpr, env);

  // Logical operators
  if (op === 'and' || op === 'or' || op === 'nand' || op === 'nor' || op === 'xor' || op === 'xnor') {
    if (l.kind === 'boolean' && r.kind === 'boolean') {
      const b =
        op === 'and'
          ? l.val && r.val
          : op === 'or'
          ? l.val || r.val
          : op === 'nand'
          ? !(l.val && r.val)
          : op === 'nor'
          ? !(l.val || r.val)
          : op === 'xor'
          ? l.val !== r.val
          : l.val === r.val;
      return { kind: 'boolean', type: TYPE_BOOLEAN, val: b };
    }

    const fn =
      op === 'and'
        ? stdAnd
        : op === 'or'
        ? stdOr
        : op === 'nand'
        ? stdNand
        : op === 'nor'
        ? stdNor
        : op === 'xor'
        ? stdXor
        : stdXnor;

    if ((l.kind === 'logic' || l.kind === 'bit') && (r.kind === 'logic' || r.kind === 'bit')) {
      const outBit = fn(l.val, r.val);
      if (l.kind === 'bit' && r.kind === 'bit') {
        return { kind: 'bit', type: l.type, val: outBit === '1' ? '1' : '0' };
      }
      return { kind: 'logic', type: TYPE_STD_LOGIC, val: outBit };
    }

    const lb = vectorToBits(l);
    const rb = vectorToBits(r);
    if (lb && rb) {
      if (lb.length !== rb.length) {
        env.onRuntimeError?.(
          `Vector width mismatch for '${op}': ${lb.length} bits vs ${rb.length} bits.`,
          span
        );
      }
      const len = Math.min(lb.length, rb.length);
      const out: StdLogic[] = [];
      for (let i = 0; i < len; i++) {
        out.push(fn(lb[i], rb[i]));
      }
      return makeLogicArray(out, l.type);
    }
  }

  // Shift operators: sll, srl, sla, sra, rol, ror
  if (op === 'sll' || op === 'srl' || op === 'sla' || op === 'sra' || op === 'rol' || op === 'ror') {
    const bits = vectorToBits(l) ?? [];
    const shiftAmt = r.kind === 'integer' ? r.val : 0;
    const n = bits.length;
    if (n === 0) return l;
    const k = Math.abs(shiftAmt);
    const effOp =
      shiftAmt >= 0
        ? op
        : op === 'sll'
        ? 'srl'
        : op === 'srl'
        ? 'sll'
        : op === 'sla'
        ? 'sra'
        : op === 'sra'
        ? 'sla'
        : op === 'rol'
        ? 'ror'
        : 'rol';
    let out = [...bits];
    if (effOp === 'sll') {
      out = k >= n ? new Array(n).fill('0') : [...bits.slice(k), ...new Array(k).fill('0')];
    } else if (effOp === 'srl') {
      out = k >= n ? new Array(n).fill('0') : [...new Array(k).fill('0'), ...bits.slice(0, n - k)];
    } else if (effOp === 'sla') {
      const fill = bits[n - 1];
      out = k >= n ? new Array(n).fill(fill) : [...bits.slice(k), ...new Array(k).fill(fill)];
    } else if (effOp === 'sra') {
      const fill = bits[0];
      out = k >= n ? new Array(n).fill(fill) : [...new Array(k).fill(fill), ...bits.slice(0, n - k)];
    } else if (effOp === 'rol') {
      const c = ((shiftAmt % n) + n) % n;
      out = [...bits.slice(c), ...bits.slice(0, c)];
    } else if (effOp === 'ror') {
      const c = ((shiftAmt % n) + n) % n;
      out = [...bits.slice(n - c), ...bits.slice(0, n - c)];
    }
    return makeLogicArray(out, l.type);
  }

  // Arithmetic operators
  if (op === '+' || op === '-' || op === '*' || op === '/' || op === 'mod' || op === 'rem' || op === '**') {
    // Integer math
    if (l.kind === 'integer' && r.kind === 'integer') {
      let res = 0;
      if (op === '+') res = l.val + r.val;
      else if (op === '-') res = l.val - r.val;
      else if (op === '*') res = l.val * r.val;
      else if (op === '/' || op === 'mod' || op === 'rem') {
        if (r.val === 0) {
          env.onRuntimeError?.(`Division by zero in '${op}'.`, span);
          return { kind: 'integer', type: TYPE_INTEGER, val: 0 };
        }
        if (op === '/') res = Math.trunc(l.val / r.val);
        else if (op === 'mod') res = ((l.val % r.val) + r.val) % r.val;
        else res = l.val % r.val;
      } else if (op === '**') {
        if (r.val < 0) {
          env.onRuntimeError?.('Negative exponent is not allowed for integer "**".', span);
          return { kind: 'integer', type: TYPE_INTEGER, val: 0 };
        }
        const p = Math.pow(l.val, Math.min(52, r.val));
        res = Number.isFinite(p) ? Math.trunc(p) : 0;
      }
      return { kind: 'integer', type: TYPE_INTEGER, val: Number.isFinite(res) ? res : 0 };
    }

    // Real math
    if ((l.kind === 'real' || l.kind === 'integer') && (r.kind === 'real' || r.kind === 'integer')) {
      const lv = l.val;
      const rv = r.val;
      let res = 0;
      if (op === '+') res = lv + rv;
      else if (op === '-') res = lv - rv;
      else if (op === '*') res = lv * rv;
      else if (op === '/') {
        if (rv === 0) {
          env.onRuntimeError?.('Division by zero in real "/".', span);
          return { kind: 'real', type: TYPE_REAL, val: 0 };
        }
        res = lv / rv;
      } else if (op === '**') res = Math.pow(lv, rv);
      return { kind: 'real', type: TYPE_REAL, val: res };
    }

    // Time math
    if (l.kind === 'time' && r.kind === 'time') {
      if (op === '+') return { kind: 'time', type: TYPE_TIME, fs: l.fs + r.fs };
      if (op === '-') return { kind: 'time', type: TYPE_TIME, fs: l.fs - r.fs };
      if (op === '/') {
        if (r.fs === 0n) {
          env.onRuntimeError?.('Division by zero in time "/".', span);
          return { kind: 'integer', type: TYPE_INTEGER, val: 0 };
        }
        return { kind: 'integer', type: TYPE_INTEGER, val: Number(l.fs / r.fs) };
      }
    }
    if (l.kind === 'time' && (r.kind === 'integer' || r.kind === 'real')) {
      if (op === '*') return { kind: 'time', type: TYPE_TIME, fs: BigInt(Math.round(Number(l.fs) * r.val)) };
      if (op === '/') {
        if (r.val === 0) {
          env.onRuntimeError?.('Division by zero in time "/".', span);
          return { kind: 'time', type: TYPE_TIME, fs: 0n };
        }
        return { kind: 'time', type: TYPE_TIME, fs: BigInt(Math.round(Number(l.fs) / r.val)) };
      }
    }
    if ((l.kind === 'integer' || l.kind === 'real') && r.kind === 'time' && op === '*') {
      return { kind: 'time', type: TYPE_TIME, fs: BigInt(Math.round(l.val * Number(r.fs))) };
    }

    // Vector / unsigned / signed arithmetic (numeric_std / std_logic_unsigned / std_logic_signed)
    const lb = vectorToBits(l);
    const rb = vectorToBits(r);
    const lSigned = l.type.vectorKind === 'signed';
    const rSigned = r.type.vectorKind === 'signed';
    const lUnsigned = l.type.vectorKind === 'unsigned';
    const rUnsigned = r.type.vectorKind === 'unsigned';
    const pkgSigned = hasPackage(env.libCtx, 'ieee.std_logic_signed');

    if (lb || rb) {
      if ((lSigned && rUnsigned) || (lUnsigned && rSigned)) {
        env.onRuntimeError?.(`Cannot mix 'signed' and 'unsigned' operands in '${op}'.`, span);
      }
      const isSigned =
        lSigned ||
        rSigned ||
        (!lUnsigned && !rUnsigned && pkgSigned);
      const width = Math.max(lb?.length ?? 0, rb?.length ?? 0);
      const lv = lb ? bitsToBigInt(lb, lSigned || (!lUnsigned && isSigned)) : l.kind === 'integer' ? BigInt(Math.trunc(l.val)) : null;
      const rv = rb ? bitsToBigInt(rb, rSigned || (!rUnsigned && isSigned)) : r.kind === 'integer' ? BigInt(Math.trunc(r.val)) : null;
      const outKind =
        l.kind === 'array' && l.type.vectorKind
          ? l.type.vectorKind
          : r.kind === 'array' && r.type.vectorKind
          ? r.type.vectorKind
          : 'std_logic_vector';
      const outWidth =
        op === '*'
          ? (lb && rb ? lb.length + rb.length : width * 2)
          : (op === 'mod' || op === 'rem') && rb
          ? rb.length
          : op === '/' && lb
          ? lb.length
          : width;

      if (lv === null || rv === null) {
        return makeLogicArray(
          new Array<StdLogic>(outWidth).fill('X'),
          makeVectorType(outKind, outWidth > 0 ? outWidth - 1 : 0, 'downto', outWidth > 0 ? 0 : -1)
        );
      }

      let res = 0n;
      if (op === '+') res = lv + rv;
      else if (op === '-') res = lv - rv;
      else if (op === '*') res = lv * rv;
      else if (op === '/' || op === 'mod' || op === 'rem') {
        if (rv === 0n) {
          env.onRuntimeError?.(`Division by zero in vector '${op}'.`, span);
          return makeLogicArray(
            new Array<StdLogic>(outWidth).fill('X'),
            makeVectorType(outKind, outWidth > 0 ? outWidth - 1 : 0, 'downto', outWidth > 0 ? 0 : -1)
          );
        }
        if (op === '/') res = lv / rv;
        else if (op === 'mod') res = ((lv % rv) + rv) % rv;
        else res = lv % rv;
      }

      const outBits = bigIntToBits(res, outWidth);
      return makeLogicArray(outBits, makeVectorType(outKind, outWidth > 0 ? outWidth - 1 : 0, 'downto', outWidth > 0 ? 0 : -1));
    }
  }

  return l;
}

function evalRelational(
  op: string,
  l: VhdlValue,
  r: VhdlValue,
  env: EvalEnv,
  _span: SourceSpan
): VhdlValue {
  let result = false;

  if (op === '=' || op === '/=') {
    const lNumVec = l.type.vectorKind === 'unsigned' || l.type.vectorKind === 'signed';
    const rNumVec = r.type.vectorKind === 'unsigned' || r.type.vectorKind === 'signed';
    if (
      (lNumVec && (rNumVec || r.kind === 'integer')) ||
      (rNumVec && l.kind === 'integer')
    ) {
      const lb = vectorToBits(l);
      const rb = vectorToBits(r);
      const lv = lb ? bitsToBigInt(lb, l.type.vectorKind === 'signed') : l.kind === 'integer' ? BigInt(l.val) : null;
      const rv = rb ? bitsToBigInt(rb, r.type.vectorKind === 'signed') : r.kind === 'integer' ? BigInt(r.val) : null;
      result = lv !== null && rv !== null ? lv === rv : valuesEqual(l, r);
    } else {
      result = valuesEqual(l, r);
    }
    if (op === '/=') result = !result;
    return { kind: 'boolean', type: TYPE_BOOLEAN, val: result };
  }

  if (l.kind === 'char' && r.kind === 'char') {
    if (op === '<') result = l.val < r.val;
    else if (op === '<=') result = l.val <= r.val;
    else if (op === '>') result = l.val > r.val;
    else if (op === '>=') result = l.val >= r.val;
    return { kind: 'boolean', type: TYPE_BOOLEAN, val: result };
  }

  if (l.kind === 'array' && l.type.vectorKind === 'string' && r.kind === 'array' && r.type.vectorKind === 'string') {
    const ls = formatValue(l);
    const rs = formatValue(r);
    if (op === '<') result = ls < rs;
    else if (op === '<=') result = ls <= rs;
    else if (op === '>') result = ls > rs;
    else if (op === '>=') result = ls >= rs;
    return { kind: 'boolean', type: TYPE_BOOLEAN, val: result };
  }

  if ((l.kind === 'logic' || l.kind === 'bit') && (r.kind === 'logic' || r.kind === 'bit')) {
    const order = ['U', 'X', '0', '1', 'Z', 'W', 'L', 'H', '-'];
    const li = order.indexOf(l.val);
    const ri = order.indexOf(r.val);
    if (li >= 0 && ri >= 0) {
      if (op === '<') result = li < ri;
      else if (op === '<=') result = li <= ri;
      else if (op === '>') result = li > ri;
      else if (op === '>=') result = li >= ri;
      return { kind: 'boolean', type: TYPE_BOOLEAN, val: result };
    }
  }

  if ((l.kind === 'integer' || l.kind === 'real') && (r.kind === 'integer' || r.kind === 'real')) {
    if (op === '<') result = l.val < r.val;
    else if (op === '<=') result = l.val <= r.val;
    else if (op === '>') result = l.val > r.val;
    else if (op === '>=') result = l.val >= r.val;
    return { kind: 'boolean', type: TYPE_BOOLEAN, val: result };
  }

  if (l.kind === 'time' && r.kind === 'time') {
    if (op === '<') result = l.fs < r.fs;
    else if (op === '<=') result = l.fs <= r.fs;
    else if (op === '>') result = l.fs > r.fs;
    else if (op === '>=') result = l.fs >= r.fs;
    return { kind: 'boolean', type: TYPE_BOOLEAN, val: result };
  }

  if (l.kind === 'enum' && r.kind === 'enum') {
    if (op === '<') result = l.index < r.index;
    else if (op === '<=') result = l.index <= r.index;
    else if (op === '>') result = l.index > r.index;
    else if (op === '>=') result = l.index >= r.index;
    return { kind: 'boolean', type: TYPE_BOOLEAN, val: result };
  }

  // Vector comparison (unsigned/signed/std_logic_vector)
  const lb = vectorToBits(l);
  const rb = vectorToBits(r);
  if (lb || rb) {
    const lSigned = l.type.vectorKind === 'signed';
    const rSigned = r.type.vectorKind === 'signed';
    const lUnsigned = l.type.vectorKind === 'unsigned';
    const rUnsigned = r.type.vectorKind === 'unsigned';
    const pkgSigned = hasPackage(env.libCtx, 'ieee.std_logic_signed');
    const isSigned = lSigned || rSigned || (!lUnsigned && !rUnsigned && pkgSigned);
    const lv = lb ? bitsToBigInt(lb, lSigned || (!lUnsigned && isSigned)) : l.kind === 'integer' ? BigInt(l.val) : 0n;
    const rv = rb ? bitsToBigInt(rb, rSigned || (!rUnsigned && isSigned)) : r.kind === 'integer' ? BigInt(r.val) : 0n;
    if (lv !== null && rv !== null) {
      if (op === '<') result = lv < rv;
      else if (op === '<=') result = lv <= rv;
      else if (op === '>') result = lv > rv;
      else if (op === '>=') result = lv >= rv;
      return { kind: 'boolean', type: TYPE_BOOLEAN, val: result };
    }
  }

  return { kind: 'boolean', type: TYPE_BOOLEAN, val: false };
}

export function matchChoice(
  selectorVal: VhdlValue,
  choices: Choice[],
  env: EvalEnv
): boolean {
  for (const ch of choices) {
    if (ch.kind === 'others') return true;
    if (ch.kind === 'expr') {
      const cVal = evalExpr(ch.expr, env, selectorVal.type);
      if (valuesEqual(selectorVal, cVal)) return true;
    } else if (ch.kind === 'range') {
      if (selectorVal.kind === 'integer') {
        const r = evalDiscreteRange(ch.range, env);
        const lo = Math.min(r.left, r.right);
        const hi = Math.max(r.left, r.right);
        if (selectorVal.val >= lo && selectorVal.val <= hi) return true;
      } else if (ch.range.kind === 'bounds') {
        const lVal = evalExpr(ch.range.left, env, selectorVal.type);
        const rVal = evalExpr(ch.range.right, env, selectorVal.type);
        if (selectorVal.kind === 'enum' && lVal.kind === 'enum' && rVal.kind === 'enum') {
          const lo = Math.min(lVal.index, rVal.index);
          const hi = Math.max(lVal.index, rVal.index);
          if (selectorVal.index >= lo && selectorVal.index <= hi) return true;
        } else if (selectorVal.kind === 'char' && lVal.kind === 'char' && rVal.kind === 'char') {
          const lo = lVal.val < rVal.val ? lVal.val : rVal.val;
          const hi = lVal.val > rVal.val ? lVal.val : rVal.val;
          if (selectorVal.val >= lo && selectorVal.val <= hi) return true;
        }
      }
    }
  }
  return false;
}

export function formatTimeShort(fs: bigint): string {
  return formatTimeFs(fs);
}
