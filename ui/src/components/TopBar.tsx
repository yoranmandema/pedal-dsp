import { useState, useEffect } from "preact/hooks";
import "./TopBar.css";
import {
  meters,
  presetsOpen,
  state,
  loadPreset,
  setSource,
  setInputGain,
  setMasterOutVolume,
  setConfig,
  bufferSizeOptions,
  openModels,
  tunerOpen,
  footswitch,
  footswitchOpen,
} from "../state";
import { HeaderKnob } from "./HeaderKnob";
import { TunerIcon } from "./Icon";
import { SettingsPopover } from "./SettingsPopover";

const SLOTS = ["A", "B", "C", "D", "E", "F", "G", "H"];

const SOURCE_LABEL: Record<string, string> = {
  riff: "Riff",
  live: "Live",
  silence: "Silence",
};

/** Peak meter: fast attack, slow release, drawn as a vertical bar.
 *  Uses `.bar-fill` (scoped to `.topbar-meter`) to avoid the global
 *  `.meter-fill` class that leaked 1440×210px beyond its track. */
function Meter({ label, value }: { label: string; value: number }) {
  const pct = Math.min(100, value * 100);
  const hot = pct > 70;
  return (
    <div class="topbar-meter" title={`${label} level`}>
      <div class="meter-track">
        <div class={`bar-fill ${hot ? "bg-amber" : "bg-ok"}`} style={{ height: `${pct}%` }} />
      </div>
      <div class="meter-label">{label}</div>
    </div>
  );
}

/** Gear icon SVG (24×24 viewBox) for the Settings button. */
function GearIcon({ size = 14 }: { size?: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      stroke-width="1.7"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="3.2" />
      <path d="M12 3.5v2.6M12 17.9v2.6M3.5 12h2.6M17.9 12h2.6M6 6l1.8 1.8M16.2 16.2L18 18M18 6l-1.8 1.8M7.8 16.2L6 18" />
    </svg>
  );
}

/**
 * Header (docs/design/ui-grid-port.md §5). Left to right:
 * Input knob · divider · preset navigator · slot chips · spacer · TUNER ·
 * extras (source, IN/OUT, buffer, Models, FS) · DSP / LAT · divider · Master.
 * 80 px tall on desk (≥ 840 px); below that the previous 56 px row.
 */
export function TopBar() {
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Detect narrow width to collapse preset slots into the nav label.
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const check = () => setNarrow(window.innerWidth < 1440);
    check();
    window.addEventListener("resize", check, { passive: true });
    return () => window.removeEventListener("resize", check);
  }, []);

  const s = state.value;
  if (!s) return null;
  const idx = s.presets.indexOf(s.preset);

  const step = (d: number) => {
    const next = idx + d;
    if (next >= 0 && next < s.presets.length) void loadPreset(s.presets[next]);
  };

  const cpu = meters.value.cpu;
  const lat = s.oneWayLatencyMs;
  const fs = footswitch.value;

  return (
    <header class="topbar">
      {/* The input trim knob: first child of the top bar, top left. */}
      <HeaderKnob
        label="Input"
        value={s.inputGain ?? 0}
        min={-60}
        max={24}
        defaultValue={0}
        onChange={(v) => void setInputGain(v)}
      />

      <span class="tb-divider" aria-hidden="true" />

      {/* Preset navigator */}
      <div class="preset">
        <button class="nav" onClick={() => step(-1)} title="Previous preset" aria-label="Previous preset">
          ‹
        </button>
        <div class="preset-name">
          <span class="preset-title">{s.preset || "Untitled"}</span>
          <small class="preset-source">{SOURCE_LABEL[s.source] ?? s.source}</small>
        </div>
        <button class="nav" onClick={() => step(1)} title="Next preset" aria-label="Next preset">
          ›
        </button>
        {/* Narrow mode: show active slot letter beside the navigator */}
        {narrow && <span class="preset-nav-label">{SLOTS[idx] ?? ""}</span>}
        <button
          class="nav presets-open"
          onClick={() => (presetsOpen.value = true)}
          title="Browse, save, rename, and delete presets"
          aria-label="Open preset browser"
        >
          ☰
        </button>
      </div>

      {/* Preset slots — hidden below 1440 px */}
      <div class="slots-row">
        {SLOTS.map((slot, i) => (
          <button
            key={slot}
            class={`slot ${idx === i ? "on" : ""}`}
            title={s.presets[i] ?? "empty"}
            aria-label={`Preset slot ${slot}${s.presets[i] ? `: ${s.presets[i]}` : " (empty)"}`}
            aria-pressed={idx === i}
            disabled={!s.presets[i]}
            onClick={() => s.presets[i] && void loadPreset(s.presets[i])}
          >
            {slot}
          </button>
        ))}
      </div>

      {/* Right group: TUNER · extras · DSP/LAT · divider · Master */}
      <div class="topbar-right">
        <button
          class="tuner-btn tb-btn"
          onClick={() => (tunerOpen.value = true)}
          title="Tuner (T)"
          aria-label="Open the tuner"
          aria-expanded={tunerOpen.value}
        >
          <TunerIcon size={12} />
          <span class="tb-btn-text">Tuner</span>
        </button>

        <div class="tb-extras">
          <div class="source-toggle" role="group" aria-label="Audio source">
            {(["riff", "live", "silence"] as const).map((src) => (
              <button
                key={src}
                class={`chip ${s.source === src ? "on" : ""}`}
                aria-pressed={s.source === src}
                onClick={() => void setSource(src)}
                title={`Source: ${SOURCE_LABEL[src]}`}
              >
                {src === "silence" ? "Sil" : src}
              </button>
            ))}
          </div>

          <div class="tb-meters">
            <Meter label="IN" value={meters.value.in} />
            <Meter label="OUT" value={meters.value.out} />
          </div>

          <label class="tb-buffer tb-wide" title="Change I/O buffer size">
            <span class="tb-label">BUF</span>
            <select
              class="buffer-select"
              value={s.bufferFrames}
              aria-label="Buffer size (frames)"
              onChange={(e) => void setConfig(Number((e.target as HTMLSelectElement).value))}
            >
              {bufferSizeOptions.value.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          </label>

          <button
            class="tb-btn tb-models tb-wide"
            onClick={() => openModels()}
            title="Browse, filter, inspect and download models"
            aria-label="Open the model browser"
          >
            Models
          </button>

          <button
            class="fs-pill tb-btn"
            onClick={() => (footswitchOpen.value = true)}
            title="Footswitches and expression pedal"
            aria-label="Open the footswitch panel"
          >
            FS {fs.up ? "U" : fs.down ? "D" : fs.expression >= 0.95 ? "E" : "—"}
          </button>
        </div>

        <div class="tb-readouts">
          <span class="cpu-display tb-readout" title="DSP load">
            <span class="tb-label">DSP</span>
            <span class="cpu-value">{cpu.toFixed(0)}%</span>
          </span>
          <span class="lat-display tb-readout" title="One-way latency">
            <span class="tb-label">LAT</span>
            <span class="lat-value">{Number.isFinite(lat) ? lat.toFixed(2) : "—"} ms</span>
          </span>
        </div>

        {/* Settings gear: only where buffer size / Models are folded away. */}
        <button
          class="settings-gear"
          onClick={() => setSettingsOpen((o) => !o)}
          title="Settings"
          aria-label="Open settings"
          aria-expanded={settingsOpen}
        >
          <GearIcon size={14} />
        </button>

        <span class="tb-divider" aria-hidden="true" />

        {/* The master output knob: last child, top right. */}
        <HeaderKnob
          label="Master"
          value={s.masterOutVolume ?? 0}
          min={-60}
          max={12}
          defaultValue={0}
          onChange={(v) => void setMasterOutVolume(v)}
        />
      </div>

      {/* Settings popover — positioned from top-right via CSS */}
      <SettingsPopover open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </header>
  );
}
