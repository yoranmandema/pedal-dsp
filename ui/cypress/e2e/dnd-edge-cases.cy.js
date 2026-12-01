// Drag-and-drop edge cases, the touch fallback and the keyboard alternative,
// on the grid canvas.
//
// The happy paths (tray → empty cell, block → empty cell, mouse and touch) are
// in `grid.cy.js`. This spec covers drops that are not well formed, drops that
// land nowhere, and the two non-mouse routes.

/** Build a DataTransfer carrying a block payload. */
function blockTransfer(win, payload) {
  const dt = new win.DataTransfer();
  dt.setData("application/x-block-type", JSON.stringify(payload));
  return dt;
}

/** Dispatch a drag event on `el` with `dt`. */
function drag(el, type, dt, opts = {}) {
  const win = el.ownerDocument.defaultView;
  el.dispatchEvent(new win.DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt, ...opts }));
}

/** A touch pointer event at (x, y) on `target` (element or window). */
function touch(target, type, x, y) {
  const win = target.ownerDocument ? target.ownerDocument.defaultView : target;
  target.dispatchEvent(
    new win.PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, pointerType: "touch", clientX: x, clientY: y }),
  );
}

describe("drop edge cases", () => {
  beforeEach(() => {
    cy.boot();
  });

  it("ignores a drop with no payload and warns", () => {
    cy.window().then((win) => {
      const warn = cy.stub(win.console, "warn");
      cy.cell(2, 0).then(($c) => drag($c[0], "drop", new win.DataTransfer()));
      cy.get(".block-card").should("have.length", 6);
      cy.then(() => expect(warn.calledWithMatch(/no block payload/)).to.be.true);
    });
  });

  it("ignores a drop whose payload is not a block and warns", () => {
    cy.window().then((win) => {
      const warn = cy.stub(win.console, "warn");
      const dt = new win.DataTransfer();
      dt.setData("text/plain", "just some text");
      cy.cell(2, 0).then(($c) => drag($c[0], "drop", dt));
      cy.get(".block-card").should("have.length", 6);
      cy.then(() => expect(warn.calledWithMatch(/no block payload/)).to.be.true);
    });
  });

  it("ignores a drop whose block type id is unknown and warns", () => {
    cy.window().then((win) => {
      const warn = cy.stub(win.console, "warn");
      cy.cell(2, 0).then(($c) => drag($c[0], "drop", blockTransfer(win, { type: "no.such.block", name: "Mystery" })));
      cy.get(".block-card").should("have.length", 6);
      cy.then(() => expect(warn.calledWithMatch(/unknown block type/)).to.be.true);
    });
  });

  it("ignores a plain-text drag in dragover (no drop styling)", () => {
    cy.window().then((win) => {
      const dt = new win.DataTransfer();
      dt.setData("text/plain", "hello");
      cy.cell(2, 0).then(($c) => {
        drag($c[0], "dragenter", dt);
        drag($c[0], "dragover", dt);
      });
      cy.get(".drop-over").should("not.exist");
    });
  });

  it("clears the dragging marker on dragend after a refused drop", () => {
    cy.window().then((win) => {
      const dt = blockTransfer(win, { type: "no.such.block", name: "Mystery" });
      cy.contains(".rack-item", /^Reverb$/).then(($row) => {
        const row = $row[0];
        drag(row, "dragstart", dt, { clientX: 100, clientY: 100 });
        expect(row.classList.contains("dragging")).to.be.true;
        cy.cell(2, 0).then(($c) => {
          drag($c[0], "drop", dt);
          expect(row.classList.contains("dragging")).to.be.true;
          drag(row, "dragend", dt);
          expect(row.classList.contains("dragging")).to.be.false;
        });
      });
      cy.get(".block-card").should("have.length", 6);
    });
  });

  it("clears the dragging marker on dragend after a cancelled drag", () => {
    cy.window().then((win) => {
      const dt = blockTransfer(win, { type: "time.reverb", name: "Reverb" });
      cy.contains(".rack-item", /^Reverb$/).then(($row) => {
        const row = $row[0];
        drag(row, "dragstart", dt, { clientX: 100, clientY: 100 });
        expect(row.classList.contains("dragging")).to.be.true;
        drag(row, "dragend", dt);
        expect(row.classList.contains("dragging")).to.be.false;
      });
      cy.get(".block-card").should("have.length", 6);
    });
  });

  it("does nothing when a drag is dropped outside the grid", () => {
    cy.window().then((win) => {
      const dt = blockTransfer(win, { type: "time.reverb", name: "Reverb" });
      cy.contains(".rack-item", /^Reverb$/).then(($row) => {
        const row = $row[0];
        drag(row, "dragstart", dt);
        cy.get(".editor").then(($editor) => drag($editor[0], "drop", dt, { clientX: 20, clientY: 20 }));
        cy.get(".grid-canvas").then(($c) => drag($c[0], "drop", dt, { clientX: 20, clientY: 20 }));
        drag(row, "dragend", dt);
      });
      cy.get(".block-card").should("have.length", 6);
      cy.sent("addBlock").should("have.length", 0);
    });
  });

  it("refuses a block-move drop on a cell that filled up during the drag", () => {
    cy.get('.block-card[data-block-id="drive"]').then(($b) => {
      const win = $b[0].ownerDocument.defaultView;
      const dt = new win.DataTransfer();
      drag($b[0], "dragstart", dt);
      // The drop lands on the Amp card (occupied): nothing happens.
      cy.get('.block-card[data-block-id="amp"]').then(($a) => drag($a[0], "drop", dt));
      drag($b[0], "dragend", dt);
    });
    cy.get('.block-card[data-block-id="drive"]').should("have.attr", "data-row", "1").and("not.have.class", "dragging");
    cy.sent("placeBlock").should("have.length", 0);
  });
});

describe("touch fallback", () => {
  beforeEach(() => {
    cy.boot();
  });

  /** Long-press the Reverb rack row, then drag to the grid element at (row, col) and lift. */
  function longPressDrop(row, col) {
    cy.contains(".rack-item", /^Reverb$/).then(($row) => {
      const win = $row[0].ownerDocument.defaultView;
      touch($row[0], "pointerdown", 100, 100);
      // Hold still past the 350 ms threshold; the timer is what starts the drag.
      cy.wait(450, { log: false }).then(() => {
        cy.cell(row, col).then(($c) => {
          const r = $c[0].getBoundingClientRect();
          const x = Math.round(r.left + r.width / 2);
          const y = Math.round(r.top + r.height / 2);
          touch(win, "pointermove", x, y);
          touch(win, "pointerup", x, y);
        });
      });
    });
  }

  it("adds a block after a long press and drag into an empty row", () => {
    longPressDrop(2, 0);
    cy.cell(2, 0).should("have.class", "block-card").and("contain", "Reverb");
  });

  it("adds into a populated row at the cell under the finger", () => {
    longPressDrop(0, 4);
    cy.cell(0, 4).should("have.class", "block-card").and("contain", "Reverb");
    cy.get('.block-card[data-row="0"]').should("have.length", 4);
  });

  it("does nothing when the touch drag is released outside the grid", () => {
    cy.contains(".rack-item", /^Reverb$/).then(($row) => {
      const win = $row[0].ownerDocument.defaultView;
      touch($row[0], "pointerdown", 100, 100);
      cy.wait(450, { log: false }).then(() => {
        touch(win, "pointermove", 20, 20);
        touch(win, "pointerup", 20, 20);
      });
    });
    cy.get(".block-card").should("have.length", 6);
    cy.sent("addBlock").should("have.length", 0);
  });

  it("does not start a drag when the press moves before the long press", () => {
    cy.contains(".rack-item", /^Reverb$/).then(($row) => {
      const win = $row[0].ownerDocument.defaultView;
      touch($row[0], "pointerdown", 100, 100);
      // Move out of the 10 px slop well before 350 ms: a scroll, not a drag.
      touch($row[0], "pointermove", 160, 160);
      cy.wait(500, { log: false }).then(() => {
        cy.cell(2, 0).then(($c) => {
          const r = $c[0].getBoundingClientRect();
          touch(win, "pointerup", r.left + 10, r.top + 10);
        });
      });
    });
    cy.cell(2, 0).should("have.class", "grid-cell");
  });
});

describe("keyboard insert", () => {
  beforeEach(() => {
    cy.boot();
  });

  /** Select a rack row with Enter/Space. */
  function selectRow(name) {
    cy.contains(".rack-item", new RegExp(`^${name}$`)).then(($row) => {
      const el = $row[0];
      const win = el.ownerDocument.defaultView;
      el.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
  }

  it("places the selected block in the activated empty cell", () => {
    selectRow("Reverb");
    cy.cell(0, 5).focus().click();
    cy.cell(0, 5).should("have.class", "block-card").and("contain", "Reverb");
    cy.get('.block-card[data-row="0"]').should("have.length", 4);
  });

  it("places into an empty row", () => {
    selectRow("Overdrive");
    cy.cell(2, 0).click();
    cy.cell(2, 0).should("have.class", "block-card").and("contain", "Overdrive");
  });

  it("marks the selected row so the choice is visible", () => {
    selectRow("Delay");
    cy.contains(".rack-item", /^Delay$/).should("have.attr", "aria-pressed", "true");
  });

  it("opens the picker instead when nothing is selected in the tray", () => {
    cy.cell(2, 0).click();
    cy.get(".modal.picker").should("be.visible");
    cy.cell(2, 0).should("have.class", "grid-cell");
  });
});
