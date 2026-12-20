import { price } from "@/lib/pricing";
import { browserKeysOnly, hasAccess } from "@/lib/access";
import { ASPECTS, MAX_REFS, QUALITIES, type GenerateRequest, type GenerateResponse, type Provider } from "@/lib/models";
import { generateGemini } from "@/lib/providers/gemini";
import { generateOpenAI } from "@/lib/providers/openai";
import { generateOpenRouter } from "@/lib/providers/openrouter";
import { ProviderError, type ProviderFn } from "@/lib/providers/shared";
import { generateVertex } from "@/lib/providers/vertex";

export const maxDuration = 300;

const PROVIDERS: Record<Provider, ProviderFn> = {
  openai: generateOpenAI,
  gemini: generateGemini,
  vertex: generateVertex,
  openrouter: generateOpenRouter,
};

function reply(body: GenerateResponse, status = 200) {
  return Response.json(body, { status });
}

function parse(input: unknown): GenerateRequest | string {
  if (!input || typeof input !== "object") return "Invalid request.";
  const body = input as Record<string, unknown>;

  if (typeof body.provider !== "string" || !Object.hasOwn(PROVIDERS, body.provider)) return "Unknown provider.";
  if (typeof body.model !== "string" || !body.model) return "Pick a model.";
  if (typeof body.prompt !== "string" || !body.prompt.trim()) return "Write a prompt first.";

  const refs = Array.isArray(body.refs) ? body.refs : [];
  if (refs.length > MAX_REFS) return `Use at most ${MAX_REFS} reference images.`;
  for (const ref of refs) {
    if (typeof ref?.mime !== "string" || !ref.mime.startsWith("image/") || typeof ref?.b64 !== "string") {
      return "A reference image is malformed.";
    }
  }

  return {
    provider: body.provider as Provider,
    model: body.model,
    prompt: body.prompt.trim(),
    aspect: ASPECTS.find((a) => a === body.aspect) ?? "auto",
    quality: QUALITIES.find((q) => q === body.quality) ?? "auto",
    transparent: body.transparent === true,
    refs: refs as GenerateRequest["refs"],
  };
}

export async function POST(request: Request) {
  if (browserKeysOnly()) return reply({ ok: false, error: "Server generation is disabled. Add your own key in the canvas." }, 403);
  if (!hasAccess(request)) return reply({ ok: false, error: "Wrong or missing password." }, 401);

  const parsed = parse(await request.json().catch(() => null));
  if (typeof parsed === "string") return reply({ ok: false, error: parsed }, 400);

  try {
    request.signal.throwIfAborted();
    const { mime, b64, text, usage } = await PROVIDERS[parsed.provider](parsed, request.signal);
    request.signal.throwIfAborted();
    return reply({ ok: true, image: { mime, b64 }, text, ...price(parsed.provider, parsed.model, usage) });
  } catch (error) {
    if (request.signal.aborted) return new Response(null, { status: 499 });
    const status = error instanceof Error && "status" in error ? error.status : undefined;
    const code = error instanceof Error && "code" in error ? error.code : undefined;
    const raw = error instanceof Error ? error.message : "Generation failed.";
    // The Gemini API's free tier has no allowance for image models. Its 429 looks
    // like a rate limit but never clears, so say what it is instead of retrying.
    const freeTier = parsed.provider === "gemini" && status === 429 && /free[_ ]tier/i.test(raw);
    const quota = freeTier || (parsed.provider === "openai" && (code === "insufficient_quota" || code === "billing_hard_limit_reached"));
    const busy = !quota && (status === 429 || status === 503);
    const message = freeTier
      ? "This Gemini API key is on the free tier, which does not include image models. Upgrade its project to a paid tier in Google AI Studio (Billing), then try again."
      : raw;
    if (!busy && !freeTier && !(error instanceof ProviderError)) console.error(`[generate] ${parsed.provider}/${parsed.model}`, error);
    return reply({ ok: false, error: message, busy }, 502);
  }
}
