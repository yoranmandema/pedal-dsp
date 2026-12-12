// Visual identity per block category. One hue per category, used for the card
// accent, the rack chips, the icons and the editor header, so a signal chain
// reads as colour-coded at a glance.

import type { JSX } from "preact";
import type { Category } from "./protocol";

/** Hue (0-360) for each category — derived from the §3.1 oklch values so
  * `catStyle()` can keep returning { \"--cat-h\": <number> }. */
export const HUES: Record<Category, number> = {
  Modelling: 295, // oklch(65% .17 295)
  Distortion: 40, // oklch(68% .16 40)
  Tone: 90, // oklch(80% .14 90)
  Dynamics: 150, // oklch(72% .14 150)
  Time: 245, // oklch(70% .11 245)
  Modulation: 340, // oklch(68% .17 340)
  Pitch: 195, // oklch(75% .11 195)
  Utility: 265, // oklch(65% .12 265)
  "I/O": 265, // oklch(70% .1 265)
  "Split/Merge": 96, // oklch(70% .1 96)
  Control: 24, // oklch(70% .1 24)
};

export function hue(category: Category): number {
  return HUES[category] ?? 220;
}

/** Set `--cat-h` on an element so its descendants can derive the palette. */
export function catStyle(category: Category): JSX.CSSProperties {
  return { "--cat-h": String(hue(category)) } as unknown as JSX.CSSProperties;
}
