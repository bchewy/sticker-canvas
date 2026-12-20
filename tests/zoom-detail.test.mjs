import assert from "node:assert/strict";
import test from "node:test";
import { shouldUseOverview, visibleOriginals, zoomDetail } from "../src/lib/zoom-detail.ts";

test("overview keeps its raster on reversals between 25% and 35%", () => {
  let overview = false;
  const states = [0.4, 0.3, 0.25, 0.3, 0.27, 0.349, 0.35, 0.32].map((zoom) => {
    overview = shouldUseOverview(zoom, overview);
    return overview;
  });
  assert.deepEqual(states, [false, false, true, true, true, true, false, false]);
});

test("gestures keep previews stable, then resolve the exact 35% boundary at rest", () => {
  for (const from of ["low", "medium"]) {
    for (const zoom of [0.32, 0.36, 0.31, 0.4, 0.349, 0.351]) {
      assert.equal(zoomDetail(zoom, from), from);
    }
  }
  assert.equal(zoomDetail(0.349), "low");
  assert.equal(zoomDetail(0.35), "medium");
  assert.equal(zoomDetail(0.25, "medium"), "low");
  assert.equal(zoomDetail(0.5, "low"), "medium");
  assert.equal(zoomDetail(1, "low"), "normal");
  assert.equal(zoomDetail(3, "medium"), "high");
  assert.equal(zoomDetail(0.1, "high"), "low");
});

test("short reversals keep the same arrow scale until zoom settles", () => {
  for (const [from, near] of [
    ["medium", 0.8],
    ["normal", 0.65],
    ["normal", 1.8],
    ["high", 1.4],
  ]) {
    assert.equal(zoomDetail(near, from), from);
    assert.notEqual(zoomDetail(near), from);
  }
  assert.equal(zoomDetail(0.72), "normal");
  assert.equal(zoomDetail(1.6), "normal");
  assert.equal(zoomDetail(2.1, "normal"), "high");
  assert.equal(zoomDetail(1, "high"), "normal");
});

test("only visible, ready images above 200% need the full resolution file", () => {
  const image = (id, x, y, data = {}) => ({
    id, type: "image", position: { x, y }, data: { w: 100, h: 80, status: "ready", blobId: id, ...data },
  });
  const nodes = [
    image("inside", 125, 100),
    image("corner", 1, -29),
    image("left", 0, 55),
    image("bottom", 200, 250),
    image("right", 400, 55),
    image("missing", 125, 100, { blobId: undefined }),
    image("loading", 125, 100, { status: "loading" }),
    { ...image("plan", 125, 100), type: "plan" },
  ];
  const camera = { width: 900, height: 600, transform: [-300, -150, 3] };
  assert.deepEqual([...visibleOriginals(nodes, camera)], ["inside", "corner"]);
  assert.deepEqual([...visibleOriginals(nodes, { ...camera, transform: [-1200, 0, 3] })], ["right"]);
  assert.equal(visibleOriginals(nodes, { ...camera, transform: [0, 0, 2] }).size, 0);
  assert.equal(visibleOriginals(nodes, { ...camera, width: 0 }).size, 0);
});
