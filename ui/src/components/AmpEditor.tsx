import type { Block, ParamSpec } from "../protocol";
import { BlockEditorFrame } from "./BlockEditorFrame";
import { Knob } from "./Knob";

const AMP_ART_URL =
  "data:image/svg+xml," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100">' +
      '<rect x="2" y="2" width="196" height="96" rx="6" fill="var(--block-surface)" stroke="var(--block-line)" stroke-width="1.5"/>' +
      '<path d="M10 10 h180 v75 h-180 Z" fill="none" stroke="var(--block-line-soft)" stroke-width="0.5" opacity="0.3"/>' +
      '<circle cx="33" cy="74" r="10" fill="var(--block-line)" opacity="0.2"/>' +
      '<circle cx="17" cy="74" r="8" fill="var(--block-line)" opacity="0.15"/>' +
      '<circle cx="50" cy="74" r="10" fill="var(--block-line)" opacity="0.2"/>' +
      '<circle cx="67" cy="74" r="10" fill="var(--block-line)" opacity="0.2"/>' +
      '<circle cx="83" cy="74" r="10" fill="var(--block-line)" opacity="0.2"/>' +
      '<rect x="44" y="82" width="12" height="8" rx="2" fill="var(--block-line)" opacity="0.2"/>' +
    '</svg>',
  );

interface AmpEditorProps {
  type: string;
  block: Block;
  channel: string;
  params: ParamSpec[];
  value: Record<string, number>;
  onChange: (channel: string, block: string, param: string, value: number) => void;
}

export function AmpEditor({
  type,
  block,
  channel,
  params,
  value,
  onChange,
}: AmpEditorProps) {
  return (
    <BlockEditorFrame
      type={type}
      block={block}
      channel={channel}
      params={params}
      value={value}
      onChange={onChange}
      artURL={AMP_ART_URL}
    >
      {(slot: { param: ParamSpec; value: number; onChange: (v: number) => void }) => {
        const { param, value: val, onChange: onParamChange } = slot;

        // Voice is a choice param — render as a choice control
        if (param.kind === "choice") {
          return <ChoiceControl param={param} value={val} onChange={onParamChange} />;
        }

        // All other params render as knobs
        return (
          <Knob
            name={param.name}
            value={val}
            min={param.min}
            max={param.max}
            defaultValue={param.default}
            unit={param.unit ? ` ${param.unit}` : ""}
            onChange={onParamChange}
          />
        );
      }}
    </BlockEditorFrame>
  );
}

function ChoiceControl({
  param,
  value,
  onChange,
}: {
  param: ParamSpec;
  value: number;
  onChange: (v: number) => void;
}) {
  const choices = param.choices ?? [];
  const current = Math.min(choices.length - 1, Math.max(0, Math.round(value)));

  if (choices.length === 0) return null;

  return (
    <div class="choice-unit grid items-center justify-items-center gap-1 w-full col-span-2">
      <span class="ctrlName text-[10px] font-semibold text-muted">{param.name}</span>
      <div class="segmented flex border border-line rounded-lg overflow-hidden bg-well" role="radiogroup" aria-label={param.name}>
        {choices.map((c, i) => (
          <button
            key={c}
            class={`seg flex-1 min-h-[var(--ui-touch)] min-w-[var(--ui-touch)] px-3 text-[10px] font-semibold text-muted border-r border-line-soft last:border-r-0 whitespace-nowrap hover:text-text hover:bg-[#1e2027] ${i === current ? "on bg-linear-to-b from-amber-hi to-amber-lo border-amber-edge text-amber-ink" : ""}`}
            role="radio"
            aria-checked={i === current}
            onClick={() => onChange(i)}
            title={`${param.name}: ${c}`}
          >
            {c}
          </button>
        ))}
      </div>
    </div>
  );
}
