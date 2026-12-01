// The add-block picker: the modal opened by clicking an empty grid cell. It
// adds the chosen block into exactly that cell.

describe("add-block picker", () => {
  beforeEach(() => {
    cy.boot();
  });

  it("opens with the search focused and names the target channel", () => {
    cy.cell(2, 0).click();

    cy.get(".modal.picker").should("be.visible");
    cy.get(".picker-channel").should("have.text", "Channel 3 · Slot 1");
    cy.get(".picker-search").should("have.focus");
    cy.get(".picker-meta").first().should("contain", "14 blocks");
  });

  it("filters by name and adds the first match on Enter", () => {
    cy.cell(2, 0).click();
    cy.get(".picker-search").type("reverb");

    cy.get(".picker .rack-item").should("have.length", 1);
    cy.get(".picker .rack-item").should("contain", "Reverb");
    cy.get(".picker-meta").first().should("contain", "1 block");

    cy.get(".picker-search").type("{enter}");

    cy.get(".modal.picker").should("not.exist");
    cy.cell(2, 0).should("have.class", "block-card").and("contain", "Reverb");
  });

  it("filters by block type as well as name", () => {
    cy.cell(2, 0).click();
    cy.get(".picker-search").type("time.delay");

    cy.get(".picker .rack-item").should("have.length", 1);
    cy.get(".picker .rack-item").should("contain", "Delay");
  });

  it("adds a block by clicking a row", () => {
    cy.cell(2, 0).click();
    cy.contains(".picker .rack-item", /^Overdrive$/).click();

    cy.get(".modal.picker").should("not.exist");
    cy.cell(2, 0).should("have.class", "block-card").and("contain", "Overdrive");
  });

  it("shows an empty state when nothing matches", () => {
    cy.cell(2, 0).click();
    cy.get(".picker-search").type("zzz");

    cy.get(".picker-body .editor-empty").should("contain", "No blocks match");
    cy.get(".picker-meta").first().should("contain", "0 blocks");
  });

  it("closes on Escape", () => {
    cy.cell(0, 5).click();
    cy.get(".modal.picker").should("be.visible");

    cy.get(".picker-search").type("{esc}");
    cy.get(".modal.picker").should("not.exist");
  });

  it("closes on a backdrop click", () => {
    cy.cell(0, 5).click();
    cy.get(".modal.picker").should("be.visible");

    cy.get(".modal-backdrop").click("topLeft");
    cy.get(".modal.picker").should("not.exist");
  });

  it("closes on the × button", () => {
    cy.cell(0, 5).click();
    cy.get(".modal.picker").should("be.visible");

    cy.get(".modal.picker .modal-head .nav").click();
    cy.get(".modal.picker").should("not.exist");
  });

  it("resets the search and adds once per open across repeated cycles", () => {
    // First cycle: filter, then cancel.
    cy.cell(2, 0).click();
    cy.get(".picker-search").type("delay");
    cy.get(".picker-search").type("{esc}");
    cy.get(".modal.picker").should("not.exist");

    // Reopening starts from the full list, not the last filter.
    cy.cell(2, 0).click();
    cy.get(".picker-search").should("have.value", "");
    cy.get(".picker-meta").first().should("contain", "14 blocks");
    cy.contains(".picker .rack-item", /^Delay$/).click();
    cy.get(".modal.picker").should("not.exist");

    // Second cycle, next cell: exactly one more block; nothing is duplicated
    // or dropped.
    cy.cell(2, 1).click();
    cy.contains(".picker .rack-item", /^Overdrive$/).click();
    cy.get(".modal.picker").should("not.exist");

    cy.get('.block-card[data-row="2"] .block-name').then(($names) => {
      expect([...$names].map((n) => n.textContent.trim())).to.deep.equal(["Delay", "Overdrive"]);
    });
    cy.sent("addBlock").should("have.length", 2);
  });

  it("returns focus to the cell on Escape", () => {
    cy.cell(2, 3).click();
    cy.get(".picker-search").should("have.focus");

    cy.get(".picker-search").type("{esc}");
    cy.get(".modal.picker").should("not.exist");
    cy.cell(2, 3).should("have.focus");
  });

  it("moves focus to the new block after adding", () => {
    cy.cell(1, 5).click();
    cy.contains(".picker .rack-item", /^Overdrive$/).click();

    cy.get(".modal.picker").should("not.exist");
    cy.cell(1, 5).should("have.class", "block-card").and("have.focus").and("have.class", "selected");
  });

  it("adds only one block when a row is clicked twice in quick succession", () => {
    cy.cell(2, 0).click();
    // Two clicks in the same tick, before the modal unmounts.
    cy.get(".picker .rack-item").first().then(($row) => {
      $row[0].click();
      $row[0].click();
    });

    cy.get(".modal.picker").should("not.exist");
    cy.get('.block-card[data-row="2"]').should("have.length", 1);
    cy.sent("addBlock").should("have.length", 1);
  });
});
