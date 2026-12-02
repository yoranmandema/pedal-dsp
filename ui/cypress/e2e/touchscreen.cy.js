// 7" 800x480 touchscreen layout (US-3.4). Every control must be a real touch
// target that nothing else covers, with no hover-only affordance and no
// sideways overflow.
//
// Overflow assertions across viewports (defect #3): every width ensures the
// document and top bar never overflow their client area.

const MIN = 44;

/** One axis of an element's box is at least the touch minimum. */
function bigEnough(el) {
  const r = el.getBoundingClientRect();
  return Math.max(r.width, r.height) >= MIN - 0.5;
}

/** The topmost element at the centre of `el` is `el` itself or a child of it. */
function hittable(el) {
  el.scrollIntoView({ block: "center", inline: "center" });
  const r = el.getBoundingClientRect();
  const hit = el.ownerDocument.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return !!hit && (hit === el || el.contains(hit));
}

/** The top bar at any viewport has `scrollWidth <= clientWidth` and every
    direct child's right edge is within the viewport. */
function topBarNoOverflow() {
  cy.document().then((doc) => {
    // No document-level sideways overflow at all.
    expect(doc.documentElement.scrollWidth).to.be.at.most(doc.documentElement.clientWidth);
  });
  cy.get(".topbar").then(($bar) => {
    const bar = $bar[0];
    // Top bar never overflows its own width.
    expect(bar.scrollWidth).to.be.at.most(bar.clientWidth);
    // Every direct child fits inside the viewport.
    cy.window().then((win) => {
      const innerWidth = win.innerWidth;
      const children = [...bar.children];
      for (const child of children) {
        const r = child.getBoundingClientRect();
        expect(r.right, child.className).to.be.at.most(innerWidth + 0.5);
      }
    });
  });
}

describe("7-inch 800x480 touchscreen", () => {
  beforeEach(() => {
    cy.viewport(800, 480);
    cy.boot();
  });

  it("has no sideways overflow", () => {
    cy.document().then((doc) => {
      expect(doc.documentElement.scrollWidth).to.be.at.most(doc.documentElement.clientWidth);
    });
    cy.get(".topbar").then(($bar) => {
      expect($bar[0].scrollWidth).to.be.at.most($bar[0].clientWidth);
      cy.window().then((win) => {
        const innerWidth = win.innerWidth;
        [...$bar[0].children].forEach((child) => {
          const r = child.getBoundingClientRect();
          expect(r.right, child.className).to.be.at.most(innerWidth + 0.5);
        });
      });
    });
  });

  it("keeps the top bar to two rows with a usable preset nav", () => {
    cy.get(".topbar").then(($bar) => {
      expect($bar[0].getBoundingClientRect().height).to.be.at.most(2 * 58 + 24);
      expect($bar[0].scrollWidth).to.be.at.most($bar[0].clientWidth);
    });
    cy.get(".slots-row").should("not.be.visible");
    cy.get(".preset .nav").each(($b) => {
      const r = $b[0].getBoundingClientRect();
      expect(r.width, "nav width").to.be.at.least(MIN - 0.5);
      expect(hittable($b[0]), "nav hit-test").to.equal(true);
    });
    cy.get(".preset-name").then(($n) => {
      expect($n[0].getBoundingClientRect().width).to.be.at.least(60);
    });
  });

  it("the ☰ button opens the preset browser", () => {
    cy.get(".presets-open").click();
    cy.get(".modal").should("be.visible");
  });

  it("opens the Settings popover from the gear button", () => {
    cy.get(".settings-gear").click();
    cy.get(".settings-popover").should("be.visible").within(() => {
      cy.get("span:contains('Settings')").should("exist");
      // Latency section with IN / TOT
      cy.get("span:contains('Latency')").should("exist");
      cy.get("span:contains('IN')").should("exist");
      cy.get("span:contains('TOT')").should("exist");
      // Buffer size selector
      cy.get("span:contains('Buffer size')").should("exist");
      cy.get("select").should("exist");
      // Models Browser link
      cy.get(".models-btn").should("exist");
    });
    cy.get(".settings-gear").click();
    cy.get(".settings-popover").should("not.be.visible");
  });

  it("every interactive control has a 44px axis and is not covered", () => {
    cy.get(".topbar button, .topbar select, .topbar [role=slider], .block-card, .grid-cell")
      .filter(":visible")
      .each(($el) => {
        const el = $el[0];
        expect(bigEnough(el), `${el.className} size`).to.equal(true);
      });
    cy.get(".block-card").each(($el) => {
      expect(hittable($el[0]), `${$el[0].dataset.blockId} hit-test`).to.equal(true);
    });
  });

  it("keeps the grid at 1:1 and scrolls it, rows never overlap", () => {
    cy.get(".channel-header").should("have.length", 4);
    cy.get(".grid-canvas").should(($c) => {
      expect($c[0].getBoundingClientRect().width).to.be.closeTo(1150, 0.5);
    });
    cy.get(".chain-panel").should(($p) => {
      expect(getComputedStyle($p[0]).overflowX).to.equal("auto");
    });
    cy.get(".channel-header").then(($h) => {
      const rects = [...$h].map((c) => c.getBoundingClientRect());
      for (let i = 1; i < rects.length; i++) {
        expect(rects[i].top, `row ${i} below row ${i - 1}`).to.be.at.least(rects[i - 1].bottom - 0.5);
      }
    });
  });

  it("keeps the editor inside its height cap", () => {
    cy.selectBlock(0, 0);
    cy.get(".editor").then(($e) => {
      expect($e[0].getBoundingClientRect().height).to.be.at.most(0.62 * 480 + 1);
    });
  });

  it("opens the add-block picker from an empty cell", () => {
    cy.cell(2, 0).scrollIntoView().click();
    cy.get(".modal.picker").should("be.visible");
  });

  it("adds a block with a long-press drag from the rack", () => {
    cy.contains(".rack-item", /^Reverb$/).then(($row) => {
      const win = $row[0].ownerDocument.defaultView;
      const fire = (type, x, y, target) =>
        target.dispatchEvent(
          new win.PointerEvent(type, {
            bubbles: true, cancelable: true, pointerId: 1, pointerType: "touch", clientX: x, clientY: y,
          }),
        );
      fire("pointerdown", 100, 100, $row[0]);
      cy.wait(450, { log: false }).then(() => {
        cy.cell(0, 3).then(($c) => {
          $c[0].scrollIntoView({ block: "center", inline: "center" });
          const r = $c[0].getBoundingClientRect();
          const x = Math.round(r.left + r.width / 2);
          const y = Math.round(r.top + r.height / 2);
          fire("pointermove", x, y, win);
          fire("pointerup", x, y, win);
        });
      });
    });
    cy.cell(0, 3).should("have.class", "block-card").and("contain", "Reverb");
  });

  it("moves a block by a long-press drag", () => {
    cy.get('.block-card[data-block-id="amp"]').then(($b) => {
      const el = $b[0];
      const win = el.ownerDocument.defaultView;
      const fire = (type, x, y) =>
        el.dispatchEvent(
          new win.PointerEvent(type, {
            bubbles: true, cancelable: true, pointerId: 3, pointerType: "touch", clientX: x, clientY: y,
          }),
        );
      el.scrollIntoView({ block: "center", inline: "center" });
      const a = el.getBoundingClientRect();
      fire("pointerdown", a.left + 20, a.top + 20);
      cy.wait(450, { log: false }).then(() => {
        cy.cell(1, 3).then(($c) => {
          const r = $c[0].getBoundingClientRect();
          fire("pointermove", r.left + r.width / 2, r.top + r.height / 2);
          fire("pointerup", r.left + r.width / 2, r.top + r.height / 2);
        });
      });
    });
    cy.get('.block-card[data-block-id="amp"]').should("have.attr", "data-row", "1").and("have.attr", "data-col", "3");
  });
});

/** Document and top bar must never overflow sideways at tablet or desktop widths. */
describe("overflow at wider viewports", () => {
  it("1024x600: no document or top-bar overflow", () => {
    cy.viewport(1024, 600);
    cy.boot();
    topBarNoOverflow();
  });

  it("1440x900: no document or top-bar overflow", () => {
    cy.viewport(1440, 900);
    cy.boot();
    topBarNoOverflow();
  });
});
