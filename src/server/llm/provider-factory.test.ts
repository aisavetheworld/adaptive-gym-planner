import { describe, expect, it } from "vitest";
import { getLlmProvider, getLlmProviderNameFromEnv } from "./provider-factory";

describe("llm provider factory", () => {
  it("defaults to openai provider when LLM_PROVIDER is unset", () => {
    const original = process.env.LLM_PROVIDER;
    delete process.env.LLM_PROVIDER;

    try {
      expect(getLlmProviderNameFromEnv()).toBe("openai");
      expect(getLlmProvider().name).toBe("openai");
    } finally {
      if (original == null) {
        delete process.env.LLM_PROVIDER;
      } else {
        process.env.LLM_PROVIDER = original;
      }
    }
  });

  it("throws on unsupported provider name", () => {
    const original = process.env.LLM_PROVIDER;
    process.env.LLM_PROVIDER = "ollama";

    try {
      expect(() => getLlmProvider()).toThrow("Unsupported LLM provider");
    } finally {
      if (original == null) {
        delete process.env.LLM_PROVIDER;
      } else {
        process.env.LLM_PROVIDER = original;
      }
    }
  });
});
