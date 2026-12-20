import { DesignFile } from './ast';
import { elaborateDesign, ElaboratedDesign } from './elaborator';
import { createDefaultLibraryContext } from './libraries';
import { parseVhdl } from './parser';
import { extractSchematic, SchematicGraph } from './schematic';
import { generateTruthTable, TruthTableResult, VhdlSimulator } from './simulator';
import { Diagnostic } from './types';

export * from './types';
export * from './ast';
export * from './lexer';
export * from './parser';
export * from './libraries';
export * from './evaluator';
export * from './elaborator';
export * from './simulator';
export * from './schematic';

export interface GuidanceChecklistItem {
  id: string;
  label: string;
  done: boolean;
  tip: string;
}

export interface CodingGuidance {
  stageSummary: string;
  detectedStyle: string;
  checklist: GuidanceChecklistItem[];
  contextualTips: { title: string; body: string; code?: string }[];
}

export interface CompileResult {
  success: boolean;
  source: string;
  ast: DesignFile;
  design: ElaboratedDesign;
  schematic: SchematicGraph;
  truthTable: TruthTableResult;
  diagnostics: Diagnostic[];
  errorCount: number;
  warningCount: number;
  guidance: CodingGuidance;
}

export interface CompileOptions {
  skipSchematic?: boolean;
}

export function compileVhdl(
  source: string,
  preferredTopEntity?: string,
  gateLevel = true,
  options?: CompileOptions
): CompileResult {
  try {
    const { ast, diagnostics: parseDiags } = parseVhdl(source);
    const design = elaborateDesign(ast, source, parseDiags, preferredTopEntity);
    const diagnostics = design.diagnostics;
    const errorCount = diagnostics.filter((d) => d.severity === 'error').length;
    const warningCount = diagnostics.filter((d) => d.severity === 'warning').length;
    const hasPackageUnit = ast.units.some((u) => u.kind === 'package' || u.kind === 'package_body');
    const isPackageOnly = !design.topEntity && hasPackageUnit;
    const success = errorCount === 0 && (Boolean(design.topEntity) || isPackageOnly);

    const schematic: SchematicGraph = options?.skipSchematic
      ? {
          entityName: design.topEntity,
          nodes: [],
          edges: [],
          width: 640,
          height: 320,
          isEmpty: true,
        }
      : extractSchematic(design, gateLevel);
    const truthTable =
      success && !isPackageOnly
        ? generateTruthTable(design)
        : {
            supported: false,
            reason: isPackageOnly
              ? 'Package-only file compiled cleanly. Add an entity and architecture to simulate.'
              : 'Fix compiler errors to generate the truth table.',
            inputHeaders: [],
            outputHeaders: [],
            rows: [],
          };

    const guidance = analyzeBeginnerGuidance(ast, design, errorCount);

    return {
      success,
      source,
      ast,
      design,
      schematic,
      truthTable,
      diagnostics,
      errorCount,
      warningCount,
      guidance,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const fallbackDiag: Diagnostic = {
      severity: 'error',
      code: 'INT001',
      message: `Compiler internal error: ${msg}`,
      span: { line: 1, col: 1, endLine: 1, endCol: 1, offset: 0, length: 0 },
    };
    const emptyDesign: ElaboratedDesign = {
      topEntity: '',
      topArchitecture: '',
      availableEntities: [],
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
        span: fallbackDiag.span,
      },
      diagnostics: [fallbackDiag],
      topScopeSignalMap: new Map(),
      topConstants: new Map(),
      topTypes: new Map(),
      topLibCtx: createDefaultLibraryContext(),
    };
    return {
      success: false,
      source,
      ast: { units: [] },
      design: emptyDesign,
      schematic: {
        entityName: '',
        nodes: [],
        edges: [],
        width: 640,
        height: 320,
        isEmpty: true,
      },
      truthTable: {
        supported: false,
        reason: 'Compiler could not process current syntax.',
        inputHeaders: [],
        outputHeaders: [],
        rows: [],
      },
      diagnostics: [fallbackDiag],
      errorCount: 1,
      warningCount: 0,
      guidance: {
        stageSummary: fallbackDiag.message,
        detectedStyle: 'Incomplete Syntax',
        checklist: [],
        contextualTips: [],
      },
    };
  }
}

export function createSimulator(compileResult: CompileResult): VhdlSimulator {
  return new VhdlSimulator(compileResult.design);
}

function archHasStmtKind(
  stmts: NonNullable<ElaboratedDesign['archAst']>['statements'],
  pred: (s: NonNullable<ElaboratedDesign['archAst']>['statements'][number]) => boolean
): boolean {
  for (const s of stmts) {
    if (pred(s)) return true;
    if ((s.kind === 'for_generate' || s.kind === 'if_generate') && archHasStmtKind(s.stmts, pred)) {
      return true;
    }
  }
  return false;
}

function analyzeBeginnerGuidance(
  ast: DesignFile,
  design: ElaboratedDesign,
  errorCount: number
): CodingGuidance {
  const hasIeee =
    design.topLibCtx.importedPackages.has('ieee.std_logic_1164') ||
    [...design.topLibCtx.importedItems].some((it) => it.startsWith('ieee.std_logic_1164.'));
  const hasEntity = ast.units.some((u) => u.kind === 'entity');
  const hasArch = ast.units.some((u) => u.kind === 'architecture');
  const usesBitType = design.ports.some(
    (p) => p.type.scalarKind === 'bit' || p.type.vectorKind === 'bit_vector'
  );
  const outPorts = design.ports.filter((p) => p.mode === 'out' || p.mode === 'buffer');
  const hasUndrivenOut = design.diagnostics.some((d) => d.code === 'LINT003');
  const allOutputsDriven = hasArch && (outPorts.length === 0 || !hasUndrivenOut);
  const archStmts = design.archAst?.statements ?? [];
  const hasMuxStmts = archHasStmtKind(archStmts, (s) => s.kind === 'selected_assign' || s.kind === 'conditional_assign');
  const hasConcurrentAssign = archHasStmtKind(archStmts, (s) => s.kind === 'concurrent_assign');
  const usesStdLogicVector =
    design.ports.some((p) => p.type.vectorKind === 'std_logic_vector') ||
    [...design.signals.values()].some((s) => s.type.vectorKind === 'std_logic_vector');

  const checklist: GuidanceChecklistItem[] = [
    {
      id: 'lib',
      label: 'Import IEEE standard logic library',
      done: hasIeee || usesBitType,
      tip: 'Most VHDL circuits begin with: library ieee; use ieee.std_logic_1164.all;',
    },
    {
      id: 'entity',
      label: 'Define Entity ports (inputs & outputs)',
      done: hasEntity && (design.ports.length > 0 || design.isTestbench),
      tip: 'The entity is the black-box interface listing every "in" and "out" pin.',
    },
    {
      id: 'arch',
      label: 'Implement Architecture logic',
      done: hasArch && design.processes.length > 0,
      tip: 'The architecture describes what hardware lives inside the entity.',
    },
    {
      id: 'driven',
      label: 'Drive all outputs cleanly with zero errors',
      done: errorCount === 0 && allOutputsDriven && hasArch,
      tip: 'Ensure every "out" port gets a "<=" assignment with matching bit width.',
    },
  ];

  // Detect coding style
  let detectedStyle = 'RTL / Digital Logic';
  if (!design.topEntity && ast.units.some((u) => u.kind === 'package' || u.kind === 'package_body')) {
    detectedStyle = 'Package / Library Unit';
  } else if (design.isTestbench) {
    detectedStyle = 'Simulation Testbench';
  } else if (design.rootInstance.children.length > 0) {
    detectedStyle = 'Structural (Component Port Map)';
  } else if (design.processes.some((p) => p.isSequentialClocked)) {
    detectedStyle = 'Sequential (Clocked Registers / Flip-Flops)';
  } else if (hasMuxStmts) {
    detectedStyle = 'Dataflow (Multiplexer / Conditional)';
  } else if (design.processes.some((p) => p.stmts.some((s) => s.kind === 'if' || s.kind === 'case'))) {
    detectedStyle = 'Behavioral (Process Block)';
  } else if (hasConcurrentAssign) {
    detectedStyle = 'Low-Level Gate / Dataflow';
  }

  const contextualTips: { title: string; body: string; code?: string }[] = [];

  if (design.processes.some((p) => p.id.startsWith('proc_') || !p.id.startsWith('ca_'))) {
    contextualTips.push({
      title: 'Inside a Process Block',
      body: 'Signals inside a process use "<=" and update when the process finishes; variables use ":=" and update immediately. Include all read signals in process(...) for combinational logic, or use rising_edge(clk) for registers.',
    });
  }

  if (hasMuxStmts) {
    contextualTips.push({
      title: 'Multiplexer Hardware Pattern',
      body: '"when ... else" creates a priority multiplexer, while "with sel select" creates a balanced parallel multiplexer. Always include an "else" or "when others" fallback!',
    });
  }

  if (usesStdLogicVector && !design.topLibCtx.importedPackages.has('ieee.numeric_std')) {
    contextualTips.push({
      title: 'Doing Math with Vectors?',
      body: 'If you want to add (+), subtract (-), or compare (<, >) multi-bit vectors, import numeric_std and convert via unsigned(...) or signed(...).',
      code: 'use ieee.numeric_std.all;\n-- Example: sum <= std_logic_vector(unsigned(a) + unsigned(b));',
    });
  }

  if (contextualTips.length === 0) {
    contextualTips.push({
      title: 'Low-Level VHDL Signal Rules',
      body: "Use single quotes for 1-bit values ('0', '1', 'Z') and double quotes for multi-bit vectors (\"0101\", \"11\"). Concurrent statements outside a process run continuously in parallel hardware!",
      code: "y <= a and b; -- Runs continuously like a real hardware gate",
    });
  }

  const stageSummary =
    errorCount > 0
      ? `Found ${errorCount} syntax/semantic issue${errorCount > 1 ? 's' : ''}. Expand Diagnostics below for exact fixes.`
      : !design.topEntity && ast.units.some((u) => u.kind === 'package' || u.kind === 'package_body')
      ? 'Compiled package unit cleanly.'
      : design.isTestbench
      ? `Compiled testbench '${design.topEntity}' cleanly and ran 200 ns. Use "Run 100 ns" / "Run 500 ns" or open Waveform & Console.`
      : `Compiled '${design.topEntity}' (${design.ports.filter((p) => p.mode === 'in').length} inputs, ${outPorts.length} outputs). Flip switches or inspect the live schematic!`;

  return {
    stageSummary,
    detectedStyle,
    checklist,
    contextualTips,
  };
}
