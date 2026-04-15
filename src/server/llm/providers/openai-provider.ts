import type {
  LlmGenerateTextRequest,
  LlmGenerateTextResponse,
  LlmProvider,
  LlmProviderConfigCheck,
} from "../provider-types";
import { extractResponseText } from "../response-utils";

const OPENAI_RESPONSES_API = "https://api.openai.com/v1/responses";

export class OpenAiLlmProvider implements LlmProvider {
  readonly name = "openai";

  checkConfig(): LlmProviderConfigCheck {
    const apiKey = process.env.OPENAI_API_KEY?.trim();
    if (!apiKey) {
      return {
        ok: false,
        message: "OPENAI_API_KEY is not set",
      };
    }

    return { ok: true };
  }

  async generateText(request: LlmGenerateTextRequest): Promise<LlmGenerateTextResponse> {
    const apiKey = process.env.OPENAI_API_KEY?.trim();
    if (!apiKey) {
      throw new Error("OPENAI_API_KEY is not set");
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), request.timeoutMs);

    try {
      const response = await fetch(OPENAI_RESPONSES_API, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: request.model,
          input: request.messages,
          max_output_tokens: request.maxOutputTokens,
          text: {
            format: toOpenAiTextFormat(request),
            verbosity: request.verbosity,
          },
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(
          `OpenAI API ${response.status}${errorText ? `: ${truncateErrorText(errorText)}` : ""}`,
        );
      }

      const payload = (await response.json()) as Record<string, unknown>;
      const text = extractResponseText(payload);

      return {
        provider: this.name,
        model: request.model,
        text,
      };
    } finally {
      clearTimeout(timeout);
    }
  }
}

function toOpenAiTextFormat(request: LlmGenerateTextRequest): Record<string, unknown> {
  if (!request.responseFormat || request.responseFormat.type === "text") {
    return { type: "text" };
  }

  return {
    type: "json_schema",
    name: request.responseFormat.name,
    schema: request.responseFormat.schema,
    strict: request.responseFormat.strict ?? true,
  };
}

function truncateErrorText(text: string): string {
  const compact = text.replaceAll(/\s+/g, " ").trim();
  return compact.length > 500 ? `${compact.slice(0, 500)}...` : compact;
}
