const STEP_X = 8;
const STEP_Y = 12;
const GLYPHS = " .:~-+=*ox#%@";
const TAU = Math.PI * 2;
const MAX_CELLS = 16_000;
const RIPPLE_MS = 1320;
const GLOW_RADIUS_SQUARED = 19000;
const GLOW_ROWS = Math.ceil(Math.sqrt(GLOW_RADIUS_SQUARED) / STEP_Y);

type Ripple = {
  x: number; y: number; origin: number; start: number;
  radius: number; strength: number;
};
const STRAND_COUNT = 40;
const INK = Float64Array.from({ length: STRAND_COUNT }, (_, i) => {
  const s = i / (STRAND_COUNT - 1) - 0.5;
  return (0.4 + 0.6 * Math.cos(s * Math.PI)) * (i % 4 === 0 ? 1 : 0.35);
});
// Expand sin(angle + offset) into its sine and cosine components. Mirrored
// strands share the cosine terms, while the sine terms and braid change sign.
const PAIRS = Array.from({ length: STRAND_COUNT / 2 }, (_, i) => {
  const s = i / (STRAND_COUNT - 1) - 0.5;
  return {
    s, side: i % 2 ? 1 : -1,
    foldCos: 0.11 * Math.cos(s * 3.6), foldSin: 0.11 * Math.sin(s * 3.6),
    waveCos: 0.038 * Math.cos(s * 6), waveSin: 0.038 * Math.sin(s * 6),
  };
});

function makeColumn(index: number, columns: number, rows: number) {
  const phase = TAU * (index / columns) - 0.65;
  return {
    sin: Math.sin(phase), cos: Math.cos(phase),
    foldSin: Math.sin(phase * 1.65), foldCos: Math.cos(phase * 1.65),
    waveSin: Math.sin(phase * 2), waveCos: Math.cos(phase * 2),
    braidSin: Math.sin(phase * 1.8), braidCos: Math.cos(phase * 1.8),
    first: rows, last: -1,
  };
}

// Rasterize the type once. A frame then copies small cells instead of asking
// the browser to shape and antialias thousands of individual text runs.
function makeTypeStrip(scale: number) {
  const strip = document.createElement("canvas");
  strip.width = GLYPHS.length * STEP_X * scale;
  strip.height = 2 * STEP_Y * scale;
  const ctx = strip.getContext("2d")!;
  ctx.scale(scale, scale);
  ctx.font = '11px "SFMono-Regular", Consolas, "Liberation Mono", monospace';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (let i = 1; i < GLYPHS.length; i++) {
    const strength = i / (GLYPHS.length - 1);
    const x = (i + 0.5) * STEP_X;
    ctx.fillStyle = "#c3cbd6";
    ctx.globalAlpha = 0.085 + 0.62 * strength;
    ctx.fillText(GLYPHS[i], x, STEP_Y / 2);
    ctx.fillStyle = "#f1f5fc";
    ctx.globalAlpha = 0.12 + 0.84 * strength;
    ctx.fillText(GLYPHS[i], x, STEP_Y * 1.5);
  }
  return strip;
}

/** A grid and glyph atlas for one backing size. Rebuild both on resize or context restoration. */
export function createAsciiRenderer(ctx: CanvasRenderingContext2D, width: number, height: number) {
  const canvas = ctx.canvas;
  // Let letter spacing grow on large screens to bound work, keeping Retina glyphs sharp.
  const gridScale = Math.min(1, Math.sqrt((MAX_CELLS * STEP_X * STEP_Y) / (width * height)));
  const scale = devicePixelRatio > 1 || gridScale < 1 ? 2 : 1;
  const w = scale * STEP_X, h = scale * STEP_Y;
  canvas.width = Math.round(width * gridScale) * scale;
  canvas.height = Math.round(height * gridScale) * scale;
  ctx.imageSmoothingEnabled = false;
  const columns = Math.ceil(canvas.width / w);
  const rows = Math.ceil(canvas.height / h);
  if (!columns || !rows) return;

  const amplitude = Math.min(rows, columns * 1.6);
  const strip = makeTypeStrip(scale);
  const geometry = Array.from({ length: columns }, (_, col) => makeColumn(col, columns, rows));
  const positions = new Float64Array(STRAND_COUNT);
  const density = new Float32Array(rows);
  const tints = new Uint8Array(rows);
  const shades = new Uint8Array(columns * rows);
  const changed = new Uint32Array(columns * rows);
  const grain = new Float64Array(columns * rows);
  for (let col = 0; col < columns; col++) {
    for (let row = 0; row < rows; row++) {
      grain[col * rows + row] = ((col * 177 + row * 131 + col * row * 17) % 97) / 97;
    }
  }

  const ripples: Ripple[] = [];
  let pointerX = 0, pointerY = 0, lastMove = -Infinity;

  function point(x: number, y: number) {
    pointerX = x * gridScale / STEP_X;
    pointerY = y * gridScale / STEP_Y;
    lastMove = performance.now();
  }

  function clearEffects() {
    lastMove = -Infinity;
    ripples.length = 0;
  }

  function pulse(x: number, y: number, origin = 0) {
    if (ripples.length === 4) ripples.shift();
    ripples.push({
      x: x * gridScale, y: y * gridScale, origin: origin * gridScale,
      start: performance.now(), radius: 0, strength: 0,
    });
  }

  // Intersect the ring with this column first. Only the short sections
  // around the intersections need a distance and colour calculation.
  function paintRings(col: number) {
    const column = geometry[col];
    tints.fill(0);
    for (const { x, y, radius, strength } of ripples) {
      const dx = (col + 0.5) * STEP_X - x;
      if (Math.abs(dx) > radius + 22) continue;
      const outer = Math.sqrt((radius + 22) ** 2 - dx * dx);
      const inner = Math.sqrt(Math.max(0, Math.max(0, radius - 52) ** 2 - dx * dx));
      const start = Math.max(0, Math.floor((y - outer) / STEP_Y));
      const end = Math.min(rows - 1, Math.floor((y + outer) / STEP_Y));
      column.first = Math.min(column.first, start);
      column.last = Math.max(column.last, end);
      for (let row = start; row <= end; row++) {
        const dy = (row + 0.5) * STEP_Y - y;
        if (Math.abs(dy) < inner) continue;
        // A narrow crest followed by a fainter second wave.
        const distance = Math.sqrt(dx * dx + dy * dy) - radius;
        const crest = Math.max(0, 1 - Math.abs(distance) / 21);
        const echo = Math.max(0, 1 - Math.abs(distance + 35) / 17);
        const weight = strength * (crest * crest + 0.38 * echo);
        density[row] += weight;
        if (weight > 0.12) tints[row] = 1;
      }
    }
  }

  function draw(time: number) {
    const t = time * 0.00028;
    const glow = Math.max(0, 1 - (time - lastMove) / 1100);
    const sinT = Math.sin(t), cosT = Math.cos(t);
    const sway = 0.48 * sinT;
    const turn = 0.72 * Math.cos(t * 0.72);
    const split = (1 - Math.cos(t * 1.4)) * 0.5;
    const cosSway = Math.cos(sway), sinSway = Math.sin(sway);
    const cosTurn = Math.cos(turn), sinTurn = Math.sin(turn);
    const cosSpread = Math.cos(t * 0.6), sinSpread = Math.sin(t * 0.6);
    while (ripples.length && time - ripples[0].start >= RIPPLE_MS) ripples.shift();
    for (const ring of ripples) {
      const age = Math.max(0, time - ring.start) / RIPPLE_MS;
      ring.radius = ring.origin + 12 + (1 - (1 - age) ** 2) * 302 * gridScale;
      ring.strength = (ring.origin ? 3.2 : 2.35) * (1 - age) ** 1.3;
    }

    let count = 0;
    const rings = ripples.length > 0;
    // Project strands onto a fixed character grid. Folds concentrate ink.
    // Splitting each sample across two rows keeps slow motion continuous.
    for (let col = 0; col < columns; col++) {
      const column = geometry[col];
      const mid = rows * 0.45 + amplitude * (0.155 - split * 0.085) * (column.sin * cosSway + column.cos * sinSway);
      const braid = split * 0.115 * (column.braidSin * cosT - column.braidCos * sinT);
      const spread = 0.19 * (column.cos * cosSpread + column.sin * sinSpread);
      const foldSin = column.foldSin * cosTurn + column.foldCos * sinTurn;
      const foldCos = column.foldCos * cosTurn - column.foldSin * sinTurn;
      const waveSin = column.waveSin * cosT + column.waveCos * sinT;
      const waveCos = column.waveCos * cosT - column.waveSin * sinT;
      for (let i = 0; i < PAIRS.length; i++) {
        const pair = PAIRS[i];
        const center = mid + amplitude * (foldSin * pair.foldCos + waveSin * pair.waveCos);
        const swing = amplitude * (foldCos * pair.foldSin + pair.s * spread + waveCos * pair.waveSin + pair.side * braid);
        positions[i] = center + swing;
        positions[STRAND_COUNT - 1 - i] = center - swing;
      }
      // Keep the original summation order for consistent Float32 rounding.
      const dx = (col - pointerX) * STEP_X;
      const glowHere = glow > 0 && dx * dx < GLOW_RADIUS_SQUARED;
      let first = rows, last = -1;
      for (let i = 0; i < STRAND_COUNT; i++) {
        let y = positions[i];
        // Gently refract existing strands as the cursor moves through them.
        if (glowHere) {
          const dy = (y - pointerY) * STEP_Y;
          const bend = Math.max(0, 1 - (dx * dx + dy * dy) / GLOW_RADIUS_SQUARED);
          y += (y - pointerY) * 0.62 * glow * bend * bend;
        }
        const row = Math.floor(y);
        if (row < 0 || row >= rows - 1) continue;
        first = Math.min(first, row);
        last = Math.max(last, row + 1);
        const ink = INK[i];
        density[row] += ink * (1 - (y - row));
        density[row + 1] += ink * (y - row);
      }
      const previousFirst = column.first, previousLast = column.last;
      column.first = first;
      column.last = last;
      if (rings) paintRings(col);
      if (glowHere) {
        column.first = Math.min(column.first, Math.max(0, Math.floor(pointerY - GLOW_ROWS)));
        column.last = Math.max(column.last, Math.min(rows - 1, Math.ceil(pointerY + GLOW_ROWS)));
      }

      // Include last frame's ink to erase letters left behind as the ribbon moves.
      const start = Math.min(previousFirst, column.first);
      const end = Math.max(previousLast, column.last);
      let clearFrom = -1, clearTo = -1;
      for (let row = start; row <= end; row++) {
        let ink = density[row];
        density[row] = 0;
        if (glowHere) {
          const dy = (row - pointerY) * STEP_Y;
          const falloff = 1 - (dx * dx + dy * dy) / GLOW_RADIUS_SQUARED;
          if (falloff > 0) ink += 0.86 * glow * falloff ** 3;
        }
        const cell = col * rows + row;
        const shade = ink < 0.06 ? 0 : Math.min(GLYPHS.length - 1, Math.floor(ink * 4.2 + grain[cell]));
        const code = shade && rings ? tints[row] * GLYPHS.length + shade : shade;
        const previous = shades[cell];
        if (previous === code) {
          // Clear one run at a time, skipping over transparent cells.
          if (previous && clearFrom >= 0) {
            ctx.clearRect(col * w, clearFrom * h, w, (clearTo - clearFrom + 1) * h);
            clearFrom = -1;
          }
          continue;
        }
        if (previous) {
          if (clearFrom < 0) clearFrom = row;
          clearTo = row;
        }
        shades[cell] = code;
        if (code) changed[count++] = cell;
      }
      if (clearFrom >= 0) ctx.clearRect(col * w, clearFrom * h, w, (clearTo - clearFrom + 1) * h);
    }

    // Batch all glyph copies after erasing, so the browser can reuse its texture.
    for (let i = 0; i < count; i++) {
      const cell = changed[i], code = shades[cell];
      const shade = code % GLYPHS.length, tint = Math.floor(code / GLYPHS.length);
      ctx.drawImage(strip, shade * w, tint * h, w, h, Math.floor(cell / rows) * w, (cell % rows) * h, w, h);
    }
  }

  return { point, pulse, draw, clearEffects };
}
