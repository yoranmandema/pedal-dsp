import type { Block, BlockSpec } from "../protocol";
import { ctrlName } from "../ui";
import { Knob } from "./Knob";
import { setParam } from "../state";

/** Three fuzz voicings exposed by the engine as a `choice` param. */
const FUZZ_MODELS = ["Fuzz Face", "Big Muff", "Tone Bender"];

/**
 * Editor panel for the Fuzz effect block (`fuzz.fuzz`).
 *
 * Layout: model selector + drive knob on the left, tone stack knobs
 * (bass / mid / treble) in the centre, level knob on the right — matching
 * the three-column layout of the physical pedal.
 *
 * Model switching snaps instantly (no interpolation): the DSP block is a
 * static waveshaper that changes topology on a single sample boundary.
 */
export function FuzzEditor({
  channel,
  block,
  spec,
}: {
  channel: string;
  block: Block;
  spec: BlockSpec | undefined;
}) {
  // Resolve params from the block's live params map.
  const model = block.params.model ?? 0;
  const drive = block.params.drive ?? 2.5;
  const bass = block.params.bass ?? 0;
  const mid = block.params.mid ?? 0;
  const treble = block.params.treble ?? 0;
  const level = block.params.level ?? -6;

  const set = (id: string, v: number): void => {
    void setParam(channel, block.id, id, v);
  };

  /** Segmented model selector — snaps to the nearest integer. */
  const modelChoice = Math.min(
    FUZZ_MODELS.length - 1,
    Math.max(0, Math.round(model)),
  );

  return (
    <div class="fuzz-editor flex flex-col w-full min-w-0 gap-3">
      {/* Identity banner: block name, type, bypass. */}
      <div
        class="cat-scope grid grid-cols-[minmax(0,1fr)] items-center justify-between gap-1 pl-3 pr-2 pt-2 min-h-[var(--ui-touch)]"
        style={spec ? { "--cat-h": String(10) } : undefined}
      >
        <div class="flex min-w-0 items-center gap-2">
          <span class="text-base font-semibold truncate" title={block.name}>
            {block.name}
          </span>
          <span class="editor-type text-[10px] tracking-[0.8px] text-muted">
            fuzz.fuzz
          </span>
        </div>
        {block.bypass && (
          <span class="editor-bypass flex-none px-2 text-[9px] text-amber border border-amber-dim rounded-sm font-medium">
            bypassed
          </span>
        )}
      </div>

      {/* Controls: model + drive | tone stack | level */}
      <div class="editor-controls grid grid-cols-[repeat(auto-fit,minmax(var(--ui-ctrl),1fr))] content-center justify-center gap-x-6 gap-y-4 min-w-0 w-full">
        {/* Left column: model selector + drive knob */}
        <div class="flex flex-col gap-4">
          {/* Model: segmented radio group */}
          <div class="grid items-center justify-items-center gap-1 w-full">
            <span class={`${ctrlName} ctrlName`}>Model</span>
            <div
              class="segmented flex border border-line rounded-lg overflow-hidden bg-well"
              role="radiogroup"
              aria-label="Model"
            >
              {FUZZ_MODELS.map((m, i) => (
                <button
                  key={m}
                  class={`seg flex-1 min-h-[var(--ui-touch)] min-w-[var(--ui-touch)] px-3 text-[10px] font-semibold text-muted border-r border-line-soft last:border-r-0 whitespace-nowrap hover:text-text hover:bg-[#1e2027] ${i === modelChoice ? "on bg-linear-to-b from-amber-hi to-amber-lo border-amber-edge text-amber-ink" : ""}`}
                  role="radio"
                  aria-checked={i === modelChoice}
                  onClick={() => set("model", i)}
                  title={`Model: ${m}`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
          {/* Drive knob: log scale, 0.1–10 */}
          <Knob
            name="Drive"
            value={drive}
            min={0.1}
            max={10}
            defaultValue={2.5}
            unit=""
            format={(v: number) => `${v.toFixed(1)}`}
            onChange={(v: number) => set("drive", v)}
            curve="log"
          />
        </div>

        {/* Centre: tone stack (Bass / Mid / Treble) */}
        <div class="grid grid-cols-3 content-center justify-center gap-x-4 gap-y-4">
          <Knob
            name="Bass"
            value={bass}
            min={-12}
            max={12}
            defaultValue={0}
            unit="dB"
            format={(v: number) => `${v.toFixed(1)} dB`}
            onChange={(v: number) => set("bass", v)}
          />
          <Knob
            name="Mid"
            value={mid}
            min={-12}
            max={12}
            defaultValue={0}
            unit="dB"
            format={(v: number) => `${v.toFixed(1)} dB`}
            onChange={(v: number) => set("mid", v)}
          />
          <Knob
            name="Treble"
            value={treble}
            min={-12}
            max={12}
            defaultValue={0}
            unit="dB"
            format={(v: number) => `${v.toFixed(1)} dB`}
            onChange={(v: number) => set("treble", v)}
          />
        </div>

        {/* Right: Level knob */}
        <Knob
          name="Level"
          value={level}
          min={-40}
          max={12}
          defaultValue={-6}
          unit="dB"
          format={(v: number) => `${v.toFixed(1)} dB`}
          onChange={(v: number) => set("level", v)}
        />
      </div>
    </div>
  );
}
