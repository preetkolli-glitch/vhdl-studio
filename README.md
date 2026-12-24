# VHDL Studio

A precision, offline-ready VHDL compiler, IEEE simulator, and live logic-gate instrument — designed like a modern hardware lab scope, not a cluttered IDE. Available for **Windows** and **Android**.

---

## Download & Install (Windows & Android)

No coding tools or setup commands needed — just download the file for your device and open it.

| Platform | Option | Download | For use |
| --- | --- | --- | --- |
| **Windows** | **Installer (Recommended)** | [VHDL-Studio-Setup-2.0.0.exe](https://github.com/preetkolli-glitch/vhdl-studio/releases/download/v2.0.0/VHDL-Studio-Setup-2.0.0.exe) | Installs on your PC with a Desktop & Start Menu shortcut |
| **Windows** | **Portable (No Install)** | [VHDL-Studio-2.0.0-Portable.exe](https://github.com/preetkolli-glitch/vhdl-studio/releases/download/v2.0.0/VHDL-Studio-2.0.0-Portable.exe) | Runs directly from any folder or USB drive |
| **Android** | **Mobile App (APK)** | [VHDL-Studio-2.0.0.apk](https://github.com/preetkolli-glitch/vhdl-studio/releases/download/v2.0.0/VHDL-Studio-2.0.0.apk) | Lightweight offline phone app (~294 KB, Android 7.0+) |

You can also browse all downloads on the [v2.0.0 Releases page](https://github.com/preetkolli-glitch/vhdl-studio/releases/tag/v2.0.0).

### 3-Step Setup

1. Click one of the download links above.
2. Open the downloaded file.
   - **Windows Installer:** Follow the prompts to pick a folder and create a shortcut, then open **VHDL Studio** from your Desktop or Start Menu.
   - **Windows Portable:** Launches right away — nothing gets installed.
   - **Android APK:** Tap the downloaded `.apk` to install (if prompted, allow *Install unknown apps* for your browser/files app), then open **VHDL Studio** from your home screen.
3. Pick an example circuit from the menu and tap **Compile** (or press `F5` on PC).

> **Install Note:** Because the builds are unsigned, Windows may show *"Windows protected your PC"* (**More info** → **Run anyway**), and Android may ask to allow installing from your browser or Play Protect scan.

### Mobile App Highlights (Android)

- **Focused 4-screen mobile EDA layout**: **Projects** (open tabs + searchable 12 examples + IEEE reference) · **Editor** (full-bleed code with top-bar **Compile** button — nothing floating over code) · **Problems** (filterable `All` / `Err` / `Warn` list + share log) · **Schematic** (gates, waveform, truth table).
- **Tight compile & debug loop**: top-right **Compile** button with persistent status chip (`Ready` / `N err`); tapping any error jumps straight to that line with an inline `Prev / Next / Fix` error stepper bar.
- **Built for thumbs**: two-mode keyboard bar (**Symbols** `<=`, `:=`, `=>`, `'0'`, `'1'`, `;`, `()`, `--`, `Tab` and **Snippets** `entity`, `arch`, `process`, `when`, `case`, `clk edge`), compact **Command Palette**, font zoom, word wrap, and keep-screen-on toggle.
- **Schematic reading aids**: drag, 2-finger pinch-to-zoom, double-tap fit, **corner minimap**, **hierarchy breadcrumb**, **signal/gate search & path highlighting**, native **Landscape Lock**, collapsible I/O dock, and **PNG / SVG / VCD / CSV** export via native Android Save/Share.
- **Snappy & offline**: ~294 KB APK built directly with Android SDK Tools, multi-tab independent circuits, haptics, hardware Back support, and the same NOT-gate icon.

---

## What's New in v2.0.0

- **TE/BRN-LAB Precision Instrument Redesign** (Desktop & Android): inspired by Braun / Dieter Rams, Teenage Engineering, Surfer, and KiCad — warm anodized carbon chassis, deep OLED scope glass, darker matte graphite `Compile` keycap, Phosphor Green energized traces, physical **DIP rocker toggle switches**, **jewel LEDs**, optical **crosshair `+` graticule**, **Beautify** (`Shift+Alt+F`), retracted-by-default Module Rack & categories, on-device Saved VHDL Files (Mobile), 3-tab mobile deck (`Rack` · `Code` · `Schematic`) with top-bar error badge beside `Compile`, and DIN-inspired `Bahnschrift` + `Cascadia Mono` typography.
- **1-Tap Dual Theme**: switch instantly between **Carbon OLED** (dark scope) and **Braun Paper** (warm daylight drafting table).
- **Upgraded Machined NOT-Gate Icon**: anodized dark tile with corner registration ticks and a matte steel gray output terminal dot.
- **Refined Desktop & Mobile Details**: sequential `01–12` Module Rack, auto-fitting Schematic when opening Scope/Table, ASCII-crisp VHDL operators (`<=`, `=>`), bright OLED minimap radar, wrapped mobile comments, and `CH · SAMP` scope telemetry.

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

### Build Windows Desktop App & Android APK

```bash
npm run desktop    # Build and launch Electron in place
npm run pack:win   # Build unpacked app into release/win-unpacked/
npm run pack:exe   # Build Setup installer and Portable .exe into release/
npm run pack:apk   # Build signed Android APK into release/ (requires JDK + Android SDK)
```

### Project Structure

```text
vhdl-studio/
├── android/           # Lightweight native Android SDK WebView wrapper & adaptive NOT-gate icon
├── electron/          # Electron main process and preload IPC bridge
├── public/            # Offline service worker and web app manifest
├── scripts/           # NOT-gate icon generator & pure Android SDK APK builder
├── src/
│   ├── compiler/      # Lexer, AST, parser, IEEE libs, elaborator, evaluator, simulator, schematic, router
│   ├── components/    # CodeEditor, SchematicView, WaveformView, TruthTableView, HardwareLabBar, GuidancePanel
│   ├── editor/        # CodeMirror VHDL language definition, completions, linter
│   └── examples/      # 12 pre-built VHDL examples & snippets
└── tests/             # Vitest test suite (37 tests across 6 files)
```

</details>
