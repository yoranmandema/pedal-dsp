// Block artwork renderer — decodes SVG data URLs from the theme registry and
// injects them into a DOM container. Falls back to a material-based inline
// placeholder when no artwork is provided.
//
// Pattern:
//   1. Decode the base64 data URL → raw SVG string.
//   2. Parse with DOMParser, grab the `<svg>` element.
//   3. Wire accessibility attributes and CSS variable binding (`--block-line`).
//   4. Replace the container's children with the parsed SVG node.
//
// Placeholder fallback (material-based):
//   metal  — brushed aluminium: rect + horizontal stroke lines
//   wood   — wood panel: rect + vertical grain lines
//   plastic — smooth rounded body: rect + highlight ellipse
//   glass  — translucent glass front: rect + frosted overlay
//   paper  — adhesive label: rect + crosshatch lines
//
// All glyphs share the `currentColor` inheritance chain from the block's
// `--block-line` CSS variable so they stay in theme.

import { useEffect, useRef } from "preact/hooks";
import type { BlockTheme } from "../themes";

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

export interface BlockArtworkProps {
  theme: BlockTheme;
  state: "on" | "off" | "dim";
  className?: string;
}

// ---------------------------------------------------------------------------
// Placeholder builders — inline SVG per material
// ---------------------------------------------------------------------------

function metalPlaceholder(color: string) {
  // Brushed aluminium: subtle horizontal lines across a rectangle.
  const lines = Array.from({ length: 6 }, (_, i) => {
    const y = 3 + i * 3.5;
    return `<line x1="2" y1="${y}" x2="22" y2="${y}" stroke="${color}" stroke-width="0.4" stroke-opacity="0.25"/>`;
  }).join("");
  return `
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" role="presentation"
         aria-hidden="true" focusable="false">
      <rect x="1" y="1" width="22" height="22" rx="2"
            fill="${color}" fill-opacity="0.12" stroke="${color}" stroke-width="1.2"/>
      ${lines}
    </svg>`;
}

function woodPlaceholder(color: string) {
  // Wood panel: vertical grain lines inside a rounded rect.
  const lines = Array.from({ length: 7 }, (_, i) => {
    const x = 2.5 + i * 3;
    return `<line x1="${x}" y1="1" x2="${x}" y2="23" stroke="${color}" stroke-width="0.4" stroke-opacity="0.2"/>`;
  }).join("");
  return `
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" role="presentation"
         aria-hidden="true" focusable="false">
      <rect x="1" y="1" width="22" height="22" rx="2"
            fill="${color}" fill-opacity="0.08" stroke="${color}" stroke-width="1.2"/>
      ${lines}
    </svg>`;
}

function plasticPlaceholder(color: string) {
  // Smooth plastic: a rounded rect with a highlight ellipse near top-left.
  return `
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" role="presentation"
         aria-hidden="true" focusable="false">
      <rect x="1" y="1" width="22" height="22" rx="3"
            fill="${color}" fill-opacity="0.1" stroke="${color}" stroke-width="1.2"/>
      <ellipse cx="7" cy="7" rx="5" ry="3"
               fill="${color}" fill-opacity="0.12" transform="rotate(-20 7 7)"/>
    </svg>`;
}

function glassPlaceholder(color: string) {
  // Frosted glass: a semi-transparent overlay on a rounded rect.
  return `
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" role="presentation"
         aria-hidden="true" focusable="false">
      <rect x="1" y="1" width="22" height="22" rx="2"
            fill="${color}" fill-opacity="0.06" stroke="${color}" stroke-width="1.2"/>
      <rect x="4" y="4" width="16" height="16" rx="1"
            fill="${color}" fill-opacity="0.08"/>
      <line x1="9" y1="9" x2="15" y2="15" stroke="${color}" stroke-width="0.5" stroke-opacity="0.3"/>
    </svg>`;
}

function paperPlaceholder(color: string) {
  // Adhesive label: crosshatch lines inside a rounded rect.
  const vLines = Array.from({ length: 5 }, (_, i) => {
    const x = 3 + i * 4.5;
    return `<line x1="${x}" y1="1" x2="${x}" y2="23" stroke="${color}" stroke-width="0.35" stroke-opacity="0.18"/>`;
  }).join("");
  const hLines = Array.from({ length: 5 }, (_, i) => {
    const y = 3 + i * 4.5;
    return `<line x1="1" y1="${y}" x2="23" y2="${y}" stroke="${color}" stroke-width="0.35" stroke-opacity="0.18"/>`;
  }).join("");
  return `
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" role="presentation"
         aria-hidden="true" focusable="false">
      <rect x="1" y="1" width="22" height="22" rx="1.5"
            fill="${color}" fill-opacity="0.06" stroke="${color}" stroke-width="1.2"/>
      ${vLines}${hLines}
    </svg>`;
}

/** Render a material-based SVG placeholder as an innerHTML string. */
function placeholderSvg(theme: BlockTheme): string {
  const color = theme.palette.line;
  switch (theme.palette.material) {
    case "metal":    return metalPlaceholder(color);
    case "wood":     return woodPlaceholder(color);
    case "plastic":  return plasticPlaceholder(color);
    case "glass":    return glassPlaceholder(color);
    case "paper":    return paperPlaceholder(color);
  }
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function BlockArtwork({ theme, state, className }: BlockArtworkProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!containerRef.current) return;

    const url = theme.artwork ?? "";
    if (!url) {
      containerRef.current.innerHTML = placeholderSvg(theme);
      return;
    }

    try {
      // Strip the base64 prefix and decode.
      const base64 = url
        .replace(/^data:image\/svg\+xml;base64,/, "")
        .replace(/^data:[^;]+;base64,/, "");
      const decoded = atob(base64);
      const parser = new DOMParser();
      const doc = parser.parseFromString(decoded, "image/svg+xml");
      const svg = doc.querySelector("svg");
      if (!svg) {
        containerRef.current.innerHTML = placeholderSvg(theme);
        return;
      }

      // Accessibility and theming.
      svg.setAttribute("aria-hidden", "true");
      svg.setAttribute("focusable", "false");
      svg.setAttribute("role", "presentation");
      svg.style.color = "var(--block-line)";

      containerRef.current.innerHTML = "";
      containerRef.current.appendChild(svg);
    } catch {
      // Decoding failed — fall back to placeholder.
      containerRef.current.innerHTML = placeholderSvg(theme);
    }
  }, [theme.artwork, theme.palette, theme.palette.material, state]);

  return (
    <div
      ref={containerRef}
      class={["block-artwork", className].filter(Boolean).join(" ")}
    />
  );
}
