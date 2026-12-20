// Vercel updates this production alias on each release. Only forward headers
// the canvas needs, keeping cookies from other bchewy.com sites off the origin.
const origin = "sticker-canvas-navy.vercel.app";
const forwarded = [
  "accept", "accept-language", "content-type", "if-none-match", "if-modified-since",
  "range", "rsc", "next-router-state-tree", "next-router-prefetch", "next-url",
];

const canvas = {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.host !== "canvas.bchewy.com") return new Response(null, { status: 404 });
    if (url.protocol !== "https:") {
      url.protocol = "https:";
      return Response.redirect(url, 308);
    }
    const api = url.pathname.startsWith("/api/");
    const headers = new Headers();
    for (const key of forwarded) {
      if (request.headers.has(key)) headers.set(key, request.headers.get(key));
    }
    url.hostname = origin;
    const upstream = await fetch(url, {
      method: request.method,
      body: request.body,
      headers,
      redirect: "manual",
      signal: request.signal,
      ...(api && { cache: "no-store" }),
    });
    const response = new Response(upstream.body, upstream);
    if (api) response.headers.set("Cache-Control", "private, no-store");
    // Do not let intermediaries inject third-party scripts into a page
    // that accepts provider credentials.
    if (response.headers.get("Content-Type")?.startsWith("text/html")) {
      response.headers.append("Cache-Control", "no-transform");
    }
    response.headers.set("Strict-Transport-Security", "max-age=31536000");
    response.headers.set("X-Content-Type-Options", "nosniff");
    return response;
  },
};

export default canvas;
