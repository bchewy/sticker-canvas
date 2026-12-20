import type { ImageNode } from "./store";

export const GAP = 24;
export const LINEAGE_GAP = 96;
const SET_GAP = 112;
export const ROW_GAP = 40; // Leaves a clear lane for the arrows above a row of results.
const SOURCE_GAP = 76;
export type Point = { x: number; y: number };
export type Size = { w: number; h: number };
export type Block = Size & { positions: Map<string, Point> };

export function tile({ id, data }: ImageNode): Block {
  return { w: data.w, h: data.h, positions: new Map([[id, { x: 0, y: 0 }]]) };
}

// One horizontal band centers its parent on the results. A contact sheet
// instead aligns the tops of images in each row, even for mixed aspect ratios.
export function join(parts: Block[], axis: "row" | "column", gap = GAP, alignTop = false): Block {
  if (parts.length === 1) return parts[0];
  const row = axis === "row";
  const w = row ? parts.reduce((x, p) => x + p.w + gap, -gap) : Math.max(...parts.map((p) => p.w));
  const h = row ? Math.max(...parts.map((p) => p.h)) : parts.reduce((y, p) => y + p.h + gap, -gap);
  const positions = new Map<string, Point>();
  let offset = 0;
  for (const part of parts) {
    const x = row ? offset : 0;
    const y = row ? alignTop ? 0 : (h - part.h) / 2 : offset;
    for (const [id, point] of part.positions) positions.set(id, { x: x + point.x, y: y + point.y });
    offset += (row ? part.w : part.h) + gap;
  }
  return { w, h, positions };
}

function sheet(parts: Block[], columns: number, gap = GAP, rowGap = gap) {
  if (parts.length === 1) return parts[0];
  const rows = [];
  for (let i = 0; i < parts.length; i += columns) {
    rows.push(join(parts.slice(i, i + columns), "row", gap, true));
  }
  return join(rows, "column", rowGap);
}

// Compare actual extents at fit-to-view scale. Break near ties in favour of
// less empty space, e.g. a complete 4×4 grid instead of a sparse fourth row.
function score(w: number, h: number, view: Size) {
  const x = w / view.w, y = h / view.h;
  return Math.max(x, y) + 0.045 * (x + y);
}

// Check every normal batch exactly. For very large imports, sample wider
// rows geometrically, always trying the full width as the final candidate.
function widths(count: number) {
  const choices = [];
  for (let n = 1; n < count; n += Math.max(1, Math.floor(n / 16))) choices.push(n);
  choices.push(count);
  return choices;
}

function bestSheet(parts: Block[], view: Size, gap: number, leading: number, rowGap = gap) {
  let min = Infinity, columns = 1;
  for (const count of widths(parts.length)) {
    let w = 0, h = 0, rowWidth = 0, rowHeight = 0;
    for (let i = 0; i < parts.length; i++) {
      rowWidth += parts[i].w + (i % count ? gap : 0);
      rowHeight = Math.max(rowHeight, parts[i].h);
      if ((i + 1) % count === 0 || i + 1 === parts.length) {
        w = Math.max(w, rowWidth);
        h += rowHeight + (h ? rowGap : 0);
        rowWidth = rowHeight = 0;
      }
    }
    // Prefer balanced rows over a single leftover tile or set.
    const vacant = Math.ceil(parts.length / count) * count - parts.length;
    const cost = score(leading + w, h, view) * (1 + 0.18 * vacant / parts.length);
    if (cost < min) {
      min = cost;
      columns = count;
    }
  }
  return { cost: min, columns };
}

export function resultGrid(parts: Block[], view: Size, leading = 0) {
  const rowGap = leading ? ROW_GAP : GAP;
  return sheet(parts, bestSheet(parts, view, GAP, leading, rowGap).columns, GAP, rowGap);
}

type Link = { source: string; target: string };
type Batch = { leaves: Block[]; branches: ImageNode[] };

// Leave the source sheets intact even before the next Tidy. A loose tile
// that the user dragged elsewhere no longer defines its sheet's boundary.
export function referenceRight(nodes: ImageNode[], refs: ImageNode[]) {
  let right = Math.max(...refs.map((n) => n.position.x + n.data.w));
  if (refs.length < 2) return right;
  const runs = new Set(refs.filter((n) => !n.data.manuallyPlaced).map((n) => n.data.runId));
  for (const { data, position, dragging } of nodes) {
    if (data.runId && runs.has(data.runId) && !data.manuallyPlaced && !dragging) {
      right = Math.max(right, position.x + data.w);
    }
  }
  return right;
}

function boardLinks(nodes: ImageNode[], edges: Link[], references: string[]) {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const incoming = new Map<string, string[]>();
  for (const { source, target } of edges) {
    if (source === target || !byId.has(source) || !byId.has(target)) continue;
    const refs = incoming.get(target) ?? [];
    if (!refs.includes(source)) refs.push(source);
    incoming.set(target, refs);
  }
  const live = references.filter((id) => byId.has(id));
  const draft = live.length > 1 ? live : [];
  const linked = new Set(draft);
  const merges = new Map<string, string[]>();
  for (const [id, refs] of incoming) {
    const runParent = byId.get(id)!.data.runParent;
    if (refs.length < 2 || (runParent && byId.has(runParent))) continue;
    merges.set(id, refs);
    linked.add(id);
    for (const ref of refs) linked.add(ref);
  }
  return { byId, incoming, draft, linked, merges };
}

// Frames describe the current positions, so they survive reload and undo
// without persisting a second copy of the layout or creating canvas nodes.
export function referenceFrames(nodes: ImageNode[], edges: Link[], references: string[]) {
  if (!nodes.some((node) => node.data.tidied)) return [];
  const { byId, linked } = boardLinks(nodes, edges, references);
  if (!linked.size) return [];
  const runs = new Set([...linked].map((id) => byId.get(id)!.data.runId));
  const sets = new Map<string, ImageNode[]>();
  for (const node of nodes) {
    const run = node.data.runId;
    if (!run || !runs.has(run)) continue;
    const set = sets.get(run) ?? [];
    set.push(node);
    sets.set(run, set);
  }
  return Array.from(sets).flatMap(([id, set]) => {
    if (set.length < 2 || set.some((n) => !n.data.tidied || n.dragging)) return [];
    const left = Math.min(...set.map((n) => n.position.x)) - 18;
    const top = Math.min(...set.map((n) => n.position.y)) - 38;
    const right = Math.max(...set.map((n) => n.position.x + n.data.w)) + 18;
    const bottom = Math.max(...set.map((n) => n.position.y + n.data.h)) + 18;
    // A manual move, a late result or an older layout can break up a set.
    if (nodes.some(({ position: p, data }) => data.runId !== id &&
      p.x < right && p.x + data.w > left && p.y < bottom && p.y + data.h > top)) return [];
    return [{ id, left, top, width: right - left, height: bottom - top }];
  });
}

// A run made with several references belongs to all its inputs. Pack their
// complete families as one unit, with a new column for each merge. Following
// only the first input would pull one variant out of its original grid.
function familyColumns(roots: Batch[], parent: Map<string, string>, merges: Map<string, string[]>, draft: string[]) {
  if (!merges.size && !draft.length) return roots.map((root) => [[root]]);
  const owner = new Map<string, number>();
  const groups = roots.map(({ leaves, branches }, i) => {
    for (const leaf of leaves) for (const id of leaf.positions.keys()) owner.set(id, i);
    for (const node of branches) owner.set(node.id, i);
    return { adjacent: new Set<number>(), inputs: new Set<number>(), depth: -1 };
  });
  function family(id: string) {
    while (parent.has(id)) id = parent.get(id)!;
    return owner.get(id)!;
  }
  function connect(a: number, b: number) {
    groups[a].adjacent.add(b);
    groups[b].adjacent.add(a);
  }
  for (const [target, refs] of merges) {
    const to = family(target);
    for (const id of refs) {
      const from = family(id);
      if (from === to) continue;
      connect(from, to);
      groups[to].inputs.add(from);
    }
  }
  // An unfinished prompt requests proximity only. No new lineage or saved
  // selection is created, and references already in one family stay there.
  for (let i = 1; i < draft.length; i++) connect(family(draft[0]), family(draft[i]));

  function depth(i: number): number {
    const group = groups[i];
    if (group.depth >= 0) return group.depth;
    group.depth = 0; // Also terminates cycles on damaged legacy boards.
    for (const source of group.inputs) group.depth = Math.max(group.depth, depth(source) + 1);
    return group.depth;
  }

  const sets: Batch[][][] = [];
  const seen = new Set<number>();
  for (const i of groups.keys()) {
    if (seen.has(i)) continue;
    const connected = new Set([i]);
    const columns: Batch[][] = [];
    for (const j of connected) {
      seen.add(j);
      for (const k of groups[j].adjacent) connected.add(k);
    }
    // Keep board order even when the draft mentions the same inputs in
    // a different order from an earlier generation.
    for (const j of [...connected].sort((a, b) => a - b)) {
      (columns[depth(j)] ??= []).push(roots[j]);
    }
    sets.push(columns.filter(Boolean));
  }
  return sets;
}

/** The stored order is also the order used by the plan and reference picker.
 * Moving or resizing a tile must never change it on the next Tidy. */
export function arrangeBoard(nodes: ImageNode[], edges: Link[], view: Size, references: string[] = []) {
  if (!nodes.length) return { w: 0, h: 0, positions: new Map<string, Point>() };
  const { byId, incoming, draft, linked, merges } = boardLinks(nodes, edges, references);
  const parent = new Map<string, string>();
  const children = new Map<string, ImageNode[]>();
  for (const node of nodes) {
    if (merges.has(node.id)) continue;
    const id = node.data.runParent;
    const source = id && byId.has(id) ? id : incoming.get(node.id)?.[0];
    if (!source) continue;
    // A stale or circular edge on an old board must not swallow a whole set.
    let root = source;
    while (parent.has(root)) root = parent.get(root)!;
    if (root === node.id) continue;
    parent.set(node.id, source);
    const family = children.get(source) ?? [];
    family.push(node);
    children.set(source, family);
  }

  // A run is one set even if a user branches from just one of its results.
  // Singleton uploads and individual unconnected images share a contact sheet.
  let widest = 1;
  function batches(items: ImageNode[], roots = false) {
    const counts = new Map<string, number>();
    for (const { data } of items) {
      if (data.runId) counts.set(data.runId, (counts.get(data.runId) ?? 0) + 1);
    }
    const groups = new Map<string | undefined, ImageNode[]>();
    for (const node of items) {
      const run = node.data.runId;
      const separate = children.has(node.id) || (roots && linked.has(node.id));
      const key = run && counts.get(run)! > 1 ? run : separate ? node.id : undefined;
      const group = groups.get(key) ?? [];
      group.push(node);
      groups.set(key, group);
    }
    return [...groups.values()].map((group) => {
      const leaves = group.filter((node) => !children.has(node.id)).map(tile);
      const branches = group.filter((node) => children.has(node.id));
      widest = Math.max(widest, leaves.length);
      return { leaves, branches, linked: group.some((n) => linked.has(n.id)) };
    });
  }
  const bands = new Map([...children].map(([id, family]) => {
    const groups = batches(family);
    // Separate runs can share one original photo. Keep the two referenced
    // runs adjacent and allow room for their frames, even under one root.
    const together = groups.filter((group) => group.linked).length > 1;
    if (together) groups.sort((a, b) => Number(b.linked) - Number(a.linked));
    const gap = together ? SOURCE_GAP : byId.get(id)!.data.plan ? ROW_GAP : GAP * 2;
    return [id, { groups, gap }];
  }));
  const roots = batches(nodes.filter(({ id }) => !parent.has(id)), true);
  if (roots.length === 1 && !roots[0].branches.length) return resultGrid(roots[0].leaves, view);
  const families = familyColumns(roots, parent, merges, draft);

  function draw({ leaves, branches }: Batch, columns: number, nested = false): Block {
    const rows = leaves.length ? [sheet(leaves, columns, GAP, nested ? ROW_GAP : GAP)] : [];
    for (const node of branches) {
      const { groups, gap } = bands.get(node.id)!;
      const results = join(groups.map((family) => draw(family, columns, true)), "column", gap);
      rows.push(join([tile(node), results], "row", SOURCE_GAP));
    }
    return join(rows, "column", ROW_GAP);
  }

  function drawFamily(family: Batch[][], columns: number) {
    if (family.length === 1 && family[0].length === 1) return draw(family[0][0], columns);
    const [sources, ...stages] = family.map((groups, depth) => {
      // Loose uploads still make a compact input sheet, even with eight
      // references. Generated sets and their descendants stay intact.
      const inputs: Block[] = [], sets: Block[] = [];
      for (const group of groups) {
        if (!depth && !group.branches.length && group.leaves.length === 1) inputs.push(group.leaves[0]);
        else sets.push(draw(group, columns, depth > 0));
      }
      if (inputs.length) sets.unshift(sheet(inputs, Math.ceil(Math.sqrt(inputs.length / 2))));
      return sets;
    });
    const results = stages.map((sets) => join(sets, "column", SOURCE_GAP));
    // Two inputs flank their shared output. For larger combinations, wrap
    // whole source grids after reserving room for every result column.
    const reserved = results.reduce((w, block) => w + block.w + LINEAGE_GAP, 0);
    const wrap = sources.length > 2 ? bestSheet(sources, view, SET_GAP, reserved, SOURCE_GAP).columns : 1;
    return join([sheet(sources, wrap, SET_GAP, SOURCE_GAP), ...results], "row", LINEAGE_GAP);
  }

  // Measure both the wrap within each set and the wrap between sets.
  // Include all sources and nested plans, and favour keeping a set compact
  // when squeezing it into a single strip would buy little extra zoom.
  let best = Infinity, sets: Block[] = [], across = 1;
  for (const columns of widths(widest)) {
    if (columns === 1 && widest >= 4) continue;
    const blocks = families.map((family) => drawFamily(family, columns));
    const candidate = bestSheet(blocks, view, SET_GAP, 0);
    const strip = widest >= 4 && columns === widest;
    const orphan = columns > 2 && widest % columns === 1;
    const cost = candidate.cost * (strip ? 1.12 : orphan ? 1.08 : 1);
    if (cost < best) {
      sets = blocks;
      across = candidate.columns;
      best = cost;
    }
  }
  return sheet(sets, across, SET_GAP);
}
