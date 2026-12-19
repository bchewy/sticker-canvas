import { imageUsage } from "../pricing";
import OpenAI, { toFile } from "openai";
import type { Aspect } from "@/lib/models";
import { extFor, ProviderError, type ProviderFn } from "./shared";

// Sizes must be multiples of 16 and between 655,360 and 8,294,400 pixels.
const SIZE: Record<Aspect, string> = {
  auto: "auto",
  "1:1": "1024x1024",
  "3:2": "1536x1024",
  "2:3": "1024x1536",
  "4:3": "1408x1056",
  "3:4": "1056x1408",
  "16:9": "1536x864",
  "9:16": "864x1536",
};

export const openaiConfigured = () => Boolean(process.env.OPENAI_API_KEY);

export const generateOpenAI: ProviderFn = async (req, signal) => {
  if (!openaiConfigured()) throw new ProviderError("OPENAI_API_KEY is not set.");
  // Only explicit capacity rejections are safe to retry for a paid image.
  const client = new OpenAI({ maxRetries: 0 });

  const outputFormat = req.transparent ? "png" : "webp";
  const common = {
    model: req.model,
    prompt: req.prompt,
    size: SIZE[req.aspect],
    quality: req.quality,
    output_format: outputFormat,
    background: req.transparent ? "transparent" : "auto",
  } as const;

  const result = req.refs.length
    ? await client.images.edit({
        ...common,
        image: await Promise.all(
          req.refs.map((ref, i) =>
            toFile(Buffer.from(ref.b64, "base64"), `reference-${i + 1}.${extFor(ref.mime)}`, { type: ref.mime }),
          ),
        ),
      }, { signal })
    : await client.images.generate(common, { signal });

  const b64 = result.data?.[0]?.b64_json;
  if (!b64) throw new ProviderError("OpenAI returned no image.");
  return { mime: `image/${outputFormat}`, b64, usage: imageUsage(result.usage) };
};
