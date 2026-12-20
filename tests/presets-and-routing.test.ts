import { describe, expect, it } from 'vitest';
import { compileVhdl, createSimulator, extractSchematic, SchematicNode, SchematicPin } from '../src/compiler';
import { routeSchematicWires } from '../src/compiler/router';
import { VHDL_EXAMPLES } from '../src/examples/presets';

function getPinPos(node: SchematicNode, pin: SchematicPin): { x: number; y: number } {
  if (pin.side === 'bottom') {
    const yOffset = node.kind === 'mux' ? node.height - 7 : node.height;
    return { x: node.x + node.width / 2, y: node.y + yOffset };
  }
  if (pin.side === 'top') {
    return { x: node.x + node.width / 2, y: node.y };
  }
  const sameSide = (pin.side === 'left' ? node.inputs : node.outputs).filter(
    (p) => p.side === pin.side
  );
  const idx = Math.max(0, sameSide.findIndex((p) => p.id === pin.id));
  const count = Math.max(1, sameSide.length);
  const step = node.height / (count + 1);
  return {
    x: pin.side === 'left' ? node.x : node.x + node.width,
    y: node.y + step * (idx + 1),
  };
}

describe('Built-in presets & orthogonal router regressions', () => {
  it('compiles, simulates, and extracts schematics cleanly for every built-in example', () => {
    expect(VHDL_EXAMPLES.length).toBeGreaterThanOrEqual(12);
    for (const ex of VHDL_EXAMPLES) {
      const res = compileVhdl(ex.code, undefined, true);
      expect(res.success, `${ex.id} failed to compile`).toBe(true);
      expect(res.errorCount, `${ex.id} emitted compiler errors`).toBe(0);
      expect(res.warningCount, `${ex.id} emitted compiler warnings`).toBe(0);

      const sim = createSimulator(res);
      if (res.design.isTestbench) {
        sim.runUntil(200_000_000n);
        expect(sim.assertionFailures, `${ex.id} testbench assertions failed`).toBe(0);
      }
      expect(sim.runtimeError, `${ex.id} hit runtime error`).toBeNull();

      // Both Gate Symbols and RTL Blocks must extract cleanly without throwing
      const gateGraph = extractSchematic(res.design, true);
      const rtlGraph = extractSchematic(res.design, false);
      expect(gateGraph.nodes.length, `${ex.id} gate schematic is empty`).toBeGreaterThan(0);
      expect(rtlGraph.nodes.length, `${ex.id} RTL schematic is empty`).toBeGreaterThan(0);
    }
  });

  it('routes every preset wire orthogonally with finite coordinates and zero diagonals', () => {
    for (const ex of VHDL_EXAMPLES) {
      const res = compileVhdl(ex.code, undefined, true);
      for (const gateLevel of [true, false]) {
        const graph = extractSchematic(res.design, gateLevel);
        const wires = routeSchematicWires(
          graph.nodes,
          graph.edges,
          graph.width,
          graph.height,
          getPinPos
        );
        for (const wire of wires) {
          expect(wire.points.length, `${ex.id} wire missing points`).toBeGreaterThanOrEqual(2);
          for (let i = 0; i < wire.points.length; i++) {
            const p = wire.points[i];
            expect(Number.isFinite(p.x), `${ex.id} NaN x`).toBe(true);
            expect(Number.isFinite(p.y), `${ex.id} NaN y`).toBe(true);
            if (i > 0) {
              const prev = wire.points[i - 1];
              const isHoriz = Math.abs(prev.y - p.y) < 1;
              const isVert = Math.abs(prev.x - p.x) < 1;
              expect(
                isHoriz || isVert,
                `${ex.id} (gate=${gateLevel}) diagonal segment (${prev.x},${prev.y}) -> (${p.x},${p.y})`
              ).toBe(true);
            }
          }
        }
      }
    }
  });

  it('skips schematic generation when skipSchematic option is true', () => {
    const sample = VHDL_EXAMPLES[0].code;
    const full = compileVhdl(sample, undefined, true);
    const fast = compileVhdl(sample, undefined, true, { skipSchematic: true });
    expect(full.schematic.nodes.length).toBeGreaterThan(0);
    expect(fast.schematic.nodes.length).toBe(0);
    expect(fast.success).toBe(full.success);
    expect(fast.design.topEntity).toBe(full.design.topEntity);
    expect(fast.truthTable.rows.length).toBe(full.truthTable.rows.length);
  });

  it('sets waveformTruncated when simulation exceeds 2,500 samples', () => {
    const src = `
library ieee;
use ieee.std_logic_1164.all;
entity pulse_gen is
  port (
    a : in std_logic;
    y : out std_logic
  );
end entity;
architecture rtl of pulse_gen is
begin
  y <= not a;
end architecture;
`;
    const res = compileVhdl(src);
    expect(res.success).toBe(true);
    const sim = createSimulator(res);
    // Each toggle appends a waveform sample; > 2500 toggles must trip waveformTruncated
    for (let i = 0; i < 2520; i++) {
      sim.setInputValue('a', i % 2 === 0 ? '1' : '0');
    }
    expect(sim.waveform.length).toBe(2500);
    expect(sim.waveformTruncated).toBe(true);
  });
});
