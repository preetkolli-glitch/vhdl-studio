import { describe, expect, it } from 'vitest';
import {
  bigIntToBits,
  bitsToBigInt,
  compileVhdl,
  createSimulator,
  formatTimeFs,
  integerToBits,
  parseTimeToFs,
} from '../src/compiler';
import { routeSchematicWires } from '../src/compiler/router';
import { VHDL_EXAMPLES } from '../src/examples/presets';

describe('Deep Audit Fixes — Compiler, Simulator, Schematic & Router', () => {
  it('sign-extends signed bit-string literals (SX/SB/SO) and handles BigInt 64-bit math', () => {
    expect(integerToBits(-1, 64, true).every((b) => b === '1')).toBe(true);
    expect(bitsToBigInt(bigIntToBits(-1n, 64), true)).toBe(-1n);
    expect(formatTimeFs(parseTimeToFs(1, 'hr'))).toBe('1 hr');
    expect(formatTimeFs(parseTimeToFs(2, 'min'))).toBe('2 min');

    const code = `
      library ieee;
      use ieee.std_logic_1164.all;
      use ieee.numeric_std.all;
      entity sbs is
        port (
          sx_out : out std_logic_vector(7 downto 0);
          sb_out : out std_logic_vector(7 downto 0);
          qi_out : out integer;
          wrap_o : out std_logic_vector(3 downto 0);
          rz_neg : out std_logic_vector(2 downto 0);
          rz_pos : out std_logic_vector(2 downto 0)
        );
      end entity;
      architecture rtl of sbs is
        signal z4 : unsigned(3 downto 0) := "0000";
      begin
        sx_out <= 8SX"F";
        sb_out <= 8SB"101";
        qi_out <= to_integer(signed'("1111"));
        wrap_o <= std_logic_vector(z4 - 1);
        rz_neg <= std_logic_vector(resize(to_signed(-5, 4), 3));
        rz_pos <= std_logic_vector(resize(to_signed(5, 4), 3));
      end architecture;
    `;
    const res = compileVhdl(code);
    expect(res.errorCount, JSON.stringify(res.diagnostics)).toBe(0);
    const sim = createSimulator(res);
    expect(sim.getSignalString('sx_out')).toBe('11111111');
    expect(sim.getSignalString('sb_out')).toBe('11111101');
    expect(sim.getSignalString('qi_out')).toBe('-1');
    expect(sim.getSignalString('wrap_o')).toBe('1111'); // wraps modulo 16 instead of clamping to 0000
    expect(sim.getSignalString('rz_neg')).toBe('111');  // keeps sign bit
    expect(sim.getSignalString('rz_pos')).toBe('001');  // keeps sign bit
  });

  it('preserves TO vs DOWNTO direction on initialized vectors and prevents signal shadowing of variables', () => {
    const code = `
      library ieee;
      use ieee.std_logic_1164.all;
      entity dir_scope is
        port (
          msb_to : out std_logic;
          left_i : out integer;
          var_o  : out integer
        );
      end entity;
      architecture rtl of dir_scope is
        signal s_to : std_logic_vector(0 to 3) := "1010";
        signal x    : integer := 99;
      begin
        msb_to <= s_to(0);
        left_i <= s_to'left;
        process (s_to)
          variable x : integer := 7;
        begin
          var_o <= x;
        end process;
      end architecture;
    `;
    const res = compileVhdl(code);
    expect(res.errorCount, JSON.stringify(res.diagnostics)).toBe(0);
    const sim = createSimulator(res);
    expect(sim.getSignalString('msb_to')).toBe('1');
    expect(sim.getSignalString('left_i')).toBe('0');
    expect(sim.getSignalString('var_o')).toBe('7'); // variable x shadows signal x
  });

  it('supports multi-element waveforms, delta cancellation of future events, inertial vs transport, and exit in wait loops', () => {
    const code = `
      library ieee;
      use ieee.std_logic_1164.all;
      entity wave_tb is end entity;
      architecture sim of wave_tb is
        signal rst  : std_logic := '0';
        signal sig  : std_logic := '0';
        signal d_in : std_logic := '0';
        signal d_tr : std_logic := '0';
        signal cnt  : integer := 0;
      begin
        d_in <= sig after 20 ns;
        d_tr <= transport sig after 20 ns;

        process
        begin
          rst <= '1', '0' after 15 ns;
          wait for 5 ns;
          assert rst = '1' report "rst should be 1 at 5 ns" severity error;
          wait for 15 ns; -- 20 ns
          assert rst = '0' report "rst should drop to 0 at 15 ns" severity error;

          -- Pulse shorter than 20 ns inertial delay: rejected by d_in, passed by d_tr
          sig <= '1';
          wait for 5 ns;
          sig <= '0';
          wait for 20 ns; -- 45 ns (d_tr sees 1 at 40 ns, drops at 45 ns)
          assert d_in = '0' report "inertial should reject 5 ns pulse" severity error;
          wait;
        end process;

        -- Loop with exit inside a wait-based process
        process
        begin
          for i in 1 to 10 loop
            cnt <= i;
            wait for 2 ns;
            exit when i = 3;
          end loop;
          wait for 1 ns;
          assert cnt = 3 report "exit inside wait loop failed" severity error;
          wait;
        end process;
      end architecture;
    `;
    const res = compileVhdl(code);
    expect(res.errorCount, JSON.stringify(res.diagnostics)).toBe(0);
    const sim = createSimulator(res);
    sim.runUntil(80_000_000n);
    expect(sim.assertionCount).toBe(4);
    expect(sim.assertionFailures, JSON.stringify(sim.logs)).toBe(0);
  });

  it('cancels pending future transaction when overwritten by a delta (0 ns) assignment', () => {
    const code = `
      library ieee; use ieee.std_logic_1164.all;
      entity cancel_tb is end entity;
      architecture sim of cancel_tb is
        signal s : std_logic := '0';
      begin
        process
        begin
          s <= '1' after 20 ns;
          wait for 10 ns;
          s <= '0'; -- must cancel the pending '1' scheduled for 20 ns!
          wait for 20 ns; -- now 30 ns
          assert s = '0' report "delta write failed to cancel future tx" severity error;
          wait;
        end process;
      end architecture;
    `;
    const res = compileVhdl(code);
    expect(res.errorCount, JSON.stringify(res.diagnostics)).toBe(0);
    const sim = createSimulator(res);
    sim.runUntil(40_000_000n);
    expect(sim.assertionCount).toBe(1);
    expect(sim.assertionFailures, JSON.stringify(sim.logs)).toBe(0);
  });

  it('handles inout port-map bridges without self-latching X contention', () => {
    const code = `
      library ieee; use ieee.std_logic_1164.all;
      entity tristate_leaf is
        port (
          en  : in std_logic;
          din : in std_logic;
          bus_io : inout std_logic
        );
      end entity;
      architecture rtl of tristate_leaf is
      begin
        bus_io <= din when en = '1' else 'Z';
      end architecture;

      library ieee; use ieee.std_logic_1164.all;
      entity top_io is
        port (
          en     : in std_logic;
          din    : in std_logic;
          bus_io : inout std_logic
        );
      end entity;
      architecture structural of top_io is
      begin
        u1 : entity work.tristate_leaf port map (en => en, din => din, bus_io => bus_io);
      end architecture;
    `;
    const res = compileVhdl(code, 'top_io');
    expect(res.errorCount, JSON.stringify(res.diagnostics)).toBe(0);
    const sim = createSimulator(res);
    sim.setInputValue('en', '1');
    sim.setInputValue('din', '1');
    expect(sim.getSignalString('bus_io')).toBe('1');
    sim.setInputValue('din', '0');
    expect(sim.getSignalString('bus_io')).toBe('0'); // previously stuck at X due to echoed bridge!
    sim.setInputValue('en', '0');
    expect(sim.getSignalString('bus_io')).toBe('Z');
  });

  it('loads package body functions without false SEM002 errors and handles block comments + records', () => {
    const code = `
      /* VHDL-2008 block comment */
      package my_pkg is
        function double_it(v : integer) return integer;
      end package;
      package body my_pkg is
        function double_it(v : integer) return integer is
        begin
          return v * 2;
        end function;
      end package body;

      library ieee;
      use ieee.std_logic_1164.all;
      use work.my_pkg.all;
      entity pkg_test is
        port (y : out integer);
      end entity;
      architecture rtl of pkg_test is
        type rec_t is record
          a : std_logic;
          b : std_logic;
        end record;
      begin
        y <= double_it(21);
      end architecture;
    `;
    const res = compileVhdl(code, 'pkg_test');
    expect(res.errorCount, JSON.stringify(res.diagnostics)).toBe(0);
    const sim = createSimulator(res);
    expect(sim.getSignalString('y')).toBe('42');
  });

  it('catches multi-bit single-quoted literal mistakes and greedy 1else exponent bug', () => {
    const badLit = `
      library ieee; use ieee.std_logic_1164.all;
      entity e is port (y : out std_logic_vector(3 downto 0)); end entity;
      architecture rtl of e is begin y <= '0101'; end architecture;
    `;
    const r1 = compileVhdl(badLit);
    expect(r1.diagnostics.some((d) => d.code === 'LEX003' && d.fix?.replacement === '"0101"')).toBe(true);

    const greedyExp = `
      library ieee; use ieee.std_logic_1164.all;
      entity e is port (x : in integer; y : out integer); end entity;
      architecture rtl of e is begin y <= 1 when x = 1else 0; end architecture;
    `;
    const r2 = compileVhdl(greedyExp);
    expect(r2.diagnostics.some((d) => d.message.includes('NaN'))).toBe(false);
    expect(r2.errorCount).toBe(0);
  });

  it('keeps schematic extraction accurate for 3-input XNOR, clocked case, and strictly orthogonal router across all presets', () => {
    const xnor3 = `
      library ieee; use ieee.std_logic_1164.all;
      entity xn3 is port (a, b, c : in std_logic; y : out std_logic); end entity;
      architecture rtl of xn3 is begin y <= a xnor b xnor c; end architecture;
    `;
    const rx = compileVhdl(xnor3);
    expect(rx.errorCount).toBe(0);
    const xnorNodes = rx.schematic.nodes.filter((n) => n.kind === 'gate_xnor');
    expect(xnorNodes.length).toBe(2);
    expect(xnorNodes.every((n) => n.inputs.length === 2)).toBe(true);

    // Clocked 2-bit case writing 4-bit vector MUST stay a dff, NOT become a combinational decoder
    const clkCase = `
      library ieee; use ieee.std_logic_1164.all;
      entity cc is port (clk : in std_logic; a : in std_logic_vector(1 downto 0); y : out std_logic_vector(3 downto 0)); end entity;
      architecture rtl of cc is begin
        process (clk) begin
          if rising_edge(clk) then
            case a is
              when "00" => y <= "0001";
              when "01" => y <= "0010";
              when "10" => y <= "0100";
              when others => y <= "1000";
            end case;
          end if;
        end process;
      end architecture;
    `;
    const rc = compileVhdl(clkCase);
    expect(rc.schematic.nodes.some((n) => n.kind === 'dff')).toBe(true);

    // Every preset must route with strictly orthogonal segments (no diagonal stubs!)
    for (const ex of VHDL_EXAMPLES) {
      const r = compileVhdl(ex.code);
      if (r.schematic.isEmpty) continue;
      const routed = routeSchematicWires(
        r.schematic.nodes,
        r.schematic.edges,
        r.schematic.width,
        r.schematic.height,
        (n, p) => {
          if (p.side === 'bottom') {
            return { x: n.x + n.width / 2, y: n.y + (n.kind === 'mux' ? n.height - 7 : n.height) };
          }
          const list = (p.side === 'left' ? n.inputs : n.outputs).filter((x) => x.side === p.side);
          const idx = Math.max(0, list.findIndex((x) => x.id === p.id));
          const step = n.height / (Math.max(1, list.length) + 1);
          return { x: p.side === 'left' ? n.x : n.x + n.width, y: n.y + step * (idx + 1) };
        }
      );
      for (const rw of routed) {
        for (let i = 0; i < rw.points.length - 1; i++) {
          const a = rw.points[i];
          const b = rw.points[i + 1];
          expect(
            Math.abs(a.x - b.x) < 0.5 || Math.abs(a.y - b.y) < 0.5,
            `Diagonal segment found in ${ex.id}: (${a.x},${a.y}) -> (${b.x},${b.y})`
          ).toBe(true);
        }
      }
    }
  });

  it('supports 8-bit truth table (numeric_adder) and sanitizes invalid runtime setInputValue chars', () => {
    const na = VHDL_EXAMPLES.find((e) => e.id === 'numeric_adder')!;
    const r = compileVhdl(na.code);
    expect(r.truthTable.supported).toBe(true);
    expect(r.truthTable.rows).toHaveLength(256);

    const sim = createSimulator(r);
    expect(() => sim.setInputValue('a', '????')).not.toThrow();
    expect(sim.getSignalString('a')).toBe('XXXX');
  });
});
