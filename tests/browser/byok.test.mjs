import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { openBundle, origin } from "./bundle.mjs";

const services = {
  openai: { label: "OpenAI", host: "api.openai.com", model: "gpt-image-2.6-flare", validation: "/v1/models" },
  gemini: { label: "Gemini", host: "generativelanguage.googleapis.com", model: "gemini-3-pro-image", validation: "/v1beta/models" },
  openrouter: { label: "OpenRouter", host: "openrouter.ai", model: "example/paint", validation: "/api/v1/key" },
};
const catalog = {
  browserKeys: true, configured: {}, fanOutModel: null,
  models: Object.entries(services).map(([provider, { label, model }]) => ({
    key: provider + ":" + model, provider, model, label: label + " image", refs: true,
  })),
};
const sample = readFileSync("public/studio/chrome.webp");
const image = sample.toString("base64");
const variants = JSON.stringify({ variants: [
  { name: "Silver moon", prompt: "A moon" }, { name: "Paper sun", prompt: "A sun" },
] });
const key = "dummy-browser-credential";
const button = (page, name) => page.getByRole("button", { name, exact: true });

async function fixture(t, provider, { phone = false } = {}) {
  const service = services[provider];
  const calls = [], problems = [];
  const page = await openBundle(t, {
    catalog,
    viewport: phone ? { width: 360, height: 740 } : undefined,
    handle: (route, url) => {
      const request = route.request();
      if (url.hostname !== service.host) {
        if (request.method() === "POST") problems.push("Unexpected POST to " + url.hostname);
        return route.abort();
      }
      const headers = { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "GET, POST" };
      if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
      const auth = request.headers()[provider === "gemini" ? "x-goog-api-key" : "authorization"];
      const valid = auth === (provider === "gemini" ? key : "Bearer " + key);
      const path = url.pathname;
      const data = request.postData() ?? "";
      calls.push({ path, data, valid });
      if (!valid) return route.fulfill({ status: 401, headers, json: { error: { message: "Echoed invalid key" } } });
      if (path === service.validation) return route.fulfill({ headers, json: { data: [] } });
      let json;
      if (path === "/v1/responses") json = { output: [{ type: "message", content: [{ type: "output_text", text: variants }] }] };
      else if (path === "/api/v1/chat/completions") json = { choices: [{ message: { content: variants } }], usage: { cost: 0.001 } };
      else if (path.endsWith(":generateContent")) {
        const part = JSON.parse(data).systemInstruction ? { text: variants } : { inlineData: { mimeType: "image/webp", data: image } };
        json = { candidates: [{ content: { parts: [part] } }] };
      } else if (["/v1/images/generations", "/v1/images/edits", "/api/v1/images"].includes(path)) {
        json = { data: [{ b64_json: image }], usage: { cost: 0.05 } };
      } else return route.abort();
      return route.fulfill({ headers, json });
    },
  });
  page.on("pageerror", (err) => problems.push(err.message));
  page.on("dialog", async (d) => { problems.push("Unexpected password prompt"); await d.dismiss(); });
  page.on("request", (r) => {
    if (r.url().includes(key) || r.postData()?.includes(key)) problems.push("Key found in URL or body");
    if (new URL(r.url()).hostname !== service.host && JSON.stringify(r.headers()).includes(key)) problems.push("Key sent to another host");
  });
  await page.addInitScript(() => {
    if (!localStorage.getItem("sticker-canvas:settings")) {
      localStorage.setItem("sticker-canvas:settings", JSON.stringify({ fanCount: 2, background: "still" }));
    }
  });
  await page.goto(origin);
  await button(page, "Add API key").click();
  await button(page, service.label).click();
  const connect = async () => {
    await page.locator("#provider-key").fill(key);
    await button(page, "Use key").click();
    await button(page, "Generate").waitFor();
  };
  t.after(() => assert.deepEqual(problems, []));
  return { page, calls, connect };
}

for (const provider of Object.keys(services)) {
  test(`${provider} sends ordered references and fan-out directly to the selected provider`, async (t) => {
    const { page, calls, connect } = await fixture(t, provider);
    await connect();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].path, services[provider].validation);
    await page.locator("#canvas-upload").setInputFiles(["ridge", "facade"].map((name) => ({
      name: name + ".webp", mimeType: "image/webp", buffer: readFileSync(`public/studio/${name}.webp`),
    })));
    await page.locator(".ref-strip img").nth(1).waitFor();
    await page.locator("#canvas-prompt").fill("Keep the first shape and use the second texture");
    await button(page, "Generate").click();
    await page.locator(".tile-card img").nth(2).waitFor();
    assert.equal(calls.length, 2);
    if (provider === "openai") {
      assert.equal(calls[1].path, "/v1/images/edits");
      assert.ok(calls[1].data.includes("reference-1.webp") && calls[1].data.includes("reference-2.webp"));
    } else {
      const first = readFileSync("public/studio/ridge.webp").toString("base64");
      const second = readFileSync("public/studio/facade.webp").toString("base64");
      assert.ok(calls[1].data.includes(first) && calls[1].data.indexOf(first) < calls[1].data.indexOf(second));
    }
    await page.getByRole("button", { name: /^Generation options,/ }).click();
    await button(page, "Fan out").click();
    await button(page, "Close generation options").click();
    await page.locator("#canvas-prompt").fill("Two celestial variants");
    await button(page, "Generate 2 images").click();
    await page.locator(".tile-card img").nth(4).waitFor();
    assert.equal(calls.length, 5);
    assert.ok(calls.every((c) => c.valid));
    assert.ok(calls[2].data.includes("Two celestial variants"));
    assert.ok(calls.slice(3).some((c) => c.data.includes("A moon")));
    assert.ok(calls.slice(3).some((c) => c.data.includes("A sun")));
    const persisted = await page.evaluate(async () => {
      const db = await new Promise((resolve) => {
        const op = indexedDB.open("keyval-store");
        op.onsuccess = () => resolve(op.result);
      });
      const records = await new Promise((resolve) => {
        const op = db.transaction("keyval").objectStore("keyval").getAll();
        op.onsuccess = () => resolve(op.result);
      });
      db.close();
      return JSON.stringify([localStorage, records, document.body.innerText]);
    });
    assert.equal(persisted.includes(key), false);
  });
}

test("mobile key setup rejects mistakes, survives reload and can be cleared", async (t) => {
  const { page, calls, connect } = await fixture(t, "openai", { phone: true });
  const input = page.locator("#provider-key");
  assert.equal(await input.getAttribute("type"), "password");
  await input.fill("sk-or-example-wrong-provider");
  await button(page, "Use key").click();
  await page.getByText(/Switch providers first/).waitFor();
  assert.equal(calls.length, 0);
  await input.fill("invalid-browser-example");
  await button(page, "Use key").click();
  await page.getByText(/rejected this key/).waitFor();
  assert.equal(await page.locator("body").innerText().then((v) => v.includes("Echoed invalid key")), false);
  assert.equal(await page.evaluate(() => sessionStorage.length), 0);
  await connect();
  await page.reload();
  await button(page, "Generate").waitFor();
  await button(page, "Settings").click();
  await button(page, "Manage OpenAI key").click();
  assert.equal(await input.inputValue(), "");
  await button(page, "Remove key").click();
  await button(page, "Close settings").click();
  await button(page, "Add API key").waitFor();
  assert.equal(await page.evaluate(() => JSON.stringify(sessionStorage).includes("dummy-browser-credential")), false);
  await page.reload();
  await button(page, "Add API key").waitFor();
  assert.equal(calls.length, 2);
});
