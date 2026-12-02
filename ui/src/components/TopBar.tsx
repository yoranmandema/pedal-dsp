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
  tunerOpen,
  footswitch,
  footswitchOpen,
} from "../state";
import { HeaderKnob } from "./HeaderKnob";
import { TunerIcon } from "./Icon";
import { SettingsPopover } from "./SettingsPopover";

const SLOTS = ["A", "B", "C", "D", "E", "F", "G", "H"];

/** Peak meter: fast attack, slow release, drawn as a vertical bar.
 *  Uses `.bar-fill` (scoped to `.topbar-meter`) to avoid the global
 *  `.meter-fill` class that leaked 1440×210px beyond its track. */
function Meter({ label, value }: { label: string; value: number }) {
  const pct = Math.min(100, value * 100);
  const hot = pct > 70;
  return (
    <div class="flex flex-col items-center gap-1 topbar-meter">
      <div class="meter-track w-[8px] h-[22px] rounded-sm overflow-hidden flex items-end bg-[#121318]">
        <div
          class={`bar-fill w-full transition-[height] duration-60 ease-linear ${hot ? "bg-amber" : "bg-ok"}`}
          style={{ height: `${pct}%` }}
        />
      </div>
      <div class="meter-label text-[9px] tracking-[0.6px] text-muted">{label}</div>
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

export function TopBar() {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const s = state.value;
  if (!s) return null;
  const idx = s.presets.indexOf(s.preset);

  const step = (d: number) => {
    const next = idx + d;
    if (next >= 0 && next < s.presets.length) void loadPreset(s.presets[next]);
  };

  // Detect narrow width to collapse preset slots.
  const [narrow, setNarrow] = useState(false);
  const checkNarrow = () => setNarrow(window.innerWidth < 1180);
  useEffect(() => {
    checkNarrow();
    window.addEventListener("resize", checkNarrow, { passive: true });
    return () => window.removeEventListener("resize", checkNarrow);
  }, []);

  return (
    <header class="topbar portrait:flex-nowrap! portrait:overflow-x-auto portrait:overflow-y-hidden portrait:[scrollbar-width:none] flex min-h-[56px] items-center gap-4.5 px-4 min-w-0 bg-linear-to-b from-[#1e2027] to-[#16171c] border-b border-line">
      {/* The input trim knob: first child of the top bar, top left. */}
      <HeaderKnob
        label="Input"
        value={s.inputGain ?? 0}
        min={-60}
        max={24}
        defaultValue={0}
        onChange={(v) => void setInputGain(v)}
      />

      {/* Preset nav group */}
      <div class="flex items-center gap-2 min-w-[140px] flex-shrink-0">
        <button
          class="nav size-[var(--ui-touch)] rounded-key border border-line bg-raised-2 leading-none text-muted hover:border-line-hi hover:text-text"
          onClick={() => step(-1)}
          title="Previous preset"
          aria-label="Previous preset"
        >
          ‹
        </button>
        <div class="preset-name flex flex-col min-w-0">
          <span class="text-lg font-semibold truncate">{s.preset || "Untitled"}</span>
          <small class="text-[10px] font-normal text-muted capitalize">{s.source}</small>
        </div>
        <button
          class="nav size-[var(--ui-touch)] rounded-key border border-line bg-raised-2 leading-none text-muted hover:border-line-hi hover:text-text"
          onClick={() => step(1)}
          title="Next preset"
          aria-label="Next preset"
        >
          ›
        </button>
        {/* Narrow mode: show active slot letter in the nav label */}
        {narrow && (
          <span class="preset-nav-label text-lg font-semibold text-amber ml-1">
            {SLOTS[idx] ?? ""}
          </span>
        )}
        <button
          class="nav presets-open size-[var(--ui-touch)] rounded-key border border-line bg-raised-2 leading-none text-muted hover:border-line-hi hover:text-text"
          onClick={() => (presetsOpen.value = true)}
          title="Browse, save, rename, and delete presets"
          aria-label="Open preset browser"
        >
          ☰
        </button>
      </div>

      {/* Preset slots — hidden below 900 px */}
      <div class="slots-row flex gap-1 flex-shrink-0">
        {SLOTS.map((slot, i) => (
          <div
            key={slot}
            role="button"
            tabIndex={0}
            class={`slot size-[var(--ui-touch)] rounded-key bg-[#22242b] border border-line-soft text-muted text-[11px] font-semibold grid place-items-center ${idx === i ? "on bg-linear-to-b from-amber-hi to-amber-lo border-amber-edge text-amber-ink shadow-glow" : ""}`}
            title={s.presets[i] ?? "empty"}
            onClick={() => s.presets[i] && void loadPreset(s.presets[i])}
          >
            {slot}
          </div>
        ))}
      </div>

      {/* Right group — grows from auto and contains everything else */}
      <div class="topbar-right flex items-center gap-3 ml-auto flex-shrink-0">
        <div class="source-toggle flex border border-line rounded-md overflow-hidden">
          {(["riff", "live", "silence"] as const).map((src) => (
            <button
              key={src}
              class={`chip min-h-[var(--ui-touch)] px-2.5 text-[11px] font-semibold tracking-[0.6px] uppercase bg-[#1a1b21] text-muted border-r border-line-soft last:border-r-0 ${s.source === src ? "on bg-[#2f323b] text-text inset-shadow-[0_-2px_0_var(--color-amber)]" : ""}`}
              onClick={() => void setSource(src)}
            >
              {src}
            </button>
          ))}
        </div>

        <Meter label="IN" value={meters.value.in} />
        <Meter label="OUT" value={meters.value.out} />

        <div class="cpu-display grid place-items-center gap-1" title="DSP load">
          <span class="cpu-value text-[11px] tabular-nums text-text">
            {meters.value.cpu.toFixed(0)}%
          </span>
          <span class="cpu-label text-[9px] tracking-[0.6px] text-muted">DSP</span>
        </div>

        <button
          class="tuner-btn min-h-[var(--ui-touch)] px-2.5 flex items-center gap-1.5 rounded-md border text-[11px] font-semibold tracking-[0.6px] uppercase"
          onClick={() => (tunerOpen.value = true)}
          title="Tuner (T)"
          aria-label="Open the tuner"
          aria-expanded={tunerOpen.value}
        >
          <TunerIcon size={11} />
          <span>Tuner</span>
        </button>

        <button
          class="fs-pill min-h-[var(--ui-touch)] w-[64px] px-2 flex items-center justify-center rounded-md border border-line bg-[#1a1b21] text-[10px] font-semibold tracking-[0.6px] text-amber tabular-nums hover:border-line-hi"
          onClick={() => (footswitchOpen.value = true)}
          title="Footswitches and expression pedal"
          aria-label="Open the footswitch panel"
        >
          FS: {footswitch.value.up ? "U" : footswitch.value.down ? "D" : footswitch.value.expression >= 0.95 ? "E" : "—"}
        </button>

        {/* The master output knob: before Settings so it stays near the right edge. */}
        <HeaderKnob
          label="Master"
          value={s.masterOutVolume ?? 0}
          min={-60}
          max={12}
          defaultValue={0}
          onChange={(v) => void setMasterOutVolume(v)}
        />

        {/* Settings gear button */}
        <button
          class="settings-gear"
          onClick={() => setSettingsOpen((o) => !o)}
          title="Settings"
          aria-label="Open settings"
          aria-expanded={settingsOpen}
        >
          <GearIcon size={14} />
        </button>
      </div>

      {/* Settings popover — positioned from top-right via CSS */}
      <SettingsPopover open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </header>
  );
}
