# VHDL Studio

A custom, offline-first VHDL-93/2008 compiler, IEEE library simulator, interactive logic-gate schematic visualizer, timing waveform viewer, truth table generator, and beginner coding coach. Available as both a **Windows desktop app (Electron)** and a **local/offline web app**.

## Features

- **Custom VHDL Compiler Pipeline** (`src/compiler/`)
  - Hand-written lexer, recursive-descent parser, elaborator, evaluator, and event-driven simulator.
  - Supports VHDL-93/2008 constructs including concurrent & sequential statements, conditional (`when ... else`) and selected (`with ... select`) assignments, processes, `process(all)`, `for`/`if` generate, components & port/generic maps, `package` & `package body`, multi-element waveforms, `transport`/`inertial` delays, `BigInt`-backed vector math and time precision, and signed/unsigned bit-string literals (`SB`/`SO`/`SX`/`UB`/`UO`/`UX`).
  - Beginner-friendly diagnostics with exact source spans, hints, and one-click Quick Fixes.
- **IEEE & Standard Libraries**
  - `std.standard`: `bit`, `bit_vector`, `boolean`, `integer`, `natural`, `positive`, `real`, `time`, `character`, `string`, `severity_level`, `now`
  - `std.textio`: `line`, `text`, `write`, `writeline`
  - `ieee.std_logic_1164`: 9-value resolved `std_logic` / `std_ulogic` (`'U','X','0','1','Z','W','L','H','-'`), `std_logic_vector`, `rising_edge`, `falling_edge`, `to_bit`, `to_x01`, `is_x`
  - `ieee.numeric_std`: `unsigned`, `signed`, arithmetic (modulo wrapping for unsigned, sign-preserving `resize`), comparisons, `shift_left`/`shift_right`, `rotate_left`/`rotate_right`, `to_integer`, `to_unsigned`, `to_signed`, `std_match`
  - `ieee.std_logic_unsigned`, `ieee.std_logic_signed`, `ieee.std_logic_arith`, `ieee.math_real`
- **Interactive Gate Schematic & Live Simulation**
  - Clean orthogonal obstacle-aware wire router (`src/compiler/router.ts`) with binary min-heap A* routing, fan-out tap highlights, and feedback-loop rails.
  - Animated signal-flow pulses on active high wires (`prefers-reduced-motion` aware).
  - Double-tap anywhere on the diagram to toggle free-move pan mode; cursor-anchored wheel zoom and `ResizeObserver`-aware framing.
  - Toggle instantly between **Gate Symbols** (`AND`, `OR`, `NAND`, `NOR`, `XOR`, `XNOR`, `NOT`) and **RTL Blocks** (`MUX`, `ALU`, `CMP`, `D-FF`, `Component`).
  - Clickable input switches, live output LEDs, virtualized timing waveform viewer with pinned signal labels, and truth table generator (up to 8 input bits / 256 rows).
- **CodeMirror 6 Editor**
  - Syntax highlighting (light purple libraries, bright blue core keywords), bracket matching, search (`Ctrl+F`), and **click-only autocomplete** (recommendations pop up as you type or with `Ctrl+Space`; `Enter` always inserts a newline and only mouse clicks insert a suggestion).
- **12 Pre-Built Examples**: Logic gates, AND gate, Half Adder, Full Adder, 2:1 & 4:1 Multiplexers, 2-to-4 Decoder, 4-bit Ripple Carry Adder, 4-bit `numeric_std` Adder, D Flip-Flop, 4-bit Synchronous Up-Counter, and a self-checking Half Adder Testbench.
- **Offline-First & Desktop Ready**: Packaged Electron desktop app (`electron/main.cjs`) with single-instance lock, native Open/Save dialogs, menu shortcuts (`F5`/`Ctrl+Enter` compile, `Ctrl+B` examples drawer), and crash recovery.

## Quick Start

### Web Mode (Offline & Online)

```bash
npm install
npm run build
npm start
```

Open **http://127.0.0.1:4173** in your browser (or double-click `start-vhdl-studio.bat` on Windows).

### Desktop App (Windows / Electron)

```bash
npm run desktop    # Build and launch Electron in place
npm run pack:win   # Build dist/, generate NOT-gate icon, and package release/win-unpacked/
```

## Development & Tests

```bash
npm run dev        # Start Vite dev server with hot reload
npm run build      # Type-check with tsc and build dist/
npm test           # Run Vitest unit, simulator, schematic, and regression tests
```

## Schematic Scope Note

`extractSchematic` is a structural/RTL circuit extractor rather than a full Boolean LUT synthesizer:
- Boolean expressions, 2:1 `when ... else` / 2-branch combinational `if` muxes, 2-bit `with ... select` 4:1 muxes, and 1-hot 2-to-4 decoders expand directly into logic gate symbols.
- Arithmetic/comparison expressions, clocked processes, general `case` blocks, wider muxes, and component instantiations render as RTL blocks (`ALU`, `CMP`, `D-FF`, `MUX`, `Component`).

## Project Structure

```text
vhdl-studio/
├── electron/          # Electron main process and preload IPC bridge
├── public/            # Offline service worker and web app manifest
├── scripts/           # Icon generation script (NOT gate icon)
├── src/
│   ├── compiler/      # Lexer, AST, parser, IEEE libs, elaborator, evaluator, simulator, schematic, router
│   ├── components/    # CodeEditor, SchematicView, WaveformView, TruthTableView, HardwareLabBar, GuidancePanel
│   ├── editor/        # CodeMirror VHDL language definition, completions, linter
│   └── examples/      # Pre-built VHDL examples & snippets
└── tests/             # Vitest test suite (33 tests across 5 files)
```
