// Keyboard access on the grid: blocks are focusable and selectable with
// Enter/Space, empty cells are buttons, and the selection ring is drawn on the
// block itself.
//
// Cypress's `.trigger("keydown")` dispatches at the element's centre, which
// can land on an inner span; the block's own handler ignores events whose
// target is not the block. A real keypress on a focused block has the block as
// its target, so dispatch the keydown on the block itself.

function pressKey(selector, key) {
  cy.get(selector).then(($el) => {
    const el = $el[0];
    const win = el.ownerDocument.defaultView;
    el.dispatchEvent(new win.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
}

describe("keyboard selection", () => {
  beforeEach(() => {
    cy.boot();
  });

  it("selects a block with Enter and draws the selection ring", () => {
    cy.get('.block-card[data-block-id="amp"]').focus();
    pressKey('.block-card[data-block-id="amp"]', "Enter");

    cy.get(".block-card.selected").should("have.length", 1);
    cy.get(".editor-name").should("contain", "Amp");
    cy.get(".block-card.selected").should(($b) => {
      expect(getComputedStyle($b[0]).boxShadow).not.to.equal("none");
    });
  });

  it("selects a block with Space", () => {
    cy.get('.block-card[data-block-id="delay"]').focus();
    pressKey('.block-card[data-block-id="delay"]', " ");

    cy.get(".editor-name").should("contain", "Delay");
  });

  it("reaches blocks and empty cells with Tab", () => {
    cy.get('.block-card[data-block-id="amp"]').should("have.attr", "tabindex", "0");
    cy.get(".grid-cell").first().should("match", "button");
  });
});
