import assert from "node:assert/strict";
import { test } from "node:test";
import { JOB_BOARD_LANES } from "./jobBoardLanes";

test("Job Cards have six ordered stages with no overlapping statuses", () => {
  assert.deepEqual(JOB_BOARD_LANES.map(lane => lane.label), [
    "New", "Checked-in", "Inspection", "Work in Progress", "Work Done", "Delivered",
  ]);
  const statuses = JOB_BOARD_LANES.flatMap(lane => [...lane.statusKeys]);
  assert.equal(new Set(statuses).size, statuses.length);
  assert.deepEqual([...statuses].sort(), [
    "new", "waiting", "on_hold", "qc", "in_progress", "waiting_parts",
    "completed", "invoiced", "paid", "delivered",
  ].sort());
});

test("running work and delivered jobs are no longer grouped under Inspection or Work Done", () => {
  const laneFor = (status: string) => JOB_BOARD_LANES.find(lane => (lane.statusKeys as readonly string[]).includes(status))?.key;
  assert.equal(laneFor("in_progress"), "in_progress");
  assert.equal(laneFor("waiting_parts"), "in_progress");
  assert.equal(laneFor("qc"), "on_hold");
  assert.equal(laneFor("invoiced"), "completed");
  assert.equal(laneFor("paid"), "completed");
  assert.equal(laneFor("delivered"), "delivered");
  assert.equal(laneFor("cancelled"), undefined);
});
