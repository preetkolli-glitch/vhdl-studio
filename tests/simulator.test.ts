import { describe, expect, it } from 'vitest';
import { compileVhdl, createSimulator } from '../src/compiler';
import { VHDL_EXAMPLES } from '../src/examples/presets';

function getExample(id: string) {
  const ex = VHDL_EXAMPLES.find((e) => e.id === id);
  if (!ex) throw new Error(`Missing example ${id}`);
  return ex;
}

describe('VHDL Simulation & IEEE Libraries Execution', () => {
  it('simulates AND gate and generates full truth table', () => {
    const res = compileVhdl(getExample('and_gate').code);
    expect(res.truthTable.supported).toBe(true);
    expect(res.truthTable.rows).toHaveLength(4);
    expect(res.truthTable.rows.map((r) => r.outputs.y)).toEqual(['0', '0', '0', '1']);
  });

  it('simulates all 7 logic gates accurately', () => {
    const res = compileVhdl(getExample('logic_gates').code);
    const sim = createSimulator(res);
    sim.setInputValue('a', '1');
    sim.setInputValue('b', '0');
    expect(sim.getSignalString('y_and')).toBe('0');
    expect(sim.getSignalString('y_or')).toBe('1');
    expect(sim.getSignalString('y_not')).toBe('0');
    expect(sim.getSignalString('y_nand')).toBe('1');
    expect(sim.getSignalString('y_nor')).toBe('0');
    expect(sim.getSignalString('y_xor')).toBe('1');
    expect(sim.getSignalString('y_xnor')).toBe('0');
  });

  it('simulates Half Adder and Full Adder across all combinations', () => {
    const ha = compileVhdl(getExample('half_adder').code);
    expect(ha.truthTable.rows.map((r) => `${r.outputs.carry}${r.outputs.sum}`)).toEqual([
      '00', '01', '01', '10',
    ]);

    const fa = compileVhdl(getExample('full_adder').code);
    expect(fa.truthTable.rows).toHaveLength(8);
    expect(fa.truthTable.rows.map((r) => `${r.outputs.cout}${r.outputs.sum}`)).toEqual([
      '00', '01', '01', '10', '01', '10', '10', '11',
    ]);
  });

  it('simulates 2-to-1 and 4-to-1 Multiplexers and 2-to-4 Decoder', () => {
    const m2 = compileVhdl(getExample('mux_2to1').code);
    const s2 = createSimulator(m2);
    s2.setInputValue('d0', '1');
    s2.setInputValue('d1', '0');
    s2.setInputValue('sel', '0');
    expect(s2.getSignalString('y')).toBe('1');
    s2.setInputValue('sel', '1');
    expect(s2.getSignalString('y')).toBe('0');

    const m4 = compileVhdl(getExample('mux_4to1').code);
    const s4 = createSimulator(m4);
    s4.setInputValue('d0', '0');
    s4.setInputValue('d1', '1');
    s4.setInputValue('d2', '0');
    s4.setInputValue('d3', '1');
    s4.setInputValue('sel', '00');
    expect(s4.getSignalString('y')).toBe('0');
    s4.setInputValue('sel', '01');
    expect(s4.getSignalString('y')).toBe('1');
    s4.setInputValue('sel', '10');
    expect(s4.getSignalString('y')).toBe('0');
    s4.setInputValue('sel', '11');
    expect(s4.getSignalString('y')).toBe('1');

    const dec = compileVhdl(getExample('decoder_2to4').code);
    const sd = createSimulator(dec);
    sd.setInputValue('en', '0');
    sd.setInputValue('a', '10');
    expect(sd.getSignalString('y')).toBe('0000');
    sd.setInputValue('en', '1');
    expect(sd.getSignalString('y')).toBe('0100');
    sd.setInputValue('a', '11');
    expect(sd.getSignalString('y')).toBe('1000');
  });

  it('simulates structural 4-bit Ripple Carry Adder and numeric_std Adder', () => {
    const rca = compileVhdl(getExample('ripple_adder_4bit').code);
    const sr = createSimulator(rca);
    sr.setInputValue('a', '0101'); // 5
    sr.setInputValue('b', '1001'); // 9
    sr.setInputValue('cin', '1');   // +1 => 15 (1111, cout 0)
    expect(sr.getSignalString('sum')).toBe('1111');
    expect(sr.getSignalString('cout')).toBe('0');

    sr.setInputValue('a', '1111'); // 15
    sr.setInputValue('b', '0001'); // 1
    sr.setInputValue('cin', '0');   // => 0, cout 1
    expect(sr.getSignalString('sum')).toBe('0000');
    expect(sr.getSignalString('cout')).toBe('1');

    const na = compileVhdl(getExample('numeric_adder').code);
    const sn = createSimulator(na);
    sn.setInputValue('a', '0111'); // 7
    sn.setInputValue('b', '1010'); // 10 => 17 (cout=1, sum=0001)
    expect(sn.getSignalString('sum')).toBe('0001');
    expect(sn.getSignalString('cout')).toBe('1');
  });

  it('simulates D Flip-Flop and 4-bit Synchronous Up-Counter', () => {
    const dff = compileVhdl(getExample('d_flip_flop').code);
    const sd = createSimulator(dff);
    sd.setInputValue('rst', '1');
    expect(sd.getSignalString('q')).toBe('0');
    sd.setInputValue('rst', '0');
    sd.setInputValue('d', '1');
    expect(sd.getSignalString('q')).toBe('0'); // hasn't clocked yet
    sd.pulseClock('clk'); // 0 -> 1 -> 0
    expect(sd.getSignalString('q')).toBe('1');
    sd.setInputValue('d', '0');
    expect(sd.getSignalString('q')).toBe('1'); // still 1 until rising edge
    sd.pulseClock('clk');
    expect(sd.getSignalString('q')).toBe('0');

    const cnt = compileVhdl(getExample('counter_4bit').code);
    const sc = createSimulator(cnt);
    sc.setInputValue('rst', '0');
    sc.setInputValue('en', '1');
    for (let i = 0; i < 5; i++) sc.pulseClock('clk');
    expect(sc.getSignalString('q')).toBe('0101');
    sc.setInputValue('en', '0');
    sc.pulseClock('clk');
    expect(sc.getSignalString('q')).toBe('0101');
    sc.setInputValue('en', '1');
    for (let i = 0; i < 11; i++) sc.pulseClock('clk'); // 5 + 11 = 16 -> wraps to 0000
    expect(sc.getSignalString('q')).toBe('0000');
  });

  it('runs automated self-checking testbench with wait for and assertions', () => {
    const tb = compileVhdl(getExample('testbench_demo').code);
    expect(tb.design.isTestbench).toBe(true);
    const sim = createSimulator(tb);
    sim.runUntil(100_000_000n); // 100 ns
    expect(sim.assertionCount).toBe(4);
    expect(sim.assertionFailures).toBe(0);
    expect(sim.logs.some((l) => l.message.includes('PASSED'))).toBe(true);
  });

  it('supports std_logic_unsigned, std_logic_arith, for-generate, variables, enums, and textio', () => {
    const code = `
      library ieee;
      use ieee.std_logic_1164.all;
      use ieee.std_logic_unsigned.all;
      use ieee.std_logic_arith.all;
      use std.textio.all;

      entity adv_test is
      end entity;

      architecture sim of adv_test is
        type state_t is (IDLE, BUSY, DONE);
        signal st : state_t := IDLE;
        signal vec_a : std_logic_vector(3 downto 0) := "0011";
        signal vec_b : std_logic_vector(3 downto 0) := "0101";
        signal sum_v : std_logic_vector(3 downto 0);
        signal inv_v : std_logic_vector(3 downto 0);
        signal cnt_i : integer := 0;
      begin
        sum_v <= vec_a + vec_b;

        gen_inv : for i in 0 to 3 generate
          inv_v(i) <= not vec_a(i);
        end generate;

        process
          variable v : integer := 10;
          variable l : line;
        begin
          v := v + 5;
          cnt_i <= v;
          st <= BUSY;
          wait for 10 ns;
          assert sum_v = "1000" report "unsigned add failed" severity error;
          assert inv_v = "1100" report "for-generate inv failed" severity error;
          assert cnt_i = 15 report "variable assign failed" severity error;
          assert st = BUSY report "enum assign failed" severity error;
          write(l, string'("SUM="));
          write(l, conv_integer(sum_v));
          writeline(output, l);
          wait;
        end process;
      end architecture;
    `;
    const res = compileVhdl(code);
    expect(res.errorCount, JSON.stringify(res.diagnostics)).toBe(0);
    const sim = createSimulator(res);
    sim.runUntil(50_000_000n);
    expect(sim.assertionCount).toBe(4);
    expect(sim.assertionFailures).toBe(0);
    expect(sim.logs.some((l) => l.message === 'SUM=8')).toBe(true);
  });

  it('resolves multi-driver std_logic bus and guards against combinational oscillation', () => {
    const busCode = `
      library ieee;
      use ieee.std_logic_1164.all;
      entity tri_bus is
        port (
          en1, en2 : in std_logic;
          d1, d2   : in std_logic;
          bus_y    : out std_logic
        );
      end entity;
      architecture rtl of tri_bus is
      begin
        bus_y <= d1 when en1 = '1' else 'Z';
        bus_y <= d2 when en2 = '1' else 'Z';
      end architecture;
    `;
    const res = compileVhdl(busCode);
    expect(res.errorCount).toBe(0);
    const sim = createSimulator(res);
    sim.setInputValue('en1', '0');
    sim.setInputValue('en2', '0');
    expect(sim.getSignalString('bus_y')).toBe('Z');
    sim.setInputValue('en1', '1');
    sim.setInputValue('d1', '1');
    expect(sim.getSignalString('bus_y')).toBe('1');
    sim.setInputValue('en2', '1');
    sim.setInputValue('d2', '0');
    expect(sim.getSignalString('bus_y')).toBe('X'); // Bus contention!

    // Combinational loop guard
    const oscCode = `
      library ieee; use ieee.std_logic_1164.all;
      entity osc is port (y : out std_logic); end entity;
      architecture rtl of osc is
        signal s : std_logic := '0';
      begin
        s <= not s;
        y <= s;
      end architecture;
    `;
    const oscRes = compileVhdl(oscCode);
    const oscSim = createSimulator(oscRes);
    expect(oscSim.runtimeError).toContain('feedback loop');
  });
});
