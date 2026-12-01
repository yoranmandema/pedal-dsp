import { useEffect, useRef } from "preact/hooks";
import { addBlockAt, addBlockFor, blockQuery, state } from "../state";
import { BlockList, groupBlocks, type BlockEntry } from "./BlockList";
import { emptyNote, modalBackdrop, modalFoot, modalHead, modalShell, modalTitle, navBtn, textField } from "../ui";

/** Focus back on the grid cell the picker was opened for. After an add the
 *  cell holds the new block, which carries the same `data-channel-id` /
 *  `data-col`, so the query finds whichever element is there now. Without it,
 *  closing the modal drops focus on the page body. */
function focusCell(channel: string, col: number): void {
  // A slow engine reply can land after the user already opened the picker on
  // another cell; never steal focus from that newer picker.
  if (addBlockFor.value) return;
  document
    .querySelector<HTMLElement>(`.grid-canvas [data-channel-id="${channel}"][data-col="${col}"]`)
    ?.focus();
}

/**
 * The add-block picker: search the registry and add the chosen block into the
 * grid cell it was opened for (`addBlockFor`). Rendered by `AddBlockModal`
 * inside a fixed, centred backdrop.
 */
export function AddBlockPicker() {
  const s = state.value;
  const target = addBlockFor.value;
  const inputRef = useRef<HTMLInputElement>(null);

  // Autofocus the search field whenever the picker opens, and make Escape
  // dismiss it from anywhere (the field is focused, but a global listener also
  // catches the key when focus has moved into the list).
  useEffect(() => {
    if (!target) return;
    const t = setTimeout(() => inputRef.current?.focus(), 0);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        addBlockFor.value = null;
        focusCell(target.channel, target.col);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      clearTimeout(t);
      window.removeEventListener("keydown", onKey);
    };
  }, [target?.channel, target?.col]);

  if (!target || !s) return null;

  const groups = groupBlocks(s.registry, blockQuery.value);
  const count = groups.reduce((n, g) => n + g.blocks.length, 0);
  const channelName = s.channels.find((c) => c.id === target.channel)?.name ?? "channel";
  const where = `${channelName} · Slot ${target.col + 1}`;

  const pick = async (b: BlockEntry) => {
    // A double-click can deliver its second click before the modal has
    // unmounted; only the first one may add a block.
    if (addBlockFor.value !== target) return;
    addBlockFor.value = null;
    await addBlockAt(target.channel, b, target.col);
    focusCell(target.channel, target.col);
  };

  return (
    <div
      class={`${modalShell} modalShell modal picker w-[520px]`}
      role="dialog"
      aria-label={`Add block to ${where}`}
      onClick={(e) => e.stopPropagation()}
    >
      <header class={`${modalHead} modalHead modal-head`}>
        <h2 class={`${modalTitle} modalTitle modal-title`}>Add block</h2>
        <span
          class="picker-channel px-2 py-0.5 text-[10px] tracking-[0.8px] uppercase text-muted border border-line rounded-full whitespace-nowrap"
          title={`Adding to ${where}`}
        >
          {where}
        </span>
        <button
          class={`${navBtn} navBtn nav`}
          onClick={() => {
            addBlockFor.value = null;
            focusCell(target.channel, target.col);
          }}
          title="Close"
        >
          ×
        </button>
      </header>

      <input
        class={`${textField} textField picker-search mx-3.5 my-3 px-2.5 py-2`}
        ref={inputRef}
        type="search"
        placeholder="Search blocks…"
        value={blockQuery.value}
        title="Filter the block list by name or type"
        onInput={(e) => {
          blockQuery.value = (e.target as HTMLInputElement).value;
        }}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault();
          const first = groups[0]?.blocks[0];
          if (first) void pick(first);
        }}
      />

      <div class="picker-body flex-1 overflow-y-auto px-2.5 pb-3">
        {groups.length === 0 ? (
          <div class={`${emptyNote} editor-empty emptyNote`}>No blocks match "{blockQuery.value.trim()}".</div>
        ) : (
          <BlockList groups={groups} onSelect={(b) => void pick(b)} />
        )}
      </div>

      <footer class={`${modalFoot} modalFoot modal-foot picker-foot justify-between`}>
        <span class="picker-meta text-[10px] text-muted">
          {count} block{count === 1 ? "" : "s"}
        </span>
        <span class="picker-meta text-[10px] text-muted">Enter adds the first · Esc closes</span>
      </footer>
    </div>
  );
}

/** The picker's fixed, centred backdrop. A click on the backdrop closes it. */
export function AddBlockModal() {
  const target = addBlockFor.value;
  if (!target) return null;
  return (
    <div
      class={`${modalBackdrop} modalBackdrop modal-backdrop grid place-items-center`}
      onClick={() => {
        addBlockFor.value = null;
        focusCell(target.channel, target.col);
      }}
    >
      <AddBlockPicker />
    </div>
  );
}
