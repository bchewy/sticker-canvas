import assert from "node:assert/strict";
import test from "node:test";
import { openBundle, origin } from "./bundle.mjs";

async function openBoard(t) {
  const page = await openBundle(t);
  await page.goto(origin + "/seed");
  await page.evaluate(async () => {
    const image = async (size) => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = size;
      canvas.getContext("2d").fillRect(0, 0, size, size);
      return new Promise((resolve) => canvas.toBlob(resolve));
    };
    const [thumb, original] = await Promise.all([image(280), image(1024)]);
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open("keyval-store");
      req.onupgradeneeded = () => req.result.createObjectStore("keyval");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const nodes = ["a", "b"].map((id, i) => ({
      id, type: "image", position: { x: 320 + i * 340, y: 220 },
      data: { w: 280, h: 280, status: "ready", blobId: id },
    }));
    const edges = [{ id: "a-b", source: "a", target: "b" }];
    const tx = db.transaction("keyval", "readwrite");
    const store = tx.objectStore("keyval");
    store.put({ nodes, edges, revision: 1, viewport: { x: 0, y: 0, zoom: 1 } }, "board:v1");
    for (const { id } of nodes) {
      store.put(thumb, "thumb:" + id);
      store.put(original, "blob:" + id);
    }
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    localStorage.setItem("sticker-canvas:settings", JSON.stringify({ background: "ascii", scroll: "trackpad" }));
  });
  await page.addInitScript(() => {
    window.camera = () => {
      const m = new DOMMatrix(document.querySelector(".react-flow__viewport").style.transform);
      return [m.e, m.f, m.a];
    };
    window.pinch = async (target) => {
      const step = navigator.userAgent.includes("Mac") ? 0.02 : 0.002;
      const deltaY = -Math.log2(target / window.camera()[2]) / (step * 4);
      for (let i = 0; i < 4; i++) {
        document.querySelector(".react-flow__pane").dispatchEvent(new WheelEvent("wheel", {
          deltaY, ctrlKey: true, clientX: 460, clientY: 360, bubbles: true, cancelable: true,
        }));
      }
      await new Promise(requestAnimationFrame);
    };
  });
  await page.goto(origin);
  await page.waitForSelector(".lineage-flow");
  await page.waitForFunction(() => document.querySelectorAll(".tile-card img").length === 2);
  return page;
}

test("each pinch burst moves once and paints the pulses at the same zoom", async (t) => {
  const page = await openBoard(t);
  const samples = await page.evaluate(async () => {
    const view = document.querySelector(".react-flow__viewport");
    const ctx = document.querySelector(".lineage-flow").getContext("2d");
    let writes = 0;
    const observer = new MutationObserver((changes) => { writes += changes.length; });
    observer.observe(view, { attributeFilter: ["style"] });
    const results = [];
    for (const target of [0.9, 0.34, 0.2, 0.31, 0.55, 1.7, 2.2, 1]) {
      writes = 0;
      await window.pinch(target);
      results.push({ target, writes, camera: window.camera(), pulse: ctx.getTransform().a });
    }
    observer.disconnect();
    return results;
  });
  for (const { target, writes, camera: [x, y, zoom], pulse } of samples) {
    assert.equal(writes, 1);
    assert.ok(Math.abs(zoom - target) < 0.0001);
    assert.ok(Math.abs(zoom - pulse) < 0.0001);
    assert.ok(Math.abs(x + 460 * zoom - 460) < 0.01 && Math.abs(y + 360 * zoom - 360) < 0.01);
  }
});

test("entering and leaving the overview keeps tiles aligned and clickable", async (t) => {
  const page = await openBoard(t);
  const samples = await page.evaluate(async () => {
    const results = [];
    const second = document.querySelector('[data-id="b"] .tile-card img');
    const hit = (x) => document.elementFromPoint(x, 360)?.closest(".react-flow__node")?.dataset.id;
    // The zoom anchor is the center of A. B is 340 board units to its right.
    for (const zoom of [0.36, 0.24, 0.09, 0.33, 0.26, 0.36, 1]) {
      await window.pinch(zoom);
      const { x, y, width, height } = second.getBoundingClientRect();
      results.push({ zoom, x, y, width, height, hits: [hit(460), hit(460 + 340 * zoom)] });
    }
    return results;
  });
  for (const { zoom, x, y, width, height, hits } of samples) {
    assert.deepEqual(hits, ["a", "b"], `tile hit targets at ${zoom}`);
    assert.ok(Math.abs(x + width / 2 - (460 + 340 * zoom)) < 0.1);
    assert.ok(Math.abs(y + height / 2 - 360) < 0.1);
    assert.ok(Math.abs(width - 280 * zoom) < 0.1 && Math.abs(height - 280 * zoom) < 0.1);
  }
});

test("a two-finger pan burst draws the pulses once at the final position", async (t) => {
  const page = await openBoard(t);
  const { draws, camera, pulses } = await page.evaluate(async () => {
    const pane = document.querySelector(".react-flow__pane");
    const ctx = document.querySelector(".lineage-flow").getContext("2d");
    await new Promise(requestAnimationFrame);
    let draws = 0;
    const clear = ctx.clearRect.bind(ctx);
    ctx.clearRect = (...args) => { draws++; clear(...args); };
    for (let i = 0; i < 8; i++) {
      pane.dispatchEvent(new WheelEvent("wheel", { deltaX: 2, deltaY: 4, bubbles: true, cancelable: true }));
    }
    await new Promise(requestAnimationFrame);
    const { e, f } = ctx.getTransform();
    return { draws, camera: window.camera().slice(0, 2), pulses: [e, f] };
  });
  assert.equal(draws, 1);
  assert.notDeepEqual(camera, [0, 0]);
  assert.deepEqual(pulses, camera);
});

test("reversing at 200% keeps the image and returning later loads a live URL", async (t) => {
  const page = await openBoard(t);
  const tile = page.locator('[data-id="a"] .tile-card img');
  await page.evaluate(() => {
    window.released = new Set();
    window.failedImages = [];
    const revoke = URL.revokeObjectURL.bind(URL);
    URL.revokeObjectURL = (url) => {
      window.released.add(url);
      revoke(url);
    };
    document.addEventListener("error", ({ target }) => {
      if (target.matches?.(".tile-card img")) window.failedImages.push(target.src);
    }, true);
  });
  await page.evaluate(() => window.pinch(2.4));
  await page.waitForFunction(() => document.querySelector('[data-id="a"] img').naturalWidth === 1024);
  const original = await tile.getAttribute("src");
  const swaps = await tile.evaluate(async (img) => {
    let changes = 0;
    const observer = new MutationObserver((records) => { changes += records.length; });
    observer.observe(img, { attributeFilter: ["src"] });
    for (let i = 0; i < 4; i++) {
      await window.pinch(1.85);
      await window.pinch(2.4);
    }
    observer.disconnect();
    return changes;
  });
  assert.equal(swaps, 0);
  await page.evaluate(() => window.pinch(1.75));
  await page.waitForFunction(() => document.querySelector('[data-id="a"] img').naturalWidth === 280);
  await page.waitForFunction((url) => window.released.has(url), original);
  await page.evaluate(() => window.pinch(2.4));
  await page.waitForFunction(() => document.querySelector('[data-id="a"] img').naturalWidth === 1024);
  assert.notEqual(await tile.getAttribute("src"), original);
  assert.deepEqual(await page.evaluate(() => window.failedImages), []);
});

test("an immediate reload after moving a tile, pinching and panning keeps the final view", async (t) => {
  const page = await openBoard(t);
  await page.mouse.move(460, 360);
  await page.mouse.down();
  await page.mouse.move(520, 400, { steps: 5 });
  await page.mouse.up();
  const before = await page.evaluate(async () => {
    await window.pinch(1.4);
    document.querySelector(".react-flow__pane").dispatchEvent(new WheelEvent("wheel", {
      deltaX: 16, deltaY: 20, bubbles: true, cancelable: true,
    }));
    await new Promise(requestAnimationFrame);
    return window.camera();
  });
  await page.reload();
  await page.waitForSelector(".tile-card img");
  const after = await page.evaluate(() => window.camera());
  assert.deepEqual(after, before);
});
