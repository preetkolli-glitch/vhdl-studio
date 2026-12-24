# Changelog

All notable changes to **VHDL Studio** are documented in this file.

## [2.0.0] - 2026-12-24

### Changed
- **Major UI Redesign — TE/BRN-LAB Precision Logic Instrument (Desktop & Android):**
  - Replaced default VS Code dark / blue accents with an original industrial-instrument design language inspired by **Braun / Dieter Rams**, **Teenage Engineering**, **Surfer Waveform Viewer**, and **KiCad**.
  - Added 1-tap dual theme switcher: **Carbon OLED** (default dark anodized chassis + OLED scope glass) and **Braun Drafting Paper** (warm daylight vellum drafting table), with syntax highlighting strictly preserving **light purple libraries** and **bright blue core keywords**.
  - Upgraded typography to 100% offline **Bahnschrift** (DIN-inspired) + **Cascadia Code/Mono** with `tabular-nums` and disabled ligatures so VHDL operators (`<=`, `=>`) always render as crisp ASCII.
  - Replaced flat switch boxes and status pills with **physical DIP rocker toggle switches**, **recessed matte LEDs**, a **darker matte graphite `Compile` keycap** (distinct from secondary actions), **machined grip splitters**, **indexed Module Rack (`01–12`)**, **optical crosshair `+` schematic graticule**, and **Surfer-style timing scope**.
  - Added comment/string-safe **VHDL Beautifier** (`Beautify` button + `Shift+Alt+F` on Desktop, macro-deck icon + Command Palette on Mobile) with undo-safe dispatch and unit tests (`40` tests across `7` files).
  - Removed bright green `LIVE`/`READY` badge boxes and neon LED glow halos in favor of calm muted readouts.
  - Defaulted the Desktop **Module Rack** and all example category groups (`Gates`, `Combinational`, `Arithmetic`, `Sequential`, `Testbench` on both Desktop and Mobile) to **retracted** on launch.
  - Streamlined Mobile navigation to a **3-tab bottom deck** (`Rack` · `Code` · `Schematic`, removing `Diag` and renaming `Scope` → `Schematic`), moved clickable error/warning counts beside `Compile` in the top bar, and added persistent on-device **Saved VHDL Files** (`Save Current`, `Import .vhd`, `Export .vhd`, 1-tap `Load`, delete).
  - Renamed Desktop top toggle `Scope` → `Waveform` and right-pane header `Logic Scope & Live Sim` → `Schematic`.
  - Upgraded NOT-gate app icon (`build/icon.ico`, `build/icon.png`, Android adaptive + mipmap PNGs) with anodized carbon tile, corner registration ticks, and matte steel gray output terminal dot.
  - Added `DESIGN.md` documenting strict anti-AI-slop design rules and color/type tokens.

### Fixed
- Sequential Module Rack numbering (`01–12`), removed overflowing style label from the tab bar so active tab close buttons never clip, guarded narrow-to-wide `middleWidth` resize clamping, auto-recentered Schematic when toggling Scope/Table, corrected Waveform `CH · SAMP` telemetry readout, brightened dark-theme minimap nodes, enabled mobile default word-wrap + scroll fade cue on the macro deck, and wrapped Quick Snippet card descriptions in Manual.

## [1.0.0] - 2026-12-20

### Added
- Custom VHDL-93/2008 lexer, recursive-descent parser, elaborator, evaluator, and event-driven simulator.
- IEEE and standard library support (`std.standard`, `std.textio`, `ieee.std_logic_1164`, `ieee.numeric_std`, `ieee.std_logic_unsigned`, `ieee.std_logic_signed`, `ieee.std_logic_arith`, `ieee.math_real`).
- **Multi-tab independent workspaces** (`+` button above the code editor) preserving per-tab code, undo history, cursor, scroll position, live simulation state, waveform, truth table, and `localStorage` persistence.
- **Vertically split right pane** so **Waveform** and **Truth Table** stay visible directly below the live **Schematic** with a draggable divider (while **Guide** slides out cleanly).
- Interactive SVG gate schematic view with orthogonal A* wire routing, fan-out tap highlights, animated active-high signal-flow pulses, double-tap free-move panning, and Gate Symbols / RTL Blocks toggle.
- Enhanced **Waveform viewer**: vertical scroll sync on the pinned label rail, truncation warning banner (`2,500` samples), continuous bus spans, `BIN`/`HEX`/`DEC` radix switcher, time-axis zoom, internal signal toggle, and **VCD export**.
- Enhanced **Truth Table viewer**: memoized row checks, multi-bit `Z` coloring, keyboard row activation (`Enter`/`Space`), and **CSV export**.
- Hardware I/O bar with switches, LEDs, clock pulse/auto-clock, `inout` drive/release (`Z`), and compact hex/binary input for wide (>8-bit) vectors.
- CodeMirror 6 editor with syntax highlighting, search (`Ctrl+F`), beginner diagnostics with Quick Fixes, and click-only autocomplete (`Enter` inserts a newline; mouse click accepts).
- Web-mode keyboard shortcuts (`F5` / `Ctrl+Enter`, `Ctrl+O`, `Ctrl+S`, `Ctrl+B`), pointer/touch-friendly accessible splitters (`double-click` to reset), and share-link safety (loads into a new tab).
- 12 pre-built VHDL example circuits and a self-checking testbench.
- Offline-first web build (`server.mjs --open` + service worker update prompt + CSP headers) and Windows Electron desktop app packaging (`pack:win` and `pack:exe`) with NOT-gate icon.
- **Lightweight Android APK** (`pack:apk`, ~294 KB, Android 7.0+ / API 24–34) built directly with Android SDK Tools (`aapt2`, `javac`, `d8`, `zipalign`, `apksigner`): precision flat dark mobile EDA layout (**Projects · Editor · Problems · Schematic**) with **top-bar Compile button** (no floating FAB), persistent status chip, inline `Prev / Next / Fix` error stepper, two-mode Symbols/Snippets thumb bar, Command Palette, schematic **minimap**, **hierarchy breadcrumb**, **signal search & path highlight**, native **Landscape Lock**, **PNG/SVG** export, native Android Open/Save/Share, haptics, keep-screen-on toggle, hardware back navigation, and matching NOT-gate adaptive icon.
- Comprehensive Vitest suite (37 tests across 6 files, including all-preset compile/simulate/orthogonal-routing regression tests) and GitHub Actions CI.

### Fixed
- Resolved parser infinite-loop renderer crashes when inserting autocomplete snippets in partial code.
- Hardened simulation semantics: `BigInt` vector/time math, signed bit-string sign extension, signed `resize` MSB preservation, modulo wrapping on unsigned subtraction, `inout` port-map bridge resolution, delta cancellation of future events, inertial pulse rejection, `exit`/`next`/`return` in wait-based loops, and proper `to`/`downto` bounds preservation.
- Hardened schematic extraction and router: strictly orthogonal routes with no diagonal stubs, dynamic per-layer spacing, 3-input `XNOR` handling, choice-matched 4:1 MUX expansion, and clocked `case` preserved as `D-FF`.
- Fixed waveform pinned-rail vertical scroll desync, DOM scroll reset on tab/design change, silent simulator init failures, silent waveform truncation, redundant double `extractSchematic()` call during compile, unnecessary debounce reset when toggling `gateLevel`, delayed compile on New/Open `.vhd`, truth-table multi-bit `Z` styling, launcher browser race condition, and outdated AND-gate favicon / `#0b111b` theme color.
- Hardened Electron lifecycle (`sandbox: true`, validated `saveVhd` result objects, confirmation dialog before unresponsive reload, production `file://` CSP headers).
