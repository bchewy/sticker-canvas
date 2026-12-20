import { imageUsage } from "../pricing";
import OpenAI, { toFile } from "openai";
import { extFor, openAIImage, ProviderError, type ProviderFn } from "./shared";

export const openaiConfigured = () => Boolean(process.env.OPENAI_API_KEY);

export const generateOpenAI: ProviderFn = async (req, signal) => {
  if (!openaiConfigured()) throw new ProviderError("OPENAI_API_KEY is not set.");
  // Only explicit capacity rejections are safe to retry for a paid image.
  const client = new OpenAI({ maxRetries: 0 });

  const common = openAIImage(req);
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
  return { mime: `image/${common.output_format}`, b64, usage: imageUsage(result.usage) };
};
