import { units, UNITS_PER_USD, type Charge } from "./cost";
import { googleUsage, price, writerUsage } from "./pricing";
import { GoogleGenAI } from "@google/genai";
import OpenAI from "openai";
import { openaiConfigured } from "./providers/openai";
import { ProviderError } from "./providers/shared";
import { vertexConfigured } from "./providers/vertex";

export { MAX_FAN_OUT } from "./models";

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

const OPENAI_TEXT_MODEL = process.env.OPENAI_TEXT_MODEL || "gpt-6.3-astra";
const VERTEX_TEXT_MODEL = process.env.VERTEX_TEXT_MODEL || "gemini-3.8-flash";

const SCHEMA = {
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

const SYSTEM = `Write distinct image generation prompts for a branching canvas. Each variant needs a unique, descriptive name of 2 to 4 words (like "Gritty western") that tells the variants apart at a glance. Keep the name separate from the prompt.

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

async function expandOpenAI(req: ExpandRequest, text: string, signal: AbortSignal) {
  const response = await new OpenAI().responses.create({
    model: OPENAI_TEXT_MODEL,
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
  }, { signal });
  return {
    raw: response.output_text,
    charge: price("openai", OPENAI_TEXT_MODEL, writerUsage(response.usage, response.service_tier)),
  };
}

async function expandVertex(req: ExpandRequest, text: string, signal: AbortSignal) {
  const json = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  const client = new GoogleGenAI({
    vertexai: true,
    project: process.env.GOOGLE_CLOUD_PROJECT,
    location: process.env.GOOGLE_CLOUD_LOCATION || "global",
    ...(json ? { googleAuthOptions: { credentials: JSON.parse(json) } } : {}),
  });
  const response = await client.models.generateContent({
    model: VERTEX_TEXT_MODEL,
    contents: [
      {
        role: "user",
        parts: [...req.refs.map((ref) => ({ inlineData: { mimeType: ref.mime, data: ref.b64 } })), { text }],
      },
    ],
    config: { abortSignal: signal, systemInstruction: SYSTEM, responseMimeType: "application/json", responseJsonSchema: SCHEMA },
  });
  return {
    raw: response.text,
    charge: price("vertex", VERTEX_TEXT_MODEL, googleUsage(response.usageMetadata, "prompts")),
  };
}

/** The model that will write fan-out prompts, or null when neither provider is set up. */
export const expandModel = () => (openaiConfigured() ? OPENAI_TEXT_MODEL : vertexConfigured() ? VERTEX_TEXT_MODEL : null);

/** Keep good pairs from the first pass even if the single top-up fails. */
export async function expandPrompts(req: ExpandRequest, signal: AbortSignal) {
  const write = openaiConfigured() ? expandOpenAI : vertexConfigured() ? expandVertex : null;
  if (!write) throw new ProviderError("Fan-out needs OpenAI or Vertex AI configured to write the prompts.");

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
    ? { usd: calls.reduce((sum, call) => sum + units(call.cost!.usd), 0) / UNITS_PER_USD, basis: "computed" as const }
    : null;
  return {
    prompts: accepted.map((v) => v.prompt), names: accepted.map((v) => v.name),
    provider: write === expandOpenAI ? "openai" as const : "vertex" as const,
    model: expandModel()!, cost, calls,
  };
}
