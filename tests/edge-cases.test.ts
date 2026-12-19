import { describe, expect, it } from 'vitest';
import { compileVhdl, createSimulator } from '../src/compiler';

describe('VHDL Edge Cases, Subtle Semantics & Multi-Pass Bug Verification', () => {
  it('handles case-insensitivity across keywords, types, and signals', () => {
    const code = `
      LIBRARY IEEE;
      USE IEEE.STD_LOGIC_1164.ALL;
      ENTITY Mixed_Case IS
        PORT (
          In_A, In_B : IN STD_LOGIC;
          Out_Y      : OUT STD_LOGIC
        );
      END ENTITY MIXED_CASE;
      ARCHITECTURE RTL OF mixed_case IS
      BEGIN
        out_y <= IN_A XOR in_b;
      END ARCHITECTURE rtl;
    `;
    const res = compileVhdl(code);
    expect(res.errorCount).toBe(0);
    const sim = createSimulator(res);
    sim.setInputValue('in_a', '1');
    sim.setInputValue('IN_B', '0');
    expect(sim.getSignalString('OUT_Y')).toBe('1');
  });

  it('correctly indexes and slices both TO and DOWNTO and non-zero-based vectors', () => {
    const code = `
      library ieee;
      use ieee.std_logic_1164.all;
      entity vec_idx is
        port (
          v_dn : in  std_logic_vector(3 downto 0);
          v_to : in  std_logic_vector(0 to 3);
          b_hi : in  std_logic_vector(7 downto 4);
          o1   : out std_logic;
          o2   : out std_logic;
          s1   : out std_logic_vector(1 downto 0);
          s2   : out std_logic_vector(0 to 1);
          o_hi : out std_logic;
          len  : out integer
        );
      end entity;
      architecture rtl of vec_idx is
      begin
        o1   <= v_dn(3);
        o2   <= v_to(0);
        s1   <= v_dn(2 downto 1);
        s2   <= v_to(1 to 2);
        o_hi <= b_hi(7);
        len  <= b_hi'length;
      end architecture;
    `;
    const res = compileVhdl(code);
    expect(res.errorCount, JSON.stringify(res.diagnostics)).toBe(0);
    const sim = createSimulator(res);
    sim.setInputValue('v_dn', '1010');
    sim.setInputValue('v_to', '1100');
    sim.setInputValue('b_hi', '1001');
    expect(sim.getSignalString('o1')).toBe('1');
    expect(sim.getSignalString('o2')).toBe('1');
    expect(sim.getSignalString('s1')).toBe('01');
    expect(sim.getSignalString('s2')).toBe('10');
    expect(sim.getSignalString('o_hi')).toBe('1');
    expect(sim.getSignalString('len')).toBe('4');
  });

  it('supports numeric_std signed arithmetic, negative numbers, resize, and std_match', () => {
    const code = `
      library ieee;
      use ieee.std_logic_1164.all;
      use ieee.numeric_std.all;
      entity signed_test is
      end entity;
      architecture sim of signed_test is
        signal s4 : signed(3 downto 0);
        signal s8 : signed(7 downto 0);
        signal res_int : integer := 0;
        signal matched : boolean := false;
      begin
        process
        begin
          s4 <= to_signed(-3, 4);
          wait for 5 ns;
          s8 <= resize(s4, 8);
          wait for 5 ns;
          res_int <= to_integer(s8);
          matched <= std_match(std_logic_vector'("1010"), "1-1-");
          wait for 5 ns;
          assert s4 = "1101" report "to_signed(-3,4) failed" severity error;
          assert s8 = "11111101" report "sign-extended resize failed" severity error;
          assert res_int = -3 report "to_integer signed failed" severity error;
          assert matched = true report "std_match failed" severity error;
          wait;
        end process;
      end architecture;
    `;
    const res = compileVhdl(code);
    expect(res.errorCount, JSON.stringify(res.diagnostics)).toBe(0);
    const sim = createSimulator(res);
    sim.runUntil(30_000_000n);
    expect(sim.assertionCount).toBe(4);
    expect(sim.assertionFailures).toBe(0);
  });

  it('distinguishes immediate variable (:=) vs delta-scheduled signal (<=) inside process', () => {
    const code = `
      library ieee;
      use ieee.std_logic_1164.all;
      entity var_vs_sig is
      end entity;
      architecture sim of var_vs_sig is
        signal s1 : integer := 1;
        signal s2 : integer := 0;
        signal v_out : integer := 0;
      begin
        process
          variable v : integer := 1;
        begin
          v := v + 4;      -- immediately 5
          v_out <= v;      -- schedules 5
          s1 <= 10;        -- schedules 10 for next delta
          s2 <= s1;        -- still reads 1 during this delta!
          wait for 5 ns;
          assert v_out = 5 report "variable immediate update failed" severity error;
          assert s1 = 10 report "signal update failed" severity error;
          assert s2 = 1 report "signal old-value read failed" severity error;
          wait;
        end process;
      end architecture;
    `;
    const res = compileVhdl(code);
    expect(res.errorCount).toBe(0);
    const sim = createSimulator(res);
    sim.runUntil(20_000_000n);
    expect(sim.assertionCount).toBe(3);
    expect(sim.assertionFailures).toBe(0);
  });

  it('supports two-process testbench with clock generation and wait until rising_edge(clk)', () => {
    const code = `
      library ieee;
      use ieee.std_logic_1164.all;
      entity clk_tb is
      end entity;
      architecture sim of clk_tb is
        signal clk : std_logic := '0';
        signal cnt : integer := 0;
      begin
        clk_gen : process
        begin
          clk <= not clk;
          wait for 5 ns;
        end process;

        checker : process
        begin
          wait until rising_edge(clk);
          cnt <= cnt + 1;
          wait until rising_edge(clk);
          cnt <= cnt + 1;
          wait for 1 ns;
          assert cnt = 2 report "edge count failed" severity error;
          wait;
        end process;
      end architecture;
    `;
    const res = compileVhdl(code);
    expect(res.errorCount).toBe(0);
    const sim = createSimulator(res);
    sim.runUntil(50_000_000n);
    expect(sim.assertionCount).toBe(1);
    expect(sim.assertionFailures).toBe(0);
    expect(sim.getSignalString('cnt')).toBe('2');
  });

  it('supports generic map overrides and positional port map and for-range loops', () => {
    const code = `
      library ieee;
      use ieee.std_logic_1164.all;

      entity inv_n is
        generic (W : integer := 2);
        port (
          din  : in  std_logic_vector(W - 1 downto 0);
          dout : out std_logic_vector(W - 1 downto 0)
        );
      end entity;

      architecture rtl of inv_n is
      begin
        process (din)
        begin
          for i in din'range loop
            dout(i) <= not din(i);
          end loop;
        end process;
      end architecture;

      library ieee;
      use ieee.std_logic_1164.all;

      entity top_inv is
        port (
          x : in  std_logic_vector(3 downto 0);
          y : out std_logic_vector(3 downto 0)
        );
      end entity;

      architecture structural of top_inv is
        component inv_n is
          generic (W : integer := 2);
          port (
            din  : in  std_logic_vector(W - 1 downto 0);
            dout : out std_logic_vector(W - 1 downto 0)
          );
        end component;
      begin
        u1 : inv_n
          generic map (W => 4)
          port map (x, y);
      end architecture;
    `;
    const res = compileVhdl(code);
    expect(res.errorCount, JSON.stringify(res.diagnostics)).toBe(0);
    const sim = createSimulator(res);
    sim.setInputValue('x', '1010');
    expect(sim.getSignalString('y')).toBe('0101');
  });

  it('enforces VHDL parentheses rule when mixing logical operators', () => {
    const bad = `
      library ieee; use ieee.std_logic_1164.all;
      entity e is port (a, b, c : in std_logic; y : out std_logic); end entity;
      architecture rtl of e is begin
        y <= a and b or c;
      end architecture;
    `;
    const rBad = compileVhdl(bad);
    expect(rBad.diagnostics.some((d) => d.code === 'SYN095')).toBe(true);

    const good = `
      library ieee; use ieee.std_logic_1164.all;
      entity e is port (a, b, c : in std_logic; y : out std_logic); end entity;
      architecture rtl of e is begin
        y <= (a and b) or c;
      end architecture;
    `;
    const rGood = compileVhdl(good);
    expect(rGood.errorCount).toBe(0);
  });

  it('handles inertial delay after N ns accurately', () => {
    const code = `
      library ieee; use ieee.std_logic_1164.all;
      entity dly_tb is end entity;
      architecture sim of dly_tb is
        signal a, y : std_logic := '0';
      begin
        y <= a after 10 ns;
        process
        begin
          a <= '1';
          wait for 5 ns;
          assert y = '0' report "y changed too early" severity error;
          wait for 6 ns; -- now 11 ns
          assert y = '1' report "y did not propagate after 10 ns" severity error;
          wait;
        end process;
      end architecture;
    `;
    const res = compileVhdl(code);
    expect(res.errorCount).toBe(0);
    const sim = createSimulator(res);
    sim.runUntil(30_000_000n);
    expect(sim.assertionCount).toBe(2);
    expect(sim.assertionFailures).toBe(0);
  });
});
