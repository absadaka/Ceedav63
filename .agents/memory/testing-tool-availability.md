---
name: Testing tool availability
description: A documented browser-testing subagent kind can be absent from the active runtime
---

The testing skill documented a testing subagent kind, but the active runtime rejected it with "Unknown config kind: testing".

**Why:** Skill documentation and registered runtime capabilities can differ. This failure occurred before browser testing began and was not an application failure.

**How to apply:** If the runtime rejects the documented kind, do not repeatedly retry it or change the app to fix the tool. Use another available browser-verification method when the request requires real frontend execution; direct Slack posting is not a substitute for a website-visit notification test. Reassess availability in future sessions rather than assuming the limitation is permanent.

Responsive CDP verification must wait for the dialog's horizontal and vertical bounds to settle before calculating pointer coordinates.

**Why:** After a viewport change, a dialog can already fit vertically while its horizontal layout is still from the previous viewport. A wheel event at those stale coordinates can miss the dialog and falsely suggest that scrolling is broken.

**How to apply:** Wait for all four dialog edges to fit the new viewport, then obtain fresh hit coordinates and dispatch real wheel input. Check signature visibility at its own scroll position: unequal desktop columns do not necessarily place the signature at the absolute bottom of the shared scroller. For typing tests, wait for dropdown dismissal/focus restoration before scrolling and clicking the next input. Select controls by their actual label, not the first combobox, and return booleans rather than DOM nodes from CDP wait expressions. A stale/off-screen click or serialization failure is a test failure, not proof of an app focus bug.

When typing into app fields instead enters Replit chat, check Preview's visual-editing/element-selection mode before changing application focus code.

**Why:** The user confirmed this behavior affected both ordinary fields and pop-ups while standalone browser tests accepted input. Replit's Visual Editor documentation confirms selecting elements returns focus to chat.

**How to apply:** Explain how to leave the Edit/select tool or open Preview in a new tab. A standalone browser cannot reproduce the parent editor's interception; do not treat passing standalone tests as evidence that the user's report is false.

Browser checks on server-rendered public pages must wait for React hydration, not just visible form elements, before typing or clicking.

**Why:** Server HTML can satisfy a DOM selector before event handlers are attached. Interactions then disappear during hydration, falsely suggesting that form submission is broken.

**How to apply:** Wait for a reliable client-ready signal before interacting. In direct CDP checks, attached React props on the target input can distinguish hydrated controls from server-only markup.

Capture browser console errors as well as uncaught page errors when testing views inside React error boundaries.

**Why:** A caught rendering exception can display the app's error screen while emitting no uncaught page error, leaving selector timeouts without their actual cause.

**How to apply:** Include both error channels and the rendered error-screen text in failed browser assertions before treating a timeout as a missing component.

Verify component-library interactions with real browser pointer or keyboard input, and wait for a closing overlay to become hidden before clicking the page beneath it.

**Why:** Programmatic DOM clicks did not activate Radix tabs, and an immediate pointer click after Escape was intercepted by the departing modal overlay. Both produced false application failures.

**How to apply:** Prefer browser click/key APIs over invoking DOM event methods. Treat animation completion and focus restoration as interaction preconditions, without bypassing the app's normal event handling. Transient notifications can cover enabled controls near the viewport edge; scroll the target clear or wait for dismissal, and inspect the hit target before diagnosing a missing handler.

For fixture-backed browser mutations, assert the server outcome before waiting for the resulting navigation or dialog closure.

**Why:** A missing business prerequisite in a fixture looked like a stuck report dialog and led to repeated expensive full-suite runs; the mutation's rejection explained the failure immediately.

**How to apply:** Capture only the response status and safe error fields, never credentials. Keep workflow prerequisites in fixtures rather than relaxing application guards to make a browser check pass.