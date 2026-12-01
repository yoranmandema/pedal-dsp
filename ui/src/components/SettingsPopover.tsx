import { useEffect, useRef } from "preact/hooks";
import "./SettingsPopover.css";
import {
  state,
  setConfig,
  bufferSizeOptions,
  openModels,
} from "../state";

interface SettingsPopoverProps {
  open: boolean;
  onClose: () => void;
}

/** Settings popover — latency readout, buffer-size selector, and link to the
 *  models browser. Appears from the top-right corner of the viewport. */
export function SettingsPopover({ open, onClose }: SettingsPopoverProps) {
  const ref = useRef<HTMLDivElement>(null);

  // Close on outside click.
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onClose();
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open, onClose]);

  // Close on Escape.
  useEffect(() => {
    if (!open) return;
    const keyHandler = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", keyHandler);
    return () => document.removeEventListener("keydown", keyHandler);
  }, [open, onClose]);

  const s = state.value;
  if (!s) return null;

  const handleBufferChange = (e: Event) => {
    const val = Number((e.target as HTMLSelectElement).value);
    void setConfig(val);
  };

  return (
    <>
      {/* Invisible hit area to absorb clicks outside the popover when it's open. */}
      {open && (
        <div
          class="settings-backdrop"
          aria-hidden="true"
        />
      )}
      <div
        ref={ref}
        class={`settings-popover ${open ? "open" : ""} fixed top-[52px] right-4 z-[1000] w-[260px] rounded-lg border border-line-soft bg-[#1a1b21] p-3 shadow-[0_8px_32px_rgba(0,0,0,0.5)]`}
      >
        {/* Header */}
        <div class="mb-2 flex items-center justify-between">
          <span class="text-[11px] font-semibold tracking-[0.6px] text-muted uppercase">
            Settings
          </span>
          {/* Close button */}
          <button
            class="flex size-5 items-center justify-center rounded text-muted hover:text-text"
            onClick={onClose}
            title="Close settings"
            aria-label="Close settings"
          >
            ✕
          </button>
        </div>

        {/* Latency readout */}
        <div class="mb-2 rounded border border-line-soft p-2">
          <div class="mb-1 flex items-center gap-1.5">
            <span class="text-[9px] font-bold tracking-[0.5px] text-muted">
              Latency
            </span>
          </div>
          <div class="flex items-center gap-2 text-[10px] font-mono tabular-nums">
            <div class="flex items-center gap-1">
              <span class="text-[9px] text-muted">IN</span>
              <span class="text-amber">
                {Number.isFinite(s.oneWayLatencyMs)
                  ? s.oneWayLatencyMs.toFixed(2)
                  : "—"}
              </span>
              <span class="text-muted">ms</span>
            </div>
            <span class="text-muted">/</span>
            <div class="flex items-center gap-1">
              <span class="text-[9px] text-muted">OUT</span>
              <span class="text-amber">
                {Number.isFinite(s.roundTripLatencyMs)
                  ? s.roundTripLatencyMs.toFixed(2)
                  : "—"}
              </span>
              <span class="text-muted">ms</span>
            </div>
            <span class="text-muted">/</span>
            <div class="flex items-center gap-1">
              <span class="text-[9px] text-muted">TOT</span>
              <span class="text-amber">
                {Number.isFinite(s.roundTripLatencyMs)
                  ? s.roundTripLatencyMs.toFixed(2)
                  : "—"}
              </span>
              <span class="text-muted">ms</span>
            </div>
          </div>
        </div>

        {/* Buffer size */}
        <div class="mb-2 rounded border border-line-soft p-2">
          <div class="mb-1 flex items-center justify-between">
            <span class="text-[9px] font-bold tracking-[0.5px] text-muted uppercase">
              Buffer size
            </span>
            <span class="text-[10px] text-amber tabular-nums">
              {s.bufferFrames} frames
            </span>
          </div>
          <select
            class="w-full rounded border border-line bg-[#22242b] px-2 py-1 text-[10px] text-text"
            value={s.bufferFrames}
            onChange={handleBufferChange}
            title="Change I/O buffer size"
          >
            {bufferSizeOptions.value.map((v) => (
              <option key={v} value={v}>
                {v} frames
              </option>
            ))}
          </select>
        </div>

        {/* Models browser link */}
        <button
          class="models-btn flex w-full items-center justify-center gap-1.5 rounded border border-line px-2.5 py-1.5 text-[10px] font-semibold tracking-[0.6px] uppercase text-muted hover:border-line-hi hover:text-text"
          onClick={() => {
            onClose();
            openModels();
          }}
          title="Browse, filter, inspect and download models"
          aria-label="Open the model browser"
        >
          <svg
            class="w-3.5 h-3.5"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            stroke-width="1.6"
          >
            <rect
              x="1"
              y="1"
              width="14"
              height="14"
              rx="3"
              stroke="currentColor"
              fill="none"
            />
            <line x1="3" y1="8" x2="13" y2="8" stroke="currentColor" />
            <line x1="6" y1="3" x2="6" y2="8" stroke="currentColor" />
            <line x1="11" y1="3" x2="11" y2="8" stroke="currentColor" />
          </svg>
          <span>Models Browser</span>
        </button>
      </div>
    </>
  );
}
