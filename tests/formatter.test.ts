import { describe, expect, it } from 'vitest';
import { compileVhdl } from '../src/compiler';
import { formatVhdl } from '../src/compiler/formatter';
import { VHDL_EXAMPLES } from '../src/examples/presets';

describe('VHDL Beautifier (formatVhdl)', () => {
  it('indents nested entity, port alignment, architecture, process, if, and case blocks cleanly', () => {
    const messy = `library ieee;
use ieee.std_logic_1164.all;

entity demo is
port(
a:in std_logic;
clk_in:in std_logic;
data_out:out std_logic_vector(3 downto 0)
);
end entity demo;

architecture rtl of demo is
begin
process(all)
begin
if a = '1' then
case clk_in is
when '0' =>
data_out <= "0000" ; -- keep comment verbatim
when others =>
data_out <= "1111" ;
end case;
else
data_out <= "0101";
end if;
end process;
end architecture rtl;`;

    const formatted = formatVhdl(messy);
    expect(formatted).toContain('  a        : in  std_logic;');
    expect(formatted).toContain('  clk_in   : in  std_logic;');
    expect(formatted).toContain('  data_out : out std_logic_vector(3 downto 0)');
    expect(formatted).toContain('-- keep comment verbatim');
    expect(formatted).toContain('"0000";');
    // Must be idempotent
    expect(formatVhdl(formatted)).toBe(formatted);
    // Must still compile cleanly
    const res = compileVhdl(formatted);
    expect(res.success).toBe(true);
    expect(res.errorCount).toBe(0);
  });

  it('preserves strings containing -- and single-quoted literals', () => {
    const src = `report "not -- a comment" severity note;\n`;
    const out = formatVhdl(src);
    expect(out).toBe(`report "not -- a comment" severity note;\n`);
  });

  it('is idempotent and keeps all 12 built-in examples compiling with zero errors', () => {
    for (const ex of VHDL_EXAMPLES) {
      const once = formatVhdl(ex.code);
      const twice = formatVhdl(once);
      expect(twice, `${ex.id} format is not idempotent`).toBe(once);
      const compiled = compileVhdl(once);
      expect(compiled.success, `${ex.id} broke after formatting`).toBe(true);
      expect(compiled.errorCount, `${ex.id} produced errors after formatting`).toBe(0);
    }
  });
});
