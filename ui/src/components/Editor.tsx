/**
 * Editor — horizontal strip with a single row of widgets.
 *
 * Strip height: 136 px (Wide/Standard), 112 px (Compact).
 * Size classes consider both width AND height; Compact when either < 900 px
 * wide or < 700 px tall.
 */

import type { JSX } from "preact";
import { selected, setBypass, setParam, state, openBlockPicker, setGraphicEqBand } from "../state";
import type { BlockSpec, ParamSpec } from "../protocol";
import { emptyNote } from "../ui";
import { FuzzEditor } from "./FuzzEditor";
import { ParametricEQ } from "./ParametricEQ";
import { GraphicEqEditor } from "./GraphicEqEditor";
import { GainStagingBlock } from "./GainStagingBlock";
import { SmartNoiseGateEditor } from "./SmartNoiseGateEditor";
import { MultibandCompressorEditor } from "./MultibandCompressorEditor";
import { LooperEditor } from "./LooperEditor";
import { AmpEditor } from "./AmpEditor";
import { KnobWidget } from "./KnobWidget";
import { SegmentedWidget } from "./SegmentedWidget";
import { blockTheme } from "../themes";
import { AddBlockModal } from "./AddBlockModal";

import "./EditorStrip.css";

/** Widget types used inside the horizontal strip. */
type StripWidget =
  | { kind: "knob"; param: ParamSpec }
  | { kind: "segmented"; param: ParamSpec }
  | { kind: "block"; blockType: string; spec: BlockSpec | undefined };

/** Widget factory: maps block type → ordered list of strip widgets. */
function buildWidgets(blockType: string, spec: BlockSpec | undefined): StripWidget[] {
  const params = spec?.params ?? [];
  const knobs = params.filter((p) => p.kind !== "choice");
  const choices = params.filter((p) => p.kind === "choice");

  const widgets: StripWidget[] = [];

  // Choices → SegmentedWidget
  for (const p of choices) {
    widgets.push({ kind: "segmented", param: p });
  }

  // Numeric knobs → KnobWidget
  for (const p of knobs) {
    widgets.push({ kind: "knob", param: p });
  }

  // Block-level rendering for complex editors
  if (blockType === "tone.eq") {
    // Parametric EQ renders its own layout
    widgets.push({ kind: "block", blockType, spec });
  } else if (blockType === "tone.graphic_eq") {
    widgets.push({ kind: "block", blockType, spec });
  } else if (blockType === "dynamics.multiband_compressor") {
    widgets.push({ kind: "block", blockType, spec });
  }

  return widgets;
}

/** Render a single widget slot inside the horizontal strip row. */
function renderWidget(w: StripWidget, sel: { channel: string; block: string }, block: { params: Record<string, number>; bypass: boolean }): JSX.Element | null {
  if (w.kind === "knob") {
    const p = w.param;
    return (
      <KnobWidget
        param={p}
        value={block.params[p.id] ?? p.default}
        onChange={(v: number) => void setParam(sel.channel, sel.block, p.id, v)}
      />
    );
  }
  if (w.kind === "segmented") {
    const p = w.param;
    return (
      <SegmentedWidget
        param={p}
        value={block.params[p.id] ?? p.default}
        onChange={(v: number) => void setParam(sel.channel, sel.block, p.id, v)}
      />
    );
  }
  // Block-level widgets handled by special editors — let them return
  // their own footer content via early-return blocks in Editor().
  return null;
}

/**
 * The bottom panel: the selected block's identity, then its controls.
 *
 * Renders a fixed-height strip with a single horizontal row of widgets
 * (KnobWidget / SegmentedWidget) plus block identity and action buttons.
 * Complex blocks return early with their own full-panel editor.
 */
export function Editor() {
  const s = state.value;
  const sel = selected.value;
  if (!s) return null;
  if (!sel) {
    return (
      <footer class="editor-strip row-start-3 col-start-1 border-t border-line bg-linear-to-b from-[#1a1b21] to-[#14151a]">
        <div class="editor-row px-4">
          <div class={`${emptyNote} editor-empty emptyNote text-center w-full`}>Select a block in the chain to edit it.</div>
        </div>
      </footer>
    );
  }

  const channel = s.channels.find((c) => c.id === sel.channel);
  const block = channel?.blocks.find((b) => b.id === sel.block);
  if (!block) {
    return (
      <footer class="editor-strip row-start-3 col-start-1 border-t border-line bg-linear-to-b from-[#1a1b21] to-[#14151a]">
        <div class="editor-row px-4">
          <div class={`${emptyNote} editor-empty emptyNote text-center w-full`}>That block is gone.</div>
        </div>
      </footer>
    );
  }

  const spec: BlockSpec | undefined = s.registry[block.type];
  const params = spec?.params ?? [];
  const resetAll = (): void => {
    for (const p of params) void setParam(sel.channel, sel.block, p.id, p.default);
  };

  // Block-specific full-panel editors (return early, untouched)
  if (block.type === "dynamics.smart_noise_gate") {
    return (
      <footer class="editor-strip relative row-start-3 col-start-1 border-t border-line bg-linear-to-b from-[#1a1b21] to-[#14151a]">
        <SmartNoiseGateEditor
          channel={sel.channel}
          block={block}
          onChange={(param: string, v: number) => void setParam(sel.channel, sel.block, param, v)}
        />
      </footer>
    );
  }
  if (block.type === "time.looper") {
    return <LooperEditor />;
  }
  if (block.type === "amp.basic") {
    return (
      <footer class="editor-strip relative row-start-3 col-start-1 border-t border-line bg-linear-to-b from-[#1a1b21] to-[#14151a]">
        <AmpEditor
          type={block.type}
          block={block}
          channel={sel.channel}
          params={params}
          value={block.params}
          onChange={(ch, bl, param, v) => void setParam(ch, bl, param, v)}
        />
      </footer>
    );
  }
  if (block.type === "fuzz.fuzz") {
    return <FuzzEditor channel={sel.channel} block={block} spec={spec} />;
  }
  if (block.type === "gain_staging") {
    return <GainStagingBlock channel={sel.channel} block={block} />;
  }

  // Parametric EQ, Graphic EQ, Multiband Compressor: use their existing
  // full-panel editors but still render inside the strip wrapper.
  const bt = spec && blockTheme(block.type, spec.category);
  const blockStyle: JSX.CSSProperties | undefined = bt
    ? {
        "--block-base": bt.palette.base,
        "--block-surface": bt.palette.surface,
        "--block-bg": bt.palette.bg,
        "--block-line": bt.palette.line,
        "--block-line-soft": bt.palette.lineSoft,
        "--block-line-hi": bt.palette.lineHi,
        "--block-accent": bt.palette.accent,
        "--block-accent-soft": bt.palette.accentSoft,
        "--block-text": bt.palette.text,
        "--block-text-muted": bt.palette.textMuted,
        "--block-control": bt.palette.control,
        "--block-control-off": bt.palette.controlOff,
        "--block-h": "268",
      }
    : undefined;

  if (spec?.name === "Multiband Compressor") {
    return (
      <footer class="editor-strip relative row-start-3 col-start-1 border-t border-line" style={blockStyle}>
        <MultibandCompressorEditor channel={sel.channel} block={block} spec={spec} />
      </footer>
    );
  }

  const isGraphicEq = block.type === "tone.graphic_eq";

  // Parametric EQ gets its own full-panel editor
  if (block.type === "tone.eq") {
    return (
      <footer class="editor-strip relative row-start-3 col-start-1 border-t border-line bg-linear-to-b from-[#1a1b21] to-[#14151a]">
        <ParametricEQ />
      </footer>
    );
  }
  if (isGraphicEq) {
    return (
      <footer class="editor-strip relative row-start-3 col-start-1 border-t border-line">
        <GraphicEqEditor
          channel={sel.channel}
          block={block}
          onChange={(param: string, db: number) => {
            const band = parseInt(param.replace("gain", ""), 10);
            void setGraphicEqBand(sel.channel, band, db);
          }}
        />
      </footer>
    );
  }

  // Generic fallback — horizontal strip layout
  const widgets = buildWidgets(block.type, spec);

  return (
    <footer
      class="editor-strip row-start-3 col-start-1 border-t border-line bg-linear-to-b from-[#1a1b21] to-[#14151a]"
      style={blockStyle}
    >
      <div class="editor-row">
        {/* Block identity */}
        <div class="strip-identity">
          <span class="strip-type">{block.type.split(".")[0]}</span>
          <span class="strip-name">{block.name}</span>
          {block.bypass && <span class="strip-bypass">bypassed</span>}
          <div class="strip-buttons">
            <button
              class={`strip-btn ${block.bypass ? "on" : ""}`}
              onClick={() => void setBypass(sel.channel, sel.block, !block.bypass)}
              title="Bypass this block"
            >
              {block.bypass ? "Bypassed" : "Bypass"}
            </button>
            <button
              class="strip-btn"
              onClick={resetAll}
              title="Reset every parameter to its default"
            >
              Reset
            </button>
          </div>
        </div>

        {/* Widgets row */}
        {widgets.length === 0 && (
          <span class={`${emptyNote} editor-empty`}>This block has no parameters.</span>
        )}
        {widgets.map((w, i) => (
          <div key={`w${i}`} class="widget-slot">
            {renderWidget(w, sel, block)}
          </div>
        ))}

        {/* Add-block button — sets `addBlockFor` so AddBlockModal renders */}
        <button
          class="strip-add-btn"
          onClick={() => openBlockPicker(sel.channel, block.col)}
          title="Add a block"
        >
          +
        </button>
      </div>

      {/* Add-block picker modal (reads addBlockFor state, not props) */}
      <AddBlockModal />
    </footer>
  );
}
