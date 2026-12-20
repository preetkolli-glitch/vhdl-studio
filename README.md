# VHDL Studio

A simple, offline-ready desktop app for writing VHDL, compiling it with clear error tips, and seeing your code come alive as logic gates, switches, LEDs, waveforms, and truth tables.

---

## Download & Install (Windows)

No coding tools or setup commands needed — just download the `.exe` and open it.

| Option | Download | Best For |
| --- | --- | --- |
| **Installer (Recommended)** | [VHDL-Studio-Setup-1.0.0.exe](https://github.com/preetkolli-glitch/vhdl-studio/releases/download/v1.0.0/VHDL-Studio-Setup-1.0.0.exe) | Installs on your PC with a Desktop & Start Menu shortcut |
| **Portable (No Install)** | [VHDL-Studio-1.0.0-Portable.exe](https://github.com/preetkolli-glitch/vhdl-studio/releases/download/v1.0.0/VHDL-Studio-1.0.0-Portable.exe) | Runs directly from any folder or USB drive |

You can also browse all downloads on the [v1.0.0 Releases page](https://github.com/preetkolli-glitch/vhdl-studio/releases/tag/v1.0.0).

### 3-Step Setup

1. Click one of the download links above.
2. Double-click the downloaded `.exe` file.
   - **Installer:** Follow the prompts to pick a folder and create a shortcut, then open **VHDL Studio** from your Desktop or Start Menu.
   - **Portable:** It launches right away — nothing gets installed.
3. Pick an example circuit from the left panel and click **Compile** (or press `F5`).

> **Windows SmartScreen Note:** Because this app is unsigned, Windows may show *"Windows protected your PC"* on the first launch. Click **More info**, then click **Run anyway**.

---

## What You Can Do

- **Write VHDL easily** with color-coded syntax (light purple libraries, bright blue keywords), search (`Ctrl+F`), and **click-only autocomplete** (press `Enter` to start a new line; click a suggestion with your mouse to insert it).
- **Run multiple circuits at once** with independent tabs and a **`+` button** above the editor — each tab keeps its own code, undo history, simulation, waveform, and truth table.
- **Compile & learn** with clear error messages, hints, and one-click Quick Fixes in the console underneath the editor.
- **See live logic gates** (`AND`, `OR`, `NAND`, `NOR`, `XOR`, `XNOR`, `NOT`) connected with clean wires and animated high-signal flow, or switch to **RTL Blocks** (`MUX`, `ALU`, `CMP`, `D-FF`).
- **Watch Schematic + Waveform / Truth Table side by side** — Waveform and Truth Table open cleanly below the schematic with a draggable divider instead of covering the gates.
- **Play with the circuit** by flipping input switches, watching output LEDs light up, pulsing clocks, viewing timing **Waveforms** (`BIN`/`HEX`/`DEC`, zoom, `.vcd` export), and generating **Truth Tables** (`.csv` export).
- **Start fast with 12 built-in examples**: Logic Gates, AND Gate, Half Adder, Full Adder, 2:1 & 4:1 Multiplexers, 2-to-4 Decoder, 4-bit Ripple Carry Adder, 4-bit `numeric_std` Adder, D Flip-Flop, 4-bit Up-Counter, and a Half Adder Testbench.
- **Works offline** — no internet connection required after downloading.

## Quick Controls

| Action | How |
| --- | --- |
| Compile code | Click **Compile** or press `Ctrl+Enter` / `F5` |
| Open a new independent tab | Click **`+`** above the code editor |
| Show / hide examples panel | Click the examples button or press `Ctrl+B` |
| Show Waveform / Truth Table | Click **Waveform** or **Truth Table** (splits below the schematic) |
| Move the circuit diagram | **Double-tap** inside the diagram area, then drag |
| Zoom in / out | Scroll mouse wheel over the diagram |
| Find text in code | `Ctrl+F` |
| Accept a code suggestion | **Click** it with your mouse (`Enter` always adds a new line) |

## What Shows as Gates vs. Blocks

- **Logic gate symbols:** Boolean expressions, 2:1 muxes, 2-bit 4:1 muxes, and 1-hot 2-to-4 decoders.
- **RTL blocks:** Arithmetic/comparisons (`ALU`, `CMP`), clocked processes (`D-FF`), wider muxes, general `case` blocks, and instantiated components.

## Built-In Libraries

Supports `std.standard`, `std.textio`, `ieee.std_logic_1164`, `ieee.numeric_std`, `ieee.std_logic_unsigned`, `ieee.std_logic_signed`, `ieee.std_logic_arith`, and `ieee.math_real`.

---

<details>
<summary><strong>For Developers: Run from Source or Build the .exe Yourself</strong></summary>

### Run Locally

```bash
npm install
npm run dev        # Start dev server with hot reload
npm run build      # Type-check and build dist/
npm start          # Serve the offline web app at http://127.0.0.1:4173
npm test           # Run Vitest suite (37 tests across 6 files)
```

### Build Windows Desktop App

```bash
npm run desktop    # Build and launch Electron in place
npm run pack:win   # Build unpacked app into release/win-unpacked/
npm run pack:exe   # Build Setup installer and Portable .exe into release/
```

### Project Structure

```text
vhdl-studio/
├── electron/          # Electron main process and preload IPC bridge
├── public/            # Offline service worker and web app manifest
├── scripts/           # NOT-gate app icon generator
├── src/
│   ├── compiler/      # Lexer, AST, parser, IEEE libs, elaborator, evaluator, simulator, schematic, router
│   ├── components/    # CodeEditor, SchematicView, WaveformView, TruthTableView, HardwareLabBar, GuidancePanel
│   ├── editor/        # CodeMirror VHDL language definition, completions, linter
│   └── examples/      # 12 pre-built VHDL examples & snippets
└── tests/             # Vitest test suite (37 tests across 6 files)
```

</details>
