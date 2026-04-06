import type { LlmProvider } from "./provider-types";
import { OpenAiLlmProvider } from "./providers/openai-provider";

const DEFAULT_PROVIDER = "openai";

export function getLlmProviderNameFromEnv(): string {
  return process.env.LLM_PROVIDER?.trim().toLowerCase() || DEFAULT_PROVIDER;
}

export function getLlmProvider(): LlmProvider {
  const providerName = getLlmProviderNameFromEnv();

  switch (providerName) {
    case "openai":
      return new OpenAiLlmProvider();
    default:
      throw new Error(
        `Unsupported LLM provider "${providerName}". Supported providers: openai.`,
      );
  }
}
