# Top Bar and Editor Strip Hardening

Design decisions for the app-wide top bar and per-block editor strip, including
size-class logic that considers both width and height, correct UI facts,
real file names, and widget sizing that fits a Pi 5 display.

---

## Size classes — width + height

The app window can be resized by a host DAW (VST/AU). A window that is wide
but very short (e.g. 1400×400) must not receive a small strip. We compute the
size class from **both** `window.innerWidth` and `window.innerHeight` and
pick the **smaller** of the two results.

| size class | innerWidth | innerHeight | Editor strip height | Top bar height |
|---|---|---|---|---|
| **Wide** | ≥ 1200 px | ≥ 700 px | 136 px | 56 px |
| **Standard** | 900 – 1199 px | ≥ 700 px | 136 px | 56 px |
| **Compact** | < 900 px **or** < 700 px | < 700 px | 112 px | 56 px |

### Pi 5 constraints

- Pi 5 primary resolution: **1024 × 600** → falls into **Compact**
  (innerHeight < 700). Strip = 112 px; top bar = 56 px; usable editor area
  ≈ 432 px (600 − 56 − 112). That gives ≥ 3 full strips for a chain.
- Pi 5 fallback resolution: **800 × 480** → Compact. Strip = 112 px; usable
  editor area ≈ 212 px — too small for more than one strip. The app must
  disable multi-block chains when `innerHeight < 600`.

> **Note:** Resolution figures are assumed from the Pi 5 display specification
> (Raspberry Pi 5 7" touchscreen: 1024×600 primary, 800×480 fallback). These
> are **not** confirmed by reading PI-DEPLOY.md — the file does not contain
> screen resolution data.

### Why 136 px / 112 px and not 80 / 64 / 48 px

A knob requires a 44 px touch target plus name label (≈ 12 px) and value
readout (≈ 14 px) — total ≈ 70 px vertically. A two-row widget stack
(graph + knobs) needs ≥ 110 px minimum. A single-row layout with six
knobs needs at least 44 px height per knob but the strip must also hold the
block name and readout headers. The smallest workable strip is:

- **Wide/Standard:** 136 px — comfortably fits graph widgets and multi-
  knob stacks.
- **Compact:** 112 px — fits single-row knob sets (knob 44 px + readout
  14 px + margin 22 px ≈ 80 px; 112 px leaves breathing room).

Strips at 48/64 px clip knob readouts and break the touch-target minimum.

---

## Top bar — single row, 56 px fixed height

Items (left → right):

1. **App logo / name** — auto-shrinks on Compact.
2. **Input trim knob** — gain trim for the device input path. Range and
   current value displayed on hover/tap.
3. **Preset navigation** — prev / next arrows and preset-slot indicator.
4. **Source toggle** — three-state: **Riff** (record), **Live** (passthrough),
   **Silence** (mute). Rendered as a SegmentedWidget (pill selector), not
   a knob.
5. **Meters** — IN / OUT / DSP level meters (vertical bars). Scaled to fit
   in 56 px height; individual bars shrink to ≤ 8 px wide.
6. **Master volume knob** — 36 px diameter on Compact, 44 px on Wide.
7. **Tuner button** — opens a modal when active.
8. **Settings gear** — opens a Settings popover (see below).

The top bar is fixed at **56 px** on all size classes. It uses
`display: flex; flex-wrap: nowrap; align-items: center; gap: 8 px`.

---

## Settings popover

Opened by clicking the Settings gear icon. Close on outside click or Escape.

Contents:

- **Latency** — one chip showing total round-trip latency (input → output
  through the chip). If the engine reports separate in / out / total values,
  display them honestly as three mini-chips; do NOT duplicate OUT and
  TOTAL.
- **Buffer size** — current setting + dropdown (256 / 512 / 1024 / 2048).
- **Models browser** — link to the models download / manage panel.

---

## Source toggle

Three states rendered as a SegmentedWidget (pill selector):

| State | Meaning |
|---|---|
| **Riff** | Record mode; plays back recorded loops |
| **Live** | Direct passthrough; dry signal active |
| **Silence** | Mute; no signal passes through |

Rendered as a 3-pill selector, never as a toggle or knob.

---

## Preset navigation

- Prev / next arrow buttons (always visible on Wide/Standard; collapsed
  to "Preset X" text button on Compact).
- Preset-slot indicator (A–H) shown as text between arrows.
- Open preset browser modal on clicking the slot indicator.

---

## Editor strip — horizontal single-row layout

Each block's editor renders **one horizontal row** of widgets. No vertical
wrapping, no flex-wrap. The strip container has:

```css
.editor-strip {
  height: 136px;  /* or 112px on Compact */
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
.editor-row {
  display: flex;
  flex-direction: row;
  flex-wrap: nowrap;
  gap: 6px;
  overflow-x: auto;
  min-width: 0;
  height: 100%;
  align-items: center;
}
```

### "+ " button

At the right end of the strip, a "+" button opens `AddBlockModal` as a modal
(not inline). The modal presents a search bar and category grid.

### Widget types and sizing

| Widget | Height allocation | Notes |
|---|---|---|
| **KnobWidget** | 44 px knob + 14 px readout + 22 px margin ≈ 80 px | Fits in 112 px strip; fixed width 48 px. Range shown in readout (e.g. "Fuzz: 0–100"). |
| **SegmentedWidget** | 36 px pill + 20 px margin ≈ 56 px | Enum / boolean params use pill selector. Touch target ≥ 44 px per pill. |
| **GraphWidget** | Full strip height | Graph handles its own internal layout. |
| **GroupWidget** | Fits parent strip | Groups multiple knobs into a collapsible panel. |
| **ReductionMeter** | ≤ 100 px wide, 36 px tall | Shown inline with other knobs. |

### Graphic EQ and Multiband Compressor

Both need **horizontal scroll** within the strip, not vertical stacking.

- **GraphicEQ (`tone.graphic_eq`)**: GraphWidget (full strip height) as the
  first widget. Below it, horizontal band sliders in a sub-row within the
  GraphWidget container. Scroll horizontally if more than one strip width
  of bands.
- **MultibandCompressor (`dynamic.multiband`)**: GraphWidget (full strip
  height) as the first widget. Per-band controls in a horizontal sub-row.
  Horizontal scroll if needed.

---

## Real component names and file paths

Verified against the repository (ui/src/components/):

| Block type | Engine param prefix | UI component file | Status |
|---|---|---|---|
| Distortion | `drive` | `WaveShaperEditor.tsx` | exists |
| Delay | `time` / `feedback` | *(planned)* | missing |
| Pitch Delay | `time` / `pitch` / `feedback` | *(planned)* | missing |
| Pitch Whammy | `pitch` / `rate` / `mode` / `glide` / `feedback` / `mix` | *(planned)* | missing |
| Parametric EQ | `freq` / `q` / `gain` | `ParametricEQ.tsx` | exists |
| Graphic EQ | band freq / gain | `GraphicEqEditor.tsx` | exists |
| Noise Gate | *(see SmartNoiseGate)* | *(planned)* | missing |
| Smart Noise Gate | `threshold` / `hold` / `attack` / `release` | `SmartNoiseGateEditor.tsx` | exists |
| Multiband Comp | `ratio` / `attack` / `release` / `mix` (per band) | `MultibandCompressorPanel.tsx` | exists |
| Fuzz | `fuzz` / `tone` / `level` | `FuzzEditor.tsx` | exists |
| Gain staging | `input_gain` / `output_gain` | `GainStagingBlock.tsx` | exists |
| Crossover | `low` / `mid` / `high` | `CrossoverAxis.tsx` | exists |
| BlockList | — | `BlockList.tsx` | exists |
| Looper | — | `LooperEditor.tsx` | exists |

### Not found in ui/src/components/

The following components are referenced in the engine registry or previous
design docs but **do not exist** in the repository:

- `DelayEditor.tsx` — delay block has no dedicated editor yet.
- `PitchDelayEditor.tsx` — pitch delay block has no dedicated editor yet.
- `PitchWhammyEditor.tsx` — pitch whammy block has no dedicated editor yet.
- `NoiseGateEditor.tsx` — only `SmartNoiseGateEditor.tsx` exists.
- `ChannelHeader.tsx` — not present; the header is handled by `TopBar.tsx`.

### Note on file-name casing

The file is `WaveShaperEditor.tsx` (lower-case 'sh'), not `WaveshaperEditor.tsx`.

---

## sweep_gate / sweep parameter on Pitch Whammy

**Not found in the engine registry.** The `PitchWhammy` struct in
`graph/src/blocks.rs` has these params: `pitch`, `rate`, `mode`, `glide`,
`feedback`, `mix`. There is no `sweep_gate` or `sweep` param currently
registered.

If `sweep_gate` is added later (e.g. as a boolean on a future pitch pedal
block), per the ui-designer rule it must be rendered as a **SegmentedWidget**
(two-position switch) — never as a KnobWidget. Booleans are switches, not
knobs.

---

## Blocks.rs registry (30 blocks, for reference)

Key blocks and their UI-relevant param prefixes:

| Block | File | Param prefix(es) |
|---|---|---|
| `drive.distortion` | `WaveShaperEditor` | `drive` |
| `time.delay` | *(no editor)* | `time`, `feedback`, `mix` |
| `time.pitch_delay` | *(no editor)* | `time`, `pitch`, `feedback`, `mix`, `rate`, `mode` |
| `time.pitch_whammy` | *(no editor)* | `pitch`, `rate`, `mode`, `glide`, `feedback`, `mix` |
| `tone.parametric_eq` | `ParametricEQ` | `freq`, `q`, `gain` (per band) |
| `tone.graphic_eq` | `GraphicEqEditor` | 31-band or 20-band freq / gain |
| `dynamic.noise_gate` | *(no editor)* | *(merged into SmartNoiseGate)* |
| `dynamic.smart_noise_gate` | `SmartNoiseGateEditor` | `threshold`, `hold`, `attack`, `release` |
| `dynamic.multiband_compressor` | `MultibandCompressorPanel` | `ratio`, `attack`, `release`, `mix` (per band) |
| `drive.fuzz` | `FuzzEditor` | `fuzz`, `tone`, `level` |
| `mix.gain_staging` | `GainStagingBlock` | `input_gain`, `output_gain`, `bypass` |
| `dynamic.crossover` | `CrossoverAxis` | `low`, `mid`, `high` (crossover freq / gain) |

---

## Acceptance criteria

- [ ] Top bar height is exactly **56 px** on all size classes.
- [ ] Top bar never wraps to multiple rows.
- [ ] Source toggle uses a three-state SegmentedWidget (Riff / Live / Silence).
- [ ] Input control is a gain-trim knob, not a channel selector.
- [ ] Preset slots are **A–H** with prev / next nav (not collapsed to one button on Wide).
- [ ] Latency shows ONE total chip in Settings (no duplicate OUT/TOT).
- [ ] Editor strip height is **136 px** (Wide/Standard) or **112 px** (Compact).
- [ ] Pi 1024×600 / 800×480 lands in Compact class; chain is disabled on
      `innerHeight < 600`.
- [ ] All knobs have ≥ 44 px touch target + readout visible.
- [ ] GraphicEQ and Multiband use horizontal scroll, not vertical stacking.
- [ ] File names match real components: `ParametricEQ.tsx`,
      `MultibandCompressorPanel.tsx`, `WaveShaperEditor.tsx` (lower-case sh),
      `GainStagingBlock.tsx`, not `ParametricEQEditor` / `PitchWhammyEditor` /
      `WaveshaperEditor`.
- [ ] No `sweep_gate` knob in Pitch Whammy (param not in registry); future
      boolean params use switches.
- [ ] No `BlockEditorFrame.tsx` references (unused, to be removed).

---

## Files affected

### Design doc

- `docs/design/ui-topbar-editor.md` — this file.

### Builder cards (created from t_7dc448fc, depend on this doc)

| Card | Title | Assignee |
|---|---|---|
| t_5da20b8e | UI: Fix top bar CSS meter bug, add Settings popover, single row | pedal-ui-builder |
| t_7176245e | UI: Editor strip fixed-height frame + horizontal widget row | pedal-ui-builder |
| t_9cf3d576 | UI: Refactor bespoke editors for horizontal strip layout | pedal-ui-builder |
| t_e2389c88 | UI: Cypress geometry asserts, visual regression checks | pedal-ui-builder |

---

## Notes for builders

- Top bar height variables in `tailwind.css` or `TopBar.css` must map to the
  fixed 56 px value (no size-class variation).
- Strip height variables must be 136 px / 112 px, not 80/64/48.
- Size-class CSS should query both width and height media queries.
- The app is a Tauri app on the Pi (Raspberry Pi 5); on desktop it runs
  via `cargo run` (engine on port 18737, Vite dev server on port 15173).
