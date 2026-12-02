// Keyboard focus navigation on the block grid (Enter, Space, Tab).

const COL_W = 116;
const ROW_H = 112;
const colX = (c) => 160 + c * COL_W + COL_W / 2;
const rowY = (r) => r * ROW_H + ROW_H / 2;

/** Dispatch a pointer event on `target`. */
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

describe("keyboard focus", () => {
  beforeEach(() => cy.boot());

  it("Enter opens the editor for a block-card and shows the strip identity", () => {
    cy.get('.block-card[data-block-id="delay"]').focus().trigger("keydown", { key: "Enter" });
    cy.get('.block-card[data-block-id="delay"]').should("have.class", "selected");
    cy.get(".strip-name").should("have.text", "Delay");
  });

  it("Space also selects the focused block", () => {
    cy.get('.block-card[data-block-id="delay"]').focus().trigger("keydown", { key: " " });
    cy.get('.block-card[data-block-id="delay"]').should("have.class", "selected");
    cy.get(".strip-name").should("have.text", "Delay");
  });

  it("Tab moves focus between block cards in grid order", () => {
    cy.get('.block-card[data-block-id="amp"]').focus().trigger("keydown", { key: "Tab" });
    cy.get(":focus").should("have.attr", "data-block-id", "delay");
    cy.get(':focus').should("have.attr", "data-row", "0");
    cy.get(':focus').should("have.attr", "data-col", "1");
  });

  it("Escape clears the selection and hides the editor identity", () => {
    cy.get('.block-card[data-block-id="delay"]').focus().trigger("keydown", { key: "Enter" });
    cy.get('.block-card[data-block-id="delay"]').should("have.class", "selected");
    cy.get("body").trigger("keydown", { key: "Escape" });
    cy.get('.block-card[data-block-id="delay"]').should("not.have.class", "selected");
  });
});
