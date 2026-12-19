import { timingSafeEqual } from "node:crypto";

export const ACCESS_HEADER = "x-canvas-password";

/**
 * When CANVAS_PASSWORD is set, every API call must carry it. Leave it unset for
 * local use; set it before deploying anywhere public, since each generation
 * spends provider credits.
 */
export function hasAccess(request: Request): boolean {
  const expected = process.env.CANVAS_PASSWORD;
  if (!expected) return true;
  const given = Buffer.from(request.headers.get(ACCESS_HEADER) ?? "");
  const want = Buffer.from(expected);
  return given.length === want.length && timingSafeEqual(given, want);
}
