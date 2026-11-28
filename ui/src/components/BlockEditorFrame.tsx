import type { JSX } from "preact";
import type { Block, Category, ParamSpec } from "../protocol";
import { blockTheme, categoryHue } from "../themes";
import { state, setBypass } from "../state";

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
}

/** The control slot signature returned by BlockEditorFrame for each param. */
export interface ControlSlot {
  param: ParamSpec;
  value: number;
  onChange: (v: number) => void;
}

function truncateName(name: string, maxLen = 16): string {
  if (name.length <= maxLen) return name;
  return name.slice(0, maxLen - 1) + "\u2026";
}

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
}: BlockEditorFrameProps) {
  const currentBlock = state.value?.channels
    .find((c) => c.id === channel)
    ?.blocks.find((b) => b.id === block.id);
  const bypassed = currentBlock?.bypass ?? block.bypass;

  const toggleBypass = (): void => {
    setBypass(channel, block.id, !bypassed);
  };

  // Derive the category from the global registry so hue is correct.
  const spec = state.value?.registry[type];
  const cat = (spec?.category ?? "Tone") as Category;
  const hue = categoryHue(cat);
  const theme = blockTheme(type, cat);

  return (
    <div
      class={`editor-block relative w-full overflow-hidden rounded-lg border border-line ${className ?? ""}`}
      style={{
        "--block-h": String(hue),
        "--block-state": bypassed ? "off" : undefined,
        color: theme.palette.text,
        backgroundColor: theme.palette.surface,
      } as Record<string, string | undefined>}
    >
      {/* Identity row */}
      <div class="block-identity flex items-center justify-between gap-2 px-3 py-1.5 border-b border-line">
        <span class="block-name truncate text-sm font-semibold">
          {truncateName(block.name)}
        </span>
        <button
          class={`pill rounded-xs px-2 py-1 text-2xs font-bold transition-colors ${bypassed ? "text-[var(--color-muted)]" : ""}`}
          style={{
            backgroundColor: bypassed ? "transparent" : "var(--block-accent-soft)",
            color: bypassed ? undefined : "var(--block-accent)",
          }}
          onClick={toggleBypass}
          title={bypassed ? "Engage block" : "Bypass block"}
        >
          {bypassed ? "OFF" : "ON"}
        </button>
      </div>

      {/* Artwork layer — absolute background, dimmed when bypassed */}
      <div
        class={`block-artwork absolute inset-0 transition-opacity ${bypassed ? "opacity-[0.05]" : "opacity-[0.15]"}`}
        style={{
          backgroundColor: theme.palette.base,
        }}
      >
        <div class="block-artwork-inner" />
      </div>

      {/* Control grid */}
      <div
        class="block-controls relative z-[1] grid gap-[var(--space-2,4px)] p-2"
        style={{
          gridTemplateColumns: "repeat(auto-fit, minmax(var(--ui-ctrl, 64px), 1fr))",
        }}
      >
        {params.map((p) => {
          const slot: ControlSlot = {
            param: p,
            value: value[p.id] ?? p.default,
            onChange: (v: number) => onChange(channel, block.id, p.id, v),
          };
          const ctrl = children(slot);
          if (ctrl) return <div class="knob-unit" key={p.id}>{ctrl}</div>;
          if (defaultControl)
            return <div class="knob-unit" key={p.id}>{defaultControl(p, slot.value, slot.onChange)}</div>;
          return null;
        })}
      </div>
    </div>
  );
}
