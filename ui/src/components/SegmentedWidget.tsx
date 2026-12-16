/**
 * SegmentedWidget — pill selector for choice (enum) parameters, compact form.
 *
 * Fixed min-width 80 px, fits within the 136/112 px strip height.
 * Shows label above, pills row below. Touch target ≥ 44 px per pill.
 */

import type { ParamSpec } from "../protocol";

export interface SegmentedWidgetProps {
  param: ParamSpec;
  value: number;
  onChange: (v: number) => void;
}

export function SegmentedWidget({ param, value, onChange }: SegmentedWidgetProps) {
  if (param.kind !== "choice") return null;
  const choices = param.choices ?? [];
  if (choices.length === 0) return null;
  const current = Math.min(choices.length - 1, Math.max(0, Math.round(value)));

  // More than five options don't fit as pills in the strip: use a drop-down,
  // as the editor did before the strip layout.
  if (choices.length > 5) {
    return (
      <label class="segmented-widget select-unit">
        <span class="seg-label">{param.name}</span>
        <select
          class="select"
          value={current}
          aria-label={param.name}
          onChange={(e) => onChange(Number((e.target as HTMLSelectElement).value))}
        >
          {choices.map((label, i) => (
            <option key={i} value={i}>{label}</option>
          ))}
        </select>
      </label>
    );
  }

  return (
    <div class="segmented-widget">
      <span class="seg-label">{param.name}</span>
      <div class="seg-pills">
        {choices.map((label, i) => (
          <button
            key={i}
            class={`seg-pill ${i === current ? "on" : ""}`}
            onClick={() => onChange(i)}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}
