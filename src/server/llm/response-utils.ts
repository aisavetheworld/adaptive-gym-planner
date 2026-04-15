export function extractResponseText(payload: Record<string, unknown>): string {
  const top = payload.output_text;
  if (typeof top === "string" && top.trim()) {
    return top;
  }

  const output = payload.output;
  if (!Array.isArray(output)) {
    throw new Error("OpenAI response missing output text");
  }

  for (const item of output) {
    if (!item || typeof item !== "object") {
      continue;
    }

    const content = (item as { content?: unknown }).content;
    if (!Array.isArray(content)) {
      continue;
    }

    for (const segment of content) {
      if (!segment || typeof segment !== "object") {
        continue;
      }

      const text = (segment as { text?: unknown }).text;
      if (typeof text === "string" && text.trim()) {
        return text;
      }
    }
  }

  throw new Error("OpenAI response missing output text");
}

export function extractJsonObject(text: string): string {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("LLM response does not contain JSON object");
  }

  return text.slice(start, end + 1);
}

export function parseJsonResponseText<T>(text: string): T {
  try {
    return JSON.parse(text) as T;
  } catch {
    return JSON.parse(extractJsonObject(text)) as T;
  }
}
