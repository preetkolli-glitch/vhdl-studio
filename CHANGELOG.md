# Changelog

All notable changes to **VHDL Studio** are documented in this file.

## [1.0.0] - 2026-12-19

### Added
- Custom VHDL-93/2008 lexer, recursive-descent parser, elaborator, evaluator, and event-driven simulator.
- IEEE and standard library support (`std.standard`, `std.textio`, `ieee.std_logic_1164`, `ieee.numeric_std`, `ieee.std_logic_unsigned`, `ieee.std_logic_signed`, `ieee.std_logic_arith`, `ieee.math_real`).
- Interactive SVG gate schematic view with orthogonal A* wire routing, fan-out tap highlights, animated active-high signal-flow pulses, double-tap free-move panning, and instant Gate Symbols / RTL Blocks switching.
- Hardware I/O bar with switches, LEDs, clock pulse/auto-clock per port, virtualized timing waveform viewer with pinned label rail, and truth table generator (up to 8 input bits / 256 rows).
- CodeMirror 6 editor with syntax highlighting, search (`Ctrl+F`), beginner diagnostics with Quick Fixes, and click-only autocomplete (`Enter` inserts a newline; mouse click accepts).
- 12 pre-built VHDL example circuits and a self-checking testbench.
- Offline-first web build (`server.mjs` + service worker) and Windows Electron desktop app packaging (`npm run pack:win`) with NOT-gate icon.
- Comprehensive Vitest suite (33 tests across 5 files covering compiler, simulator, edge cases, crash regressions, and audit fixes).

### Fixed
- Resolved parser infinite-loop renderer crashes when inserting autocomplete snippets in partial code.
- Hardened simulation semantics: `BigInt` vector/time math, signed bit-string sign extension, signed `resize` MSB preservation, modulo wrapping on unsigned subtraction, `inout` port-map bridge resolution, delta cancellation of future events, inertial pulse rejection, `exit`/`next`/`return` in wait-based loops, and proper `to`/`downto` bounds preservation.
- Hardened schematic extraction and router: strictly orthogonal routes with no diagonal stubs, dynamic per-layer spacing, 3-input `XNOR` handling, choice-matched 4:1 MUX expansion, and clocked `case` preserved as `D-FF`.
- Hardened Electron lifecycle (single-instance lock, `will-navigate` guard, crash/unresponsive recovery, safe IPC file dialogs) and offline asset serving.
