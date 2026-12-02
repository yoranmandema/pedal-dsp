// The left rack: the block catalogue, grouped by category.

describe("block rack", () => {
  beforeEach(() => {
    cy.boot();
  });

  it("groups the catalogue by category in display order", () => {
    cy.get(".block-list h2")
      .then(($h) => [...$h].map((el) => el.textContent.trim()))
      // Display order, skipping categories the registry has no blocks for.
      .should("deep.equal", ["Modelling", "Distortion", "Tone", "Time", "Pitch", "Utility"]);
  });

  it("adds a block to the first channel when its row is clicked", () => {
    cy.get('.block-card[data-row="0"]').should("have.length", 3);

    cy.contains(".rack-item", /^Delay$/).click();

    cy.get('.block-card[data-row="0"]').should("have.length", 4);
    // The engine picks the next free column after the right-most block.
    cy.cell(0, 3).should("have.class", "block-card").and("contain", "Delay");
  });

  it("offers every registry block exactly once", () => {
    cy.get(".rack-item").then(($items) => {
      const names = [...$items].map((el) => el.textContent.trim());
      expect(names).to.have.length(14);
      expect(new Set(names).size).to.equal(names.length);
      expect(names).to.include("Pitch Whammy");
    });
  });
});
