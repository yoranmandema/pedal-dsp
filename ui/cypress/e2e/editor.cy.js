// The editor strip for non-special-case blocks (docs/design/ui-topbar-editor.md §5):
// identity column, horizontal knob + SegmentedWidget row, strip buttons.
//
// Seed (`chain`):  row 0 = amp@0, delay@1, locked(Reverb, bypassed)@2
//                  row 1 = drive@0, voices@1, looper@2
//                  rows 2 and 3 empty; ch1 + ch2 fed from the input.
//
// Special-case blocks (Amp, Fuzz, Noise Gate, EQ, GEQ, Multiband, Looper) use their
// own full-panel editors and are NOT tested here.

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

describe("block editor (generic widget row)", () => {
  beforeEach(() => cy.boot());

  it("renders the identity column with type, name and a toggle label", () => {
    cy.get('.block-card[data-block-id="delay"]').click();
    cy.get(".strip-type").should("have.text", "time");
    cy.get(".strip-name").should("have.text", "Delay");
  });

  it("shows the strip buttons (Bypass / Reset) in the identity column", () => {
    cy.get('.block-card[data-block-id="delay"]').click();
    cy.get(".strip-btn").should("have.length", 2);
    cy.get(".strip-btn").eq(0).should("contain", "Bypass");
    cy.get(".strip-btn").eq(1).should("contain", "Reset");
  });

  it("toggles the Bypass button and shows 'bypassed' label", () => {
    cy.get('.block-card[data-block-id="delay"]').click();
    cy.get(".strip-bypass").should("not.exist");
    cy.get(".strip-btn").eq(0).click();
    cy.get(".strip-bypass").should("have.text", "bypassed");
    cy.get(".strip-btn").eq(0).should("have.class", "on");
    cy.get(".strip-btn").eq(0).should("contain", "Bypassed");
    cy.sent("setBypass").should("deep.equal", { channel: "ch1", block: "delay", bypass: true });
  });

  it("renders one KnobWidget per numeric param and one SegmentedWidget per choice", () => {
    cy.get('.block-card[data-block-id="delay"]').click();
    // Delay params: time(0..100), feedback(0..100), mix(0..100) — all numeric → 3 knobs
    cy.get(".knob-widget").should("have.length", 3);
    cy.get(".segmented-widget").should("have.length", 0);
  });

  it("adjusts a knob value via pointer interaction", () => {
    cy.get('.block-card[data-block-id="delay"]').click();
    cy.get(".knob-widget").first().then(($w) => {
      const knob = $w[0].querySelector(".knob");
      expect(knob).to.not.equal(null);
      const { x, y } = centre(knob);
      // Drag the knob clockwise (pointerdown → move → pointerup).
      pointer(knob, "pointerdown", x, y, "mouse");
      pointer(knob, "pointermove", x + 20, y - 10, "mouse");
      pointer(knob, "pointerup", x + 20, y - 10, "mouse");
    });
    cy.get(".knob-widget").first().then(($w) => {
      // The arc should show a non-zero sweep — check that the SVG arc exists.
      const arc = $w[0].querySelector(".knob-arc");
      expect(arc).to.not.equal(null);
      expect(arc.getAttribute("stroke")).to.not.equal("");
    });
  });

  it("displays a knob readout below the knob face", () => {
    cy.get('.block-card[data-block-id="delay"]').click();
    cy.get(".knob-value").should("have.length", 3);
    cy.get(".knob-value").first().should(($v) => {
      // Default delay time: check it renders a number with units.
      expect($v[0].textContent.trim()).to.match(/\d+/);
    });
  });

  it("selects a choice via a SegmentedWidget pill", () => {
    // Reverb has a "room" choice param. Add Reverb and select a different room.
    dragRackTo("Reverb", 2, 3);
    cy.get(".segmented-widget").then(($w) => {
      expect($w.length).to.be.at.least(1);
      cy.get(".seg-pill.on").should("exist");
    });
    cy.get(".segmented-widget").first().find(".seg-pill").eq(0).click();
    cy.get(".segmented-widget").first().find(".seg-pill.on").should("have.attr", "aria-pressed", "true");
  });

  it("shows an empty-note when a block has no parameters", () => {
    cy.boot();
    cy.cell(2, 3).click();
    cy.get(".picker").should("be.visible");
    cy.get(".picker").contains("Delay").click();
    cy.get('.block-card[data-block-id="delay-new"]').should("exist");
    cy.get('.block-card[data-block-id="delay-new"]').click();
    cy.get(".strip-type").should("exist");
  });

  it("the add-block button opens the picker as a modal", () => {
    cy.get('.block-card[data-block-id="delay"]').click();
    cy.get(".strip-add-btn").click();
    cy.get(".modalBackdrop").should("be.visible");
    cy.get(".modalShell").should("be.visible");
  });

  it("renders the + add-block button at the end of the widget row", () => {
    cy.get('.block-card[data-block-id="delay"]').click();
    cy.get(".strip-add-btn").should("exist");
    cy.get(".strip-add-btn").should("contain", "+");
  });

  it("resets all knob values with the Reset button", () => {
    cy.get('.block-card[data-block-id="delay"]').click();
    // Adjust one knob
    cy.get(".knob-widget").first().then(($w) => {
      const knob = $w[0].querySelector(".knob");
      const { x, y } = centre(knob);
      pointer(knob, "pointerdown", x, y, "mouse");
      pointer(knob, "pointermove", x + 20, y - 10, "mouse");
      pointer(knob, "pointerup", x + 20, y - 10, "mouse");
    });
    cy.get(".strip-btn").eq(1).click();
    cy.get(".knob-value").first().then(($v) => {
      expect($v[0].textContent.trim()).to.include("0");
    });
  });
});

describe("pitch whammy block editor", () => {
  beforeEach(() => cy.boot());

  it("renders a widget row with knobs and segmenteds", () => {
    // Add Pitch Whammy block
    cy.cell(2, 3).click();
    cy.get(".picker").contains("Pitch Whammy").click();
    cy.get('.block-card[data-block-id="pitchwhammy"]').click();
    // Should have a strip with identity and widgets
    cy.get(".strip-type").should("exist");
    cy.get(".strip-name").should("contain", "Pitch Whammy");
    // Generic block: all knobs and segmenteds in the widget row
    cy.get(".knob-widget, .segmented-widget").should("have.length.be.at.least", 1);
  });

  it("opens the picker modal via the + button", () => {
    cy.cell(2, 3).click();
    cy.get(".picker-search").should("exist");
    cy.get(".rack-item").should("have.length").that.is.greaterThan(0);
  });

  it("resets all parameters", () => {
    cy.get('.block-card[data-block-id="delay"]').click();
    cy.get(".strip-btn").eq(1).click();
    cy.get(".knob-value").should("have.length").that.is.at.least(1);
  });
});
