// Shared Cypress commands for the E2E suite.
//
// `cy.boot()` is the entry point of nearly every test: it loads the app against
// the fake engine and waits until the rig has rendered. The fake engine resets
// to its seeded state on every connection, so each test starts from the same
// rig.

Cypress.Commands.add("boot", () => {
  cy.visit("/", {
    onBeforeLoad(win) {
      // The preset browser confirms deletions. Accept them deterministically
      // instead of depending on Cypress's dialog handling.
      win.confirm = () => true;
      // Record every engine request the app sends, so a spec can assert the
      // exact command and arguments (`cy.sent`).
      win.__sent = [];
      const send = win.WebSocket.prototype.send;
      win.WebSocket.prototype.send = function (data) {
        try {
          const msg = JSON.parse(data);
          if (msg && msg.type === "req") win.__sent.push({ cmd: msg.cmd, args: msg.args ?? {} });
        } catch {
          /* not JSON: not ours */
        }
        return send.call(this, data);
      };
    },
  });
  cy.get(".topbar", { timeout: 15000 }).should("exist");
});

/** Switch the fake engine's seed (sticks until switched back). */
Cypress.Commands.add("seed", (name) => {
  cy.request("POST", `http://127.0.0.1:${Cypress.expose("enginePort") ?? 9400}/__seed`, { name });
});

/** The args of every `cmd` request sent since boot (yields an array). */
Cypress.Commands.add("sent", (cmd) =>
  cy.window().then((win) => (win.__sent ?? []).filter((m) => m.cmd === cmd).map((m) => m.args)),
);

/** The grid element at (row, col): a `.block-card` or an empty `.grid-cell`. */
Cypress.Commands.add("cell", (row, col) =>
  cy.get(`.grid-canvas [data-row="${row}"][data-col="${col}"]`),
);

Cypress.Commands.add("openPresetBrowser", () => {
  cy.get(".presets-open").click();
  cy.get(".modal").should("be.visible");
});

/**
 * Click the n-th block (in column order) of a grid row and wait for the editor.
 *
 * Waits for the card to be selected and for a block editor to be on screen:
 * the bottom `.editor-strip` (or the Looper's own `.looper-editor`, which is
 * not wrapped in the strip) without the "Select a block" empty note.
 *
 * It does not wait for a particular name element: editors name the block in
 * different places (`.block-name` in BlockEditorFrame, `.strip-name` in the
 * generic strip, `.editor-name` in the Looper) and the Parametric EQ has none.
 * Specs check the name themselves, scoped to `.editor-strip` because grid
 * block cards carry a `.block-name` too.
 */
Cypress.Commands.add("selectBlock", (channelIndex, blockIndex) => {
  const card = () => cy.get(`.block-card[data-row="${channelIndex}"]`).eq(blockIndex);
  card().click();
  card().should("have.class", "selected");
  cy.get(".editor-strip, .looper-editor").should(($editor) => {
    expect($editor, "block editor").to.have.length.greaterThan(0);
    expect($editor.find(".editor-empty"), "empty-editor note").to.have.length(0);
  });
});

/**
 * Dispatch a pointer event with an explicit `pointerType`.
 *
 * Cypress's `.trigger()` builds the event without one, and the app's gesture
 * code treats an absent `pointerType` as a mouse — so a touch test has to say
 * `pointerType: "touch"` or the long press never starts.
 */
Cypress.Commands.add("pointer", { prevSubject: "element" }, (el, type, x, y) => {
  const doc = el?.ownerDocument ?? (el?.[0]?.ownerDocument ?? window.document);
  const win = doc.defaultView ?? window;
  const e = new win.PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    pointerId: 1,
    pointerType: "mouse",
    clientX: x,
    clientY: y,
  });
  (el?.[0] ?? el).dispatchEvent(e);
});

Cypress.Commands.add("key", { prevSubject: "element" }, (el, type, key) => {
  // `el` may be a plain DOM node or a jQuery/Cypress wrapper; unwrap it.
  const doc = el?.ownerDocument ?? (el[0]?.ownerDocument ?? window.document);
  const win = doc.defaultView ?? window;
  const e = new win.KeyboardEvent(type, {
    bubbles: true,
    cancelable: true,
    key,
    code: key,
    keyCode: key === "Enter" ? 13 : 0,
    which: key === "Enter" ? 13 : 0,
  });
  (el?.[0] ?? el).dispatchEvent(e);
});
