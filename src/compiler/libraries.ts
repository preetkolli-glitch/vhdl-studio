import { StdLogic, STD_LOGIC_VALUES, VhdlType, VhdlValue } from './types';

export type KnownPackage =
  | 'std.standard'
  | 'std.textio'
  | 'ieee.std_logic_1164'
  | 'ieee.numeric_std'
  | 'ieee.numeric_bit'
  | 'ieee.std_logic_arith'
  | 'ieee.std_logic_unsigned'
  | 'ieee.std_logic_signed'
  | 'ieee.std_logic_misc'
  | 'ieee.math_real';

export interface LibraryContext {
  declaredLibraries: Set<string>;
  importedPackages: Set<string>; // e.g., 'ieee.std_logic_1164'
  importedItems: Set<string>;    // e.g., 'ieee.std_logic_1164.std_logic'
}

export function createDefaultLibraryContext(): LibraryContext {
  return {
    declaredLibraries: new Set(['std', 'work']),
    importedPackages: new Set(['std.standard']),
    importedItems: new Set(),
  };
}

export function hasPackage(ctx: LibraryContext, pkg: KnownPackage): boolean {
  return ctx.importedPackages.has(pkg);
}

export function hasTypeVisibility(ctx: LibraryContext, canonicalName: string): boolean {
  switch (canonicalName) {
    case 'bit':
    case 'bit_vector':
    case 'boolean':
    case 'integer':
    case 'natural':
    case 'positive':
    case 'real':
    case 'time':
    case 'character':
    case 'string':
    case 'severity_level':
      return true;
    case 'std_logic':
    case 'std_ulogic':
    case 'std_logic_vector':
    case 'std_ulogic_vector':
      return (
        ctx.importedPackages.has('ieee.std_logic_1164') ||
        ctx.importedItems.has(`ieee.std_logic_1164.${canonicalName}`)
      );
    case 'unsigned':
    case 'signed':
      return (
        ctx.importedPackages.has('ieee.numeric_std') ||
        ctx.importedPackages.has('ieee.std_logic_arith') ||
        ctx.importedPackages.has('ieee.numeric_bit') ||
        ctx.importedItems.has(`ieee.numeric_std.${canonicalName}`) ||
        ctx.importedItems.has(`ieee.std_logic_arith.${canonicalName}`) ||
        ctx.importedItems.has(`ieee.numeric_bit.${canonicalName}`)
      );
    case 'line':
    case 'text':
    case 'side':
    case 'width':
      return ctx.importedPackages.has('std.textio');
    default:
      return false;
  }
}

export const KNOWN_LIBRARIES: Record<string, string[]> = {
  std: ['standard', 'textio'],
  ieee: [
    'std_logic_1164',
    'numeric_std',
    'numeric_bit',
    'std_logic_arith',
    'std_logic_unsigned',
    'std_logic_signed',
    'std_logic_misc',
    'math_real',
  ],
  work: [],
};

// Built-in canonical VhdlType constructors
export const TYPE_STD_LOGIC: VhdlType = {
  kind: 'scalar',
  name: 'std_logic',
  scalarKind: 'std_logic',
  resolved: true,
};

export const TYPE_STD_ULOGIC: VhdlType = {
  kind: 'scalar',
  name: 'std_ulogic',
  scalarKind: 'std_ulogic',
  resolved: false,
};

export const TYPE_BIT: VhdlType = {
  kind: 'scalar',
  name: 'bit',
  scalarKind: 'bit',
  resolved: false,
};

export const TYPE_BOOLEAN: VhdlType = {
  kind: 'scalar',
  name: 'boolean',
  scalarKind: 'boolean',
  enumLiterals: ['false', 'true'],
};

export const TYPE_INTEGER: VhdlType = {
  kind: 'scalar',
  name: 'integer',
  scalarKind: 'integer',
  rangeLow: -2147483648,
  rangeHigh: 2147483647,
};

export const TYPE_NATURAL: VhdlType = {
  kind: 'scalar',
  name: 'natural',
  scalarKind: 'integer',
  rangeLow: 0,
  rangeHigh: 2147483647,
};

export const TYPE_POSITIVE: VhdlType = {
  kind: 'scalar',
  name: 'positive',
  scalarKind: 'integer',
  rangeLow: 1,
  rangeHigh: 2147483647,
};

export const TYPE_REAL: VhdlType = {
  kind: 'scalar',
  name: 'real',
  scalarKind: 'real',
};

export const TYPE_TIME: VhdlType = {
  kind: 'scalar',
  name: 'time',
  scalarKind: 'time',
};

export const TYPE_CHARACTER: VhdlType = {
  kind: 'scalar',
  name: 'character',
  scalarKind: 'character',
};

export const TYPE_SEVERITY_LEVEL: VhdlType = {
  kind: 'scalar',
  name: 'severity_level',
  scalarKind: 'severity_level',
  enumLiterals: ['note', 'warning', 'error', 'failure'],
};

export function makeVectorType(
  vectorKind: 'std_logic_vector' | 'std_ulogic_vector' | 'bit_vector' | 'unsigned' | 'signed' | 'string' | 'array',
  left: number,
  dir: 'to' | 'downto',
  right: number
): VhdlType {
  const elem =
    vectorKind === 'bit_vector'
      ? TYPE_BIT
      : vectorKind === 'std_ulogic_vector'
      ? TYPE_STD_ULOGIC
      : vectorKind === 'string'
      ? TYPE_CHARACTER
      : TYPE_STD_LOGIC;
  return {
    kind: 'vector',
    name: vectorKind,
    vectorKind,
    elementType: elem,
    left,
    right,
    dir,
  };
}

// =========================================================================
// IEEE 1164 9-Valued Logic Tables ('U','X','0','1','Z','W','L','H','-')
// =========================================================================

const IDX: Record<StdLogic, number> = {
  U: 0, X: 1, '0': 2, '1': 3, Z: 4, W: 5, L: 6, H: 7, '-': 8,
};

const RESOLUTION_TABLE: StdLogic[][] = [
  // U    X    0    1    Z    W    L    H    -
  ['U', 'U', 'U', 'U', 'U', 'U', 'U', 'U', 'U'], // U
  ['U', 'X', 'X', 'X', 'X', 'X', 'X', 'X', 'X'], // X
  ['U', 'X', '0', 'X', '0', '0', '0', '0', 'X'], // 0
  ['U', 'X', 'X', '1', '1', '1', '1', '1', 'X'], // 1
  ['U', 'X', '0', '1', 'Z', 'W', 'L', 'H', 'X'], // Z
  ['U', 'X', '0', '1', 'W', 'W', 'W', 'W', 'X'], // W
  ['U', 'X', '0', '1', 'L', 'W', 'L', 'W', 'X'], // L
  ['U', 'X', '0', '1', 'H', 'W', 'W', 'H', 'X'], // H
  ['U', 'X', 'X', 'X', 'X', 'X', 'X', 'X', 'X'], // -
];

const AND_TABLE: StdLogic[][] = [
  // U    X    0    1    Z    W    L    H    -
  ['U', 'U', '0', 'U', 'U', 'U', '0', 'U', 'U'], // U
  ['U', 'X', '0', 'X', 'X', 'X', '0', 'X', 'X'], // X
  ['0', '0', '0', '0', '0', '0', '0', '0', '0'], // 0
  ['U', 'X', '0', '1', 'X', 'X', '0', '1', 'X'], // 1
  ['U', 'X', '0', 'X', 'X', 'X', '0', 'X', 'X'], // Z
  ['U', 'X', '0', 'X', 'X', 'X', '0', 'X', 'X'], // W
  ['0', '0', '0', '0', '0', '0', '0', '0', '0'], // L
  ['U', 'X', '0', '1', 'X', 'X', '0', '1', 'X'], // H
  ['U', 'X', '0', 'X', 'X', 'X', '0', 'X', 'X'], // -
];

const OR_TABLE: StdLogic[][] = [
  // U    X    0    1    Z    W    L    H    -
  ['U', 'U', 'U', '1', 'U', 'U', 'U', '1', 'U'], // U
  ['U', 'X', 'X', '1', 'X', 'X', 'X', '1', 'X'], // X
  ['U', 'X', '0', '1', 'X', 'X', '0', '1', 'X'], // 0
  ['1', '1', '1', '1', '1', '1', '1', '1', '1'], // 1
  ['U', 'X', 'X', '1', 'X', 'X', 'X', '1', 'X'], // Z
  ['U', 'X', 'X', '1', 'X', 'X', 'X', '1', 'X'], // W
  ['U', 'X', '0', '1', 'X', 'X', '0', '1', 'X'], // L
  ['1', '1', '1', '1', '1', '1', '1', '1', '1'], // H
  ['U', 'X', 'X', '1', 'X', 'X', 'X', '1', 'X'], // -
];

const XOR_TABLE: StdLogic[][] = [
  // U    X    0    1    Z    W    L    H    -
  ['U', 'U', 'U', 'U', 'U', 'U', 'U', 'U', 'U'], // U
  ['U', 'X', 'X', 'X', 'X', 'X', 'X', 'X', 'X'], // X
  ['U', 'X', '0', '1', 'X', 'X', '0', '1', 'X'], // 0
  ['U', 'X', '1', '0', 'X', 'X', '1', '0', 'X'], // 1
  ['U', 'X', 'X', 'X', 'X', 'X', 'X', 'X', 'X'], // Z
  ['U', 'X', 'X', 'X', 'X', 'X', 'X', 'X', 'X'], // W
  ['U', 'X', '0', '1', 'X', 'X', '0', '1', 'X'], // L
  ['U', 'X', '1', '0', 'X', 'X', '1', '0', 'X'], // H
  ['U', 'X', 'X', 'X', 'X', 'X', 'X', 'X', 'X'], // -
];

const NOT_TABLE: Record<StdLogic, StdLogic> = {
  U: 'U',
  X: 'X',
  '0': '1',
  '1': '0',
  Z: 'X',
  W: 'X',
  L: '1',
  H: '0',
  '-': 'X',
};

const TO_X01_TABLE: Record<StdLogic, StdLogic> = {
  U: 'X',
  X: 'X',
  '0': '0',
  '1': '1',
  Z: 'X',
  W: 'X',
  L: '0',
  H: '1',
  '-': 'X',
};

const TO_UX01_TABLE: Record<StdLogic, StdLogic> = {
  U: 'U',
  X: 'X',
  '0': '0',
  '1': '1',
  Z: 'X',
  W: 'X',
  L: '0',
  H: '1',
  '-': 'X',
};

const TO_X01Z_TABLE: Record<StdLogic, StdLogic> = {
  U: 'X',
  X: 'X',
  '0': '0',
  '1': '1',
  Z: 'Z',
  W: 'X',
  L: '0',
  H: '1',
  '-': 'X',
};

function safeIdx(a: StdLogic): number {
  const idx = IDX[a];
  return idx === undefined ? 1 : idx; // treat invalid runtime char as 'X'
}

export function resolveStdLogic(drivers: StdLogic[]): StdLogic {
  if (drivers.length === 0) return 'Z';
  let result = drivers[0];
  for (let i = 1; i < drivers.length; i++) {
    result = RESOLUTION_TABLE[safeIdx(result)][safeIdx(drivers[i])];
  }
  return result;
}

export function stdAnd(a: StdLogic, b: StdLogic): StdLogic {
  return AND_TABLE[safeIdx(a)][safeIdx(b)];
}

export function stdOr(a: StdLogic, b: StdLogic): StdLogic {
  return OR_TABLE[safeIdx(a)][safeIdx(b)];
}

export function stdXor(a: StdLogic, b: StdLogic): StdLogic {
  return XOR_TABLE[safeIdx(a)][safeIdx(b)];
}

export function stdNot(a: StdLogic): StdLogic {
  return NOT_TABLE[a] ?? 'X';
}

export function stdNand(a: StdLogic, b: StdLogic): StdLogic {
  return NOT_TABLE[AND_TABLE[safeIdx(a)][safeIdx(b)]] ?? 'X';
}

export function stdNor(a: StdLogic, b: StdLogic): StdLogic {
  return NOT_TABLE[OR_TABLE[safeIdx(a)][safeIdx(b)]] ?? 'X';
}

export function stdXnor(a: StdLogic, b: StdLogic): StdLogic {
  return NOT_TABLE[XOR_TABLE[safeIdx(a)][safeIdx(b)]] ?? 'X';
}

export function toX01(a: StdLogic): StdLogic {
  return TO_X01_TABLE[a] ?? 'X';
}

export function toUX01(a: StdLogic): StdLogic {
  return TO_UX01_TABLE[a] ?? 'X';
}

export function toX01Z(a: StdLogic): StdLogic {
  return TO_X01Z_TABLE[a] ?? 'X';
}

export function isStdLogicChar(c: string): c is StdLogic {
  return (STD_LOGIC_VALUES as readonly string[]).includes(c.toUpperCase());
}

export function stdMatchScalar(a: StdLogic, b: StdLogic): boolean {
  if (a === '-' || b === '-') return true;
  const xa = toX01(a);
  const xb = toX01(b);
  if (xa === 'X' || xb === 'X') return false;
  return xa === xb;
}

// =========================================================================
// Value constructors & helpers
// =========================================================================

export function defaultValueForType(t: VhdlType): VhdlValue {
  if (t.kind === 'scalar') {
    switch (t.scalarKind) {
      case 'std_logic':
      case 'std_ulogic':
        return { kind: 'logic', type: t, val: 'U' };
      case 'bit':
        return { kind: 'bit', type: t, val: '0' };
      case 'boolean':
        return { kind: 'boolean', type: t, val: false };
      case 'integer':
        return { kind: 'integer', type: t, val: t.rangeLow ?? 0 };
      case 'real':
        return { kind: 'real', type: t, val: 0.0 };
      case 'time':
        return { kind: 'time', type: t, fs: 0n };
      case 'character':
        return { kind: 'char', type: t, val: '\0' };
      case 'severity_level':
        return { kind: 'enum', type: t, val: 'note', index: 0 };
      case 'enum':
        return {
          kind: 'enum',
          type: t,
          val: t.enumLiterals?.[0] ?? '',
          index: 0,
        };
      default:
        return { kind: 'integer', type: t, val: t.rangeLow ?? 0 };
    }
  }

  const left = t.left ?? 0;
  const right = t.right ?? 0;
  const dir = t.dir ?? 'downto';
  const len = computeRangeLength(left, dir, right);
  const elemType = t.elementType ?? TYPE_STD_LOGIC;
  const elements: VhdlValue[] = [];
  for (let i = 0; i < len; i++) {
    elements.push(defaultValueForType(elemType));
  }
  return {
    kind: 'array',
    type: t,
    left,
    right,
    dir,
    elements,
  };
}

export const MAX_VECTOR_WIDTH = 4096;

export function computeRangeLength(left: number, dir: 'to' | 'downto', right: number): number {
  if (!Number.isFinite(left) || !Number.isFinite(right)) return 0;
  const raw = dir === 'downto' ? (left >= right ? left - right + 1 : 0) : right >= left ? right - left + 1 : 0;
  return Math.max(0, Math.min(MAX_VECTOR_WIDTH, Math.trunc(raw)));
}

export function cloneValue(v: VhdlValue): VhdlValue {
  if (v.kind === 'array') {
    return {
      ...v,
      elements: v.elements.map(cloneValue),
    };
  }
  return { ...v };
}

export function valuesEqual(a: VhdlValue, b: VhdlValue): boolean {
  if (a.kind === 'logic' && b.kind === 'logic') return a.val === b.val;
  if (a.kind === 'bit' && b.kind === 'bit') return a.val === b.val;
  if ((a.kind === 'logic' && b.kind === 'bit') || (a.kind === 'bit' && b.kind === 'logic')) {
    return a.val === b.val;
  }
  if (a.kind === 'boolean' && b.kind === 'boolean') return a.val === b.val;
  if (a.kind === 'integer' && b.kind === 'integer') return a.val === b.val;
  if (a.kind === 'real' && b.kind === 'real') return a.val === b.val;
  if (a.kind === 'time' && b.kind === 'time') return a.fs === b.fs;
  if (a.kind === 'char' && b.kind === 'char') return a.val === b.val;
  if (a.kind === 'enum' && b.kind === 'enum') {
    if (a.type.name && b.type.name && a.type.name.toLowerCase() !== b.type.name.toLowerCase()) {
      return false;
    }
    return a.val.toLowerCase() === b.val.toLowerCase();
  }
  if (a.kind === 'array' && b.kind === 'array') {
    if ((a.type.vectorKind === 'string') !== (b.type.vectorKind === 'string')) return false;
    if (a.elements.length !== b.elements.length) return false;
    for (let i = 0; i < a.elements.length; i++) {
      if (!valuesEqual(a.elements[i], b.elements[i])) return false;
    }
    return true;
  }
  return false;
}

export function vectorToBits(v: VhdlValue): StdLogic[] | null {
  if (v.kind === 'logic') return [v.val];
  if (v.kind === 'bit') return [v.val];
  if (v.kind === 'array') {
    const out: StdLogic[] = [];
    for (const el of v.elements) {
      if (el.kind === 'logic' || el.kind === 'bit') out.push(el.val);
      else return null;
    }
    return out;
  }
  return null;
}

export function bitsToBigInt(bits: StdLogic[], signed: boolean): bigint | null {
  if (bits.length === 0) return 0n;
  let val = 0n;
  for (let i = 0; i < bits.length; i++) {
    const b = toX01(bits[i]);
    if (b !== '0' && b !== '1') return null;
    val = (val << 1n) | (b === '1' ? 1n : 0n);
  }
  if (signed && toX01(bits[0]) === '1') {
    val -= 1n << BigInt(bits.length);
  }
  return val;
}

export function bitsToInteger(bits: StdLogic[], signed: boolean): number | null {
  const big = bitsToBigInt(bits, signed);
  if (big === null) return null;
  return Number(big);
}

export function bigIntToBits(num: bigint, width: number): StdLogic[] {
  const safeW = Number.isFinite(width) ? Math.max(0, Math.min(MAX_VECTOR_WIDTH, Math.trunc(width))) : 0;
  if (safeW <= 0) return [];
  let n = BigInt.asUintN(safeW, num);
  const bits: StdLogic[] = new Array(safeW).fill('0');
  for (let i = safeW - 1; i >= 0; i--) {
    bits[i] = (n & 1n) === 1n ? '1' : '0';
    n >>= 1n;
  }
  return bits;
}

export function integerToBits(num: number, width: number, signed: boolean, wrapUnsigned = true): StdLogic[] {
  const safeW = Number.isFinite(width) ? Math.max(0, Math.min(MAX_VECTOR_WIDTH, Math.trunc(width))) : 0;
  if (safeW <= 0) return [];
  const truncated = Number.isFinite(num) ? Math.trunc(num) : 0;
  if (!signed && !wrapUnsigned && truncated < 0) {
    return new Array<StdLogic>(safeW).fill('0');
  }
  return bigIntToBits(BigInt(truncated), safeW);
}

export function formatValue(v: VhdlValue): string {
  switch (v.kind) {
    case 'logic':
    case 'bit':
      return v.val;
    case 'boolean':
      return v.val ? 'true' : 'false';
    case 'integer':
      return String(v.val);
    case 'real':
      return String(v.val);
    case 'time':
      return formatTimeFs(v.fs);
    case 'char':
      return v.val;
    case 'enum':
      return v.val;
    case 'array':
      if (v.type.vectorKind === 'string') {
        return v.elements.map((e) => (e.kind === 'char' ? e.val : '?')).join('');
      }
      if (v.elements.length > 0 && v.elements.every((e) => e.kind === 'logic' || e.kind === 'bit')) {
        return v.elements.map((e) => (e.kind === 'logic' || e.kind === 'bit' ? e.val : '?')).join('');
      }
      return '(' + v.elements.map(formatValue).join(', ') + ')';
  }
}

export function formatTimeFs(fs: bigint): string {
  if (fs === 0n) return '0 ns';
  if (fs % 3_600_000_000_000_000_000n === 0n) return `${fs / 3_600_000_000_000_000_000n} hr`;
  if (fs % 60_000_000_000_000_000n === 0n) return `${fs / 60_000_000_000_000_000n} min`;
  if (fs % 1_000_000_000_000_000n === 0n) return `${fs / 1_000_000_000_000_000n} sec`;
  if (fs % 1_000_000_000_000n === 0n) return `${fs / 1_000_000_000_000n} ms`;
  if (fs % 1_000_000_000n === 0n) return `${fs / 1_000_000_000n} us`;
  if (fs % 1_000_000n === 0n) return `${fs / 1_000_000n} ns`;
  if (fs % 1_000n === 0n) return `${fs / 1_000n} ps`;
  return `${fs} fs`;
}

export function parseTimeToFs(value: number, unit: string): bigint {
  if (!Number.isFinite(value)) return 0n;
  const multMap: Record<string, bigint> = {
    fs: 1n,
    ps: 1_000n,
    ns: 1_000_000n,
    us: 1_000_000_000n,
    ms: 1_000_000_000_000n,
    sec: 1_000_000_000_000_000n,
    min: 60_000_000_000_000_000n,
    hr: 3_600_000_000_000_000_000n,
  };
  const mult = multMap[unit.toLowerCase()] ?? 1_000_000n;
  const sign = value < 0 ? -1n : 1n;
  const abs = Math.abs(value);
  if (Number.isInteger(abs) && abs <= Number.MAX_SAFE_INTEGER) {
    return sign * BigInt(abs) * mult;
  }
  const intPart = Math.trunc(abs);
  const fracPart = abs - intPart;
  const whole = BigInt(intPart) * mult;
  const fracScale = 1_000_000n;
  const fracFs = (BigInt(Math.round(fracPart * Number(fracScale))) * mult + fracScale / 2n) / fracScale;
  return sign * (whole + fracFs);
}
