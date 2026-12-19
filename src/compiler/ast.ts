import { SourceSpan } from './types';

export interface DesignFile {
  units: DesignUnit[];
}

export type DesignUnit =
  | EntityUnit
  | ArchitectureUnit
  | PackageUnit
  | PackageBodyUnit;

export type ContextItem =
  | { kind: 'library'; names: string[]; span: SourceSpan }
  | {
      kind: 'use';
      items: { lib: string; pkg: string; item: string; span: SourceSpan }[];
      span: SourceSpan;
    };

export interface EntityUnit {
  kind: 'entity';
  name: string;
  context: ContextItem[];
  generics: InterfaceDecl[];
  ports: InterfaceDecl[];
  decls: Declaration[];
  span: SourceSpan;
}

export interface ArchitectureUnit {
  kind: 'architecture';
  name: string;
  entityName: string;
  context: ContextItem[];
  decls: Declaration[];
  statements: ConcurrentStmt[];
  span: SourceSpan;
}

export interface PackageUnit {
  kind: 'package';
  name: string;
  context: ContextItem[];
  decls: Declaration[];
  span: SourceSpan;
}

export interface PackageBodyUnit {
  kind: 'package_body';
  name: string;
  context: ContextItem[];
  decls: Declaration[];
  span: SourceSpan;
}

export interface InterfaceDecl {
  names: string[];
  objectClass: 'signal' | 'constant' | 'variable';
  mode: 'in' | 'out' | 'inout' | 'buffer';
  typeRef: TypeRef;
  defaultExpr?: Expr;
  span: SourceSpan;
}

export interface TypeRef {
  name: string;
  range?: DiscreteRange;
  span: SourceSpan;
}

export type DiscreteRange =
  | {
      kind: 'bounds';
      left: Expr;
      dir: 'to' | 'downto';
      right: Expr;
      span: SourceSpan;
    }
  | {
      kind: 'attr';
      target: Expr;
      reverse: boolean;
      arg?: Expr;
      span: SourceSpan;
    };

export type Declaration =
  | {
      kind: 'signal';
      names: string[];
      typeRef: TypeRef;
      initExpr?: Expr;
      span: SourceSpan;
    }
  | {
      kind: 'constant';
      names: string[];
      typeRef: TypeRef;
      initExpr?: Expr;
      span: SourceSpan;
    }
  | {
      kind: 'variable';
      names: string[];
      shared?: boolean;
      typeRef: TypeRef;
      initExpr?: Expr;
      span: SourceSpan;
    }
  | {
      kind: 'type_enum';
      name: string;
      literals: string[];
      span: SourceSpan;
    }
  | {
      kind: 'type_range';
      name: string;
      range: DiscreteRange;
      span: SourceSpan;
    }
  | {
      kind: 'type_array';
      name: string;
      indexRange?: DiscreteRange;
      unconstrainedIndexType?: string;
      elementType: TypeRef;
      span: SourceSpan;
    }
  | {
      kind: 'subtype';
      name: string;
      typeRef: TypeRef;
      span: SourceSpan;
    }
  | {
      kind: 'component';
      name: string;
      generics: InterfaceDecl[];
      ports: InterfaceDecl[];
      span: SourceSpan;
    }
  | {
      kind: 'function';
      name: string;
      params: InterfaceDecl[];
      returnType: TypeRef;
      decls?: Declaration[];
      stmts?: SequentialStmt[];
      isBody: boolean;
      span: SourceSpan;
    }
  | {
      kind: 'procedure';
      name: string;
      params: InterfaceDecl[];
      decls?: Declaration[];
      stmts?: SequentialStmt[];
      isBody: boolean;
      span: SourceSpan;
    };

export interface AssocElem {
  formal?: Expr;
  actual: Expr;
  span: SourceSpan;
}

export type ConcurrentStmt =
  | {
      kind: 'concurrent_assign';
      label?: string;
      target: Expr;
      delayMode?: 'inertial' | 'transport';
      reject?: Expr;
      waveforms: { value: Expr; after?: Expr }[];
      span: SourceSpan;
    }
  | {
      kind: 'conditional_assign';
      label?: string;
      target: Expr;
      branches: { waveforms: { value: Expr; after?: Expr }[]; cond: Expr }[];
      elseWaveforms?: { value: Expr; after?: Expr }[];
      span: SourceSpan;
    }
  | {
      kind: 'selected_assign';
      label?: string;
      selector: Expr;
      target: Expr;
      options: { waveforms: { value: Expr; after?: Expr }[]; choices: Choice[] }[];
      span: SourceSpan;
    }
  | {
      kind: 'process';
      label?: string;
      sensitivity: string[] | 'all' | null;
      decls: Declaration[];
      stmts: SequentialStmt[];
      span: SourceSpan;
    }
  | {
      kind: 'component_inst';
      label: string;
      instKind: 'component' | 'entity';
      targetName: string;
      archName?: string;
      genericMap: AssocElem[];
      portMap: AssocElem[];
      span: SourceSpan;
    }
  | {
      kind: 'for_generate';
      label: string;
      param: string;
      range: DiscreteRange;
      decls: Declaration[];
      stmts: ConcurrentStmt[];
      span: SourceSpan;
    }
  | {
      kind: 'if_generate';
      label: string;
      cond: Expr;
      decls: Declaration[];
      stmts: ConcurrentStmt[];
      span: SourceSpan;
    }
  | {
      kind: 'concurrent_assert';
      label?: string;
      cond: Expr;
      report?: Expr;
      severity?: Expr;
      span: SourceSpan;
    }
  | {
      kind: 'concurrent_proc_call';
      label?: string;
      name: string;
      args: AssocElem[];
      span: SourceSpan;
    };

export type SequentialStmt =
  | {
      kind: 'signal_assign';
      target: Expr;
      delayMode?: 'inertial' | 'transport';
      reject?: Expr;
      waveforms: { value: Expr; after?: Expr }[];
      span: SourceSpan;
    }
  | {
      kind: 'variable_assign';
      target: Expr;
      value: Expr;
      span: SourceSpan;
    }
  | {
      kind: 'if';
      branches: { cond: Expr; stmts: SequentialStmt[] }[];
      elseStmts?: SequentialStmt[];
      span: SourceSpan;
    }
  | {
      kind: 'case';
      expr: Expr;
      whens: { choices: Choice[]; stmts: SequentialStmt[] }[];
      span: SourceSpan;
    }
  | {
      kind: 'for_loop';
      label?: string;
      param: string;
      range: DiscreteRange;
      stmts: SequentialStmt[];
      span: SourceSpan;
    }
  | {
      kind: 'while_loop';
      label?: string;
      cond: Expr;
      stmts: SequentialStmt[];
      span: SourceSpan;
    }
  | {
      kind: 'loop';
      label?: string;
      stmts: SequentialStmt[];
      span: SourceSpan;
    }
  | {
      kind: 'wait';
      on?: string[];
      until?: Expr;
      forExpr?: Expr;
      span: SourceSpan;
    }
  | {
      kind: 'assert';
      cond: Expr;
      report?: Expr;
      severity?: Expr;
      span: SourceSpan;
    }
  | {
      kind: 'report';
      report: Expr;
      severity?: Expr;
      span: SourceSpan;
    }
  | {
      kind: 'proc_call';
      name: string;
      args: AssocElem[];
      span: SourceSpan;
    }
  | { kind: 'next'; label?: string; cond?: Expr; span: SourceSpan }
  | { kind: 'exit'; label?: string; cond?: Expr; span: SourceSpan }
  | { kind: 'return'; value?: Expr; span: SourceSpan }
  | { kind: 'null'; span: SourceSpan };

export type Choice =
  | { kind: 'others'; span: SourceSpan }
  | { kind: 'expr'; expr: Expr; span: SourceSpan }
  | { kind: 'range'; range: DiscreteRange; span: SourceSpan };

export type Expr =
  | { kind: 'ident'; name: string; span: SourceSpan }
  | { kind: 'int'; value: number; raw: string; span: SourceSpan }
  | { kind: 'real'; value: number; raw: string; span: SourceSpan }
  | { kind: 'char'; value: string; span: SourceSpan }
  | { kind: 'string'; value: string; span: SourceSpan }
  | { kind: 'bit_string'; base: 'B' | 'O' | 'X' | 'D'; bits: string; width?: number; signed?: boolean; span: SourceSpan }
  | { kind: 'time'; value: number; unit: string; span: SourceSpan }
  | { kind: 'open'; span: SourceSpan }
  | { kind: 'unary'; op: string; expr: Expr; span: SourceSpan }
  | { kind: 'binary'; op: string; left: Expr; right: Expr; span: SourceSpan }
  | { kind: 'paren'; expr: Expr; span: SourceSpan }
  | { kind: 'call_or_index'; target: Expr; args: AssocElem[]; span: SourceSpan }
  | { kind: 'slice'; target: Expr; range: DiscreteRange; span: SourceSpan }
  | { kind: 'attribute'; target: Expr; attr: string; arg?: Expr; span: SourceSpan }
  | { kind: 'selected'; target: Expr; member: string; span: SourceSpan }
  | {
      kind: 'aggregate';
      elements: { choices?: Choice[]; value: Expr; span: SourceSpan }[];
      span: SourceSpan;
    }
  | { kind: 'qualified'; typeName: string; expr: Expr; span: SourceSpan };
