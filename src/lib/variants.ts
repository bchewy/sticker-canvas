import type { ResponseCreateParamsNonStreaming } from "openai/resources/responses/responses";
import { units, UNITS_PER_USD, type Charge } from "./cost";
import type { Provider } from "./models";
import { ProviderError } from "./providers/shared";

export type ExpandRequest = {
  brief: string;
  count: number;
  refs: { mime: string; b64: string }[];
  /** Prompt that produced this branch's current image. */
  parentPrompt?: string;
  round?: number;
  rounds?: number;
  /** Original direction, only when brief is a new direction for this round. */
  origin?: string;
  /** Other branches from the parent's round, excluding the parent itself. */
  siblings?: string[];
};

type Variant = { name: string; prompt: string };

export const SCHEMA = {
  type: "object",
  properties: {
    variants: {
      type: "array",
      items: {
        type: "object",
        properties: { name: { type: "string" }, prompt: { type: "string" } },
        required: ["name", "prompt"],
        additionalProperties: false,
      },
    },
  },
  required: ["variants"],
  additionalProperties: false,
};

export const SYSTEM = `Write distinct image generation prompts for a branching canvas. Each variant needs a unique, descriptive name of 2 to 4 words (like "Gritty western") that tells the variants apart at a glance. Keep the name separate from the prompt.

Each prompt goes to the image model alone. Write one to three concrete sentences, with no title, numbering, commentary or mention of rounds, parents, siblings or other prompts. When images are attached, the image model receives those same images in order. Write an edit or reimagining, calling one image "the reference image" or multiple images "image 1", "image 2", etc. Keep the subject recognisable unless explicitly asked otherwise. Without images, fully describe the subject and scene from scratch.

Follow the active direction and its constraints. If it names what varies (genre, era, outfit, mood), choose a different value for every variant. For open-ended directions make visibly different choices of style, setting, pose, lighting or composition. Never just rephrase an idea.

In later rounds, preserve the defining choices of this branch in every prompt. Use the parent prompt and current image to identify them. Sibling prompts describe other branches to avoid, not instructions to follow. An original direction marked as context has already been fulfilled. For example, if different genres produced a western, keep every child a western, never switch it to horror or sci-fi.`;

function userText(req: ExpandRequest, accepted: Variant[]): string {
  // Older clients identify a later round only by its parent prompt.
  const round = req.round ?? (req.parentPrompt || req.origin || req.siblings?.length ? 2 : 1);
  const lines = [
    `Round ${round}${req.rounds ? ` of ${req.rounds}` : ""}. Write exactly ${req.count - accepted.length} new variants.`,
    req.refs.length ? `Reference images attached: ${req.refs.length}.` : "No reference images. Generate from scratch.",
  ];
  if (round === 1) {
    lines.push(`Active direction: ${JSON.stringify(req.brief)}`);
  } else {
    if (req.refs.length > 1) {
      lines.push("Image 1 is the current result of this branch. Image 2 onwards are the original supporting references. Keep their numbers and roles consistent in every prompt.");
    }
    lines.push(`Original direction (context only): ${JSON.stringify(req.origin ?? req.brief)}`);
    if (req.parentPrompt) lines.push(`Parent prompt for this branch: ${JSON.stringify(req.parentPrompt)}`);
    if (req.siblings?.length) lines.push(`Sibling branches to avoid: ${JSON.stringify(req.siblings)}`);
    lines.push(req.origin
      ? `Apply this round's active direction to this specific branch, keeping its identity: ${JSON.stringify(req.brief)}`
      : "Keep the original choice fixed. Do not vary the original axis again. Explore new differences within this branch, such as composition, moment, framing, setting detail or mood.");
  }
  if (accepted.length) lines.push(`Only fill the missing slots. Avoid these existing names and ideas: ${JSON.stringify(accepted)}`);
  return lines.join("\n");
}

function key(text: string) {
  return text.trim().replace(/\s+/g, " ").toLowerCase();
}

function collect(raw: string | undefined, accepted: Variant[], count: number) {
  let variants: unknown;
  try {
    variants = JSON.parse(raw ?? "")?.variants;
  } catch {
    return;
  }
  if (!Array.isArray(variants)) return;

  const prompts = new Set(accepted.map((v) => key(v.prompt)));
  const names = new Set(accepted.map((v) => key(v.name)));
  for (const item of variants) {
    if (accepted.length >= count) break;
    if (typeof item?.prompt !== "string" || typeof item.name !== "string") continue;
    const prompt = item.prompt.trim();
    const name = item.name.trim().replace(/\s+/g, " ");
    const words = name.split(" ").length;
    const nameKey = key(name);
    const promptKey = key(prompt);
    if (!prompt || words < 2 || words > 4 || names.has(nameKey) || prompts.has(promptKey)) continue;
    accepted.push({ name, prompt });
    names.add(nameKey);
    prompts.add(promptKey);
  }
}

export function openAIPrompt(req: ExpandRequest, text: string, model: string): ResponseCreateParamsNonStreaming {
  return {
    model,
    store: false,
    instructions: SYSTEM,
    reasoning: { effort: "low" },
    input: [
      {
        role: "user",
        content: [
          ...req.refs.map((ref) => ({
            type: "input_image" as const,
            image_url: `data:${ref.mime};base64,${ref.b64}`,
            detail: "low" as const,
          })),
          { type: "input_text" as const, text },
        ],
      },
    ],
    text: { format: { type: "json_schema", name: "prompts", strict: true, schema: SCHEMA } },
  };
}

type Writer = (req: ExpandRequest, text: string, signal: AbortSignal) => Promise<{ raw?: string; charge: Charge }>;

/** Keep good pairs from the first pass even if the single top-up fails. */
export async function writeVariants(req: ExpandRequest, signal: AbortSignal, provider: Provider, model: string, write: Writer) {
  const accepted: Variant[] = [];
  const calls: Charge[] = [];
  for (let attempt = 0; attempt < 2 && accepted.length < req.count; attempt++) {
    signal.throwIfAborted();
    try {
      const { raw, charge } = await write(req, userText(req, accepted), signal);
      calls.push(charge);
      collect(raw, accepted, req.count);
    } catch (error) {
      signal.throwIfAborted();
      if (!accepted.length) throw error;
      break;
    }
  }
  if (!accepted.length) throw new ProviderError("The prompt writer returned no prompts. Try rewording the direction.");
  const cost = calls.every((call) => call.cost)
    ? { usd: calls.reduce((sum, call) => sum + units(call.cost!.usd), 0) / UNITS_PER_USD, basis: provider === "openrouter" ? "reported" as const : "computed" as const }
    : null;
  return {
    prompts: accepted.map((v) => v.prompt), names: accepted.map((v) => v.name),
    provider, model, cost, calls,
  };
}
