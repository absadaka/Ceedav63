import { test } from "node:test";
import assert from "node:assert/strict";
import { createSignupAbandonmentTracker, SIGNUP_STEP_NAMES } from "../src/lib/signupAbandonment";

function setup() {
  const events: unknown[][] = [];
  const tracker = createSignupAbandonmentTracker((...args) => { events.push(args); });
  return { tracker, events };
}

for (const reason of ["cancel", "page_unload", "navigation"] as const) {
  for (let step = 1; step <= SIGNUP_STEP_NAMES.length; step++) {
    test(`${reason} records step ${step} once using immediate beacon transport`, () => {
      const { tracker, events } = setup();
      tracker.setStep(step);
      tracker.abandon(reason);
      tracker.abandon("page_unload");
      tracker.abandon("navigation");
      assert.deepEqual(events, [[
        "signup_abandoned",
        { step, step_name: SIGNUP_STEP_NAMES[step - 1], reason },
        { transport: "sendBeacon", send_instantly: true },
      ]]);
    });
  }
}

test("normal forward/backward progress emits nothing and exit uses the current step", () => {
  const { tracker, events } = setup();
  tracker.setStep(5);
  tracker.setStep(3);
  assert.deepEqual(events, []);
  tracker.abandon("navigation");
  assert.equal((events[0][1] as { step: number }).step, 3);
});

test("successful signup is not abandoned, even after history restoration", () => {
  const { tracker, events } = setup();
  tracker.complete();
  tracker.abandon("cancel");
  tracker.restore();
  tracker.abandon("page_unload");
  assert.deepEqual(events, []);
});

test("Google redirect is not abandonment; returning restores tracking", () => {
  const { tracker, events } = setup();
  tracker.redirectToOAuth();
  tracker.abandon("page_unload");
  assert.deepEqual(events, []);
  tracker.restore();
  tracker.abandon("cancel");
  assert.equal(events.length, 1);
});

test("returning from browser history starts a new visit without duplicating the old exit", () => {
  const { tracker, events } = setup();
  tracker.abandon("page_unload");
  tracker.restore();
  tracker.setStep(2);
  tracker.abandon("cancel");
  assert.equal(events.length, 2);
  assert.equal((events[1][1] as { step: number }).step, 2);
});
