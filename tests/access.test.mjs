import assert from "node:assert/strict";
import test from "node:test";
import { ACCESS_HEADER, browserKeysOnly, hasAccess } from "../src/lib/access.ts";

const request = (password) => new Request("https://canvas.test/api/models", {
  headers: password ? { [ACCESS_HEADER]: password } : {},
});

test("a missing canvas password only allows local access", (t) => {
  const previous = process.env;
  t.after(() => { process.env = previous; });
  process.env = { NODE_ENV: "development", OPENAI_API_KEY: "local-only" };
  assert.equal(hasAccess(request()), true);
  process.env = {};
  assert.equal(browserKeysOnly(), true);
  process.env = { NODE_ENV: "production", OPENAI_API_KEY: "unused" };
  assert.equal(hasAccess(request()), false);
  process.env = { VERCEL: "1" };
  assert.equal(hasAccess(request()), false);
  for (const environment of ["preview", "production"]) {
    process.env = { VERCEL_ENV: environment, CANVAS_PASSWORD: "" };
    assert.equal(hasAccess(request("anything")), false);
  }
});

test("a protected canvas requires the exact password", (t) => {
  const previous = process.env;
  t.after(() => { process.env = previous; });
  process.env = { VERCEL_ENV: "production", CANVAS_PASSWORD: "test-only" };
  assert.equal(hasAccess(request()), false);
  assert.equal(hasAccess(request("short")), false);
  assert.equal(hasAccess(request("test-onlY")), false);
  assert.equal(hasAccess(request("test-only")), true);
  process.env.CANVAS_MODE = "public";
  assert.equal(hasAccess(request("test-only")), false);
});
