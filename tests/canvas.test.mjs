import assert from "node:assert/strict";
import test from "node:test";
import { arrangeBoard, GAP, referenceFrames, referenceRight } from "../src/lib/arrange.ts";
import { lineageRoutes, traceLineage } from "../src/lib/lineage.ts";
import { describePrompt, promptFromRequest } from "../src/lib/prompt.ts";

const desktop = { w: 1320, h: 635 };
const phone = { w: 346, h: 590 };
const node = (id, runId, h = 280, x = 0, y = 0) => ({
  id, type: "image", position: { x, y }, data: { w: 280, h, runId, status: "ready" },
});
const edge = (source, target) => ({ id: source + "->" + target, source, target });
const range = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));

function arrange(nodes, edges, view, references) {
  const block = arrangeBoard(nodes, edges, view, references);
  assert.equal(block.positions.size, nodes.length);
  const tiles = nodes.map((n) => ({ ...n, position: block.positions.get(n.id) }));
  for (const [i, a] of tiles.entries()) {
    const { x, y } = a.position;
    assert.ok(x >= 0 && y >= 0 && x + a.data.w <= block.w && y + a.data.h <= block.h);
    for (const b of tiles.slice(i + 1)) {
      assert.ok(x + a.data.w + GAP <= b.position.x || b.position.x + b.data.w + GAP <= x ||
        y + a.data.h + GAP <= b.position.y || b.position.y + b.data.h + GAP <= y, a.id + " overlaps " + b.id);
    }
  }
  assert.deepEqual(arrangeBoard(tiles, edges, view, references), block, "a second Tidy moved a tile");
  return tiles;
}

test("Tidy keeps independent families together and wraps whole sets to fit the screen", () => {
  const images = [], links = [];
  for (let i = 0; i < 9; i++) {
    const root = "ref-" + i;
    images.push(node(root));
    for (const height of [186, 318, 204, 280]) {
      const result = node(root + "-" + height, "run-" + i, height);
      images.push(result);
      links.push(edge(root, result.id));
    }
  }
  const roots = (view) => arrange(images, links, view).filter((n) => !n.data.runId);
  const columns = (nodes) => new Set(nodes.map((n) => n.position.x)).size;
  assert.ok(columns(roots(desktop)) > 1);
  assert.ok(columns(roots(desktop)) > columns(roots(phone)));
});

test("a branch on one result leaves the rest of the variants in a grid", () => {
  const variants = range(16, (i) => node("v" + i, "run"));
  const nodes = [node("plan", "run", 442), ...variants, node("child", "another")];
  const links = [...variants.map((n) => edge("plan", n.id)), edge("v7", "child")];
  const result = arrange(nodes, links, desktop);
  const rowCount = new Set(result.slice(1, -1).map((n) => n.position.y)).size;
  assert.ok(rowCount > 1 && rowCount < 8);
  assert.ok(result.at(-1).position.x > result.find((n) => n.id === "v7").position.x);
});

test("plain prompts keep distinct sets, including mixed-height output", () => {
  const nodes = range(6, (i) => [180, 240, 340, 280].map((h) => node(i + "-" + h, "run" + i, h))).flat();
  const tiles = arrange(nodes, [], desktop);
  for (const tile of tiles) {
    const sibling = tiles.filter((n) => n.data.runId === tile.data.runId);
    const left = Math.min(...sibling.map((n) => n.position.x));
    const right = Math.max(...sibling.map((n) => n.position.x + n.data.w));
    const top = Math.min(...sibling.map((n) => n.position.y));
    const bottom = Math.max(...sibling.map((n) => n.position.y + n.data.h));
    assert.ok(right - left >= 2 * tile.data.w);
    assert.equal(tiles.filter(({ position: p }) => p.x >= left && p.x < right && p.y >= top && p.y < bottom).length, 4);
  }
});

function bounds(tiles) {
  return {
    left: Math.min(...tiles.map((n) => n.position.x)),
    top: Math.min(...tiles.map((n) => n.position.y)),
    right: Math.max(...tiles.map((n) => n.position.x + n.data.w)),
    bottom: Math.max(...tiles.map((n) => n.position.y + n.data.h)),
  };
}

function separate(a, b) {
  return a.left >= b.right + GAP || b.left >= a.right + GAP ||
    a.top >= b.bottom + GAP || b.top >= a.bottom + GAP;
}

function families() {
  const nodes = [], edges = [];
  for (const id of ["a", "unrelated", "b"]) {
    nodes.push(node(id));
    for (const i of range(4, Number)) {
      nodes.push(node(id + i, "run-" + id, 180 + i * 40));
      edges.push(edge(id, id + i));
    }
  }
  return { nodes, edges };
}

test("Tidy keeps both source grids whole and places shared results beside them", () => {
  for (const view of [desktop, phone]) for (const refs of [["a0", "b2"], ["b2", "a0"]]) {
    const { nodes, edges } = families();
    const results = range(4, (i) => node("result" + i, "combined"));
    nodes.push(...results);
    edges.push(...results.flatMap((out) => refs.map((id) => edge(id, out.id))));
    const tiles = arrange(nodes, edges, view);
    const a = bounds(tiles.slice(0, 5)), b = bounds(tiles.slice(10, 15));
    const combined = bounds(tiles.slice(15));
    assert.ok(separate(a, b), "the source grids overlapped");
    assert.ok(combined.left > Math.max(a.right, b.right), "a source grid was split around the shared results");
    assert.ok(separate(bounds(tiles.slice(5, 10)), bounds([...tiles.slice(0, 5), ...tiles.slice(10)])),
      "an unrelated run separated the inputs");
    const routes = lineageRoutes(tiles, edges);
    assert.equal(routes.size, edges.length);
    for (const result of results) {
      const [one, two] = refs.map((id) => routes.get(edge(id, result.id).id));
      assert.deepEqual(one.end, two.end);
      assert.equal(one.angle, two.angle);
      assert.equal(one.angle, 90, "each result needs one incoming arrow from above");
    }
  }
});

test("Tidy keeps draft references from distant sets together without making new links", () => {
  const { nodes, edges } = families();
  const refs = ["b2", "a0"];
  for (const view of [desktop, phone]) {
    const tiles = arrange(nodes, edges, view, refs);
    const referenced = bounds([...tiles.slice(0, 5), ...tiles.slice(10)]);
    assert.ok(separate(referenced, bounds(tiles.slice(5, 10))));
    assert.equal(edges.length, 12);
    assert.deepEqual(refs, ["b2", "a0"]);
  }
});

test("a large combination wraps whole source grids to the left of its results", () => {
  const sources = range(8, (i) => range(4, (j) => node(i + "-" + j, "source" + i)));
  const refs = sources.map((set) => set[0].id);
  const results = range(4, (i) => node("result" + i, "combined"));
  const links = results.flatMap((out) => refs.map((id) => edge(id, out.id)));
  const all = [...sources.flat(), ...results];
  const tiles = arrange(all, links, desktop, refs.toReversed());
  const groups = sources.map((_, i) => bounds(tiles.slice(i * 4, i * 4 + 4)));
  const right = bounds(tiles.slice(-4));
  assert.ok(new Set(groups.map((b) => b.left)).size > 1, "eight sets formed a single tall column");
  for (const [i, box] of groups.entries()) {
    assert.ok(box.right < right.left);
    assert.ok(groups.slice(i + 1).every((other) => separate(box, other)));
  }
  assert.deepEqual(arrange(all, links, desktop), tiles, "clearing the draft reordered saved results");
});

test("successive combinations on the same row have independent incoming arrows", () => {
  const nodes = [node("a"), node("b")], links = [];
  for (const [run, refs] of [["first", ["a", "b"]], ["second", ["first1", "a"]]]) {
    for (let i = 0; i < 4; i++) {
      nodes.push(node(run + i, run));
      links.push(...refs.map((id) => edge(id, run + i)));
    }
  }
  const tiles = arrange(nodes, links, desktop);
  const routes = lineageRoutes(tiles, links);
  for (const link of links) assert.equal(routes.get(link.id).angle, 90, link.id);
});

test("only intact, tidied source and result grids get reference frames", () => {
  const { nodes, edges } = families();
  const refs = ["a0", "b2"];
  const results = range(4, (i) => node("new" + i, "combined"));
  nodes.push(...results);
  edges.push(...results.flatMap((out) => refs.map((id) => edge(id, out.id))));
  const tiles = arrange(nodes, edges, desktop);
  const frames = (links = edges, selected = []) => referenceFrames(tiles, links, selected).map((f) => f.id);
  assert.deepEqual(frames(), []);
  for (const n of tiles) if (n.data.runId) n.data.tidied = true;
  assert.deepEqual(frames([], refs), ["run-a", "run-b"]);
  assert.deepEqual(frames(), ["run-a", "run-b", "combined"]);
  assert.deepEqual(frames(edges.filter((e) => e.source !== "b2")), []);
  tiles.find((n) => n.id === "a0").data.tidied = false;
  assert.deepEqual(frames(), ["run-b", "combined"]);
  tiles.find((n) => n.id === "unrelated").position = tiles.find((n) => n.id === "b1").position;
  assert.deepEqual(frames(), ["combined"]);
});

test("two batches from the same upload stay adjacent with space between their frames", () => {
  const nodes = [node("source")], edges = [];
  const refs = ["first0", "last2"];
  for (const run of ["first", "other", "last", "mix"]) {
    for (let i = 0; i < 4; i++) {
      nodes.push(node(run + i, run));
      for (const source of run === "mix" ? refs : ["source"]) edges.push(edge(source, run + i));
    }
  }
  const tiles = arrange(nodes, edges, desktop);
  for (const n of tiles) if (n.data.runId) n.data.tidied = true;
  const [first, last, mix] = referenceFrames(tiles, edges, refs);
  assert.ok(first.top + first.height < last.top);
  assert.ok(last.top + last.height < bounds(tiles.filter((n) => n.data.runId === "other")).top);
  assert.ok(mix.left > last.left + last.width);
});

test("a new mixed run clears both source grids without chasing a dragged sibling", () => {
  const { nodes, edges } = families();
  const refs = ["a0", "b0"];
  const tiles = arrange(nodes, edges, desktop, refs);
  const sources = refs.map((id) => tiles.find((n) => n.id === id));
  const right = bounds([...tiles.slice(0, 5), ...tiles.slice(10)]).right;
  assert.equal(referenceRight(tiles, sources), right);
  assert.equal(referenceRight(tiles, sources.toReversed()), right);
  assert.equal(referenceRight(tiles, [sources[0]]), sources[0].position.x + sources[0].data.w);
  const moved = tiles.find((n) => n.id === "a3");
  moved.data.manuallyPlaced = true;
  moved.position = { x: right + 5000, y: 0 };
  assert.equal(referenceRight(tiles, sources), right);
});

test("shared references and stale or circular links never duplicate or lose a tile", () => {
  const tiles = [node("a"), node("b"), node("c", "one"), node("d", "two"), node("e"), node("f")];
  const links = [edge("a", "c"), edge("b", "c"), edge("a", "d"), edge("b", "d"),
    edge("missing", "a"), edge("e", "f"), edge("f", "e")];
  const [a, b, c, d] = arrange(tiles, links, desktop);
  assert.equal(a.position.x, b.position.x);
  assert.ok(c.position.x > a.position.x && d.position.x > b.position.x);
});

test("a trace follows ancestors and descendants without taking a sibling branch", () => {
  const links = [edge("source", "plan"), edge("plan", "one"), edge("plan", "two"), edge("one", "child")];
  assert.deepEqual(traceLineage(links, "one"), new Set(["source->plan", "plan->one", "one->child"]));
  assert.equal(traceLineage(links, "plan").size, 4);
  assert.equal(traceLineage(links, null).size, 0);
});

test("selecting two inputs highlights their joint results and excludes separate runs", () => {
  const links = [edge("one", "a"), edge("two", "b"), edge("a", "mix"), edge("b", "mix"),
    edge("mix", "result"), edge("a", "other"), edge("b", "another")];
  assert.deepEqual(traceLineage(links, ["b", "a"]), new Set(["a->mix", "b->mix", "mix->result"]));
  assert.deepEqual(traceLineage(links, ["other", "another"]),
    new Set(["a->other", "b->another", "one->a", "two->b"]));
});

test("arrows enter the target from the correct face, including reverse and offset layouts", () => {
  const input = node("a", null, 190);
  const link = edge("a", "b");
  for (const [x, y, angle] of [[600, 0, 0], [-600, 0, 180], [0, 400, 90], [0, -400, -90], [380, 450, 90]]) {
    const output = node("b", "run", 190, x, y);
    const nodes = [input, output];
    if (x === 380) nodes.push(node("blocker", null, 190, 205, 230));
    const path = lineageRoutes(nodes, [link]).get(link.id);
    assert.equal(path.angle, angle);
    assert.doesNotMatch(path.path, /NaN|Infinity/);
  }
});

test("shared rails point down to the individual images in each row", () => {
  const nodes = [node("source"), ...range(4, (i) => node("v" + i, "run"))];
  const edges = nodes.slice(1).map((n) => edge("source", n.id));
  const tiles = arrange(nodes, edges, desktop);
  const routes = lineageRoutes(tiles, edges);
  for (const tile of tiles.slice(1)) {
    const path = routes.get("source->" + tile.id);
    assert.equal(path.angle, 90);
    assert.equal(path.end.x, tile.position.x + tile.data.w / 2);
    assert.ok(path.end.y < tile.position.y);
  }
});

test("eight inputs converge on one arrow and one pulse per result", () => {
  const inputs = range(8, (i) => node("ref-" + i, undefined, 180 + 30 * (i % 4)));
  const outputs = range(4, (i) => node("result-" + i, "run"));
  const edges = outputs.flatMap((out) => inputs.map((source) => edge(source.id, out.id)));
  const tiles = arrange([...inputs, ...outputs], edges, desktop);
  const routes = lineageRoutes(tiles, edges);
  assert.equal(routes.size, 32);
  for (const output of outputs) {
    const paths = inputs.map((source) => routes.get(edge(source.id, output.id).id));
    const first = paths[0];
    assert.equal(first.angle, 90);
    for (const path of paths) {
      assert.deepEqual(path.end, first.end);
      assert.equal(path.angle, first.angle);
      assert.equal(path.sourceIndex, first.sourceIndex);
      assert.ok(Math.abs(path.length + path.offset - first.length) < 0.001);
    }
  }
});

test("mentions retain their identity across slot changes, repeats and missing references", () => {
  const parts = ["Edit ", { imageId: "a" }, " with ", { imageId: "b" }, ", keeping ", { imageId: "a" }];
  const { text } = describePrompt(parts, ["b", "a"]);
  assert.equal(text, "Edit image 2 with image 1, keeping image 2");
  assert.deepEqual(promptFromRequest(text, ["b", "a"]), parts);
  assert.deepEqual(describePrompt(parts, ["c", "b"]).missing, ["a"]);
  assert.deepEqual(promptFromRequest("image 9 and image 1", ["d"]), ["image 9 and ", { imageId: "d" }]);
});

test("adjacent mentions stay readable after editing or pasting without spaces", () => {
  const a = { imageId: "a" }, b = { imageId: "b" };
  const { text } = describePrompt(["Mix", a, b, "together (", a, ")."], ["a", "b"]);
  assert.equal(text, "Mix image 1 image 2 together (image 1).");
  assert.deepEqual(promptFromRequest(text, ["a", "b"]), ["Mix ", a, " ", b, " together (", a, ")."]);
});
