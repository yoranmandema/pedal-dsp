// One channel's header on the grid canvas (docs/design/ui-grid-port.md §3.3):
// number, mute, trim and the IN toggle, left of the row's input node.

import { useEffect, useRef, useState } from "preact/hooks";
import type { Channel } from "../protocol";
import { HEADER_W, rowY } from "../grid/geometry";
import { setMasterVolume, setMute, setSources } from "../state";
import { MuteIcon, SpeakerIcon } from "./Icon";

/** Channel volume range, dB (engine `setMasterVolume`). */
export const TRIM_MIN = -60;
export const TRIM_MAX = 12;
/** The trim track draws the mockup's −24..+12 dB window; below −24 reads empty. */
const TRACK_MIN = -24;
const TRACK_MAX = 12;
const HEADER_H = 36;

const clampTrim = (v: number) => Math.max(TRIM_MIN, Math.min(TRIM_MAX, v));
const roundHalf = (v: number) => Math.round(v * 2) / 2;

/** `+3.0 dB`, `0.0 dB`, `−3.0 dB` — `+` only above zero. */
export function formatTrim(v: number): string {
  const s = Math.abs(v).toFixed(1);
  return `${v > 0 ? "+" : v < 0 ? "−" : ""}${s} dB`;
}

/**
 * The trim control: drag vertically (`v = v0 + (y0 − y) / 4`, 0.5 dB steps),
 * double-click resets to 0 dB, and it is a keyboard slider. While dragging,
 * at most one `setMasterVolume` goes out per animation frame.
 */
function Trim({ channel }: { channel: Channel }) {
  const [local, setLocal] = useState<number | null>(null);
  const drag = useRef<{ y: number; v: number; id: number } | null>(null);
  const pending = useRef<number | null>(null);
  const raf = useRef(0);

  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  const send = (v: number) => {
    pending.current = v;
    if (raf.current) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = 0;
      const next = pending.current;
      pending.current = null;
      if (next !== null) void setMasterVolume(channel.id, next);
    });
  };

  const value = local ?? channel.volume;
  const set = (v: number, throttled: boolean) => {
    const next = clampTrim(roundHalf(v));
    if (throttled) {
      setLocal(next);
      send(next);
    } else {
      setLocal(null);
      void setMasterVolume(channel.id, next);
    }
  };

  const frac = (Math.max(TRACK_MIN, Math.min(TRACK_MAX, value)) - TRACK_MIN) / (TRACK_MAX - TRACK_MIN);
  const zero = (0 - TRACK_MIN) / (TRACK_MAX - TRACK_MIN);

  return (
    <div
      class="channel-trim group flex cursor-ns-resize select-none touch-none flex-col gap-1 rounded-sm outline-none focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-text"
      role="slider"
      tabIndex={0}
      aria-label={`${channel.name} trim`}
      aria-valuemin={TRIM_MIN}
      aria-valuemax={TRIM_MAX}
      aria-valuenow={value}
      aria-valuetext={formatTrim(value)}
      title="Channel trim — drag up/down, double-click to reset"
      onPointerDown={(e) => {
        if (e.pointerType === "mouse" && e.button !== 0) return;
        try {
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        } catch {
          /* synthetic pointer: window-free drag still works on this element */
        }
        drag.current = { y: e.clientY, v: value, id: e.pointerId };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d || e.pointerId !== d.id) return;
        set(d.v + (d.y - e.clientY) / 4, true);
      }}
      onPointerUp={(e) => {
        if (drag.current?.id !== e.pointerId) return;
        drag.current = null;
        // Let the engine's snapshot take over once the last frame is sent.
        requestAnimationFrame(() => setLocal(null));
      }}
      onPointerCancel={() => {
        drag.current = null;
        setLocal(null);
      }}
      onDblClick={() => set(0, false)}
      onKeyDown={(e) => {
        let next: number | null = null;
        if (e.key === "ArrowUp" || e.key === "ArrowRight") next = value + 0.5;
        else if (e.key === "ArrowDown" || e.key === "ArrowLeft") next = value - 0.5;
        else if (e.key === "PageUp") next = value + 3;
        else if (e.key === "PageDown") next = value - 3;
        else if (e.key === "Home") next = TRIM_MIN;
        else if (e.key === "End") next = TRIM_MAX;
        if (next === null) return;
        e.preventDefault();
        set(next, false);
      }}
    >
      <span class="channel-trim-value font-mono text-[10px] leading-none tabular-nums text-muted group-hover:text-text">
        {formatTrim(value)}
      </span>
      <span class="relative h-[3px] w-12 overflow-hidden rounded-full bg-raised-2">
        <span
          class="absolute inset-y-0 left-0 rounded-full bg-muted group-hover:bg-wire"
          style={{ width: `${frac * 100}%` }}
        />
        <span class="absolute inset-y-0 w-px bg-text/50" style={{ left: `${zero * 100}%` }} />
      </span>
    </div>
  );
}

/** The header of grid row `row`. Absolutely positioned on the canvas. */
export function ChannelHeader({ channel, row }: { channel: Channel; row: number }) {
  const inputOn = channel.sources.includes("<in>");
  // Legacy whole-channel feeds (`"chN"`), which the mockup has no control for.
  const feeds = channel.sources.filter((s) => s !== "<in>");
  const toggleInput = () => {
    const rest = channel.sources.filter((s) => s !== "<in>");
    void setSources(channel.id, inputOn ? rest : ["<in>", ...rest]);
  };

  return (
    <div
      class="channel-header absolute flex items-center gap-2"
      data-channel-id={channel.id}
      data-row={row}
      style={{ left: 0, top: rowY(row) - HEADER_H / 2, width: HEADER_W, height: HEADER_H }}
    >
      <span class="channel-number w-4 flex-none font-mono text-base text-muted" title={channel.name}>
        {row + 1}
      </span>
      <button
        type="button"
        class={`channel-mute flex-none rounded-sm p-1 ${channel.muted ? "text-[oklch(68%_.16_40)]" : "text-muted hover:text-text"}`}
        title="Mute"
        aria-label={`Mute ${channel.name}`}
        aria-pressed={channel.muted}
        onClick={() => void setMute(channel.id, !channel.muted)}
      >
        {channel.muted ? <MuteIcon size={14} /> : <SpeakerIcon size={14} />}
      </button>
      <Trim channel={channel} />
      <span class="flex flex-col items-start leading-none">
        <button
          type="button"
          class={`channel-in rounded-sm px-1 font-mono text-[9px] tracking-wider ${inputOn ? "text-wire" : "text-muted/60 hover:text-text"}`}
          title="Feed from main input"
          aria-label={`Feed ${channel.name} from main input`}
          aria-pressed={inputOn}
          onClick={toggleInput}
        >
          IN
        </button>
        {feeds.length > 0 && (
          <span class="channel-feeds px-1 font-mono text-[9px] whitespace-nowrap text-muted" title={`Also fed from ${feeds.join(", ")}`}>
            from CH {feeds.map((f) => f.replace(/^ch/i, "")).join(",")}
          </span>
        )}
      </span>
    </div>
  );
}
