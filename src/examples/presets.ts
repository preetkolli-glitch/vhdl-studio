export interface VhdlExample {
  id: string;
  title: string;
  category: 'Gates' | 'Combinational' | 'Arithmetic' | 'Sequential' | 'Testbench';
  difficulty: 'Beginner' | 'Intermediate';
  description: string;
  concepts: string[];
  code: string;
}

export const VHDL_EXAMPLES: VhdlExample[] = [
  {
    id: 'and_gate',
    title: 'AND Gate (Starter)',
    category: 'Gates',
    difficulty: 'Beginner',
    description: 'Your first VHDL circuit: a 2-input AND gate using IEEE std_logic.',
    concepts: ['library ieee', 'entity / port', 'concurrent <=', 'and operator'],
    code: `-- 2-Input AND Gate (Low-Level Dataflow VHDL)
library ieee;
use ieee.std_logic_1164.all;

entity and_gate is
  port (
    a : in  std_logic;
    b : in  std_logic;
    y : out std_logic
  );
end entity and_gate;

architecture rtl of and_gate is
begin
  -- Concurrent signal assignment: runs continuously in hardware
  y <= a and b;
end architecture rtl;
`,
  },
  {
    id: 'logic_gates',
    title: 'All 7 Logic Gates',
    category: 'Gates',
    difficulty: 'Beginner',
    description: 'Compare AND, OR, NOT, NAND, NOR, XOR, and XNOR side-by-side in one circuit.',
    concepts: ['std_logic', 'and/or/not/nand/nor/xor/xnor', 'parallel execution'],
    code: `-- All 7 Fundamental Digital Logic Gates
library ieee;
use ieee.std_logic_1164.all;

entity logic_gates is
  port (
    a      : in  std_logic;
    b      : in  std_logic;
    y_and  : out std_logic;
    y_or   : out std_logic;
    y_not  : out std_logic;
    y_nand : out std_logic;
    y_nor  : out std_logic;
    y_xor  : out std_logic;
    y_xnor : out std_logic
  );
end entity logic_gates;

architecture dataflow of logic_gates is
begin
  y_and  <= a and b;
  y_or   <= a or b;
  y_not  <= not a;
  y_nand <= a nand b;
  y_nor  <= a nor b;
  y_xor  <= a xor b;
  y_xnor <= a xnor b;
end architecture dataflow;
`,
  },
  {
    id: 'half_adder',
    title: 'Half Adder',
    category: 'Arithmetic',
    difficulty: 'Beginner',
    description: 'Adds two 1-bit binary inputs (A + B) to produce Sum (XOR) and Carry (AND).',
    concepts: ['xor gate', 'and gate', 'binary addition'],
    code: `-- 1-Bit Half Adder
library ieee;
use ieee.std_logic_1164.all;

entity half_adder is
  port (
    a     : in  std_logic;
    b     : in  std_logic;
    sum   : out std_logic;
    carry : out std_logic
  );
end entity half_adder;

architecture rtl of half_adder is
begin
  sum   <= a xor b;
  carry <= a and b;
end architecture rtl;
`,
  },
  {
    id: 'full_adder',
    title: 'Full Adder',
    category: 'Arithmetic',
    difficulty: 'Beginner',
    description: 'Adds A + B + Carry-In (cin) using low-level gates and an internal wire signal.',
    concepts: ['internal signal', 'multi-gate expression', 'carry propagation'],
    code: `-- 1-Bit Full Adder with Internal Signals
library ieee;
use ieee.std_logic_1164.all;

entity full_adder is
  port (
    a    : in  std_logic;
    b    : in  std_logic;
    cin  : in  std_logic;
    sum  : out std_logic;
    cout : out std_logic
  );
end entity full_adder;

architecture rtl of full_adder is
  signal p : std_logic;
  signal g : std_logic;
begin
  p    <= a xor b;
  g    <= a and b;
  sum  <= p xor cin;
  cout <= g or (p and cin);
end architecture rtl;
`,
  },
  {
    id: 'mux_2to1',
    title: '2-to-1 Multiplexer',
    category: 'Combinational',
    difficulty: 'Beginner',
    description: 'Selects between input D0 and D1 based on SEL using conditional when-else.',
    concepts: ['when-else', 'multiplexer', 'equality comparison ='],
    code: `-- 2-to-1 Multiplexer using Conditional Signal Assignment
library ieee;
use ieee.std_logic_1164.all;

entity mux_2to1 is
  port (
    d0  : in  std_logic;
    d1  : in  std_logic;
    sel : in  std_logic;
    y   : out std_logic
  );
end entity mux_2to1;

architecture dataflow of mux_2to1 is
begin
  y <= d0 when sel = '0' else d1;
end architecture dataflow;
`,
  },
  {
    id: 'mux_4to1',
    title: '4-to-1 Multiplexer',
    category: 'Combinational',
    difficulty: 'Beginner',
    description: 'Routes one of 4 inputs (D0..D3) to Y using a 2-bit selector vector and with-select.',
    concepts: ['std_logic_vector', 'with-select', 'when others'],
    code: `-- 4-to-1 Multiplexer using Selected Signal Assignment
library ieee;
use ieee.std_logic_1164.all;

entity mux_4to1 is
  port (
    d0  : in  std_logic;
    d1  : in  std_logic;
    d2  : in  std_logic;
    d3  : in  std_logic;
    sel : in  std_logic_vector(1 downto 0);
    y   : out std_logic
  );
end entity mux_4to1;

architecture dataflow of mux_4to1 is
begin
  with sel select
    y <= d0 when "00",
         d1 when "01",
         d2 when "10",
         d3 when others;
end architecture dataflow;
`,
  },
  {
    id: 'decoder_2to4',
    title: '2-to-4 Decoder',
    category: 'Combinational',
    difficulty: 'Beginner',
    description: 'Behavioral process with enable and case statement activating one of 4 output lines.',
    concepts: ['process(en, a)', 'if-else', 'case-when', 'vector literals'],
    code: `-- 2-to-4 Binary Decoder with Active-High Enable
library ieee;
use ieee.std_logic_1164.all;

entity decoder_2to4 is
  port (
    en : in  std_logic;
    a  : in  std_logic_vector(1 downto 0);
    y  : out std_logic_vector(3 downto 0)
  );
end entity decoder_2to4;

architecture behavioral of decoder_2to4 is
begin
  process (en, a)
  begin
    if en = '0' then
      y <= "0000";
    else
      case a is
        when "00"   => y <= "0001";
        when "01"   => y <= "0010";
        when "10"   => y <= "0100";
        when "11"   => y <= "1000";
        when others => y <= "0000";
      end case;
    end if;
  end process;
end architecture behavioral;
`,
  },
  {
    id: 'ripple_adder_4bit',
    title: '4-bit Ripple Adder (Structural)',
    category: 'Arithmetic',
    difficulty: 'Intermediate',
    description: 'Builds a 4-bit adder hierarchically by wiring four 1-bit Full Adder components.',
    concepts: ['component', 'port map', 'hierarchical design', 'bit slicing'],
    code: `-- Structural 4-Bit Ripple Carry Adder
library ieee;
use ieee.std_logic_1164.all;

entity fa_cell is
  port (
    a, b, cin : in  std_logic;
    sum, cout : out std_logic
  );
end entity fa_cell;

architecture rtl of fa_cell is
begin
  sum  <= a xor b xor cin;
  cout <= (a and b) or (cin and (a xor b));
end architecture rtl;

library ieee;
use ieee.std_logic_1164.all;

entity ripple_adder_4bit is
  port (
    a    : in  std_logic_vector(3 downto 0);
    b    : in  std_logic_vector(3 downto 0);
    cin  : in  std_logic;
    sum  : out std_logic_vector(3 downto 0);
    cout : out std_logic
  );
end entity ripple_adder_4bit;

architecture structural of ripple_adder_4bit is
  component fa_cell is
    port (
      a, b, cin : in  std_logic;
      sum, cout : out std_logic
    );
  end component fa_cell;

  signal c : std_logic_vector(2 downto 0);
begin
  fa0 : fa_cell port map (a => a(0), b => b(0), cin => cin,  sum => sum(0), cout => c(0));
  fa1 : fa_cell port map (a => a(1), b => b(1), cin => c(0), sum => sum(1), cout => c(1));
  fa2 : fa_cell port map (a => a(2), b => b(2), cin => c(1), sum => sum(2), cout => c(2));
  fa3 : fa_cell port map (a => a(3), b => b(3), cin => c(2), sum => sum(3), cout => cout);
end architecture structural;
`,
  },
  {
    id: 'numeric_adder',
    title: '4-bit Adder (numeric_std)',
    category: 'Arithmetic',
    difficulty: 'Intermediate',
    description: 'Uses official IEEE numeric_std unsigned math to compute 4-bit sum + carry-out.',
    concepts: ['ieee.numeric_std', 'unsigned()', 'resize()'],
    code: `-- 4-Bit Adder using IEEE numeric_std
library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;

entity numeric_adder is
  port (
    a    : in  std_logic_vector(3 downto 0);
    b    : in  std_logic_vector(3 downto 0);
    sum  : out std_logic_vector(3 downto 0);
    cout : out std_logic
  );
end entity numeric_adder;

architecture rtl of numeric_adder is
  signal full_sum : unsigned(4 downto 0);
begin
  full_sum <= resize(unsigned(a), 5) + resize(unsigned(b), 5);
  sum      <= std_logic_vector(full_sum(3 downto 0));
  cout     <= full_sum(4);
end architecture rtl;
`,
  },
  {
    id: 'd_flip_flop',
    title: 'D Flip-Flop (Clocked)',
    category: 'Sequential',
    difficulty: 'Beginner',
    description: 'Edge-triggered memory element capturing D on rising_edge(clk) with async reset.',
    concepts: ['rising_edge(clk)', 'async reset', 'sequential process'],
    code: `-- Positive-Edge D Flip-Flop with Asynchronous Reset
library ieee;
use ieee.std_logic_1164.all;

entity d_flip_flop is
  port (
    clk : in  std_logic;
    rst : in  std_logic;
    d   : in  std_logic;
    q   : out std_logic
  );
end entity d_flip_flop;

architecture rtl of d_flip_flop is
begin
  process (clk, rst)
  begin
    if rst = '1' then
      q <= '0';
    elsif rising_edge(clk) then
      q <= d;
    end if;
  end process;
end architecture rtl;
`,
  },
  {
    id: 'counter_4bit',
    title: '4-bit Binary Up-Counter',
    category: 'Sequential',
    difficulty: 'Intermediate',
    description: 'Counts 0..15 on each clock pulse when enable is high; watch the live bus & LEDs!',
    concepts: ['numeric_std', 'unsigned register', 'clock + enable'],
    code: `-- 4-Bit Synchronous Binary Up-Counter
library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;

entity counter_4bit is
  port (
    clk : in  std_logic;
    rst : in  std_logic;
    en  : in  std_logic;
    q   : out std_logic_vector(3 downto 0)
  );
end entity counter_4bit;

architecture rtl of counter_4bit is
  signal count_reg : unsigned(3 downto 0) := (others => '0');
begin
  process (clk, rst)
  begin
    if rst = '1' then
      count_reg <= (others => '0');
    elsif rising_edge(clk) then
      if en = '1' then
        count_reg <= count_reg + 1;
      end if;
    end if;
  end process;

  q <= std_logic_vector(count_reg);
end architecture rtl;
`,
  },
  {
    id: 'testbench_demo',
    title: 'Half Adder Testbench',
    category: 'Testbench',
    difficulty: 'Intermediate',
    description: 'Automated testbench testing every input combination with wait for, assert, and report.',
    concepts: ['testbench', 'wait for', 'assert', 'report'],
    code: `-- Self-Checking Testbench for a Half Adder
library ieee;
use ieee.std_logic_1164.all;

entity ha_dut is
  port (
    a, b       : in  std_logic;
    sum, carry : out std_logic
  );
end entity ha_dut;

architecture rtl of ha_dut is
begin
  sum   <= a xor b;
  carry <= a and b;
end architecture rtl;

library ieee;
use ieee.std_logic_1164.all;

entity ha_tb is
end entity ha_tb;

architecture sim of ha_tb is
  signal a_s, b_s, sum_s, carry_s : std_logic := '0';
begin
  dut : entity work.ha_dut
    port map (
      a     => a_s,
      b     => b_s,
      sum   => sum_s,
      carry => carry_s
    );

  stim : process
  begin
    a_s <= '0'; b_s <= '0';
    wait for 10 ns;
    assert (sum_s = '0' and carry_s = '0') report "0+0 failed" severity error;

    a_s <= '0'; b_s <= '1';
    wait for 10 ns;
    assert (sum_s = '1' and carry_s = '0') report "0+1 failed" severity error;

    a_s <= '1'; b_s <= '0';
    wait for 10 ns;
    assert (sum_s = '1' and carry_s = '0') report "1+0 failed" severity error;

    a_s <= '1'; b_s <= '1';
    wait for 10 ns;
    assert (sum_s = '0' and carry_s = '1') report "1+1 failed" severity error;

    report "All 4 Half Adder test vectors PASSED!" severity note;
    wait;
  end process stim;
end architecture sim;
`,
  },
];

export interface VhdlSnippet {
  id: string;
  title: string;
  desc: string;
  code: string;
}

export const VHDL_SNIPPETS: VhdlSnippet[] = [
  {
    id: 'ieee_header',
    title: 'IEEE Standard Header',
    desc: 'Standard library imports for std_logic & numeric math',
    code: `library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;
`,
  },
  {
    id: 'entity_arch',
    title: 'Entity + Architecture Template',
    desc: 'Clean blank circuit skeleton',
    code: `library ieee;
use ieee.std_logic_1164.all;

entity my_circuit is
  port (
    a : in  std_logic;
    b : in  std_logic;
    y : out std_logic
  );
end entity my_circuit;

architecture rtl of my_circuit is
begin
  y <= a and b;
end architecture rtl;
`,
  },
  {
    id: 'when_else',
    title: '2:1 MUX (when-else)',
    desc: 'Conditional dataflow multiplexer',
    code: `y <= d0 when sel = '0' else d1;`,
  },
  {
    id: 'with_select',
    title: '4:1 MUX (with-select)',
    desc: 'Selected vector multiplexer',
    code: `with sel select
  y <= d0 when "00",
       d1 when "01",
       d2 when "10",
       d3 when others;`,
  },
  {
    id: 'comb_proc',
    title: 'Combinational Process',
    desc: 'if/case block without memory',
    code: `process (a, b, sel)
begin
  if sel = '0' then
    y <= a;
  else
    y <= b;
  end if;
end process;`,
  },
  {
    id: 'clock_proc',
    title: 'Clocked Process (rising_edge)',
    desc: 'Synchronous register / flip-flop',
    code: `process (clk, rst)
begin
  if rst = '1' then
    q <= '0';
  elsif rising_edge(clk) then
    q <= d;
  end if;
end process;`,
  },
];
