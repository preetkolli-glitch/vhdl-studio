import { describe, expect, it } from 'vitest';
import { compileVhdl } from '../src/compiler';

const AUTOCOMPLETE_INSERTS = [
  'library ieee;\nuse ieee.std_logic_1164.all;\n',
  'use ieee.std_logic_1164.all;',
  'use ieee.numeric_std.all;',
  'std_logic',
  'std_logic_vector(3 downto 0)',
  'unsigned(3 downto 0)',
  'rising_edge(clk)',
  'entity my_block is\n  port (\n    a : in  std_logic;\n    b : in  std_logic;\n    y : out std_logic\n  );\nend entity my_block;\n\narchitecture rtl of my_block is\nbegin\n  y <= a and b;\nend architecture rtl;\n',
  'process (all)\nbegin\n  \nend process;',
  'with sel select\n  y <= d0 when "00",\n       d1 when "01",\n       d2 when "10",\n       d3 when others;',
  "d0 when sel = '0' else d1;",
  'case sel is\n  when "00" =>\n    y <= d0;\n  when others =>\n    y <= d1;\nend case;',
  "(others => '0')",
];

describe('Autocomplete & Malformed Partial-Code Crash Safety', () => {
  it('never hangs or throws when inserting any autocomplete suggestion inside port(), architecture decls, architecture body, or process', () => {
    const contexts = [
      // Inside port(...)
      ['library ieee; use ieee.std_logic_1164.all;\nentity e is port ( a : in ', ' ); end entity;'],
      ['library ieee; use ieee.std_logic_1164.all;\nentity e is port ( ', ' ); end entity;'],
      // Before begin in architecture
      ['library ieee; use ieee.std_logic_1164.all;\nentity e is port (a:in std_logic; y:out std_logic); end entity;\narchitecture rtl of e is\n', '\nbegin\n y <= a;\nend architecture;'],
      // Inside architecture body (after begin)
      ['library ieee; use ieee.std_logic_1164.all;\nentity e is port (a:in std_logic; y:out std_logic); end entity;\narchitecture rtl of e is begin\n', '\nend architecture;'],
      // Inside process before begin
      ['library ieee; use ieee.std_logic_1164.all;\nentity e is port (a:in std_logic; y:out std_logic); end entity;\narchitecture rtl of e is begin process(a)\n', '\nbegin y <= a; end process; end architecture;'],
      // Inside process sequential body
      ['library ieee; use ieee.std_logic_1164.all;\nentity e is port (a:in std_logic; y:out std_logic); end entity;\narchitecture rtl of e is begin process(a) begin\n', '\nend process; end architecture;'],
      // Truncated / partial prefix
      ['', ''],
    ];

    for (const [prefix, suffix] of contexts) {
      for (const snippet of AUTOCOMPLETE_INSERTS) {
        const doc = `${prefix}${snippet}${suffix}`;
        const t0 = Date.now();
        const res = compileVhdl(doc);
        const dt = Date.now() - t0;
        expect(dt, `Slow/hung compile (${dt}ms) for snippet: ${snippet}`).toBeLessThan(500);
        expect(res).toBeDefined();
      }
    }
  });

  it('safely bounds huge vector widths, overflowing times, and unclosed blocks without OOM or throwing', () => {
    const cases = [
      '',
      '   ',
      'when else elsif entity architecture package',
      'library ieee; use ieee.std_logic_1164.all; entity big is port (x : in std_logic_vector(99999999 downto 0); y : out std_logic); end entity; architecture rtl of big is begin y <= x(0); end architecture;',
      'library ieee; use ieee.std_logic_1164.all; entity tm is end entity; architecture sim of tm is begin process begin wait for 1e400 ns; wait; end process; end architecture;',
      'entity broken is port ( a b : in out std_logic when else ); end entity;',
    ];

    for (const doc of cases) {
      const res = compileVhdl(doc);
      expect(res).toBeDefined();
      expect(Array.isArray(res.diagnostics)).toBe(true);
    }
  });
});
