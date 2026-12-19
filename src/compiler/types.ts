export interface SourceSpan {
  line: number;      // 1-based
  col: number;       // 1-based
  endLine: number;   // 1-based
  endCol: number;    // 1-based
  offset: number;    // 0-based start char index
  length: number;
}

export type DiagnosticSeverity = 'error' | 'warning' | 'info';

export interface QuickFix {
  title: string;
  replacement: string;
  span: SourceSpan;
}

export interface Diagnostic {
  severity: DiagnosticSeverity;
  code: string;
  message: string;
  hint?: string;
  span: SourceSpan;
  fix?: QuickFix;
}

export type StdLogic = 'U' | 'X' | '0' | '1' | 'Z' | 'W' | 'L' | 'H' | '-';

export const STD_LOGIC_VALUES: readonly StdLogic[] = [
  'U', 'X', '0', '1', 'Z', 'W', 'L', 'H', '-',
];

export type ScalarKind =
  | 'std_logic'
  | 'std_ulogic'
  | 'bit'
  | 'boolean'
  | 'integer'
  | 'real'
  | 'time'
  | 'character'
  | 'severity_level'
  | 'enum';

export type VectorKind =
  | 'std_logic_vector'
  | 'std_ulogic_vector'
  | 'bit_vector'
  | 'unsigned'
  | 'signed'
  | 'string'
  | 'array';

export interface VhdlType {
  kind: 'scalar' | 'vector';
  name: string; // canonical lowercase type name
  scalarKind?: ScalarKind;
  vectorKind?: VectorKind;
  elementType?: VhdlType;
  left?: number;
  right?: number;
  dir?: 'to' | 'downto';
  enumLiterals?: string[];
  rangeLow?: number;
  rangeHigh?: number;
  resolved?: boolean;
}

export type VhdlValue =
  | { kind: 'logic'; type: VhdlType; val: StdLogic }
  | { kind: 'bit'; type: VhdlType; val: '0' | '1' }
  | { kind: 'boolean'; type: VhdlType; val: boolean }
  | { kind: 'integer'; type: VhdlType; val: number }
  | { kind: 'real'; type: VhdlType; val: number }
  | { kind: 'time'; type: VhdlType; fs: bigint }
  | { kind: 'char'; type: VhdlType; val: string }
  | { kind: 'enum'; type: VhdlType; val: string; index: number }
  | {
      kind: 'array';
      type: VhdlType;
      left: number;
      right: number;
      dir: 'to' | 'downto';
      elements: VhdlValue[];
    };

export interface PortInfo {
  name: string;
  mode: 'in' | 'out' | 'inout' | 'buffer';
  type: VhdlType;
  width: number;
  left: number;
  right: number;
  dir: 'to' | 'downto';
  isVector: boolean;
  defaultVal?: VhdlValue;
  span: SourceSpan;
}

export interface SignalInfo {
  id: string;
  name: string;
  fullName: string;
  scope: string;
  kind: 'port' | 'signal' | 'constant';
  mode?: 'in' | 'out' | 'inout' | 'buffer';
  type: VhdlType;
  width: number;
  left: number;
  right: number;
  dir: 'to' | 'downto';
  isVector: boolean;
  initialValue: VhdlValue;
}

export function cloneSpan(s: SourceSpan): SourceSpan {
  return { ...s };
}

export function mergeSpans(a: SourceSpan, b: SourceSpan): SourceSpan {
  const start = a.offset <= b.offset ? a : b;
  const endA = a.offset + a.length;
  const endB = b.offset + b.length;
  const end = endA >= endB ? a : b;
  return {
    line: start.line,
    col: start.col,
    endLine: end.endLine,
    endCol: end.endCol,
    offset: start.offset,
    length: Math.max(0, end.offset + end.length - start.offset),
  };
}
