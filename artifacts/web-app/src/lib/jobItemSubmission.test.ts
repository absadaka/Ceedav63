import { test } from "node:test";
import assert from "node:assert/strict";
import { createJobItemSubmission } from "./jobItemSubmission";

test("lost responses and repeated clicks retain the submission key and body", () => {
  const submission = createJobItemSubmission();
  const first = submission.prepare('{"description":"Oil service"}');
  assert.equal(submission.prepare(first.body), first);
  // No complete call on network failure (including unreadable successful JSON).
  assert.equal(submission.prepare(first.body).key, first.key);
});

test("success allows intentional identical additions with new keys", () => {
  const submission = createJobItemSubmission();
  const first = submission.prepare("identical");
  submission.complete(first.key);
  assert.notEqual(submission.prepare("identical").key, first.key);
});

test("edited drafts get a new key and late success cannot reset the new draft", () => {
  const submission = createJobItemSubmission();
  const first = submission.prepare("old");
  const next = submission.prepare("edited");
  assert.notEqual(next.key, first.key);
  submission.complete(first.key);
  assert.equal(submission.prepare("edited"), next);
});

test("moving a mounted form to another job starts a new submission", () => {
  const submission = createJobItemSubmission();
  const first = submission.prepare("identical", "workshop:job-one:service");
  assert.notEqual(submission.prepare("identical", "workshop:job-two:service").key, first.key);
});
