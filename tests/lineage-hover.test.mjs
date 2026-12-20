import assert from "node:assert/strict";
import test from "node:test";
import { createLineageHover } from "../src/lib/lineage.ts";

test("zoom and pan skip intermediate branches, then trace just the tile under the pointer", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const traces = [];
  const hover = createLineageHover((id) => traces.push(id));
  hover.point("first");
  assert.deepEqual(traces, ["first"]);
  for (let i = 0; i < 48; i++) {
    hover.move();
    hover.point(null);
    hover.point("tile-" + i);
    t.mock.timers.tick(16);
  }
  assert.deepEqual(traces, ["first"]);
  t.mock.timers.tick(150);
  assert.deepEqual(traces, ["first", "tile-47"]);
  hover.point("last");
  assert.equal(traces.at(-1), "last");
});

test("leaving the grid restores selection, and disposal cancels pending highlights", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const traces = [];
  const hover = createLineageHover((id) => traces.push(id));
  hover.point("source");
  hover.move();
  hover.point("sibling");
  hover.point(null);
  t.mock.timers.tick(150);
  assert.deepEqual(traces, ["source", null]);
  hover.move();
  hover.point("stale");
  hover.cancel();
  t.mock.timers.tick(150);
  assert.deepEqual(traces, ["source", null]);
});
