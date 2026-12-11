# Getting the Cypress e2e suite green again (t_a6af7924)

About 20 Cypress tests have failed since the editor/top-bar redesign
(`ui-topbar-editor.md`) and the grid port (`ui-grid-port.md`). Most of them
are **test drift**: the specs still use selectors and labels that the redesign
removed on purpose. A few are real product bugs. This document sets the rules
the fix cards follow, so seven builders don't each decide them differently.

## Cards (one spec file each)

| Card | Spec | Failures | Kind |
|---|---|---|---|
| t_a7e91287 | `editor.cy.js` + `cypress/support/e2e.js` | 3 | drift, **owns the shared helper** |
| t_87a98d68 | `looper.cy.js` | 4 | drift |
| t_2611d45e | `parametric-eq.cy.js` | 5 | drift |
| t_cdc133e9 | `pitch-whammy.cy.js` | 2 | drift |
| t_61c2752a | `header-volume.cy.js` | 2 | product bug (`setPointerCapture`) |
| t_84ea8642 | `tailwind-layout.cy.js` | 1 | product bug (overflow at 360 px) |
| t_21107d01 | `touchscreen.cy.js` | 3 | check per test |

The looper, EQ and whammy cards start after the editor card is merged,
because they all go through the shared `selectBlock` helper. The other three
can run straight away.

A second set of seven cards for the same specs (t_cb828f14, t_73df52e6,
t_13890153, t_55412934, t_92a65a7b, t_e3e668f9, t_17074040) are duplicates
and should be archived. They must not run.

## Decisions

1. **Editor identity selectors.** The redesigned editor shows the block name
   in `.block-identity > .block-name` (`BlockEditorFrame.tsx`). The old
   `.editor-kind` ("Selected block") label and the `.editor-type` type id
   (`amp.basic`, `tone.eq`) are intentionally gone. The specs check the name
   through the editor strip, and drop the kind/type checks. Dropping a check
   on an element the design removed does not count as weakening the test.
   Editors that still have their own header (`LooperEditor` `.editor-name`,
   `FuzzEditor`/`MultibandCompressorEditor` `.editor-type`) keep it. Don't
   change product markup just so old selectors match.
2. **Shared helper is owned by one card.** Only t_a7e91287 edits
   `ui/cypress/support/e2e.js`. `selectBlock` waits for
   `.editor-strip` containing `.block-name, .editor-name`. No other card
   touches that file. If another card needs a helper change, it blocks with
   `needs_input` and doesn't edit the file.
3. **Labels and number formats: the product wins.** If a knob now shows a
   different format or a footswitch shows a different label, the spec checks
   the text the app renders now, as long as it matches the mockup
   (`docs/design/mockup/`). If the app disagrees with the mockup, fix the
   app. Each such change is listed in the PR body.
4. **`HeaderKnob` pointer capture is a product bug.** `setPointerCapture`
   throws `NotFoundError` for a pointer ID the browser doesn't know about.
   A real touchscreen can hit this too. Wrap the capture and release in
   `try/catch` in `HeaderKnob.tsx`. The spec keeps checking the value
   change.
5. **Overflow at 360 px is a product bug.** The test stays
   `scrollWidth <= innerWidth`. Find the element that is 32 px too wide and
   fix the CSS.
6. **Cypress v16.** Use `Cypress.expose("enginePort")` / `--expose`, not
   `Cypress.env`. Change only the lines your spec touches. Config changes are
   out of scope.
7. **No weakening.** No `.skip`, no `{ force: true }` added to make a click go
   through, no bigger timeouts as a fix, no deleting tests. If a test checks
   a feature that no longer exists, block `needs_input` and don't delete it.

## Done

This parent is done when all seven spec cards are merged and
`cd ui && pnpm run test:e2e` shows 0 failures on `main`. The reviewer of
the last spec card runs the full suite once.
