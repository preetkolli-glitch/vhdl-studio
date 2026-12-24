# VHDL Studio Design System — TE/BRN-LAB (`v2.0.0`)

A precision digital logic & FPGA lab instrument inspired by **Dieter Rams / Braun**, **Teenage Engineering**, **Surfer Waveform Viewer**, **Logisim-Evolution**, and **KiCad**.

## Anti-Patterns Strictly Forbidden
- Default VS Code blue (`#007acc`), "vibe-code purple" neon accents, or ambient blurred glow blobs.
- Thick left/top colored stripe borders on list rows (`border-left: 2px solid ...` / inset stripe hacks).
- Box-inside-box borders around every row or stat card — prefer single-axis hairline rulings (`1px solid var(--seam)`).
- Oversized rounded pill soup, emojis as UI icons, sparkle glyphs, bright green `READY`/`LIVE` status boxes, or floating FABs blocking code.
- Low-contrast unreadable grey text on dark backgrounds.

## Material Zones & Dual Themes
1. **Carbon OLED (default):** Warm matte anodized carbon chassis (`#141311`, `#1a1916`, `#22201c`), crisp bone silkscreen text (`#f0ede6`), high-legibility stone secondary legends (`#968f82`), deep OLED oscilloscope glass (`#0b0c0a`), warm carbon code stage (`#11110f`).
2. **Braun Drafting Paper (`data-theme="paper"`):** Warm off-white chassis (`#dedad1`, `#e7e3da`), architectural vellum drafting glass (`#f8f6f0`), charcoal ink (`#1a1815`).

## Accent & Semantic Discipline
- **Single Compile trigger accent:** Darker matte graphite (`#45433f` on OLED / `#4a4741` on Paper, with neutral steel `#8f8a82` hairlines for caret, focus outline, and active tab line) — reserved for the `Compile` action; secondary buttons never reuse the Compile style.
- **Logic levels (strictly semantic):**
  - `'1'` / `'H'`: Phosphor Green (`#3dff80` on OLED / `#0e8f48` on Paper)
  - `'0'` / `'L'`: Grounded Slate (`#5d636a`)
  - `'X'` / `'W'`: Vermilion Fault (`#ff3b30`)
  - `'U'`: Amber Uninitialized (`#ffb020`)
  - `'Z'`: High-Z Orchid (`#c084fc`)
- **Syntax highlighting invariant:** Light purple for libraries (`#cbb2f6`), bright blue for core keywords (`#5cbcff`) — high-contrast variants on Paper theme.

## Typography (100% Offline)
- UI & silkscreen legends: `'Bahnschrift', 'DIN Alternate', 'Segoe UI', system-ui, sans-serif`
- Code, timings, pin labels, telemetry: `'Cascadia Code', 'Cascadia Mono', 'Consolas', monospace` with `font-variant-numeric: tabular-nums`.

## Geometry & Tactility
- Machined radii: `2px–4px` (except circular physical LEDs and rocker pins).
- Subtle `inset 0 1px 0` top bevels on physical keycaps and `translateY(1px)` active detents.
- Hardware **DIP Rocker Toggle Switches** and **Jewel LEDs** for interactive I/O.
- Optical **crosshair graticule** (`+`) on Schematic and Surfer-style division ticks on Waveform.
