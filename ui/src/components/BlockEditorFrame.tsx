import type { JSX } from "preact";
import { blockTheme } from "../themes";
import type { Category } from "../protocol";

/* ───────────────────────────────────────────────────────────
 * SpeakerGrille — horizontal-line pattern for amp faceplates.
 * ─────────────────────────────────────────────────────────── */
function SpeakerGrille({ accent }: { accent: string }) {
  return (
    <svg
      class="grille"
      viewBox="0 0 100 268"
      preserveAspectRatio="none"
      style={{ width: "100%", height: "100%" }}
    >
      <defs>
        <pattern id="grille-h" width="100" height="16" patternUnits="userSpaceOnUse">
          <line x1="0" y1="8" x2="100" y2="8" stroke={accent} strokeOpacity="0.18" strokeWidth="0.6" />
        </pattern>
      </defs>
      <rect width="100" height="268" fill="url(#grille-h)" />
    </svg>
  );
}

/* ───────────────────────────────────────────────────────────
 * KnobAnchor — position hint rendered in the artwork overlay.
 * ─────────────────────────────────────────────────────────── */
function KnobAnchor({ x, y, accent }: { x: number; y: number; accent: string }) {
  return (
    <circle cx={x} cy={y} r="1.2" fill="none" stroke={accent} strokeOpacity="0.15" strokeWidth="0.5" />
  );
}

/* ───────────────────────────────────────────────────────────
 * Types
 * ─────────────────────────────────────────────────────────── */
export interface FrameArtwork {
  /** Render speaker-grille lines behind the controls. */
  grille?: boolean;
  /** Accent colour for grille / anchors (CSS colour string). */
  accent?: string;
  /** Knob-anchor positions in the artwork overlay (100-wide × 268-high viewBox). */
  knobs?: Array<{ x: number; y: number }>;
}

export interface BlockEditorFrameProps {
  /** Block type from the engine registry (e.g. `"amp.basic"`). */
  type: string;
  /** Block category — drives the CSS hue and theme lookup. */
  category: Category;
  /** Override palette accent colour; falls back to the theme's accent. */
  accent?: string;
  /** Optional artwork overlay config. */
  artwork?: FrameArtwork | null;
  /** Children: the identity row (name + bypass) and the controls grid. */
  children: JSX.Element | JSX.Element[];
}

/* ───────────────────────────────────────────────────────────
 * BlockEditorFrame
 *
 * Frames a block's identity + controls behind a linework
 * faceplate overlay.  The overlay is `pointer-events: none`
 * so knobs and bypass remain interactive.
 *
 * Uses `blockTheme(type, category)` from themes.ts to pick a
 * hex palette, which drives the background colour and accent
 * used for grille lines and knob anchors.
 * ─────────────────────────────────────────────────────────── */
export function BlockEditorFrame({
  type,
  category,
  accent: overrideAccent,
  artwork,
  children,
}: BlockEditorFrameProps) {
  const theme = blockTheme(type, category);
  const accentColor = overrideAccent || theme.palette.accent;
  const hasArtwork = artwork && (artwork.grille || artwork.knobs?.length);

  return (
    <div class="block-frame" style={`--cat-h: 0;`}>
      {/* Linework faceplate overlay — always on top, non-interactive */}
      {hasArtwork && (
        <div class="block-artwork-inner">
          {artwork.grille && <SpeakerGrille accent={accentColor} />}
          {artwork.knobs?.map((k, i) => (
            <KnobAnchor key={i} x={k.x} y={k.y} accent={accentColor} />
          ))}
        </div>
      )}

      {/* Content layer — identity + controls */}
      <div class="block-identity">
        <div class="block-name flex items-center gap-2 min-w-0 max-w-full">
          {/* Identity row (name + bypass) rendered by parent */}
        </div>
      </div>

      <div class="block-controls">{children}</div>
    </div>
  );
}
