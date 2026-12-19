import "server-only";
import type { GenerateContentResponseUsageMetadata } from "@google/genai";
import type { ImagesResponse } from "openai/resources/images";
import type { ResponseUsage } from "openai/resources/responses/responses";
import { UNITS_PER_USD, type Charge } from "./cost";
import type { Provider } from "./models";

// Input includes image references unless the API prices those separately.
type TokenKind = "input" | "imageIn" | "cachedIn" | "write30m" | "write12h" | "textOut" | "imageOut";
type Tokens = Partial<Record<TokenKind, number>>;
export type Usage = { tokens: Tokens; tier?: string; reportedUsd?: number };
type PriceRow = {
  provider: Provider;
  models: string[];
  source: string;
  checked: string;
  from?: string;
  until?: string;
  tiers: Record<string, Tokens>;
};

const checked = "2026-12-20";
const openai = { provider: "openai", checked, source: "https://developers.openai.com/api/docs/pricing" } as const;
const vertex = { provider: "vertex", checked, source: "https://cloud.google.com/vertex-ai/generative-ai/pricing" } as const;
const gemini = { provider: "gemini", checked, source: "https://ai.google.dev/gemini-api/docs/pricing" } as const;
const banana = ["gemini-nano-banana-3", "gemini-nano-banana-2.1"];
const pro = ["gemini-3-pro-image"];
const flash = ["gemini-3.1-flash-image"];
const lite = ["gemini-3.1-flash-lite-image"];
const legacy = ["gemini-2.5-flash-image"];
const writer = ["gemini-3.8-flash"];

// USD per million tokens. An omitted rate is unknown, never free.
const prices: PriceRow[] = [
  { ...openai, models: ["gpt-image-2.6-sunburst", "gpt-image-2.6-flare", "gpt-image-2.5-sunburst", "gpt-image-2.5-flare", "gpt-image-2"],
    tiers: { standard: { input: 5, imageIn: 8, imageOut: 30 } } },
  { ...openai, models: ["gpt-6.3-astra"], tiers: {
    standard: { input: 8, cachedIn: 0.4, write30m: 10, write12h: 20, textOut: 40 },
    long: { input: 16, cachedIn: 0.8, write30m: 20, write12h: 40, textOut: 60 },
    fast: { input: 16, cachedIn: 0.8, write30m: 20, write12h: 40, textOut: 80 },
  } },
  { ...vertex, models: banana, tiers: {
    ON_DEMAND: { input: 1.5, cachedIn: 0.15, textOut: 7.5, imageOut: 30 },
    ON_DEMAND_PRIORITY: { input: 2.7, cachedIn: 0.27, textOut: 13.5, imageOut: 54 },
    BATCH: { input: 0.75, cachedIn: 0.075, textOut: 3.75, imageOut: 15 },
  } },
  { ...vertex, models: pro, tiers: {
    ON_DEMAND: { input: 2, cachedIn: 0.2, textOut: 12, imageOut: 120 },
    ON_DEMAND_PRIORITY: { input: 3.6, cachedIn: 0.36, textOut: 21.6, imageOut: 216 },
    ON_DEMAND_FLEX: { input: 1, cachedIn: 0.1, textOut: 6, imageOut: 60 },
  } },
  { ...vertex, models: flash, tiers: {
    ON_DEMAND: { input: 0.5, cachedIn: 0.05, textOut: 3, imageOut: 60 },
    ON_DEMAND_PRIORITY: { input: 0.9, cachedIn: 0.09, textOut: 5.4, imageOut: 108 },
    ON_DEMAND_FLEX: { input: 0.25, cachedIn: 0.025, textOut: 1.5, imageOut: 30 },
  } },
  { ...vertex, models: lite, tiers: {
    ON_DEMAND: { input: 0.25, cachedIn: 0.025, textOut: 1.5, imageOut: 30 },
    ON_DEMAND_PRIORITY: { input: 0.45, cachedIn: 0.045, textOut: 2.7, imageOut: 54 },
    ON_DEMAND_FLEX: { input: 0.125, cachedIn: 0.0125, textOut: 0.75, imageOut: 15 },
  } },
  { ...vertex, models: legacy, tiers: {
    ON_DEMAND: { input: 0.3, textOut: 2.5, imageOut: 30 },
    ON_DEMAND_FLEX: { input: 0.15, textOut: 1.25, imageOut: 15 },
  } },
  { ...vertex, models: writer, until: "2027-01-01", tiers: {
    ON_DEMAND: { input: 0.75, cachedIn: 0.075, textOut: 3.75 },
    ON_DEMAND_PRIORITY: { input: 1.35, cachedIn: 0.135, textOut: 6.75 },
    ON_DEMAND_FLEX: { input: 0.375, cachedIn: 0.0375, textOut: 1.875 },
  } },
  { ...vertex, models: writer, from: "2027-01-01", tiers: {
    ON_DEMAND: { input: 1.5, cachedIn: 0.15, textOut: 7.5 },
    ON_DEMAND_PRIORITY: { input: 2.7, cachedIn: 0.27, textOut: 13.5 },
    ON_DEMAND_FLEX: { input: 0.75, cachedIn: 0.075, textOut: 3.75 },
  } },
  { ...gemini, models: banana, tiers: { standard: { input: 1.5, textOut: 7.5, imageOut: 30 } } },
  { ...gemini, models: pro, tiers: { standard: { input: 2, textOut: 12, imageOut: 120 } } },
  { ...gemini, models: flash, tiers: { standard: { input: 0.5, textOut: 3, imageOut: 60 } } },
  { ...gemini, models: lite, tiers: { standard: { input: 0.25, textOut: 1.5, imageOut: 30 } } },
  { ...gemini, models: legacy, tiers: { standard: { input: 0.3, textOut: 2.5, imageOut: 30 } } },
];

export function imageUsage(usage?: ImagesResponse["usage"]): Usage | null {
  const input = usage?.input_tokens_details;
  if (!usage || !input || input.text_tokens + input.image_tokens !== usage.input_tokens) return null;
  const output = usage.output_tokens_details;
  const imageOut = output?.image_tokens ?? usage.output_tokens;
  const textOut = output?.text_tokens ?? 0;
  if (imageOut + textOut !== usage.output_tokens) return null;
  return { tokens: { input: input.text_tokens, imageIn: input.image_tokens, imageOut, textOut } };
}

export function writerUsage(usage?: ResponseUsage | null, serviceTier?: string | null): Usage | null {
  if (!usage?.input_tokens_details) return null;
  const { cached_tokens: cachedIn, cache_write_tokens: written = 0, cache_write_tokens_details: split } = usage.input_tokens_details;
  const write30m = split?.ttl_30m_tokens ?? written;
  const write12h = split?.ttl_12h_tokens ?? 0;
  if (write30m + write12h !== written) return null;
  const input = usage.input_tokens - cachedIn - written;
  const standard = !serviceTier || serviceTier === "default" || serviceTier === "auto" || serviceTier === "standard";
  const tier = standard ? (usage.input_tokens > 272_000 ? "long" : "standard")
    : serviceTier === "priority" ? "fast" : serviceTier;
  return { tier, tokens: { input, cachedIn, write30m, write12h, textOut: usage.output_tokens } };
}

export function googleUsage(usage: GenerateContentResponseUsageMetadata | undefined, kind: "image" | "prompts"): Usage | null {
  if (!usage || usage.toolUsePromptTokenCount || usage.promptTokenCount == null || usage.candidatesTokenCount == null) return null;
  const cachedIn = usage.cachedContentTokenCount ?? 0;
  const input = usage.promptTokenCount - cachedIn;
  const imageOut = usage.candidatesTokensDetails?.reduce((sum, part) =>
    part.modality === "IMAGE" ? sum + (part.tokenCount ?? 0) : sum, 0) ?? 0;
  if (kind === "image" && !imageOut) return null;
  const text = usage.candidatesTokenCount - imageOut;
  if (text < 0) return null;
  return { tier: usage.trafficType, tokens: { input, cachedIn, imageOut, textOut: text + (usage.thoughtsTokenCount ?? 0) } };
}

export function routerUsage(usage?: { cost?: number; prompt_tokens?: number; completion_tokens?: number;
  completion_tokens_details?: { image_tokens?: number } }): Usage | null {
  if (!usage) return null;
  const imageOut = usage.completion_tokens_details?.image_tokens;
  const tokens = usage.prompt_tokens != null && usage.completion_tokens != null && imageOut != null
    ? { input: usage.prompt_tokens, imageOut, textOut: usage.completion_tokens - imageOut } : {};
  return { reportedUsd: usage.cost, tokens };
}

export function price(provider: Provider, model: string, usage: Usage | null, day = new Date().toISOString().slice(0, 10)): Charge {
  if (!usage) return { cost: null };
  const counts = Object.entries(usage.tokens) as [TokenKind, number][];
  const tokens = counts.reduce((sum, [, count]) => sum + count, 0);
  if (provider === "openrouter") {
    const usd = usage.reportedUsd;
    const cost = usd != null && Number.isFinite(usd) && usd >= 0 ? { usd, basis: "reported" as const } : null;
    return { cost, tokens: tokens || undefined };
  }

  const row = prices.find((p) => p.provider === provider && p.models.includes(model)
    && (!p.from || day >= p.from) && (!p.until || day < p.until));
  const tier = provider === "gemini" ? "standard" : usage.tier ?? (provider === "vertex" ? "ON_DEMAND" : "standard");
  const rates = row?.tiers[tier];
  if (!rates || !tokens) return { cost: null };
  const regional = provider === "vertex" && (process.env.GOOGLE_CLOUD_LOCATION || "global") !== "global";
  let amount = 0;
  for (const [kind, count] of counts) {
    if (!Number.isSafeInteger(count) || count < 0) return { cost: null };
    if (!count) continue;
    const rate = rates[kind];
    if (rate == null) return { cost: null, tokens };
    amount += Math.round(count * rate * UNITS_PER_USD / 1_000_000);
  }
  if (regional) amount = Math.round(amount * 1.1);
  return { cost: { usd: amount / UNITS_PER_USD, basis: "computed" }, tokens };
}
