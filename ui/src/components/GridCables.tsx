import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { Block, Channel, Routing } from "../protocol.ts";
import { removeRouting, setEnabled, setGain } from "../state.ts";
import { BLOCK_W, CANVAS_H, CANVAS_W, blockPositions, cablePath, colX, rowY } from "../grid/geometry.ts";

/* ------------------------------------------------------------------ */
/*  Context menu                                                     */
/* ------------------------------------------------------------------ */

interface ContextMenuProps {
  routing: Routing;
  onClose: () => void;
}

function ContextMenu({ routing, onClose }: ContextMenuProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const gainRef = useRef<HTMLInputElement>(null);

  const gainDisplay = (v: number): string =>
    v >= 0 ? `+${v.toFixed(1)}` : `−${Math.abs(v).toFixed(1)}`;

  const handleGainApply = useCallback(
    (ev: Event) => {
      ev.stopPropagation();
      const target = ev.target as HTMLInputElement | HTMLRangeElement;
      const raw = target.value.trim();
      const val = parseFloat(raw);
      if (!Number.isNaN(val)) {
        // Clamp to the motor-controlled range: −24 dB through +12 dB.
        const clamped = Math.min(12, Math.max(-24, val));
        setGain(routing.id, clamped);
      }
      onClose();
    },
    [routing.id, onClose]
  );

  const handleGainKeyDown = useCallback(
    (ev: KeyboardEvent) => {
      if (ev.key === "Enter") {
        const target = ev.target as HTMLInputElement | HTMLRangeElement;
        const raw = target.value.trim();
        const val = parseFloat(raw);
        if (!Number.isNaN(val)) {
          // Clamp to the motor-controlled range: −24 dB through +12 dB.
          const clamped = Math.min(12, Math.max(-24, val));
          setGain(routing.id, clamped);
        }
        onClose();
      }
    },
    [routing.id, onClose]
  );

  const handleToggle = useCallback(
    (enabled: boolean) => {
      setEnabled(routing.id, enabled);
      onClose();
    },
    [routing.id, onClose]
  );

  const handleDelete = useCallback(
    (ev: Event) => {
      ev.stopPropagation();
      removeRouting(routing.id);
      onClose();
    },
    [routing.id, onClose]
  );

  return (
    <div
      ref={wrapperRef}
      role="menu"
      className="absolute z-50 w-56 rounded-lg border border-[#1a1a1f] bg-[#121216] py-1 text-xs shadow-lg shadow-black/60"
      tabIndex={-1}
    >
      <div className="mb-1 px-3 pb-1 font-medium text-[#a0a0a8]">
        {routing.source.channel} → {routing.dest.channel}
      </div>

      <div className="flex items-center gap-1.5 px-3 py-1">
        <span className="text-[#606068]">Gain</span>
        <input
          ref={gainRef}
          className="w-16 rounded border border-[#1a1a1f] bg-[#0a0a0c] px-1.5 py-0.5 text-right font-mono text-[#e8a33d] focus:outline-none focus:ring-1 focus:ring-[#e8a33d]/60"
          defaultValue={gainDisplay(routing.gain)}
          onKeyDown={handleGainKeyDown}
        />
        <span className="text-[#606068]">dB</span>
        <input
          id="gain-slider"
          ref={gainRef}
          type="range"
          min="-24"
          max="12"
          step="0.1"
          value={gainDisplay(routing.gain)}
          className="mr-5 h-9 w-16 accent-[#e8a33d]"
          aria-label="Gain in dB"
          tabIndex={0}
          onKeyDown={handleGainKeyDown}
        />
        <span className="text-[#606068]">✓</span>
      </div>

      <div className="h-px bg-[#1a1a1f]" />

      <button
        role="menuitem"
        className="w-full px-3 py-1.5 text-left hover:bg-[#1a1a1f]"
        onClick={() => handleToggle(false)}
      >
        {routing.enabled ? "Disable" : "Enable"}
      </button>
      <div className="h-px bg-[#1a1a1f]" />
      <button
        role="menuitem"
        className="w-full px-3 py-1.5 text-left hover:bg-[#1a1a1f]"
        onClick={handleDelete}
      >
        Delete
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Main component                                                   */
/* ------------------------------------------------------------------ */

interface GridCablesProps {
  routings: Routing[];
  channels: Channel[];
  blocks: Record<string, Block>;
  hoveredId: string | null;
  onHover: (id: string | null) => void;
  onRemove: (id: string) => void;
  onMenu: (id: string) => void;
  isDragging: boolean;
  dragSource: { channel: string; block: string } | null;
  dragPreview: { x1: number; y1: number; x2: number; y2: number } | null;
  validTargetIds: string[];
}

export default function GridCables({
  routings,
  channels,
  blocks,
  hoveredId,
  onHover,
  onRemove: onRemoveRouting,
  onMenu: onMenuRouting,
  isDragging,
  dragSource,
  dragPreview,
  validTargetIds: _validTargetIds,
}: GridCablesProps) {
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null);

  // Resolve block id → {row, col} once
  const positions = useRef(blockPositions(channels));

  // Anchor helper — matches splitAnchors() from geometry.ts
  const getAnchor = useCallback(
    (src: { row: number; col: number }, dst: { row: number; col: number }) => ({
      x1: colX(src.col) + BLOCK_W / 2 + 8, // HANDLE_DX = 8
      y1: rowY(src.row),
      x2: colX(dst.col) - BLOCK_W / 2,
      y2: rowY(dst.row),
    }),
    []
  );

  // Close menu on outside click
  useEffect(() => {
    if (!menuOpenId) return;
    const handler = () => setMenuOpenId(null);
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [menuOpenId]);

  // Determine SVG dimensions
  const svgWidth = CANVAS_W;
  const svgHeight = CANVAS_H;

  return (
    <div className="relative" style={{ width: svgWidth, height: svgHeight }}>
      <svg
        className="absolute inset-0"
        width={svgWidth}
        height={svgHeight}
        style={{ pointerEvents: "none" }}
        aria-hidden="true"
      >
        {/* Cables layer (visual) */}
        <g className="cables-layer">
          {routings.map((r) => {
            const srcPos = positions.current.get(r.source.block);
            const dstPos = positions.current.get(r.dest.block);
            if (!srcPos || !dstPos) return null;
            const a = getAnchor(srcPos, dstPos);
            const path = cablePath(a.x1, a.y1, a.x2, a.y2);
            const isHovered = hoveredId === r.id;

            return (
              <g
                key={r.id}
                className="cable-group"
                style={{ pointerEvents: "auto" }}
                data-routing-id={r.id}
              >
                {/* Halo */}
                <path
                  d={path}
                  fill="none"
                  stroke="var(--color-bg)"
                  strokeWidth={6}
                  strokeLinecap="round"
                  style={{ opacity: r.enabled ? 1 : 0.35 }}
                />
                {/* Wire */}
                <path
                  d={path}
                  fill="none"
                  stroke="var(--color-wire)"
                  strokeLinecap="round"
                  className={`wire ${isHovered ? "wire-hovered" : ""}`}
                  style={{ opacity: r.enabled ? 1 : 0.35 }}
                />
                {/* Flow overlay (enabled only) */}
                {r.enabled && (
                  <path
                    d={path}
                    fill="none"
                    stroke="var(--color-bg)"
                    strokeWidth={2}
                    className="wire-flow"
                  />
                )}
                {/* Source dot */}
                <circle
                  cx={a.x1}
                  cy={a.y1}
                  r={4}
                  fill="var(--color-wire)"
                  style={{ opacity: r.enabled ? 1 : 0.35 }}
                />
              </g>
            );
          })}
        </g>

        {/* Hit paths layer (interaction) */}
        <g className="hit-paths-layer" style={{ pointerEvents: "auto" }}>
          {routings.map((r) => {
            const srcPos = positions.current.get(r.source.block);
            const dstPos = positions.current.get(r.dest.block);
            if (!srcPos || !dstPos) return null;
            const a = getAnchor(srcPos, dstPos);
            const path = cablePath(a.x1, a.y1, a.x2, a.y2);
            const srcLabel = blocks[r.source.block]?.name ?? r.source.block;
            const dstLabel = blocks[r.dest.block]?.name ?? r.dest.block;
            const srcCh = parseInt(r.source.channel, 10);
            const dstCh = parseInt(r.dest.channel, 10);

            return (
              <path
                key={`hit-${r.id}`}
                d={path}
                fill="none"
                stroke="transparent"
                strokeWidth={14}
                strokeLinecap="round"
                style={{
                  pointerEvents: "stroke",
                  cursor: "pointer",
                }}
                tabIndex={0}
                aria-label={`Split from ${srcLabel} (ch ${srcCh}) to ${dstLabel} (ch ${dstCh})`}
                onPointerEnter={() => onHover(r.id)}
                onPointerLeave={() => onHover(null)}
                onClick={(e) => {
                  e.stopPropagation();
                  onRemoveRouting(r.id);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Delete" || e.key === "Backspace") {
                    e.stopPropagation();
                    onRemoveRouting(r.id);
                  } else if (e.key === "Enter") {
                    e.stopPropagation();
                    onMenuRouting(r.id);
                  }
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setMenuOpenId(r.id);
                }}
              />
            );
          })}
        </g>

        {/* Drag preview — dashed while dragging */}
        {isDragging && dragSource && dragPreview && (
          <path
            d={cablePath(dragPreview.x1, dragPreview.y1, dragPreview.x2, dragPreview.y2)}
            fill="none"
            stroke="var(--color-wire)"
            strokeWidth={2}
            strokeDasharray="4 4"
            strokeLinecap="round"
          />
        )}
      </svg>

      {/* Hint chip (hover) */}
      {hoveredId && (
        <div
          className="absolute top-0 right-0 px-2 py-1 text-xs rounded-bl-lg pointer-events-none"
          style={{
            background: "var(--color-panel-2)",
            color: "var(--color-muted)",
            fontSize: "10px",
            right: 8,
            top: 0,
          }}
        >
          ✕ click cable to remove
        </div>
      )}

      {/* Context menu overlay */}
      {menuOpenId && (() => {
        const r = routings.find((x) => x.id === menuOpenId);
        if (!r) return null;
        const srcPos = positions.current.get(r.source.block);
        const dstPos = positions.current.get(r.dest.block);
        if (!srcPos || !dstPos) return null;
        const a = getAnchor(srcPos, dstPos);
        const mx = (a.x1 + a.x2) / 2;
        const my = (a.y1 + a.y2) / 2;
        return (
          <div
            ref={(el: HTMLDivElement | null) => {
              if (el) el.setAttribute("data-menu-id", menuOpenId);
            }}
            className="absolute"
            style={{
              left: Math.max(4, mx - 112),
              top: Math.max(4, my - 60),
            }}
            onClick={(e) => e.stopPropagation()}
            onBlur={() => {
              // Delay close to let button clicks fire first
              setTimeout(() => setMenuOpenId(null), 150);
            }}
          >
            <ContextMenu
              routing={r}
              onClose={() => setMenuOpenId(null)}
            />
          </div>
        );
      })()}
    </div>
  );
}
