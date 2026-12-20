import { timingSafeEqual } from "node:crypto";

export const ACCESS_HEADER = "x-canvas-password";

/** Hosting a production build never implicitly shares the host's credentials. */
export function browserKeysOnly(): boolean {
  if (process.env.CANVAS_MODE === "public") return true;
  if (process.env.CANVAS_PASSWORD) return false;
  return process.env.NODE_ENV === "production" || process.env.VERCEL === "1" || !!process.env.VERCEL_ENV ||
    !(process.env.OPENAI_API_KEY || process.env.GEMINI_API_KEY || process.env.OPENROUTER_API_KEY || process.env.GOOGLE_CLOUD_PROJECT);
}

export function hasAccess(request: Request): boolean {
  if (browserKeysOnly()) return false;
  const expected = process.env.CANVAS_PASSWORD;
  if (!expected) return true;
  const given = Buffer.from(request.headers.get(ACCESS_HEADER) ?? "");
  const want = Buffer.from(expected);
  return given.length === want.length && timingSafeEqual(given, want);
}
