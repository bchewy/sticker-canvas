// The draft belongs to this tab. Image mentions keep a stable node identity
// until they are resolved against the exact list sent with a generation.
export type PromptPart = string | { imageId: string };

export function describePrompt(parts: PromptPart[], refIds: string[]) {
  let text = "";
  let afterMention = false;
  const missing = new Set<string>();
  for (const part of parts) {
    if (typeof part === "string") {
      // A paste or edit can remove the spaces around an atomic mention.
      if (afterMention && /^[\p{L}\p{N}_]/u.test(part)) text += " ";
      text += part;
      afterMention = false;
      continue;
    }
    const index = refIds.indexOf(part.imageId);
    if (index === -1) missing.add(part.imageId);
    else {
      if (/[\p{L}\p{N}_]$/u.test(text)) text += " ";
      text += `image ${index + 1}`;
      afterMention = true;
    }
  }
  return { text, missing: [...missing] };
}

/** Rebuild inline mentions when a user reuses a saved prompt or direction. */
export function promptFromRequest(text: string, refIds: string[]): PromptPart[] {
  const parts: PromptPart[] = [];
  let start = 0;
  for (const match of text.matchAll(/\bimage (\d+)\b/gi)) {
    const imageId = refIds[Number(match[1]) - 1];
    if (!imageId) continue;
    if (match.index > start) parts.push(text.slice(start, match.index));
    parts.push({ imageId });
    start = match.index + match[0].length;
  }
  if (start < text.length) parts.push(text.slice(start));
  return parts;
}
