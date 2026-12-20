import type { JSX } from "preact";
import type { Block, Category, ParamSpec } from "../protocol";
import { blockTheme, categoryHue } from "../themes";
import { setBypass } from "../state";
import { useState, useRef, useEffect } from "preact/hooks";

export interface BlockEditorFrameProps {
  type: string;
  block: Block;
  channel: string;
  params: ParamSpec[];
  value: Record<string, number>;
  onChange: (channel: string, block: string, param: string, value: number) => void;
  children: (slot: {
    param: ParamSpec;
    value: number;
    onChange: (v: number) => void;
  }) => JSX.Element;
  defaultControl?: (p: ParamSpec, value: number, onChange: (v: number) => void) => JSX.Element;
  className?: string;
  /** URL to render as the block faceplate artwork background. */
  artURL?: string;
  /** Block category, needed for theming. Optional — falls back to "Utility". */
  category?: Category;
}

/** Shorten a name to 16 chars, appending ellipsis when truncated. */
function shortName(name: string): string {
  return name.length > 16 ? name.slice(0, 13) + "\u2026" : name;
}

/** Inline styles for the control grid. */
const gridStyle: JSX.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(var(--ui-ctrl, 64px), 1fr))",
  gap: "var(--space-2, 4px)",
};

/** Inline styles for a knob-unit cell. */
const knobUnit: JSX.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  gap: "var(--space-1, 2px)",
  padding: "0",
};

/** Inline styles for the identity row. */
const identityRow: JSX.CSSProperties = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  padding: "var(--space-2, 4px) var(--space-3, 6px)",
};

/** Inline styles for the name text. */
const nameStyle: JSX.CSSProperties = {
  fontWeight: 600,
  fontSize: "var(--text-sm, 14px)",
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
  maxWidth: "12ch",
};

/** Inline styles for the Reset / bypass group on the right of the identity row. */
const actionsStyle: JSX.CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: "6px",
};

/** Inline styles for a footer action button (Reset). Mockup: 11 px, radius 4,
 *  1 px border, px 8 py 4. */
const frameBtnStyle: JSX.CSSProperties = {
  fontSize: "11px",
  lineHeight: "1.2",
  padding: "4px 8px",
  borderRadius: "4px",
  border: "1px solid var(--block-line-soft, #3a3d47)",
  background: "transparent",
  color: "var(--block-text, inherit)",
  cursor: "pointer",
};

/** Inline styles for the bypass pill. */
const pillStyle: JSX.CSSProperties = {
  fontWeight: 700,
  fontSize: "var(--text-2xs, 10px)",
  padding: "var(--space-1, 2px) var(--space-2, 4px)",
  borderRadius: "var(--radius-xs, 2px)",
  cursor: "pointer",
  border: "none",
  lineHeight: "1.2",
  userSelect: "none",
};

export function BlockEditorFrame({
  type,
  block,
  channel,
  params,
  value,
  onChange,
  children,
  defaultControl,
  className,
  artURL,
  category: inputCategory,
}: BlockEditorFrameProps) {
  // Bypass state from the global state signal (reactive).
  const [bypassed, setBypassed] = useState(block.bypass);

  // Keep local state in sync when block.bypass changes.
  const blockRef = useRef(block);
  useEffect(() => {
    if (blockRef.current !== block && blockRef.current.bypass !== block.bypass) {
      setBypassed(block.bypass);
    }
    blockRef.current = block;
  });

  const category = inputCategory ?? "Utility";
  const theme = blockTheme(type, category);
  const hue = categoryHue(category);

  // Build the palette CSS variables from the theme.
  const paletteVars: JSX.CSSProperties = {};
  if (theme.palette) {
    const p = theme.palette;
    paletteVars["--block-accent"] = p.accent;
    paletteVars["--block-accent-soft"] = p.accentSoft;
  }

  const handleToggle = () => {
    const next = !bypassed;
    setBypassed(next);
    void setBypass(channel, block.id, next);
  };

  /** Put every parameter back to its default (the footer's Reset). */
  const resetAll = () => {
    for (const p of params) onChange(channel, block.id, p.id, p.default);
  };

  /** Render a single param control. */
  const renderParam = (param: ParamSpec) => {
    const paramValue = value[param.id] ?? param.default;
    const handleParamChange = (v: number) => {
      onChange(channel, block.id, param.id, v);
    };

    let control: JSX.Element;
    if (defaultControl) {
      control = defaultControl(param, paramValue, handleParamChange);
    } else {
      control = children({ param, value: paramValue, onChange: handleParamChange });
    }

    // Wrap in a grid cell. Not `.knob-unit`: the Knob inside already carries
    // that class, and a choice control is not a knob.
    return (
      <div class="param-cell" style={knobUnit}>
        {control}
      </div>
    );
  };

  return (
    <div
      class={`block-editor-frame${className ? ` ${className}` : ""}`}
      style={{
        ...paletteVars,
        "--block-h": String(hue),
        "--block-state": bypassed ? "off" : "on",
        position: "relative",
        minWidth: 0,
      }}
    >
      {/* Identity row: name + bypass pill */}
      <div class="block-identity" style={identityRow}>
        <span class="block-name" style={nameStyle} title={block.name}>
          {shortName(block.name)}
        </span>
        <div class="block-actions" style={actionsStyle}>
        <button
          class="frame-btn"
          style={frameBtnStyle}
          onClick={resetAll}
          title="Reset every parameter to its default"
        >
          Reset
        </button>
        <button
          class={`pill rounded-xs px-2 py-1 text-2xs font-bold ${bypassed ? "off" : "on"}`}
          style={{
            ...pillStyle,
            color: bypassed ? "var(--block-accent, #aaa)" : "var(--block-accent, #aaa)",
            backgroundColor: bypassed ? "transparent" : "var(--block-accent-soft, #444)",
          }}
          onClick={handleToggle}
          title={bypassed ? "Unbypass this block" : "Bypass this block"}
        >
          {bypassed ? "OFF" : "ON"}
        </button>
        </div>
      </div>

      {/* Artwork layer: absolute positioned, behind controls */}
      <div
        class="block-artwork"
        style={{
          backgroundColor: theme.palette.base,
          backgroundImage: artURL ?? undefined,
          backgroundSize: "cover",
          backgroundPosition: "center",
          position: "absolute",
          inset: "0",
          pointerEvents: "none",
          opacity: bypassed ? 0.3 : 1,
          "--block-h": String(hue),
        } as JSX.CSSProperties}
      >
        <div class="block-artwork-inner" style={{ position: "absolute", inset: "0" }} />
      </div>

      {/* Control grid: one knob-unit per param */}
      <div class="block-controls" style={gridStyle}>
        {params.map((param) => renderParam(param))}
      </div>
    </div>
  );
}
