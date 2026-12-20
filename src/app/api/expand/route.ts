import { browserKeysOnly, hasAccess } from "@/lib/access";
import { expandPrompts, type ExpandRequest } from "@/lib/expand";
import { MAX_FAN_DEPTH, MAX_FAN_OUT, MAX_REFS } from "@/lib/models";
import { ProviderError } from "@/lib/providers/shared";

export const maxDuration = 120;

export type ExpandResponse = ({ ok: true } & Awaited<ReturnType<typeof expandPrompts>>) | { ok: false; error: string };

function reply(body: ExpandResponse, status = 200) {
  return Response.json(body, { status });
}

const MAX_TEXT = 8000;
const MAX_IMAGE_CHARS = 4_000_000;

function validRound(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_FAN_DEPTH;
}

function validText(value: unknown): value is string {
  return typeof value === "string" && value.length <= MAX_TEXT && !!value.trim();
}

function parse(input: unknown): ExpandRequest | string {
  if (!input || typeof input !== "object" || Array.isArray(input)) return "Invalid request.";
  const { brief, count, refs = [], parentPrompt, round, rounds, origin, siblings } = input as Record<string, unknown>;
  if (typeof brief !== "string" || !brief.trim()) return "Write a direction first.";
  if (brief.length > MAX_TEXT) return `Use at most ${MAX_TEXT} characters for the direction.`;
  if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > MAX_FAN_OUT) {
    return `Ask for between 1 and ${MAX_FAN_OUT} variants.`;
  }
  if (round !== undefined && !validRound(round)) return "Invalid round number.";
  if (rounds !== undefined && (!validRound(rounds) || (round !== undefined && round > rounds))) {
    return "Invalid number of rounds.";
  }
  if (origin !== undefined && !validText(origin)) return "Invalid original direction.";
  if (parentPrompt !== undefined && !validText(parentPrompt)) return "Invalid parent prompt.";
  if (siblings !== undefined && (!Array.isArray(siblings) || siblings.length >= MAX_FAN_OUT || !siblings.every(validText))) {
    return "Invalid sibling prompts.";
  }

  if ((round === 1 || rounds === 1) && (origin || parentPrompt || siblings?.length)) {
    return "Branch details belong to a later round.";
  }

  if (!Array.isArray(refs)) return "Invalid reference images.";
  if (refs.length > MAX_REFS) return `Use at most ${MAX_REFS} reference images.`;
  let imageChars = 0;
  for (const ref of refs) {
    if (typeof ref?.mime !== "string" || !/^image\/[\w.+-]{1,64}$/.test(ref.mime) || typeof ref.b64 !== "string") {
      return "A reference image is malformed.";
    }
    imageChars += ref.b64.length;
    if (imageChars > MAX_IMAGE_CHARS) return "Use smaller reference images.";
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(ref.b64)) return "A reference image is malformed.";
  }
  return {
    brief: brief.trim(),
    count,
    refs,
    parentPrompt: parentPrompt?.trim(),
    round,
    rounds,
    origin: origin?.trim(),
    siblings: siblings?.map((prompt) => prompt.trim()),
  };
}

export async function POST(request: Request) {
  if (browserKeysOnly()) return reply({ ok: false, error: "Server generation is disabled. Add your own key in the canvas." }, 403);
  if (!hasAccess(request)) return reply({ ok: false, error: "Wrong or missing password." }, 401);

  const parsed = parse(await request.json().catch(() => null));
  if (typeof parsed === "string") return reply({ ok: false, error: parsed }, 400);

  try {
    return reply({ ok: true, ...await expandPrompts(parsed, request.signal) });
  } catch (error) {
    if (request.signal.aborted) return new Response(null, { status: 499 });
    if (!(error instanceof ProviderError)) console.error("[expand]", error);
    return reply({ ok: false, error: error instanceof ProviderError ? error.message : "Could not write prompts. Try again." }, 502);
  }
}
