import { describe, expect, it } from 'vitest';
import {
  compileVhdl,
  createSimulator,
  evaluateSchematicProbe,
  resolveStdLogic,
  stdAnd,
  stdNot,
  stdOr,
  stdXor,
} from '../src/compiler';
import { routeSchematicWires } from '../src/compiler/router';
import { VHDL_EXAMPLES } from '../src/examples/presets';

describe('VHDL Lexer, Parser & IEEE 1164 Libraries', () => {
  it('verifies IEEE 1164 9-valued resolution and gate truth tables', () => {
    expect(resolveStdLogic(['Z', '1'])).toBe('1');
    expect(resolveStdLogic(['Z', '0'])).toBe('0');
    expect(resolveStdLogic(['0', '1'])).toBe('X');
    expect(resolveStdLogic(['L', '1'])).toBe('1');
    expect(resolveStdLogic(['H', '0'])).toBe('0');
    expect(resolveStdLogic(['L', 'H'])).toBe('W');
    expect(resolveStdLogic(['U', '1'])).toBe('U');

    expect(stdAnd('0', 'U')).toBe('0');
    expect(stdAnd('1', 'U')).toBe('U');
    expect(stdOr('1', 'U')).toBe('1');
    expect(stdOr('0', 'Z')).toBe('X');
    expect(stdNot('H')).toBe('0');
    expect(stdNot('L')).toBe('1');
    expect(stdNot('Z')).toBe('X');
    expect(stdXor('1', '1')).toBe('0');
    expect(stdXor('1', '0')).toBe('1');
  });

  it('compiles all 12 pre-built examples with zero errors and zero warnings', () => {
    for (const ex of VHDL_EXAMPLES) {
      const res = compileVhdl(ex.code);
      expect(res.errorCount, `Errors in ${ex.id}: ${JSON.stringify(res.diagnostics)}`).toBe(0);
      expect(res.warningCount, `Warnings in ${ex.id}: ${JSON.stringify(res.diagnostics)}`).toBe(0);
      expect(res.success).toBe(true);
    }
  });

  it('supports based literals, hex bit-strings, qualified expressions, and comments', () => {
    const code = `
      library ieee;
      use ieee.std_logic_1164.all;
      entity lit_test is
        port (
          sel : in std_logic;
          y   : out std_logic_vector(7 downto 0);
          z   : out std_logic
        );
      end entity;
      architecture rtl of lit_test is
        constant MASK : std_logic_vector(7 downto 0) := X"A5";
        constant INTV : integer := 16#0F#;
      begin
        y <= std_logic_vector'(X"FF") when sel = '1' else MASK;
        z <= std_logic'('1') when INTV = 15 else '0';
      end architecture;
    `;
    const res = compileVhdl(code);
    expect(res.errorCount).toBe(0);
    const sim = createSimulator(res);
    expect(sim.getSignalString('y')).toBe('10100101');
    expect(sim.getSignalString('z')).toBe('1');
    sim.setInputValue('sel', '1');
    expect(sim.getSignalString('y')).toBe('11111111');
  });

  it('reports beginner-friendly errors and quick fixes for common VHDL mistakes', () => {
    // 1. Missing IEEE library
    const missingLib = `
      entity e is port (a : in std_logic; y : out std_logic); end entity;
      architecture rtl of e is begin y <= a; end architecture;
    `;
    const r1 = compileVhdl(missingLib);
    expect(r1.diagnostics.some((d) => d.code === 'ELAB004' && Boolean(d.fix))).toBe(true);

    // 2. '=' instead of '<='
    const wrongAssign = `
      library ieee; use ieee.std_logic_1164.all;
      entity e is port (a : in std_logic; y : out std_logic); end entity;
      architecture rtl of e is begin y = a; end architecture;
    `;
    const r2 = compileVhdl(wrongAssign);
    expect(r2.diagnostics.some((d) => d.code === 'SYN064' && d.fix?.replacement === '<=')).toBe(true);

    // 3. Trailing ';' in port list
    const trailingSemi = `
      library ieee; use ieee.std_logic_1164.all;
      entity e is port (a : in std_logic; y : out std_logic;); end entity;
      architecture rtl of e is begin y <= a; end architecture;
    `;
    const r3 = compileVhdl(trailingSemi);
    expect(r3.diagnostics.some((d) => d.code === 'SYN014' && d.fix)).toBe(true);

    // 4. Bit-width mismatch & typo suggestion
    const widthAndTypo = `
      library ieee; use ieee.std_logic_1164.all;
      entity e is port (clk_in : in std_logic; y : out std_logic_vector(3 downto 0)); end entity;
      architecture rtl of e is
        signal tmp : std_logic;
      begin
        tmp <= clk_im;
        y <= "101";
      end architecture;
    `;
    const r4 = compileVhdl(widthAndTypo);
    expect(r4.diagnostics.some((d) => d.code === 'SEM002' && d.fix?.replacement === 'clk_in')).toBe(true);
    expect(r4.diagnostics.some((d) => d.code === 'SEM003')).toBe(true);

    // 5. Incomplete sensitivity list and inferred latch warnings
    const lintTest = `
      library ieee; use ieee.std_logic_1164.all;
      entity e is port (a, b : in std_logic; y : out std_logic); end entity;
      architecture rtl of e is begin
        process (a)
        begin
          if b = '1' then
            y <= a;
          end if;
        end process;
      end architecture;
    `;
    const r5 = compileVhdl(lintTest);
    expect(r5.diagnostics.some((d) => d.code === 'LINT001')).toBe(true);
    expect(r5.diagnostics.some((d) => d.code === 'LINT002')).toBe(true);
  });

  it('extracts interactive schematic graphs and evaluates live probes', () => {
    const fullAdder = VHDL_EXAMPLES.find((e) => e.id === 'full_adder')!;
    const res = compileVhdl(fullAdder.code);
    expect(res.schematic.isEmpty).toBe(false);
    expect(res.schematic.nodes.some((n) => n.kind === 'gate_xor')).toBe(true);
    expect(res.schematic.nodes.some((n) => n.kind === 'gate_and')).toBe(true);
    expect(res.schematic.nodes.some((n) => n.kind === 'gate_or')).toBe(true);

    const sim = createSimulator(res);
    sim.setInputValue('a', '1');
    sim.setInputValue('b', '1');
    sim.setInputValue('cin', '0');
    const coutEdge = res.schematic.edges.find((e) => e.signalId === 'cout');
    expect(coutEdge).toBeDefined();
    expect(evaluateSchematicProbe(sim, coutEdge!.signalId, coutEdge!.evalExprNode, coutEdge!.evalSignalMap)).toBe('1');

    // Verify bounded acyclic schematic layout and gate symbols across examples
    for (const ex of VHDL_EXAMPLES) {
      const r = compileVhdl(ex.code);
      expect(r.schematic.width, `Schematic width blew up for ${ex.id}`).toBeLessThanOrEqual(1600);
    }

    // Half adder: XOR + AND gate symbols
    const ha = compileVhdl(VHDL_EXAMPLES.find((e) => e.id === 'half_adder')!.code);
    expect(ha.schematic.nodes.some((n) => n.kind === 'gate_xor')).toBe(true);
    expect(ha.schematic.nodes.some((n) => n.kind === 'gate_and')).toBe(true);

    // 2:1 MUX & 2:4 Decoder expand into gate symbols when gateLevel=true
    const m2 = compileVhdl(VHDL_EXAMPLES.find((e) => e.id === 'mux_2to1')!.code, undefined, true);
    expect(m2.schematic.nodes.some((n) => n.kind === 'gate_not')).toBe(true);
    expect(m2.schematic.nodes.some((n) => n.kind === 'gate_and')).toBe(true);
    expect(m2.schematic.nodes.some((n) => n.kind === 'gate_or')).toBe(true);

    const dec = compileVhdl(VHDL_EXAMPLES.find((e) => e.id === 'decoder_2to4')!.code, undefined, true);
    expect(dec.schematic.nodes.filter((n) => n.kind === 'gate_and').length).toBe(4);

    // Verify orthogonal channel routing, tap highlight points, and aligned straight outputs on Half Adder
    const routed = routeSchematicWires(
      ha.schematic.nodes,
      ha.schematic.edges,
      ha.schematic.width,
      ha.schematic.height,
      (n, p) => {
        const list = (p.side === 'left' ? n.inputs : n.outputs).filter((x) => x.side === p.side);
        const idx = Math.max(0, list.findIndex((x) => x.id === p.id));
        const step = n.height / (Math.max(1, list.length) + 1);
        return {
          x: p.side === 'left' ? n.x : n.x + n.width,
          y: n.y + step * (idx + 1),
        };
      }
    );
    expect(routed.some((r) => Boolean(r.tapPoint))).toBe(true);
    for (const r of routed) {
      for (let i = 0; i < r.points.length - 1; i++) {
        const a = r.points[i];
        const b = r.points[i + 1];
        expect(Math.abs(a.x - b.x) < 0.5 || Math.abs(a.y - b.y) < 0.5).toBe(true);
      }
    }
    const outRoutes = routed.filter((r) => r.edge.toNode.startsWith('port_out_'));
    for (const or of outRoutes) {
      expect(Math.abs(or.fromPinPos.y - or.toPinPos.y)).toBeLessThanOrEqual(2);
    }
  });
});
