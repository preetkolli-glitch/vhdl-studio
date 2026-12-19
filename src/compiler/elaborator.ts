import {
  ArchitectureUnit,
  AssocElem,
  ConcurrentStmt,
  ContextItem,
  Declaration,
  DesignFile,
  EntityUnit,
  Expr,
  PackageBodyUnit,
  PackageUnit,
  SequentialStmt,
  TypeRef,
} from './ast';
import { coerceToTargetType, evalDiscreteRange, evalExpr, EvalEnv } from './evaluator';
import {
  computeRangeLength,
  createDefaultLibraryContext,
  defaultValueForType,
  hasPackage,
  hasTypeVisibility,
  KNOWN_LIBRARIES,
  LibraryContext,
  makeVectorType,
  TYPE_BIT,
  TYPE_BOOLEAN,
  TYPE_CHARACTER,
  TYPE_INTEGER,
  TYPE_NATURAL,
  TYPE_POSITIVE,
  TYPE_REAL,
  TYPE_SEVERITY_LEVEL,
  TYPE_STD_LOGIC,
  TYPE_STD_ULOGIC,
  TYPE_TIME,
} from './libraries';
import { Diagnostic, PortInfo, SignalInfo, SourceSpan, VhdlType, VhdlValue } from './types';

export interface ElaboratedProcess {
  id: string;
  label?: string;
  scope: string;
  libCtx: LibraryContext;
  sensitivity: string[] | 'all' | null; // canonical signal IDs
  isSequentialClocked: boolean;
  decls: Declaration[];
  stmts: SequentialStmt[];
  /** Maps local identifier (lowercase) -> canonical signal ID */
  signalMap: Map<string, string>;
  /** Local constants visible in this scope */
  constants: Map<string, VhdlValue>;
  /** Local types visible in this scope */
  types: Map<string, VhdlType>;
  /** User functions visible in this scope */
  functions: Map<string, Extract<Declaration, { kind: 'function' }>>;
  /** Port/slice drivers for component port map bridges */
  bridgeTarget?: {
    targetExpr: Expr;
    targetScopeSignalMap: Map<string, string>;
    targetConstants: Map<string, VhdlValue>;
    targetLibCtx: LibraryContext;
    targetTypes: Map<string, VhdlType>;
    sourceExpr: Expr;
    sourceScopeSignalMap: Map<string, string>;
    sourceConstants: Map<string, VhdlValue>;
    sourceLibCtx: LibraryContext;
    sourceTypes: Map<string, VhdlType>;
    /** Opposing bridge driver ID to exclude when resolving inout ports */
    excludeDriverId?: string;
  };
  span: SourceSpan;
}

export interface ElaboratedInstance {
  label: string;
  entityName: string;
  archName: string;
  scope: string;
  ports: PortInfo[];
  portBindings: { portName: string; mode: PortInfo['mode']; actualName: string; signalId?: string }[];
  children: ElaboratedInstance[];
  span: SourceSpan;
}

export interface ElaboratedDesign {
  topEntity: string;
  topArchitecture: string;
  availableEntities: { name: string; portCount: number; hasArch: boolean }[];
  isTestbench: boolean;
  ports: PortInfo[];
  signals: Map<string, SignalInfo>;
  signalOrder: string[];
  processes: ElaboratedProcess[];
  rootInstance: ElaboratedInstance;
  diagnostics: Diagnostic[];
  archAst?: ArchitectureUnit;
  topScopeSignalMap: Map<string, string>;
  topConstants: Map<string, VhdlValue>;
  topTypes: Map<string, VhdlType>;
  topLibCtx: LibraryContext;
}

const BUILTIN_FUNCTIONS = new Set([
  'rising_edge', 'falling_edge', 'to_integer', 'to_unsigned', 'to_signed',
  'unsigned', 'signed', 'std_logic_vector', 'std_ulogic_vector', 'bit_vector',
  'to_bit', 'to_bitvector', 'to_stdulogic', 'to_stdlogicvector', 'to_stdulogicvector',
  'to_x01', 'to_ux01', 'to_x01z', 'is_x', 'resize', 'shift_left', 'shift_right',
  'rotate_left', 'rotate_right', 'std_match', 'conv_integer', 'conv_std_logic_vector',
  'conv_unsigned', 'conv_signed', 'and_reduce', 'or_reduce', 'xor_reduce',
  'nand_reduce', 'nor_reduce', 'xnor_reduce', 'to_string', 'to_hstring', 'to_bstring',
  'ceil', 'floor', 'round', 'log2', 'sqrt', 'sin', 'cos', 'integer', 'real',
  'write', 'writeline', 'read', 'readline',
]);

export function resolveTypeByName(
  name: string,
  customTypes?: Map<string, VhdlType>
): VhdlType | undefined {
  const lower = name.toLowerCase();
  const base = lower.includes('.') ? lower.split('.').pop()! : lower;
  const custom = customTypes?.get(lower) ?? customTypes?.get(base);
  if (custom) return custom;
  switch (base) {
    case 'std_logic':
      return TYPE_STD_LOGIC;
    case 'std_ulogic':
      return TYPE_STD_ULOGIC;
    case 'bit':
      return TYPE_BIT;
    case 'boolean':
      return TYPE_BOOLEAN;
    case 'integer':
      return TYPE_INTEGER;
    case 'natural':
      return TYPE_NATURAL;
    case 'positive':
      return TYPE_POSITIVE;
    case 'real':
      return TYPE_REAL;
    case 'time':
      return TYPE_TIME;
    case 'character':
      return TYPE_CHARACTER;
    case 'severity_level':
      return TYPE_SEVERITY_LEVEL;
    case 'std_logic_vector':
      return makeVectorType('std_logic_vector', -1, 'downto', 0);
    case 'std_ulogic_vector':
      return makeVectorType('std_ulogic_vector', -1, 'downto', 0);
    case 'bit_vector':
      return makeVectorType('bit_vector', -1, 'downto', 0);
    case 'unsigned':
      return makeVectorType('unsigned', -1, 'downto', 0);
    case 'signed':
      return makeVectorType('signed', -1, 'downto', 0);
    case 'string':
      return makeVectorType('string', 1, 'to', 0);
    default:
      return undefined;
  }
}

export function elaborateDesign(
  ast: DesignFile,
  sourceText: string,
  parseDiagnostics: Diagnostic[],
  preferredTopEntity?: string
): ElaboratedDesign {
  const diagnostics: Diagnostic[] = [...parseDiagnostics];

  const entities = new Map<string, EntityUnit>();
  const architectures = new Map<string, ArchitectureUnit[]>();
  const packages = new Map<string, PackageUnit>();
  const packageBodies = new Map<string, PackageBodyUnit>();

  for (const unit of ast.units) {
    if (unit.kind === 'entity') {
      entities.set(unit.name.toLowerCase(), unit);
    } else if (unit.kind === 'architecture') {
      const key = unit.entityName.toLowerCase();
      const list = architectures.get(key) ?? [];
      list.push(unit);
      architectures.set(key, list);
    } else if (unit.kind === 'package') {
      packages.set(unit.name.toLowerCase(), unit);
    } else if (unit.kind === 'package_body') {
      packageBodies.set(unit.name.toLowerCase(), unit);
    }
  }

  // Check architectures without entity
  for (const [entKey, archList] of architectures.entries()) {
    if (!entities.has(entKey)) {
      for (const a of archList) {
        diagnostics.push({
          severity: 'error',
          code: 'ELAB001',
          message: `Architecture '${a.name}' refers to unknown entity '${a.entityName}'.`,
          hint: `Make sure "entity ${a.entityName} is ... end entity;" is declared before or in this file.`,
          span: a.span,
        });
      }
    }
  }

  // Determine available entities and root entities
  const instantiatedEntities = new Set<string>();
  for (const archList of architectures.values()) {
    for (const a of archList) {
      collectInstantiatedNames(a.statements, instantiatedEntities);
    }
  }

  const availableEntities = [...entities.values()].map((e) => ({
    name: e.name,
    portCount: e.ports.reduce((acc, p) => acc + p.names.length, 0),
    hasArch: (architectures.get(e.name.toLowerCase())?.length ?? 0) > 0,
  }));

  if (entities.size === 0) {
    if (diagnostics.filter((d) => d.severity === 'error').length === 0) {
      diagnostics.push({
        severity: 'error',
        code: 'ELAB000',
        message: 'No VHDL entity found in file.',
        hint: 'Start with: library ieee; use ieee.std_logic_1164.all; entity my_circuit is port (...); end entity;',
        span: { line: 1, col: 1, endLine: 1, endCol: 1, offset: 0, length: 0 },
      });
    }
    return createEmptyDesign(diagnostics, availableEntities);
  }

  let topEnt: EntityUnit | undefined;
  if (preferredTopEntity && entities.has(preferredTopEntity.toLowerCase())) {
    topEnt = entities.get(preferredTopEntity.toLowerCase());
  } else {
    // Pick root entity (not instantiated by another)
    const roots = [...entities.values()].filter(
      (e) => !instantiatedEntities.has(e.name.toLowerCase())
    );
    // If multiple roots, prefer one with architecture and ports, or the last root
    const rootsWithArch = roots.filter((e) => (architectures.get(e.name.toLowerCase())?.length ?? 0) > 0);
    topEnt = rootsWithArch[rootsWithArch.length - 1] ?? roots[0] ?? [...entities.values()][0];
  }

  if (!topEnt) {
    return createEmptyDesign(diagnostics, availableEntities);
  }

  const topArchList = architectures.get(topEnt.name.toLowerCase()) ?? [];
  const topArch = topArchList[0];
  if (!topArch) {
    diagnostics.push({
      severity: 'warning',
      code: 'ELAB007',
      message: `Entity '${topEnt.name}' has no architecture body.`,
      hint: `Add: architecture rtl of ${topEnt.name} is begin ... end architecture;`,
      span: topEnt.span,
    });
  }

  const elaborator = new Elaborator(entities, architectures, packages, packageBodies, sourceText, diagnostics);
  return elaborator.build(topEnt, topArch, availableEntities);
}

function collectInstantiatedNames(stmts: ConcurrentStmt[], out: Set<string>): void {
  for (const s of stmts) {
    if (s.kind === 'component_inst') {
      const clean = s.targetName.includes('.')
        ? s.targetName.split('.').pop()!.toLowerCase()
        : s.targetName.toLowerCase();
      out.add(clean);
    } else if (s.kind === 'for_generate' || s.kind === 'if_generate') {
      collectInstantiatedNames(s.stmts, out);
    }
  }
}

function createEmptyDesign(
  diagnostics: Diagnostic[],
  availableEntities: { name: string; portCount: number; hasArch: boolean }[]
): ElaboratedDesign {
  return {
    topEntity: '',
    topArchitecture: '',
    availableEntities,
    isTestbench: false,
    ports: [],
    signals: new Map(),
    signalOrder: [],
    processes: [],
    rootInstance: {
      label: 'top',
      entityName: '',
      archName: '',
      scope: '',
      ports: [],
      portBindings: [],
      children: [],
      span: { line: 1, col: 1, endLine: 1, endCol: 1, offset: 0, length: 0 },
    },
    diagnostics,
    topScopeSignalMap: new Map(),
    topConstants: new Map(),
    topTypes: new Map(),
    topLibCtx: createDefaultLibraryContext(),
  };
}

class Elaborator {
  private signals = new Map<string, SignalInfo>();
  private signalOrder: string[] = [];
  private processes: ElaboratedProcess[] = [];
  private procCounter = 0;
  private activeStack: string[] = [];

  constructor(
    private readonly entities: Map<string, EntityUnit>,
    private readonly architectures: Map<string, ArchitectureUnit[]>,
    private readonly packages: Map<string, PackageUnit>,
    private readonly packageBodies: Map<string, PackageBodyUnit>,
    private readonly sourceText: string,
    private readonly diagnostics: Diagnostic[]
  ) {}

  public build(
    topEnt: EntityUnit,
    topArch: ArchitectureUnit | undefined,
    availableEntities: { name: string; portCount: number; hasArch: boolean }[]
  ): ElaboratedDesign {
    const topResult = this.elaborateInstance(
      'top',
      '',
      topEnt,
      topArch,
      [],
      [],
      new Map(),
      new Map(),
      new Map(),
      createDefaultLibraryContext()
    );

    const isTestbench = topResult.ports.length === 0;

    // Post-elaboration checks on top entity outputs and signal drivers
    this.runPostElaborationChecks(topResult.ports);

    return {
      topEntity: topEnt.name,
      topArchitecture: topArch?.name ?? '',
      availableEntities,
      isTestbench,
      ports: topResult.ports,
      signals: this.signals,
      signalOrder: this.signalOrder,
      processes: this.processes,
      rootInstance: topResult.instance,
      diagnostics: this.diagnostics,
      archAst: topArch,
      topScopeSignalMap: topResult.signalMap,
      topConstants: topResult.constants,
      topTypes: topResult.types,
      topLibCtx: topResult.libCtx,
    };
  }

  private buildLibContext(context: ContextItem[], inherited?: LibraryContext): LibraryContext {
    const ctx = inherited
      ? {
          declaredLibraries: new Set(inherited.declaredLibraries),
          importedPackages: new Set(inherited.importedPackages),
          importedItems: new Set(inherited.importedItems),
        }
      : createDefaultLibraryContext();

    for (const item of context) {
      if (item.kind === 'library') {
        for (const lib of item.names) {
          if (!KNOWN_LIBRARIES[lib]) {
            this.diagnostics.push({
              severity: 'warning',
              code: 'ELAB002',
              message: `Unknown library '${lib}'. Standard libraries are 'ieee', 'std', and 'work'.`,
              hint: "Use 'library ieee;' to import IEEE digital logic packages.",
              span: item.span,
            });
          }
          ctx.declaredLibraries.add(lib);
        }
      } else if (item.kind === 'use') {
        for (const u of item.items) {
          const fullPkg = `${u.lib}.${u.pkg}`;
          if (u.lib !== 'work' && !ctx.declaredLibraries.has(u.lib)) {
            this.diagnostics.push({
              severity: 'error',
              code: 'ELAB008',
              message: `Library '${u.lib}' used without 'library ${u.lib};' declaration.`,
              hint: `Add "library ${u.lib};" above "use ${fullPkg}.${u.item};".`,
              span: u.span,
              fix: {
                title: `Add 'library ${u.lib};'`,
                replacement: `library ${u.lib};\nuse ${fullPkg}.${u.item};`,
                span: u.span,
              },
            });
            ctx.declaredLibraries.add(u.lib);
          }

          if (u.lib !== 'work') {
            const knownPkgs = KNOWN_LIBRARIES[u.lib] ?? [];
            if (!knownPkgs.includes(u.pkg)) {
              this.diagnostics.push({
                severity: 'warning',
                code: 'ELAB003',
                message: `Unknown package '${fullPkg}'.`,
                hint:
                  u.lib === 'ieee'
                    ? 'Common IEEE packages: std_logic_1164, numeric_std, std_logic_unsigned, std_logic_signed, std_logic_arith, math_real.'
                    : 'Standard packages: std.standard, std.textio.',
                span: u.span,
              });
            }
          }

          if (u.item === 'all') {
            ctx.importedPackages.add(fullPkg);
          } else {
            ctx.importedItems.add(`${fullPkg}.${u.item}`);
          }
        }
      }
    }

    return ctx;
  }

  private resolveTypeRef(
    typeRef: TypeRef,
    libCtx: LibraryContext,
    constants: Map<string, VhdlValue>,
    types: Map<string, VhdlType>,
    signalMap: Map<string, string>,
    reportMissingLib = true
  ): VhdlType {
    const rawName = typeRef.name.toLowerCase();
    const baseName = rawName.includes('.') ? rawName.split('.').pop()! : rawName;

    // Check IEEE library visibility for std_logic / numeric_std types
    if (
      reportMissingLib &&
      (baseName === 'std_logic' ||
        baseName === 'std_ulogic' ||
        baseName === 'std_logic_vector' ||
        baseName === 'std_ulogic_vector') &&
      !hasTypeVisibility(libCtx, baseName)
    ) {
      const insertMatch = /library\s+ieee\s*;\s*\r?\n?/i.exec(this.sourceText);
      const insertOffset = insertMatch ? insertMatch.index + insertMatch[0].length : 0;
      const insertSpan: SourceSpan = {
        line: 1,
        col: 1,
        endLine: 1,
        endCol: 1,
        offset: insertOffset,
        length: 0,
      };
      const prefix = !libCtx.declaredLibraries.has('ieee')
        ? 'library ieee;\nuse ieee.std_logic_1164.all;\n'
        : 'use ieee.std_logic_1164.all;\n';
      this.diagnostics.push({
        severity: 'error',
        code: 'ELAB004',
        message: `Type '${typeRef.name}' requires IEEE std_logic_1164 package.`,
        hint: 'Add "library ieee; use ieee.std_logic_1164.all;" at the top of your file.',
        span: typeRef.span,
        fix: {
          title: 'Import ieee.std_logic_1164.all',
          replacement: prefix,
          span: insertSpan,
        },
      });
    }

    if (
      reportMissingLib &&
      (baseName === 'unsigned' || baseName === 'signed') &&
      !hasTypeVisibility(libCtx, baseName)
    ) {
      const insertSpan: SourceSpan = { line: 1, col: 1, endLine: 1, endCol: 1, offset: 0, length: 0 };
      this.diagnostics.push({
        severity: 'error',
        code: 'ELAB005',
        message: `Type '${typeRef.name}' requires IEEE numeric_std (or std_logic_arith).`,
        hint: 'Add "use ieee.numeric_std.all;" after "use ieee.std_logic_1164.all;".',
        span: typeRef.span,
        fix: {
          title: 'Import ieee.numeric_std.all',
          replacement: 'library ieee;\nuse ieee.std_logic_1164.all;\nuse ieee.numeric_std.all;\n',
          span: insertSpan,
        },
      });
    }

    const env = this.makeConstEvalEnv(libCtx, constants, types, signalMap);

    // Built-in scalar types
    if (baseName === 'std_logic') return TYPE_STD_LOGIC;
    if (baseName === 'std_ulogic') return TYPE_STD_ULOGIC;
    if (baseName === 'bit') return TYPE_BIT;
    if (baseName === 'boolean') return TYPE_BOOLEAN;
    if (baseName === 'real') return TYPE_REAL;
    if (baseName === 'time') return TYPE_TIME;
    if (baseName === 'character') return TYPE_CHARACTER;
    if (baseName === 'severity_level') return TYPE_SEVERITY_LEVEL;

    if (baseName === 'integer' || baseName === 'natural' || baseName === 'positive') {
      const baseT =
        baseName === 'natural' ? TYPE_NATURAL : baseName === 'positive' ? TYPE_POSITIVE : TYPE_INTEGER;
      if (typeRef.range) {
        const r = evalDiscreteRange(typeRef.range, env);
        return {
          ...baseT,
          rangeLow: Math.min(r.left, r.right),
          rangeHigh: Math.max(r.left, r.right),
        };
      }
      return baseT;
    }

    if (
      baseName === 'std_logic_vector' ||
      baseName === 'std_ulogic_vector' ||
      baseName === 'bit_vector' ||
      baseName === 'unsigned' ||
      baseName === 'signed' ||
      baseName === 'string'
    ) {
      if (typeRef.range) {
        const r = evalDiscreteRange(typeRef.range, env);
        return makeVectorType(baseName, r.left, r.dir, r.right);
      }
      return makeVectorType(baseName, 0, 'downto', 0);
    }

    const custom = types.get(baseName);
    if (custom) {
      if (typeRef.range && custom.kind === 'vector') {
        const r = evalDiscreteRange(typeRef.range, env);
        return { ...custom, left: r.left, dir: r.dir, right: r.right };
      }
      return custom;
    }

    this.diagnostics.push({
      severity: 'error',
      code: 'SEM004',
      message: `Unknown type '${typeRef.name}'.`,
      hint: 'Common types are: std_logic, std_logic_vector(N downto 0), unsigned, signed, integer, bit, boolean.',
      span: typeRef.span,
    });
    return TYPE_STD_LOGIC;
  }

  private makeConstEvalEnv(
    libCtx: LibraryContext,
    constants: Map<string, VhdlValue>,
    types: Map<string, VhdlType>,
    signalMap: Map<string, string>,
    functions?: Map<string, Extract<Declaration, { kind: 'function' }>>
  ): EvalEnv {
    return {
      libCtx,
      currentTimeFs: 0n,
      readSignal: (name: string) => {
        const id = signalMap.get(name.toLowerCase());
        if (!id) return undefined;
        const info = this.signals.get(id);
        if (!info) return undefined;
        return {
          value: info.initialValue,
          lastValue: info.initialValue,
          changedThisDelta: false,
          type: info.type,
        };
      },
      readVarOrConst: (name: string) => constants.get(name.toLowerCase()),
      resolveType: (name: string) => resolveTypeByName(name, types),
      callUserFunction: functions
        ? (fnName, args) => {
            const fn = functions.get(fnName.toLowerCase());
            if (!fn || !fn.stmts) return undefined;
            return this.evalPureFunction(fn, args, libCtx, constants, types, signalMap, functions);
          }
        : undefined,
    };
  }

  private evalPureFunction(
    fn: Extract<Declaration, { kind: 'function' }>,
    args: VhdlValue[],
    libCtx: LibraryContext,
    constants: Map<string, VhdlValue>,
    types: Map<string, VhdlType>,
    signalMap: Map<string, string>,
    functions: Map<string, Extract<Declaration, { kind: 'function' }>>
  ): VhdlValue | undefined {
    const localConsts = new Map(constants);
    let idx = 0;
    for (const p of fn.params) {
      for (const n of p.names) {
        if (idx < args.length) localConsts.set(n.toLowerCase(), args[idx]);
        idx++;
      }
    }
    const env = this.makeConstEvalEnv(libCtx, localConsts, types, signalMap, functions);
    for (const s of fn.stmts ?? []) {
      if (s.kind === 'return' && s.value) {
        return evalExpr(s.value, env);
      }
    }
    return undefined;
  }

  private elaborateInstance(
    label: string,
    scope: string,
    entity: EntityUnit,
    arch: ArchitectureUnit | undefined,
    genericOverrides: AssocElem[],
    portBindingsRaw: {
      assoc: AssocElem[];
      parentSignalMap: Map<string, string>;
      parentConstants: Map<string, VhdlValue>;
      parentLibCtx: LibraryContext;
      parentTypes: Map<string, VhdlType>;
    }[],
    parentConstants: Map<string, VhdlValue>,
    parentTypes: Map<string, VhdlType>,
    parentSignalMap: Map<string, string>,
    parentLibCtx: LibraryContext
  ): {
    instance: ElaboratedInstance;
    ports: PortInfo[];
    signalMap: Map<string, string>;
    constants: Map<string, VhdlValue>;
    types: Map<string, VhdlType>;
    libCtx: LibraryContext;
  } {
    const entKey = entity.name.toLowerCase();
    if (this.activeStack.includes(entKey)) {
      this.diagnostics.push({
        severity: 'error',
        code: 'ELAB009',
        message: `Circular component instantiation detected involving '${entity.name}'.`,
        hint: 'An entity cannot instantiate itself directly or indirectly.',
        span: entity.span,
      });
      return {
        instance: {
          label,
          entityName: entity.name,
          archName: arch?.name ?? '',
          scope,
          ports: [],
          portBindings: [],
          children: [],
          span: entity.span,
        },
        ports: [],
        signalMap: new Map(),
        constants: new Map(),
        types: new Map(),
        libCtx: parentLibCtx,
      };
    }
    this.activeStack.push(entKey);

    try {
      const libCtx = this.buildLibContext(
        [...entity.context, ...(arch?.context ?? [])],
        undefined
      );

      const signalMap = new Map<string, string>();
      const constants = new Map<string, VhdlValue>();
      const types = new Map<string, VhdlType>();
      const functions = new Map<string, Extract<Declaration, { kind: 'function' }>>();

      // Load any work packages and package bodies into scope if `use work.pkg.all` was specified
      for (const pkgPath of libCtx.importedPackages) {
        if (pkgPath.startsWith('work.')) {
          const pkgName = pkgPath.slice(5);
          const pkgAst = this.packages.get(pkgName);
          if (pkgAst) {
            this.processDeclarations(pkgAst.decls, scope, libCtx, constants, types, signalMap, functions);
          }
          const pkgBody = this.packageBodies.get(pkgName);
          if (pkgBody) {
            this.processDeclarations(pkgBody.decls, scope, libCtx, constants, types, signalMap, functions);
          }
        }
      }

      // Generics
      const genericList: { name: string; defaultExpr?: Expr; typeRef: TypeRef }[] = [];
      for (const g of entity.generics) {
        for (const n of g.names) {
          genericList.push({ name: n, defaultExpr: g.defaultExpr, typeRef: g.typeRef });
        }
      }
      // Apply generic overrides
      for (let gi = 0; gi < genericList.length; gi++) {
        const gen = genericList[gi];
        const gType = this.resolveTypeRef(gen.typeRef, libCtx, constants, types, signalMap);
        let val = defaultValueForType(gType);
        const namedOverride = genericOverrides.find(
          (o) => o.formal?.kind === 'ident' && o.formal.name.toLowerCase() === gen.name.toLowerCase()
        );
        const posOverride = !genericOverrides[gi]?.formal ? genericOverrides[gi] : undefined;
        const overrideElem = namedOverride ?? posOverride;
        if (overrideElem) {
          const pEnv = this.makeConstEvalEnv(parentLibCtx, parentConstants, parentTypes, parentSignalMap);
          val = coerceToTargetType(evalExpr(overrideElem.actual, pEnv, gType), gType);
        } else if (gen.defaultExpr) {
          const env = this.makeConstEvalEnv(libCtx, constants, types, signalMap);
          val = coerceToTargetType(evalExpr(gen.defaultExpr, env, gType), gType);
        }
        constants.set(gen.name.toLowerCase(), val);
      }

      // Entity declarations & Ports
      this.processDeclarations(entity.decls, scope, libCtx, constants, types, signalMap, functions);
      const ports: PortInfo[] = [];

      for (const p of entity.ports) {
        const pType = this.resolveTypeRef(p.typeRef, libCtx, constants, types, signalMap);
        const env = this.makeConstEvalEnv(libCtx, constants, types, signalMap);
        let initVal = p.defaultExpr
          ? coerceToTargetType(evalExpr(p.defaultExpr, env, pType), pType)
          : defaultValueForType(pType);
        if (p.mode === 'in' && !p.defaultExpr) {
          // Initialize top-level input ports cleanly to '0' if top entity (or 'U' internally until driven)
          if (scope === '') {
            initVal = defaultZeroForInteractive(pType);
          }
        }

        const isVec = pType.kind === 'vector' && pType.vectorKind !== 'string';
        const left = pType.left ?? 0;
        const right = pType.right ?? 0;
        const dir = pType.dir ?? 'downto';
        const width = isVec ? computeRangeLength(left, dir, right) : 1;

        for (const name of p.names) {
          const id = scope ? `${scope}.${name}` : name;
          signalMap.set(name.toLowerCase(), id);
          this.signals.set(id, {
            id,
            name,
            fullName: id,
            scope,
            kind: 'port',
            mode: p.mode,
            type: pType,
            width,
            left,
            right,
            dir,
            isVector: isVec,
            initialValue: initVal,
          });
          this.signalOrder.push(id);
          ports.push({
            name,
            mode: p.mode,
            type: pType,
            width,
            left,
            right,
            dir,
            isVector: isVec,
            defaultVal: initVal,
            span: p.span,
          });
        }
      }

      // Bind port map bridges if this is a child instance
      const portBindings: ElaboratedInstance['portBindings'] = [];
      if (portBindingsRaw.length > 0) {
        const { assoc, parentSignalMap: pSigMap, parentConstants: pConsts, parentLibCtx: pLib, parentTypes: pTypes } = portBindingsRaw[0];
        let posIdx = 0;
        for (const elem of assoc) {
          let targetPort: PortInfo | undefined;
          let targetSlice: Expr | undefined;
          if (elem.formal) {
            if (elem.formal.kind === 'ident') {
              const formalName = elem.formal.name.toLowerCase();
              targetPort = ports.find((pr) => pr.name.toLowerCase() === formalName);
            } else if (elem.formal.kind === 'call_or_index' || elem.formal.kind === 'slice') {
              const fn = elem.formal.target.kind === 'ident' ? elem.formal.target.name.toLowerCase() : '';
              targetPort = ports.find((pr) => pr.name.toLowerCase() === fn);
              targetSlice = elem.formal;
            }
          } else {
            targetPort = ports[posIdx];
          }
          posIdx++;

          if (!targetPort) continue;
          const childSigId = signalMap.get(targetPort.name.toLowerCase());
          const actualName = exprToLabel(elem.actual);
          const actualSigId =
            elem.actual.kind === 'ident'
              ? pSigMap.get(elem.actual.name.toLowerCase())
              : undefined;
          portBindings.push({
            portName: targetPort.name,
            mode: targetPort.mode,
            actualName,
            signalId: actualSigId ?? childSigId,
          });

          if (elem.actual.kind === 'open') continue;

          const inBridgeId =
            targetPort.mode === 'in' || targetPort.mode === 'inout'
              ? `bridge_${++this.procCounter}`
              : undefined;
          const outBridgeId =
            targetPort.mode === 'out' || targetPort.mode === 'buffer' || targetPort.mode === 'inout'
              ? `bridge_${++this.procCounter}`
              : undefined;

          if (inBridgeId) {
            const targetExpr: Expr = targetSlice ?? {
              kind: 'ident',
              name: targetPort.name,
              span: elem.span,
            };
            this.processes.push({
              id: inBridgeId,
              scope,
              libCtx,
              sensitivity: collectSensitivityIds(elem.actual, pSigMap),
              isSequentialClocked: false,
              decls: [],
              stmts: [],
              signalMap,
              constants,
              types,
              functions,
              bridgeTarget: {
                targetExpr,
                targetScopeSignalMap: signalMap,
                targetConstants: constants,
                targetLibCtx: libCtx,
                targetTypes: types,
                sourceExpr: elem.actual,
                sourceScopeSignalMap: pSigMap,
                sourceConstants: pConsts,
                sourceLibCtx: pLib,
                sourceTypes: pTypes,
                excludeDriverId: targetPort.mode === 'inout' ? outBridgeId : undefined,
              },
              span: elem.span,
            });
          }

          if (outBridgeId) {
            const srcExpr: Expr = targetSlice ?? {
              kind: 'ident',
              name: targetPort.name,
              span: elem.span,
            };
            this.processes.push({
              id: outBridgeId,
              scope,
              libCtx: pLib,
              sensitivity: childSigId ? [childSigId] : [],
              isSequentialClocked: false,
              decls: [],
              stmts: [],
              signalMap: pSigMap,
              constants: pConsts,
              types: pTypes,
              functions,
              bridgeTarget: {
                targetExpr: elem.actual,
                targetScopeSignalMap: pSigMap,
                targetConstants: pConsts,
                targetLibCtx: pLib,
                targetTypes: pTypes,
                sourceExpr: srcExpr,
                sourceScopeSignalMap: signalMap,
                sourceConstants: constants,
                sourceLibCtx: libCtx,
                sourceTypes: types,
                excludeDriverId: targetPort.mode === 'inout' ? inBridgeId : undefined,
              },
              span: elem.span,
            });
          }
        }
      }

      const children: ElaboratedInstance[] = [];

      if (arch) {
        this.processDeclarations(arch.decls, scope, libCtx, constants, types, signalMap, functions);
        this.elaborateConcurrentStmts(
          arch.statements,
          scope,
          libCtx,
          constants,
          types,
          signalMap,
          functions,
          children,
          ports
        );
      }

      return {
        instance: {
          label,
          entityName: entity.name,
          archName: arch?.name ?? '',
          scope,
          ports,
          portBindings,
          children,
          span: entity.span,
        },
        ports,
        signalMap,
        constants,
        types,
        libCtx,
      };
    } finally {
      this.activeStack.pop();
    }
  }

  private processDeclarations(
    decls: Declaration[],
    scope: string,
    libCtx: LibraryContext,
    constants: Map<string, VhdlValue>,
    types: Map<string, VhdlType>,
    signalMap: Map<string, string>,
    functions: Map<string, Extract<Declaration, { kind: 'function' }>>
  ): void {
    for (const d of decls) {
      if (d.kind === 'type_enum') {
        const enumType: VhdlType = {
          kind: 'scalar',
          name: d.name.toLowerCase(),
          scalarKind: 'enum',
          enumLiterals: d.literals,
        };
        types.set(d.name.toLowerCase(), enumType);
        d.literals.forEach((lit, idx) => {
          constants.set(lit.toLowerCase(), {
            kind: 'enum',
            type: enumType,
            val: lit,
            index: idx,
          });
        });
      } else if (d.kind === 'type_range') {
        const env = this.makeConstEvalEnv(libCtx, constants, types, signalMap, functions);
        const r = evalDiscreteRange(d.range, env);
        types.set(d.name.toLowerCase(), {
          kind: 'scalar',
          name: d.name.toLowerCase(),
          scalarKind: 'integer',
          rangeLow: Math.min(r.left, r.right),
          rangeHigh: Math.max(r.left, r.right),
        });
      } else if (d.kind === 'type_array') {
        const elemType = this.resolveTypeRef(d.elementType, libCtx, constants, types, signalMap);
        const env = this.makeConstEvalEnv(libCtx, constants, types, signalMap, functions);
        const r = d.indexRange ? evalDiscreteRange(d.indexRange, env) : { left: 0, dir: 'to' as const, right: 0 };
        types.set(d.name.toLowerCase(), {
          kind: 'vector',
          name: d.name.toLowerCase(),
          vectorKind: 'array',
          elementType: elemType,
          left: r.left,
          dir: r.dir,
          right: r.right,
        });
      } else if (d.kind === 'subtype') {
        const t = this.resolveTypeRef(d.typeRef, libCtx, constants, types, signalMap);
        types.set(d.name.toLowerCase(), t);
      } else if (d.kind === 'constant') {
        const t = this.resolveTypeRef(d.typeRef, libCtx, constants, types, signalMap);
        const env = this.makeConstEvalEnv(libCtx, constants, types, signalMap, functions);
        const val = d.initExpr ? coerceToTargetType(evalExpr(d.initExpr, env, t), t) : defaultValueForType(t);
        for (const n of d.names) {
          constants.set(n.toLowerCase(), val);
        }
      } else if (d.kind === 'signal') {
        const t = this.resolveTypeRef(d.typeRef, libCtx, constants, types, signalMap);
        const env = this.makeConstEvalEnv(libCtx, constants, types, signalMap, functions);
        const initVal = d.initExpr ? coerceToTargetType(evalExpr(d.initExpr, env, t), t) : defaultValueForType(t);
        const isVec = t.kind === 'vector' && t.vectorKind !== 'string';
        const left = t.left ?? 0;
        const right = t.right ?? 0;
        const dir = t.dir ?? 'downto';
        const width = isVec ? computeRangeLength(left, dir, right) : 1;
        for (const name of d.names) {
          const id = scope ? `${scope}.${name}` : name;
          signalMap.set(name.toLowerCase(), id);
          this.signals.set(id, {
            id,
            name,
            fullName: id,
            scope,
            kind: 'signal',
            type: t,
            width,
            left,
            right,
            dir,
            isVector: isVec,
            initialValue: initVal,
          });
          this.signalOrder.push(id);
        }
      } else if (d.kind === 'function' && d.isBody) {
        functions.set(d.name.toLowerCase(), d);
      }
    }
  }

  private elaborateConcurrentStmts(
    stmts: ConcurrentStmt[],
    scope: string,
    libCtx: LibraryContext,
    constants: Map<string, VhdlValue>,
    types: Map<string, VhdlType>,
    signalMap: Map<string, string>,
    functions: Map<string, Extract<Declaration, { kind: 'function' }>>,
    children: ElaboratedInstance[],
    ports: PortInfo[]
  ): void {
    for (const stmt of stmts) {
      if (stmt.kind === 'concurrent_assign') {
        this.validateExprSemantics(stmt.target, libCtx, constants, types, signalMap, ports, true, undefined, functions);
        for (const wf of stmt.waveforms) {
          this.validateExprSemantics(wf.value, libCtx, constants, types, signalMap, ports, false, undefined, functions);
          this.checkWidthMismatch(stmt.target, wf.value, libCtx, constants, types, signalMap, stmt.span);
        }
        const sens = new Set<string>();
        for (const wf of stmt.waveforms) {
          for (const s of collectSensitivityIds(wf.value, signalMap)) sens.add(s);
        }
        // Include any index/slice expressions inside target (e.g. y(idx) <= val)
        for (const s of collectTargetIndexSensitivityIds(stmt.target, signalMap)) sens.add(s);
        const seqStmt: SequentialStmt = {
          kind: 'signal_assign',
          target: stmt.target,
          delayMode: stmt.delayMode,
          reject: stmt.reject,
          waveforms: stmt.waveforms,
          span: stmt.span,
        };
        this.processes.push({
          id: `conc_${++this.procCounter}`,
          label: stmt.label,
          scope,
          libCtx,
          sensitivity: [...sens],
          isSequentialClocked: false,
          decls: [],
          stmts: [seqStmt],
          signalMap,
          constants,
          types,
          functions,
          span: stmt.span,
        });
      } else if (stmt.kind === 'conditional_assign') {
        this.validateExprSemantics(stmt.target, libCtx, constants, types, signalMap, ports, true, undefined, functions);
        const sens = new Set<string>(collectTargetIndexSensitivityIds(stmt.target, signalMap));
        const branches: { cond: Expr; stmts: SequentialStmt[] }[] = [];
        for (const b of stmt.branches) {
          this.validateExprSemantics(b.cond, libCtx, constants, types, signalMap, ports, false, undefined, functions);
          for (const s of collectSensitivityIds(b.cond, signalMap)) sens.add(s);
          for (const wf of b.waveforms) {
            this.validateExprSemantics(wf.value, libCtx, constants, types, signalMap, ports, false, undefined, functions);
            this.checkWidthMismatch(stmt.target, wf.value, libCtx, constants, types, signalMap, stmt.span);
            for (const s of collectSensitivityIds(wf.value, signalMap)) sens.add(s);
          }
          branches.push({
            cond: b.cond,
            stmts: [{ kind: 'signal_assign', target: stmt.target, waveforms: b.waveforms, span: stmt.span }],
          });
        }
        let elseStmts: SequentialStmt[] | undefined;
        if (stmt.elseWaveforms) {
          for (const wf of stmt.elseWaveforms) {
            this.validateExprSemantics(wf.value, libCtx, constants, types, signalMap, ports, false, undefined, functions);
            this.checkWidthMismatch(stmt.target, wf.value, libCtx, constants, types, signalMap, stmt.span);
            for (const s of collectSensitivityIds(wf.value, signalMap)) sens.add(s);
          }
          elseStmts = [
            { kind: 'signal_assign', target: stmt.target, waveforms: stmt.elseWaveforms, span: stmt.span },
          ];
        } else {
          this.diagnostics.push({
            severity: 'warning',
            code: 'LINT002',
            message: `Conditional assignment to '${exprToLabel(stmt.target)}' has no 'else' branch (possible inferred latch).`,
            hint: "Add an 'else ...' fallback branch for combinational logic.",
            span: stmt.span,
          });
        }
        const ifStmt: SequentialStmt = { kind: 'if', branches, elseStmts, span: stmt.span };
        this.processes.push({
          id: `cond_${++this.procCounter}`,
          label: stmt.label,
          scope,
          libCtx,
          sensitivity: [...sens],
          isSequentialClocked: false,
          decls: [],
          stmts: [ifStmt],
          signalMap,
          constants,
          types,
          functions,
          span: stmt.span,
        });
      } else if (stmt.kind === 'selected_assign') {
        this.validateExprSemantics(stmt.selector, libCtx, constants, types, signalMap, ports, false, undefined, functions);
        this.validateExprSemantics(stmt.target, libCtx, constants, types, signalMap, ports, true, undefined, functions);
        const sens = new Set<string>([
          ...collectSensitivityIds(stmt.selector, signalMap),
          ...collectTargetIndexSensitivityIds(stmt.target, signalMap),
        ]);
        const whens = stmt.options.map((opt) => {
          for (const wf of opt.waveforms) {
            this.validateExprSemantics(wf.value, libCtx, constants, types, signalMap, ports, false, undefined, functions);
            this.checkWidthMismatch(stmt.target, wf.value, libCtx, constants, types, signalMap, stmt.span);
            for (const s of collectSensitivityIds(wf.value, signalMap)) sens.add(s);
          }
          return {
            choices: opt.choices,
            stmts: [
              { kind: 'signal_assign', target: stmt.target, waveforms: opt.waveforms, span: stmt.span } as SequentialStmt,
            ],
          };
        });
        const caseStmt: SequentialStmt = {
          kind: 'case',
          expr: stmt.selector,
          whens,
          span: stmt.span,
        };
        this.processes.push({
          id: `sel_${++this.procCounter}`,
          label: stmt.label,
          scope,
          libCtx,
          sensitivity: [...sens],
          isSequentialClocked: false,
          decls: [],
          stmts: [caseStmt],
          signalMap,
          constants,
          types,
          functions,
          span: stmt.span,
        });
      } else if (stmt.kind === 'process') {
        const localVars = new Set<string>();
        for (const d of stmt.decls) {
          if (d.kind === 'variable' || d.kind === 'constant') {
            for (const n of d.names) localVars.add(n.toLowerCase());
          }
        }
        const sensIds: string[] | 'all' | null =
          stmt.sensitivity === 'all'
            ? 'all'
            : stmt.sensitivity === null
            ? null
            : stmt.sensitivity
                .map((s) => signalMap.get(s.toLowerCase()))
                .filter((id): id is string => Boolean(id));

        const clocked = hasClockEdge(stmt.stmts);
        const readForAll = this.validateProcessStmts(
          stmt,
          libCtx,
          constants,
          types,
          signalMap,
          localVars,
          ports,
          clocked,
          functions
        );
        // Resolve process(all) to the static set of read signal IDs (avoids waking on unrelated signals)
        const resolvedSens: string[] | 'all' | null =
          sensIds === 'all'
            ? [...readForAll]
                .map((s) => signalMap.get(s.toLowerCase()))
                .filter((id): id is string => Boolean(id))
            : sensIds;

        this.processes.push({
          id: `proc_${++this.procCounter}`,
          label: stmt.label,
          scope,
          libCtx,
          sensitivity: resolvedSens,
          isSequentialClocked: clocked,
          decls: stmt.decls,
          stmts: stmt.stmts,
          signalMap,
          constants,
          types,
          functions,
          span: stmt.span,
        });
      } else if (stmt.kind === 'component_inst') {
        const cleanName = stmt.targetName.includes('.')
          ? stmt.targetName.split('.').pop()!.toLowerCase()
          : stmt.targetName.toLowerCase();
        const childEnt = this.entities.get(cleanName);
        if (!childEnt) {
          this.diagnostics.push({
            severity: 'error',
            code: 'ELAB010',
            message: `Component/entity '${stmt.targetName}' not found.`,
            hint: `Define "entity ${cleanName} is ... end entity;" in this file to instantiate it.`,
            span: stmt.span,
          });
          continue;
        }
        const childArchs = this.architectures.get(cleanName) ?? [];
        const childArch = stmt.archName
          ? childArchs.find((a) => a.name.toLowerCase() === stmt.archName!.toLowerCase()) ?? childArchs[0]
          : childArchs[0];
        const childScope = scope ? `${scope}.${stmt.label}` : stmt.label;
        const res = this.elaborateInstance(
          stmt.label,
          childScope,
          childEnt,
          childArch,
          stmt.genericMap,
          [
            {
              assoc: stmt.portMap,
              parentSignalMap: signalMap,
              parentConstants: constants,
              parentLibCtx: libCtx,
              parentTypes: types,
            },
          ],
          constants,
          types,
          signalMap,
          libCtx
        );
        children.push(res.instance);
      } else if (stmt.kind === 'for_generate') {
        const env = this.makeConstEvalEnv(libCtx, constants, types, signalMap, functions);
        const r = evalDiscreteRange(stmt.range, env);
        const total = computeRangeLength(r.left, r.dir, r.right);
        if (total > 128) {
          this.diagnostics.push({
            severity: 'warning',
            code: 'ELAB011',
            message: `for-generate '${stmt.label}' range has ${total} iterations; capped at 128.`,
            span: stmt.span,
          });
        }
        const step = r.dir === 'downto' ? -1 : 1;
        let iter = 0;
        for (
          let idx = r.left;
          (r.dir === 'downto' ? idx >= r.right : idx <= r.right) && iter < 128;
          idx += step, iter++
        ) {
          const genScope = scope ? `${scope}.${stmt.label}_${idx}` : `${stmt.label}_${idx}`;
          const genConsts = new Map(constants);
          genConsts.set(stmt.param.toLowerCase(), { kind: 'integer', type: TYPE_INTEGER, val: idx });
          const genSigMap = new Map(signalMap);
          const genTypes = new Map(types);
          const genFuncs = new Map(functions);
          this.processDeclarations(stmt.decls, genScope, libCtx, genConsts, genTypes, genSigMap, genFuncs);
          this.elaborateConcurrentStmts(
            stmt.stmts,
            genScope,
            libCtx,
            genConsts,
            genTypes,
            genSigMap,
            genFuncs,
            children,
            ports
          );
        }
      } else if (stmt.kind === 'if_generate') {
        this.validateExprSemantics(stmt.cond, libCtx, constants, types, signalMap, ports, false, undefined, functions);
        const env = this.makeConstEvalEnv(libCtx, constants, types, signalMap, functions);
        const cond = evalExpr(stmt.cond, env, TYPE_BOOLEAN);
        if (cond.kind === 'boolean' && cond.val) {
          const genScope = scope ? `${scope}.${stmt.label}` : stmt.label;
          const genConsts = new Map(constants);
          const genSigMap = new Map(signalMap);
          const genTypes = new Map(types);
          const genFuncs = new Map(functions);
          this.processDeclarations(stmt.decls, genScope, libCtx, genConsts, genTypes, genSigMap, genFuncs);
          this.elaborateConcurrentStmts(
            stmt.stmts,
            genScope,
            libCtx,
            genConsts,
            genTypes,
            genSigMap,
            genFuncs,
            children,
            ports
          );
        }
      } else if (stmt.kind === 'concurrent_assert') {
        this.processes.push({
          id: `assert_${++this.procCounter}`,
          label: stmt.label,
          scope,
          libCtx,
          sensitivity: collectSensitivityIds(stmt.cond, signalMap),
          isSequentialClocked: false,
          decls: [],
          stmts: [
            {
              kind: 'assert',
              cond: stmt.cond,
              report: stmt.report,
              severity: stmt.severity,
              span: stmt.span,
            },
          ],
          signalMap,
          constants,
          types,
          functions,
          span: stmt.span,
        });
      }
    }
  }

  private validateExprSemantics(
    expr: Expr,
    libCtx: LibraryContext,
    constants: Map<string, VhdlValue>,
    types: Map<string, VhdlType>,
    signalMap: Map<string, string>,
    ports: PortInfo[],
    isTarget: boolean,
    localVars?: Set<string>,
    functions?: Map<string, Extract<Declaration, { kind: 'function' }>>
  ): void {
    if (expr.kind === 'ident') {
      const lower = expr.name.toLowerCase();
      if (
        lower === 'true' ||
        lower === 'false' ||
        lower === 'now' ||
        lower === 'note' ||
        lower === 'warning' ||
        lower === 'error' ||
        lower === 'failure' ||
        lower === 'output'
      ) {
        return;
      }

      if (localVars?.has(lower) || constants.has(lower)) {
        return;
      }

      const sigId = signalMap.get(lower);
      if (!sigId) {
        // Suggest closest match
        const candidates = [...signalMap.keys(), ...constants.keys(), ...(localVars ?? [])];
        const closest = findClosestName(lower, candidates);
        this.diagnostics.push({
          severity: 'error',
          code: 'SEM002',
          message: `Undeclared identifier '${expr.name}'.`,
          hint: closest
            ? `Did you mean '${closest}'? Make sure every signal is declared in the entity port(...) or architecture before 'begin'.`
            : `Declare '${expr.name}' in the entity port(...) list or as a signal before 'begin'.`,
          span: expr.span,
          fix: closest
            ? { title: `Rename to '${closest}'`, replacement: closest, span: expr.span }
            : undefined,
        });
        return;
      }

      const sigInfo = this.signals.get(sigId);
      if (sigInfo?.kind === 'port') {
        if (isTarget && sigInfo.mode === 'in') {
          this.diagnostics.push({
            severity: 'error',
            code: 'SEM001',
            message: `Cannot assign a value to input port '${expr.name}' (mode 'in').`,
            hint: `Input ('in') ports can only be read. Change the port mode to 'out' or 'inout' if you want to drive it.`,
            span: expr.span,
          });
        } else if (!isTarget && sigInfo.mode === 'out') {
          // Helpful VHDL-93 guidance without blocking VHDL-2008 compilation
          this.diagnostics.push({
            severity: 'warning',
            code: 'LINT005',
            message: `Reading output port '${expr.name}' (mode 'out').`,
            hint: "In strict VHDL-93, 'out' ports cannot be read directly inside the architecture — use an internal signal or mode 'buffer' (VHDL-2008 allows reading 'out').",
            span: expr.span,
          });
        }
      }
      return;
    }

    if (expr.kind === 'binary') {
      this.validateExprSemantics(expr.left, libCtx, constants, types, signalMap, ports, false, localVars, functions);
      this.validateExprSemantics(expr.right, libCtx, constants, types, signalMap, ports, false, localVars, functions);

      // Check '+' or '-' on std_logic_vector without arithmetic library
      if (expr.op === '+' || expr.op === '-') {
        const leftSig =
          expr.left.kind === 'ident' ? this.signals.get(signalMap.get(expr.left.name.toLowerCase()) ?? '') : undefined;
        const rightSig =
          expr.right.kind === 'ident' ? this.signals.get(signalMap.get(expr.right.name.toLowerCase()) ?? '') : undefined;
        if (
          (leftSig?.type.vectorKind === 'std_logic_vector' ||
            rightSig?.type.vectorKind === 'std_logic_vector') &&
          !hasPackage(libCtx, 'ieee.std_logic_unsigned') &&
          !hasPackage(libCtx, 'ieee.std_logic_signed')
        ) {
          this.diagnostics.push({
            severity: 'warning',
            code: 'ELAB006',
            message: `Using '${expr.op}' directly on std_logic_vector without ieee.std_logic_unsigned.`,
            hint: hasPackage(libCtx, 'ieee.numeric_std')
              ? 'With numeric_std, wrap operands in unsigned(a) + unsigned(b) and convert back with std_logic_vector(...).'
              : 'Add "use ieee.numeric_std.all;" (and use unsigned/signed) or "use ieee.std_logic_unsigned.all;".',
            span: expr.span,
          });
        }
      }
      return;
    }

    if (expr.kind === 'unary' || expr.kind === 'paren' || expr.kind === 'qualified') {
      this.validateExprSemantics(expr.expr, libCtx, constants, types, signalMap, ports, isTarget, localVars, functions);
      return;
    }

    if (expr.kind === 'call_or_index') {
      const targetName = expr.target.kind === 'ident' ? expr.target.name.toLowerCase() : '';
      if (
        (targetName === 'unsigned' ||
          targetName === 'signed' ||
          targetName === 'to_unsigned' ||
          targetName === 'to_signed' ||
          targetName === 'to_integer' ||
          targetName === 'resize') &&
        !hasPackage(libCtx, 'ieee.numeric_std') &&
        !hasPackage(libCtx, 'ieee.std_logic_arith') &&
        !hasPackage(libCtx, 'ieee.numeric_bit')
      ) {
        this.diagnostics.push({
          severity: 'error',
          code: 'ELAB005',
          message: `Function '${targetName}' requires 'use ieee.numeric_std.all;'.`,
          hint: 'Import ieee.numeric_std.all at the top of your file.',
          span: expr.span,
        });
      } else if (
        (targetName === 'rising_edge' || targetName === 'falling_edge') &&
        !hasPackage(libCtx, 'ieee.std_logic_1164')
      ) {
        this.diagnostics.push({
          severity: 'error',
          code: 'ELAB004',
          message: `'${targetName}' requires 'use ieee.std_logic_1164.all;'.`,
          span: expr.span,
        });
      } else if (
        !BUILTIN_FUNCTIONS.has(targetName) &&
        !functions?.has(targetName) &&
        !signalMap.has(targetName) &&
        !constants.has(targetName) &&
        !localVars?.has(targetName) &&
        !types.has(targetName) &&
        targetName &&
        !targetName.startsWith('"')
      ) {
        // Check if target is valid
        this.validateExprSemantics(expr.target, libCtx, constants, types, signalMap, ports, isTarget, localVars, functions);
      } else if (signalMap.has(targetName) && isTarget) {
        // Indexed assignment e.g. y(0) <= '1'
        this.validateExprSemantics(expr.target, libCtx, constants, types, signalMap, ports, true, localVars, functions);
      }

      for (const a of expr.args) {
        this.validateExprSemantics(a.actual, libCtx, constants, types, signalMap, ports, false, localVars, functions);
      }
      return;
    }

    if (expr.kind === 'slice') {
      this.validateExprSemantics(expr.target, libCtx, constants, types, signalMap, ports, isTarget, localVars, functions);
      if (expr.range.kind === 'bounds') {
        this.validateExprSemantics(expr.range.left, libCtx, constants, types, signalMap, ports, false, localVars, functions);
        this.validateExprSemantics(expr.range.right, libCtx, constants, types, signalMap, ports, false, localVars, functions);
      }
      return;
    }

    if (expr.kind === 'aggregate') {
      for (const el of expr.elements) {
        this.validateExprSemantics(el.value, libCtx, constants, types, signalMap, ports, isTarget, localVars, functions);
      }
    }
  }

  private checkWidthMismatch(
    target: Expr,
    value: Expr,
    _libCtx: LibraryContext,
    _constants: Map<string, VhdlValue>,
    _types: Map<string, VhdlType>,
    signalMap: Map<string, string>,
    span: SourceSpan
  ): void {
    if (target.kind !== 'ident') return;
    const sigId = signalMap.get(target.name.toLowerCase());
    if (!sigId) return;
    const sig = this.signals.get(sigId);
    if (!sig) return;

    if (sig.isVector && value.kind === 'string') {
      if (value.value.length !== sig.width) {
        this.diagnostics.push({
          severity: 'error',
          code: 'SEM003',
          message: `Bit-width mismatch: '${sig.name}' is ${sig.width} bits (${sig.left} ${sig.dir} ${sig.right}), but literal "${value.value}" has ${value.value.length} bits.`,
          hint: `Use a ${sig.width}-bit literal or "(others => '0')" to match '${sig.name}'.`,
          span,
        });
      }
    } else if (sig.isVector && value.kind === 'char') {
      this.diagnostics.push({
        severity: 'error',
        code: 'SEM003',
        message: `Type mismatch: '${sig.name}' is a ${sig.width}-bit vector, cannot assign single-bit literal '${value.value}'.`,
        hint: `Use double quotes for vectors (e.g., "${value.value.repeat(sig.width)}") or "(others => '${value.value}')".`,
        span,
      });
    } else if (
      !sig.isVector &&
      sig.type.scalarKind !== 'integer' &&
      sig.type.vectorKind !== 'string' &&
      value.kind === 'string'
    ) {
      this.diagnostics.push({
        severity: 'error',
        code: 'SEM003',
        message: `Type mismatch: '${sig.name}' is a single-bit '${sig.type.name}', cannot assign string "${value.value}".`,
        hint: `Use single quotes for 1-bit std_logic values, e.g. '${value.value[0] ?? '0'}'.`,
        span,
      });
    } else if (sig.isVector && value.kind === 'ident') {
      const rhsId = signalMap.get(value.name.toLowerCase());
      const rhsSig = rhsId ? this.signals.get(rhsId) : undefined;
      if (rhsSig && rhsSig.isVector && rhsSig.width !== sig.width) {
        this.diagnostics.push({
          severity: 'error',
          code: 'SEM003',
          message: `Bit-width mismatch: '${sig.name}' (${sig.width} bits) <= '${rhsSig.name}' (${rhsSig.width} bits).`,
          hint: `Resize or slice the signal so both sides have ${sig.width} bits.`,
          span,
        });
      }
    }
  }

  private validateProcessStmts(
    proc: Extract<ConcurrentStmt, { kind: 'process' }>,
    libCtx: LibraryContext,
    constants: Map<string, VhdlValue>,
    types: Map<string, VhdlType>,
    signalMap: Map<string, string>,
    localVars: Set<string>,
    ports: PortInfo[],
    isClocked: boolean,
    functions: Map<string, Extract<Declaration, { kind: 'function' }>>
  ): Set<string> {
    const readSignals = new Set<string>();
    const assignedSignals = new Set<string>();

    const walkSeq = (stmts: SequentialStmt[], topLevel: boolean): void => {
      for (const s of stmts) {
        if (s.kind === 'signal_assign') {
          this.validateExprSemantics(s.target, libCtx, constants, types, signalMap, ports, true, localVars, functions);
          collectSignalNames(s.target, signalMap, assignedSignals, true, localVars);
          collectSignalNames(s.target, signalMap, readSignals, true, localVars);
          for (const wf of s.waveforms) {
            this.validateExprSemantics(wf.value, libCtx, constants, types, signalMap, ports, false, localVars, functions);
            this.checkWidthMismatch(s.target, wf.value, libCtx, constants, types, signalMap, s.span);
            collectSignalNames(wf.value, signalMap, readSignals, false, localVars);
          }
        } else if (s.kind === 'variable_assign') {
          this.validateExprSemantics(s.target, libCtx, constants, types, signalMap, ports, true, localVars, functions);
          this.validateExprSemantics(s.value, libCtx, constants, types, signalMap, ports, false, localVars, functions);
          collectSignalNames(s.value, signalMap, readSignals, false, localVars);
          if (s.target.kind === 'ident' && signalMap.has(s.target.name.toLowerCase()) && !localVars.has(s.target.name.toLowerCase())) {
            this.diagnostics.push({
              severity: 'error',
              code: 'SEM005',
              message: `'${s.target.name}' is a signal, so it must be assigned with '<=' instead of ':='.`,
              hint: 'In VHDL, signals use "<=" and process variables use ":=".',
              span: s.span,
            });
          }
        } else if (s.kind === 'if') {
          for (const b of s.branches) {
            this.validateExprSemantics(b.cond, libCtx, constants, types, signalMap, ports, false, localVars, functions);
            collectSignalNames(b.cond, signalMap, readSignals, false, localVars);
            walkSeq(b.stmts, false);
          }
          if (s.elseStmts) walkSeq(s.elseStmts, false);
          // Check latch risk for combinational process
          if (topLevel && !isClocked && proc.sensitivity !== null && !s.elseStmts) {
            const condAssigned = new Map<string, string>();
            for (const b of s.branches) {
              for (const inner of b.stmts) {
                if (inner.kind === 'signal_assign' && inner.target.kind === 'ident') {
                  condAssigned.set(inner.target.name.toLowerCase(), inner.target.name);
                }
              }
            }
            for (const [, sigName] of condAssigned) {
              if (!hasUnconditionalAssignBefore(proc.stmts, s, sigName)) {
                this.diagnostics.push({
                  severity: 'warning',
                  code: 'LINT002',
                  message: `Possible inferred latch on '${sigName}': 'if' statement has no 'else' branch in a combinational process.`,
                  hint: `Either add an 'else' branch assigning '${sigName}', or assign a default value to '${sigName}' before the 'if' statement.`,
                  span: s.span,
                });
              }
            }
          }
        } else if (s.kind === 'case') {
          this.validateExprSemantics(s.expr, libCtx, constants, types, signalMap, ports, false, localVars, functions);
          collectSignalNames(s.expr, signalMap, readSignals, false, localVars);
          let hasOthers = false;
          for (const w of s.whens) {
            if (w.choices.some((c) => c.kind === 'others')) hasOthers = true;
            walkSeq(w.stmts, false);
          }
          if (!hasOthers && topLevel && !isClocked) {
            this.diagnostics.push({
              severity: 'warning',
              code: 'LINT002',
              message: `'case' statement has no 'when others =>' branch.`,
              hint: "Always include 'when others =>' in VHDL case statements to handle all std_logic states ('U','X','Z',...) and prevent latches.",
              span: s.span,
            });
          }
        } else if (s.kind === 'for_loop') {
          const loopVars = new Set(localVars);
          loopVars.add(s.param.toLowerCase());
          const prevVars = localVars;
          localVars = loopVars;
          walkSeq(s.stmts, false);
          localVars = prevVars;
        } else if (s.kind === 'while_loop' || s.kind === 'loop') {
          if (s.kind === 'while_loop') {
            this.validateExprSemantics(s.cond, libCtx, constants, types, signalMap, ports, false, localVars, functions);
            collectSignalNames(s.cond, signalMap, readSignals, false, localVars);
          }
          walkSeq(s.stmts, false);
        } else if (s.kind === 'wait') {
          if (proc.sensitivity !== null) {
            this.diagnostics.push({
              severity: 'error',
              code: 'SEM006',
              message: "A 'process' with a sensitivity list cannot contain a 'wait' statement.",
              hint: "Remove '(...)' from 'process' if writing a testbench with 'wait for', or remove 'wait' in synthesizable designs.",
              span: s.span,
            });
          }
        } else if (s.kind === 'assert') {
          this.validateExprSemantics(s.cond, libCtx, constants, types, signalMap, ports, false, localVars, functions);
          collectSignalNames(s.cond, signalMap, readSignals, false, localVars);
        }
      }
    };

    walkSeq(proc.stmts, true);

    // Incomplete sensitivity list check for combinational processes
    if (!isClocked && Array.isArray(proc.sensitivity)) {
      const sensSet = new Set(proc.sensitivity.map((s) => s.toLowerCase()));
      const missing: string[] = [];
      for (const read of readSignals) {
        if (!sensSet.has(read.toLowerCase())) {
          missing.push(read);
        }
      }
      if (missing.length > 0) {
        this.diagnostics.push({
          severity: 'warning',
          code: 'LINT001',
          message: `Combinational process reads '${missing.join(', ')}' without listing ${missing.length === 1 ? 'it' : 'them'} in the sensitivity list.`,
          hint: `Add '${missing.join(', ')}' to process(${[...proc.sensitivity, ...missing].join(', ')}) or use process(all) so simulation stays in sync!`,
          span: proc.span,
        });
      }
    }
    return readSignals;
  }

  private runPostElaborationChecks(topPorts: PortInfo[]): void {
    const drivenSignals = new Set<string>();
    const driversBySignal = new Map<string, Set<string>>();
    const wholeDrivenBySignal = new Map<string, Set<string>>();
    for (const p of this.processes) {
      const procDriven = new Set<string>();
      const procWhole = new Set<string>();
      if (p.bridgeTarget) {
        collectAssignedSignalIds(p.bridgeTarget.targetExpr, p.bridgeTarget.targetScopeSignalMap, procDriven);
        if (p.bridgeTarget.targetExpr.kind === 'ident') {
          collectAssignedSignalIds(p.bridgeTarget.targetExpr, p.bridgeTarget.targetScopeSignalMap, procWhole);
        }
      }
      collectAssignedFromSeq(p.stmts, p.signalMap, procDriven, procWhole);
      for (const sigId of procDriven) {
        drivenSignals.add(sigId);
        // Do not count opposing inout bridge as multi-driver contention
        if (p.bridgeTarget?.excludeDriverId) continue;
        const set = driversBySignal.get(sigId) ?? new Set<string>();
        set.add(p.id);
        driversBySignal.set(sigId, set);
      }
      for (const sigId of procWhole) {
        if (p.bridgeTarget?.excludeDriverId) continue;
        const set = wholeDrivenBySignal.get(sigId) ?? new Set<string>();
        set.add(p.id);
        wholeDrivenBySignal.set(sigId, set);
      }
    }

    for (const [sigId, procIds] of wholeDrivenBySignal.entries()) {
      if (procIds.size <= 1) continue;
      const info = this.signals.get(sigId);
      if (!info) continue;
      const isResolved =
        info.type.resolved === true ||
        info.type.vectorKind === 'std_logic_vector' ||
        info.type.vectorKind === 'unsigned' ||
        info.type.vectorKind === 'signed';
      if (!isResolved) {
        this.diagnostics.push({
          severity: 'error',
          code: 'SEM007',
          message: `Multiple drivers detected on unresolved signal '${info.name}' of type '${info.type.name}'.`,
          hint: `Drive '${info.name}' from a single process/assignment, or switch to a resolved type like std_logic / std_logic_vector.`,
          span: { line: 1, col: 1, endLine: 1, endCol: 1, offset: 0, length: 0 },
        });
      }
    }

    for (const port of topPorts) {
      if ((port.mode === 'out' || port.mode === 'buffer') && !drivenSignals.has(port.name)) {
        this.diagnostics.push({
          severity: 'warning',
          code: 'LINT003',
          message: `Output port '${port.name}' is never assigned a value.`,
          hint: `Assign a value to '${port.name} <= ...;' in the architecture, otherwise it will stay 'U' (uninitialized).`,
          span: port.span,
        });
      }
    }
  }
}

function defaultZeroForInteractive(t: VhdlType): VhdlValue {
  if (t.kind === 'scalar') {
    if (t.scalarKind === 'std_logic' || t.scalarKind === 'std_ulogic') {
      return { kind: 'logic', type: t, val: '0' };
    }
    return defaultValueForType(t);
  }
  const len = computeRangeLength(t.left ?? 0, t.dir ?? 'downto', t.right ?? 0);
  const elemType = t.elementType ?? TYPE_STD_LOGIC;
  const elements: VhdlValue[] = [];
  for (let i = 0; i < len; i++) {
    elements.push(defaultZeroForInteractive(elemType));
  }
  return {
    kind: 'array',
    type: t,
    left: t.left ?? 0,
    right: t.right ?? 0,
    dir: t.dir ?? 'downto',
    elements,
  };
}

function hasUnconditionalAssignBefore(
  stmts: SequentialStmt[],
  stopAt: SequentialStmt,
  sigName: string
): boolean {
  for (const s of stmts) {
    if (s === stopAt) return false;
    if (
      s.kind === 'signal_assign' &&
      s.target.kind === 'ident' &&
      s.target.name.toLowerCase() === sigName.toLowerCase()
    ) {
      return true;
    }
  }
  return false;
}

function collectAssignedFromSeq(
  stmts: SequentialStmt[],
  signalMap: Map<string, string>,
  out: Set<string>,
  wholeOut?: Set<string>
): void {
  for (const s of stmts) {
    if (s.kind === 'signal_assign') {
      collectAssignedSignalIds(s.target, signalMap, out);
      if (wholeOut && s.target.kind === 'ident') {
        collectAssignedSignalIds(s.target, signalMap, wholeOut);
      }
    } else if (s.kind === 'if') {
      for (const b of s.branches) collectAssignedFromSeq(b.stmts, signalMap, out, wholeOut);
      if (s.elseStmts) collectAssignedFromSeq(s.elseStmts, signalMap, out, wholeOut);
    } else if (s.kind === 'case') {
      for (const w of s.whens) collectAssignedFromSeq(w.stmts, signalMap, out, wholeOut);
    } else if (s.kind === 'for_loop' || s.kind === 'while_loop' || s.kind === 'loop') {
      collectAssignedFromSeq(s.stmts, signalMap, out, wholeOut);
    }
  }
}

const STATIC_ATTRIBUTES = new Set(['length', 'left', 'right', 'high', 'low', 'range', 'reverse_range', 'ascending']);

function collectTargetIndexSensitivityIds(target: Expr, signalMap: Map<string, string>): string[] {
  const out = new Set<string>();
  if (target.kind === 'call_or_index') {
    for (const a of target.args) {
      for (const s of collectSensitivityIds(a.actual, signalMap)) out.add(s);
    }
  } else if (target.kind === 'slice' && target.range.kind === 'bounds') {
    for (const s of collectSensitivityIds(target.range.left, signalMap)) out.add(s);
    for (const s of collectSensitivityIds(target.range.right, signalMap)) out.add(s);
  }
  return [...out];
}

function collectAssignedSignalIds(
  target: Expr,
  signalMap: Map<string, string>,
  out: Set<string>
): void {
  if (target.kind === 'ident') {
    const id = signalMap.get(target.name.toLowerCase());
    if (id) out.add(id);
  } else if (target.kind === 'call_or_index' || target.kind === 'slice') {
    collectAssignedSignalIds(target.target, signalMap, out);
  } else if (target.kind === 'aggregate') {
    for (const el of target.elements) {
      collectAssignedSignalIds(el.value, signalMap, out);
    }
  }
}

export function collectSensitivityIds(
  expr: Expr,
  signalMap: Map<string, string>
): string[] {
  const out = new Set<string>();
  const walk = (e: Expr): void => {
    switch (e.kind) {
      case 'ident': {
        const id = signalMap.get(e.name.toLowerCase());
        if (id) out.add(id);
        break;
      }
      case 'unary':
      case 'paren':
      case 'qualified':
        walk(e.expr);
        break;
      case 'binary':
        walk(e.left);
        walk(e.right);
        break;
      case 'call_or_index':
        walk(e.target);
        for (const a of e.args) walk(a.actual);
        break;
      case 'slice':
        walk(e.target);
        if (e.range.kind === 'bounds') {
          walk(e.range.left);
          walk(e.range.right);
        }
        break;
      case 'attribute':
        if (!STATIC_ATTRIBUTES.has(e.attr.toLowerCase())) {
          walk(e.target);
        }
        if (e.arg) walk(e.arg);
        break;
      case 'aggregate':
        for (const el of e.elements) walk(el.value);
        break;
    }
  };
  walk(expr);
  return [...out];
}

function collectSignalNames(
  expr: Expr,
  signalMap: Map<string, string>,
  out: Set<string>,
  targetOnlyIndex: boolean,
  localVars?: Set<string>
): void {
  if (expr.kind === 'ident') {
    const lower = expr.name.toLowerCase();
    if (!targetOnlyIndex && !localVars?.has(lower) && signalMap.has(lower)) {
      out.add(expr.name);
    }
  } else if (expr.kind === 'unary' || expr.kind === 'paren' || expr.kind === 'qualified') {
    collectSignalNames(expr.expr, signalMap, out, false, localVars);
  } else if (expr.kind === 'binary') {
    collectSignalNames(expr.left, signalMap, out, false, localVars);
    collectSignalNames(expr.right, signalMap, out, false, localVars);
  } else if (expr.kind === 'call_or_index') {
    if (!targetOnlyIndex) collectSignalNames(expr.target, signalMap, out, false, localVars);
    for (const a of expr.args) collectSignalNames(a.actual, signalMap, out, false, localVars);
  } else if (expr.kind === 'slice') {
    if (!targetOnlyIndex) collectSignalNames(expr.target, signalMap, out, false, localVars);
    if (expr.range.kind === 'bounds') {
      collectSignalNames(expr.range.left, signalMap, out, false, localVars);
      collectSignalNames(expr.range.right, signalMap, out, false, localVars);
    }
  } else if (expr.kind === 'attribute') {
    if (!STATIC_ATTRIBUTES.has(expr.attr.toLowerCase())) {
      collectSignalNames(expr.target, signalMap, out, false, localVars);
    }
    if (expr.arg) collectSignalNames(expr.arg, signalMap, out, false, localVars);
  } else if (expr.kind === 'aggregate') {
    for (const el of expr.elements) collectSignalNames(el.value, signalMap, out, targetOnlyIndex, localVars);
  }
}

function hasClockEdge(stmts: SequentialStmt[]): boolean {
  const checkExpr = (e: Expr): boolean => {
    if (e.kind === 'call_or_index' && e.target.kind === 'ident') {
      const n = e.target.name.toLowerCase();
      if (n === 'rising_edge' || n === 'falling_edge') return true;
    }
    if (e.kind === 'attribute' && e.attr === 'event') return true;
    if (e.kind === 'binary') return checkExpr(e.left) || checkExpr(e.right);
    if (e.kind === 'unary' || e.kind === 'paren') return checkExpr(e.expr);
    return false;
  };
  for (const s of stmts) {
    if (s.kind === 'if') {
      if (s.branches.some((b) => checkExpr(b.cond))) return true;
      if (s.branches.some((b) => hasClockEdge(b.stmts))) return true;
      if (s.elseStmts && hasClockEdge(s.elseStmts)) return true;
    } else if (s.kind === 'case') {
      if (s.whens.some((w) => hasClockEdge(w.stmts))) return true;
    } else if (s.kind === 'for_loop' || s.kind === 'while_loop' || s.kind === 'loop') {
      if (hasClockEdge(s.stmts)) return true;
    } else if (s.kind === 'wait' && s.until && checkExpr(s.until)) {
      return true;
    }
  }
  return false;
}

function exprToLabel(e: Expr): string {
  if (e.kind === 'ident') return e.name;
  if (e.kind === 'call_or_index' && e.target.kind === 'ident') {
    return `${e.target.name}(${e.args.map((a) => exprToLabel(a.actual)).join(',')})`;
  }
  if (e.kind === 'slice' && e.target.kind === 'ident') {
    return e.target.name;
  }
  if (e.kind === 'char') return `'${e.value}'`;
  if (e.kind === 'string') return `"${e.value}"`;
  return 'expr';
}

function findClosestName(target: string, candidates: string[]): string | undefined {
  if (target.length > 64) return undefined;
  let best: string | undefined;
  let bestDist = Infinity;
  for (const c of candidates) {
    if (c.length > 64 || Math.abs(target.length - c.length) > 2) continue;
    const d = levenshtein(target.toLowerCase(), c.toLowerCase());
    if (d < bestDist && d <= 2) {
      bestDist = d;
      best = c;
    }
  }
  return best;
}

function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i++) dp[i][0] = i;
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[a.length][b.length];
}
