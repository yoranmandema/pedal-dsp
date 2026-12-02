/**
 * KnobWidget — compact knob for the editor strip.
 *
 * Fixed width 48 px, fits within the 136/112 px strip height.
 * Shows label above, knob in the middle, value readout below.
 * Uses the same SVG knob rendering as the existing Knob component.
 */

import type { ParamSpec } from "../protocol";
import { Knob } from "./Knob";

/** Format a parameter value with the unit the engine declares. */
function formatParam(p: ParamSpec, v: number): string {
  if (p.kind === "choice") return p.choices?.[Math.round(v)] ?? String(v);
  const decimals = Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : 2;
  return `${v.toFixed(decimals)}${p.unit ? ` ${p.unit}` : ""}`;
}

export interface KnobWidgetProps {
  param: ParamSpec;
  value: number;
  onChange: (v: number) => void;
}

export function KnobWidget({ param, value, onChange }: KnobWidgetProps) {
  const formatted = formatParam(param, value);

  return (
    <div class="knob-widget">
      <span class="knob-label">{param.name}</span>
      <Knob
        name={param.name}
        value={value}
        min={param.min}
        max={param.max}
        defaultValue={param.default}
        unit={param.unit}
        format={(v: number) => formatParam(param, v)}
        onChange={onChange}
      />
      <span class="knob-value">{formatted}</span>
    </div>
  );
}
