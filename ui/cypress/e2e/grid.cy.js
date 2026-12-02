// The 4 × 8 grid canvas (docs/design/ui-grid-port.md §2–§4): geometry, empty
// cells, blocks, channel headers, the row wires, and the drag/keyboard
// gestures I1–I5 and I11.
//
// Default seed (`chain`):  row 0 = amp@0, delay@1, locked(Reverb, bypassed)@2
//                          row 1 = drive@0, voices@1, looper@2
//                          rows 2 and 3 empty; ch1 + ch2 fed from the input.

const COL_W = 116;
const ROW_H = 112;
const colX = (c) => 160 + c * COL_W + COL_W / 2;
const rowY = (r) => r * ROW_H + ROW_H / 2;

/** Dispatch an HTML5 drag event carrying `dt` on `el`. */
function drag(el, type, dt, opts = {}) {
  const win = el.ownerDocument.defaultView;
  el.dispatchEvent(new win.DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, ...opts }));
}

/** Dispatch a pointer event on `target` (an element or the window). */
function pointer(target, type, x, y, pointerType = "touch") {
  const win = target.ownerDocument ? target.ownerDocument.defaultView : target;
  target.dispatchEvent(
    new win.PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, pointerType, clientX: x, clientY: y }),
  );
}

/** Centre of an element in viewport coordinates. */
function centre(el) {
  const r = el.getBoundingClientRect();
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
}

/** Drag a rack row onto the grid element at (row, col) with the mouse (HTML5). */
function dragRackTo(name, row, col) {
  cy.contains(".rack-item", new RegExp(`^${name}$`)).then(($row) => {
    const win = $row[0].ownerDocument.defaultView;
    const dt = new win.DataTransfer();
    drag($row[0], "dragstart", dt);
    cy.cell(row, col).then(($cell) => {
      drag($cell[0], "dragenter", dt);
      drag($cell[0], "dragover", dt);
      drag($cell[0], "drop", dt);
      drag($row[0], "dragend", dt);
    });
  });
}

/** Drag a placed block onto the grid element at (row, col) with the mouse (HTML5). */
function dragBlockTo(blockId, row, col) {
  cy.get(`.block-card[data-block-id="${blockId}"]`).then(($b) => {
    const win = $b[0].ownerDocument.defaultView;
    const dt = new win.DataTransfer();
    drag($b[0], "dragstart", dt);
    cy.cell(row, col).then(($cell) => {
      drag($cell[0], "dragenter", dt);
      drag($cell[0], "dragover", dt);
      drag($cell[0], "drop", dt);
      drag($b[0], "dragend", dt);
    });
  });
}

describe("grid canvas", () => {
  beforeEach(() => cy.boot());

  it("renders 4 channel headers and all 32 cell positions on the geometry", () => {
    cy.get(".channel-header").should("have.length", 4);
    cy.get(".channel-number")
      .then(($n) => [...$n].map((el) => el.textContent.trim()))
      .should("deep.equal", ["1", "2", "3", "4"]);
    cy.get(".grid-canvas").then(($c) => {
      const canvas = $c[0].getBoundingClientRect();
      expect(canvas.width).to.be.closeTo(1150, 0.5);
      expect(canvas.height).to.be.closeTo(448, 0.5);
      const items = $c[0].querySelectorAll(".grid-cell, .block-card");
      expect(items.length).to.equal(32);
      const seen = new Set();
      for (const el of items) {
        const row = Number(el.dataset.row);
        const col = Number(el.dataset.col);
        seen.add(`${row}:${col}`);
        const r = el.getBoundingClientRect();
        expect(r.left - canvas.left, `${row}:${col} x`).to.be.closeTo(colX(col) - 46, 0.5);
        expect(r.top - canvas.top, `${row}:${col} y`).to.be.closeTo(rowY(row) - 30, 0.5);
        expect(r.width).to.be.closeTo(92, 0.5);
        expect(r.height).to.be.closeTo(60, 0.5);
      }
      expect(seen.size).to.equal(32);
    });
  });

  it("places a seeded block's box at colX−46, rowY−30", () => {
    cy.get(".grid-canvas").then(($c) => {
      const canvas = $c[0].getBoundingClientRect();
      cy.get('.block-card[data-block-id="delay"]').then(($b) => {
        const r = $b[0].getBoundingClientRect();
        expect(r.left - canvas.left).to.be.closeTo(colX(1) - 46, 0.5);
        expect(r.top - canvas.top).to.be.closeTo(rowY(0) - 30, 0.5);
      });
    });
  });

  it("labels blocks and empty cells for assistive tech", () => {
    cy.get('.block-card[data-block-id="amp"]')
      .should("have.attr", "aria-label", "Amp, channel 1, slot 1")
      .and("have.attr", "tabindex", "0");
    cy.cell(2, 4).should("match", "button.grid-cell").and("have.attr", "aria-label", "Channel 3, slot 5, empty");
  });

  it("I1: dropping a tray block on an empty cell adds it there and selects it", () => {
    dragRackTo("Overdrive", 2, 3);
    cy.sent("addBlock").should((calls) => {
      expect(calls).to.have.length(1);
      expect(calls[0]).to.include({ channel: "ch3", type: "dist.overdrive", col: 3 });
    });
    cy.cell(2, 3).should("have.class", "block-card").and("have.class", "selected").and("contain", "Overdrive");
    cy.get(".editor-name").should("contain", "Overdrive");
  });

  it("I2: dropping a block on an empty cell in another row moves it there", () => {
    dragBlockTo("delay", 3, 5);
    cy.sent("placeBlock").should((calls) => {
      expect(calls).to.deep.equal([{ channel: "ch1", block: "delay", toChannel: "ch4", col: 5 }]);
    });
    cy.get('.block-card[data-block-id="delay"]').should("have.attr", "data-row", "3").and("have.attr", "data-col", "5");
    cy.cell(0, 1).should("have.class", "grid-cell");
  });

  it("highlights only empty cells as drop targets and clears it on leave", () => {
    cy.contains(".rack-item", /^Reverb$/).then(($row) => {
      const win = $row[0].ownerDocument.defaultView;
      const dt = new win.DataTransfer();
      drag($row[0], "dragstart", dt);
      cy.cell(2, 0).then(($cell) => {
        drag($cell[0], "dragenter", dt);
        drag($cell[0], "dragover", dt);
      });
      cy.cell(2, 0).should("have.class", "drop-over").find(".cell-indicator").should(($i) => {
        expect($i[0].getBoundingClientRect().width).to.be.closeTo(92, 1);
      });
      cy.cell(2, 0).then(($cell) => drag($cell[0], "dragleave", dt, { relatedTarget: $cell[0].ownerDocument.body }));
      cy.get(".drop-over").should("not.exist");
      drag($row[0], "dragend", dt);
    });
  });

  it("an occupied cell shows no drop styling and ignores the drop", () => {
    cy.contains(".rack-item", /^Reverb$/).then(($row) => {
      const win = $row[0].ownerDocument.defaultView;
      const dt = new win.DataTransfer();
      drag($row[0], "dragstart", dt);
      cy.get('.block-card[data-block-id="amp"]').then(($b) => {
        drag($b[0], "dragenter", dt);
        drag($b[0], "dragover", dt);
        cy.get(".drop-over").should("not.exist");
        drag($b[0], "drop", dt);
        drag($row[0], "dragend", dt);
      });
    });
    dragBlockTo("drive", 0, 0); // onto Amp
    cy.get(".block-card").should("have.length", 6);
    cy.sent("addBlock").should("have.length", 0);
    cy.sent("placeBlock").should("have.length", 0);
    cy.get('.block-card[data-block-id="drive"]').should("have.attr", "data-row", "1");
  });

  it("I3: click, Enter and Space select a block", () => {
    cy.get('.block-card[data-block-id="amp"]').click().should("have.class", "selected");
    cy.get(".editor-name").should("contain", "Amp");
    cy.get('.block-card[data-block-id="delay"]').focus().trigger("keydown", { key: "Enter" });
    cy.get('.block-card[data-block-id="delay"]').should("have.class", "selected");
    cy.get('.block-card[data-block-id="drive"]').focus().trigger("keydown", { key: " " });
    cy.get('.block-card[data-block-id="drive"]').should("have.class", "selected");
    cy.get(".block-card.selected").should("have.length", 1);
  });

  it("draws the selection ring inline, unclipped, in the category colour", () => {
    cy.get('.block-card[data-block-id="amp"]').click();
    cy.get(".block-card.selected").should(($b) => {
      const shadow = getComputedStyle($b[0]).boxShadow;
      // ring-offset (2 px, background colour) + ring (2 px more, category colour)
      expect(shadow).to.match(/0px 0px 0px 2px/);
      expect(shadow).to.match(/0px 0px 0px 4px/);
    });
    cy.get(".selection-ring").should("not.exist");
  });

  it("I4: a background click or Escape clears the selection", () => {
    cy.selectBlock(0, 0);
    cy.get(".grid-canvas").click(20, 440);
    cy.get(".block-card.selected").should("not.exist");
    cy.get(".editor-empty").should("exist");

    cy.selectBlock(1, 0);
    cy.get("body").trigger("keydown", { key: "Escape" });
    cy.get(".block-card.selected").should("not.exist");
  });

  it("I5: Delete and Backspace remove the selected block", () => {
    cy.selectBlock(0, 1);
    cy.get("body").trigger("keydown", { key: "Delete" });
    cy.get('.block-card[data-block-id="delay"]').should("not.exist");
    cy.cell(0, 1).should("have.class", "grid-cell");
    cy.get(".editor-empty").should("exist");

    cy.selectBlock(1, 0);
    cy.get("body").trigger("keydown", { key: "Backspace" });
    cy.get('.block-card[data-block-id="drive"]').should("not.exist");
  });

  it("I5: Delete inside a text field does not remove the selected block", () => {
    cy.selectBlock(0, 0);
    cy.get(".app").then(($app) => {
      const input = $app[0].ownerDocument.createElement("input");
      $app[0].appendChild(input);
      input.dispatchEvent(new input.ownerDocument.defaultView.KeyboardEvent("keydown", { key: "Delete", bubbles: true }));
    });
    cy.get('.block-card[data-block-id="amp"]').should("exist");
    cy.sent("removeBlock").should("have.length", 0);
  });

  it("shows a toast when the engine refuses a removal and keeps the block", () => {
    // The seeded `locked` block always refuses `removeBlock`.
    cy.get('.block-card[data-block-id="locked"]').click();
    cy.get("body").trigger("keydown", { key: "Delete" });
    cy.get(".toast").should("contain", "no such block");
    cy.get('.block-card[data-block-id="locked"]').should("exist").and("have.class", "bypass");
    cy.get(".toast").click();
    cy.get(".toast").should("not.exist");
  });

  it("clicking an empty cell opens the picker for that exact cell", () => {
    cy.cell(2, 4).click();
    cy.get(".modal.picker").should("be.visible");
    cy.get(".picker-channel").should("have.text", "Channel 3 · Slot 5");
    cy.contains(".picker .rack-item", /^Overdrive$/).click();
    cy.get(".modal.picker").should("not.exist");
    cy.sent("addBlock").should((calls) => {
      expect(calls[0]).to.include({ channel: "ch3", type: "dist.overdrive", col: 4 });
    });
    cy.cell(2, 4).should("have.class", "block-card").and("have.class", "selected").and("have.focus");
  });

  it("an empty cell places the tray's keyboard-selected block instead of opening the picker", () => {
    cy.contains(".rack-item", /^Delay$/).trigger("keydown", { key: "Enter" });
    cy.contains(".rack-item", /^Delay$/).should("have.attr", "aria-pressed", "true");
    cy.cell(3, 6).click();
    cy.get(".modal.picker").should("not.exist");
    cy.cell(3, 6).should("have.class", "block-card").and("contain", "Delay");
    // The choice is consumed.
    cy.contains(".rack-item", /^Delay$/).should("have.attr", "aria-pressed", "false");
  });

  it("does not bubble a cell or block click into a background deselect", () => {
    cy.selectBlock(0, 0);
    cy.get('.block-card[data-block-id="delay"]').click();
    cy.get('.block-card[data-block-id="delay"]').should("have.class", "selected");
  });
});

describe("grid canvas: channel headers (I11)", () => {
  beforeEach(() => cy.boot());

  it("IN toggles only the <in> source and lights the input node", () => {
    cy.get('.row-in[data-row="2"]').should("have.attr", "data-on", "false");
    cy.get('.channel-header[data-row="2"] .channel-in').should("have.attr", "aria-pressed", "false").click();
    cy.sent("setSources").should((calls) => {
      expect(calls).to.deep.equal([{ channel: "ch3", sources: ["<in>"] }]);
    });
    cy.get('.row-in[data-row="2"]').should("have.attr", "data-on", "true");
    cy.get('.channel-header[data-row="2"] .channel-in').should("have.attr", "aria-pressed", "true");
    cy.get('.row-out[data-row="2"]').should("have.attr", "data-live", "true");

    cy.get('.channel-header[data-row="0"] .channel-in').click();
    cy.sent("setSources").its(1).should("deep.equal", { channel: "ch1", sources: [] });
    cy.get('.row-live[data-row="0"]').should("not.exist");
  });

  it("mute dims the row's wire and empties its output node", () => {
    cy.get('.row-out[data-row="0"]').should("have.attr", "data-live", "true");
    cy.get('.row-live[data-row="0"]').should("have.attr", "stroke-opacity", "0.9");
    cy.get('.channel-header[data-row="0"] .channel-mute').should("have.attr", "aria-pressed", "false").click();
    cy.sent("setMute").should("deep.equal", [{ channel: "ch1", muted: true }]);
    cy.get('.channel-header[data-row="0"] .channel-mute').should("have.attr", "aria-pressed", "true");
    cy.get('.row-live[data-row="0"]').should("have.attr", "stroke-opacity", "0.3");
    cy.get('.row-out[data-row="0"]').should("have.attr", "data-live", "false").and("have.attr", "fill", "var(--color-bg)");
    cy.get('.grid-row[data-row="0"] .wire-flow').should("not.exist");
  });

  it("trim follows the keyboard in 0.5 dB steps", () => {
    cy.get('.channel-header[data-row="0"] [role=slider]')
      .should("have.attr", "aria-valuenow", "-3")
      .and("contain", "−3.0 dB")
      .focus()
      .trigger("keydown", { key: "ArrowUp" });
    cy.sent("setMasterVolume").should("deep.equal", [{ channel: "ch1", value: -2.5 }]);
    cy.get('.channel-header[data-row="0"] [role=slider]').should("have.attr", "aria-valuenow", "-2.5");
    cy.get('.channel-header[data-row="0"] [role=slider]').trigger("keydown", { key: "End" });
    cy.get('.channel-header[data-row="0"] [role=slider]').should("contain", "+12.0 dB");
  });

  it("trim drags vertically, one request per frame, and double-click resets", () => {
    cy.get('.channel-header[data-row="1"] [role=slider]').then(($t) => {
      const el = $t[0];
      const { x, y } = centre(el);
      pointer(el, "pointerdown", x, y, "mouse");
      for (let i = 1; i <= 10; i++) pointer(el, "pointermove", x, y - i * 2, "mouse"); // −20 px = +5 dB
      pointer(el, "pointerup", x, y - 20, "mouse");
    });
    cy.get('.channel-header[data-row="1"] [role=slider]').should("have.attr", "aria-valuenow", "5");
    cy.sent("setMasterVolume").should((calls) => {
      // Ten moves inside one frame collapse into far fewer requests.
      expect(calls.length).to.be.at.least(1).and.at.most(3);
      expect(calls[calls.length - 1]).to.deep.equal({ channel: "ch2", value: 5 });
    });
    cy.get('.channel-header[data-row="1"] [role=slider]').dblclick();
    cy.get('.channel-header[data-row="1"] [role=slider]').should("have.attr", "aria-valuenow", "0");
  });
});

describe("grid canvas: touch", () => {
  beforeEach(() => cy.boot());

  it("I1 on touch: long-press a tray row and lift over an empty cell", () => {
    cy.contains(".rack-item", /^Reverb$/).then(($row) => {
      const win = $row[0].ownerDocument.defaultView;
      pointer($row[0], "pointerdown", 100, 100);
      cy.wait(450, { log: false }).then(() => {
        cy.cell(1, 5).then(($c) => {
          const { x, y } = centre($c[0]);
          pointer(win, "pointermove", x, y);
          cy.cell(1, 5).should("have.class", "drop-over");
          cy.then(() => pointer(win, "pointerup", x, y));
        });
      });
    });
    cy.cell(1, 5).should("have.class", "block-card").and("contain", "Reverb").and("have.class", "selected");
    cy.sent("addBlock").its(0).should("include", { channel: "ch2", col: 5 });
  });

  it("I1 on touch: lifting over an occupied cell or outside the grid does nothing", () => {
    cy.contains(".rack-item", /^Reverb$/).then(($row) => {
      const win = $row[0].ownerDocument.defaultView;
      pointer($row[0], "pointerdown", 100, 100);
      cy.wait(450, { log: false }).then(() => {
        cy.get('.block-card[data-block-id="amp"]').then(($b) => {
          const { x, y } = centre($b[0]);
          pointer(win, "pointermove", x, y);
          pointer(win, "pointerup", x, y);
        });
      });
    });
    cy.sent("addBlock").should("have.length", 0);
    cy.get(".block-card").should("have.length", 6);
  });

  it("I2 on touch: long-press a block, drag it to an empty cell in another row", () => {
    cy.get('.block-card[data-block-id="amp"]').then(($b) => {
      const el = $b[0];
      const from = centre(el);
      pointer(el, "pointerdown", from.x, from.y);
      cy.wait(450, { log: false }).then(() => {
        cy.cell(2, 6).then(($c) => {
          const to = centre($c[0]);
          pointer(el, "pointermove", to.x, to.y);
          cy.get(".drag-ghost").should("be.visible").and("contain", "Amp");
          cy.cell(2, 6).should("have.class", "drop-over");
          cy.then(() => pointer(el, "pointerup", to.x, to.y));
        });
      });
    });
    cy.get(".drag-ghost").should("not.exist");
    cy.sent("placeBlock").should("deep.equal", [{ channel: "ch1", block: "amp", toChannel: "ch3", col: 6 }]);
    cy.get('.block-card[data-block-id="amp"]').should("have.attr", "data-row", "2").and("have.attr", "data-col", "6");
  });

  it("a touch press that moves before the long press is not a drag", () => {
    cy.get('.block-card[data-block-id="amp"]').then(($b) => {
      const el = $b[0];
      const { x, y } = centre(el);
      pointer(el, "pointerdown", x, y);
      pointer(el, "pointermove", x + 40, y + 40);
      cy.wait(450, { log: false }).then(() => pointer(el, "pointerup", x + 40, y + 40));
    });
    cy.get(".drag-ghost").should("not.exist");
    cy.sent("placeBlock").should("have.length", 0);
  });
});

describe("grid canvas: wires and splits (grid seed)", () => {
  before(() => cy.seed("grid"));
  after(() => cy.seed("chain"));
  beforeEach(() => cy.boot());

  it("starts a row's live wire at its left-most split target when IN is off", () => {
    // ch2 has no IN; route1 (Tone Stack → Pitch Delay) feeds col 4.
    cy.get('.row-live[data-row="1"]').should("have.attr", "x1", String(colX(4) - 46));
    cy.get('.row-live[data-row="0"]').should("have.attr", "x1", "138");
    cy.get('.row-live[data-row="2"]').should("not.exist");
    cy.get('.row-out[data-row="2"]').should("have.attr", "data-live", "false");
  });

  it("draws existing routings as static cables from the source anchor", () => {
    cy.get('.grid-cable[data-routing-id="route1"]').should("exist").within(() => {
      cy.get("path").should("have.length", 3);
      cy.get("path").eq(1).should("have.attr", "d", `M${colX(3) + 54} ${rowY(0)} C${colX(3) + 54 + 30} ${rowY(0)}, ${colX(4) - 46 - 30} ${rowY(1)}, ${colX(4) - 46} ${rowY(1)}`);
      cy.get("circle").should("have.attr", "cx", String(colX(3) + 54));
    });
  });

  it("drops the cable when a move invalidates the split", () => {
    // Pitch Delay to col 2 of row 1: dest.col ≤ source.col → the engine prunes it.
    dragBlockTo("pitchdelay", 1, 2);
    cy.get('.block-card[data-block-id="pitchdelay"]').should("have.attr", "data-col", "2");
    cy.get(".grid-cable").should("not.exist");
  });
});

describe("grid canvas: narrow window", () => {
  it("keeps the canvas at 1:1 and scrolls it inside its panel", () => {
    cy.viewport(800, 600);
    cy.boot();
    cy.get(".grid-canvas").should(($c) => {
      expect($c[0].getBoundingClientRect().width).to.be.closeTo(1150, 0.5);
    });
    cy.get(".chain-panel").should(($p) => {
      expect($p[0].scrollWidth).to.be.greaterThan($p[0].clientWidth);
    });
    cy.document().then((doc) => {
      expect(doc.documentElement.scrollWidth).to.be.at.most(doc.documentElement.clientWidth);
    });
  });
});
