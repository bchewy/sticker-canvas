import { chromium } from "playwright";

export const origin = "https://canvas.test";

// Serve the real production assets in an isolated browser. Everything else,
// including calls to providers, must have an explicit test handler.
export async function openBundle(t, { catalog, handle, viewport = { width: 1280, height: 800 } } = {}) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport, reducedMotion: "no-preference" });
  page.setDefaultTimeout(8000);
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.protocol === "blob:") return route.continue();
    if (url.origin === origin) {
      const path = url.pathname;
      if (path === "/seed") return route.fulfill({ contentType: "text/html", body: "<!doctype html>" });
      if (path === "/") return route.fulfill({ path: ".next/server/app/index.html" });
      if (path.startsWith("/_next/static/")) return route.fulfill({ path: path.replace("/_next/", ".next/") });
      if (path === "/api/models") return route.fulfill({ json: catalog ?? { models: [], configured: {}, fanOutModel: null } });
      if (path === "/studio-mark.svg" || path.startsWith("/studio/")) return route.fulfill({ path: "public" + path });
    }
    return handle ? handle(route, url) : route.abort();
  });
  return page;
}
