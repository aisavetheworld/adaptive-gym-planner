import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getLlmProviderDiagnostics } from "./provider-diagnostics";

type LlmEnvSnapshot = {
  provider?: string;
  apiKey?: string;
  llmModel?: string;
  openaiModel?: string;
  llmConstraintsModel?: string;
  openaiConstraintsModel?: string;
};

let envSnapshot: LlmEnvSnapshot;

describe("llm provider diagnostics", () => {
  beforeEach(() => {
    envSnapshot = {
      provider: process.env.LLM_PROVIDER,
      apiKey: process.env.OPENAI_API_KEY,
      llmModel: process.env.LLM_MODEL,
      openaiModel: process.env.OPENAI_MODEL,
      llmConstraintsModel: process.env.LLM_CONSTRAINTS_MODEL,
      openaiConstraintsModel: process.env.OPENAI_CONSTRAINTS_MODEL,
    };

    delete process.env.LLM_PROVIDER;
    delete process.env.OPENAI_API_KEY;
    delete process.env.LLM_MODEL;
    delete process.env.OPENAI_MODEL;
    delete process.env.LLM_CONSTRAINTS_MODEL;
    delete process.env.OPENAI_CONSTRAINTS_MODEL;
  });

  afterEach(() => {
    restoreEnv("LLM_PROVIDER", envSnapshot.provider);
    restoreEnv("OPENAI_API_KEY", envSnapshot.apiKey);
    restoreEnv("LLM_MODEL", envSnapshot.llmModel);
    restoreEnv("OPENAI_MODEL", envSnapshot.openaiModel);
    restoreEnv("LLM_CONSTRAINTS_MODEL", envSnapshot.llmConstraintsModel);
    restoreEnv("OPENAI_CONSTRAINTS_MODEL", envSnapshot.openaiConstraintsModel);
  });

  it("reports missing openai api key as degraded by default", () => {
    const result = getLlmProviderDiagnostics();

    expect(result.configuredProvider).toBe("openai");
    expect(result.activeProvider).toBe("openai");
    expect(result.configOk).toBe(false);
    expect(result.configMessage).toContain("OPENAI_API_KEY");
    expect(result.modelDefault).toBe("gpt-4o-mini");
    expect(result.constraintsModelDefault).toBe("gpt-4o-mini");
  });

  it("returns non-throwing diagnostics for unsupported provider", () => {
    process.env.LLM_PROVIDER = "ollama";

    const result = getLlmProviderDiagnostics();

    expect(result.configuredProvider).toBe("ollama");
    expect(result.activeProvider).toBeNull();
    expect(result.configOk).toBe(false);
    expect(result.configMessage).toContain("Unsupported LLM provider");
  });

  it("reports configured openai provider and model defaults", () => {
    process.env.OPENAI_API_KEY = "test-key";
    process.env.LLM_MODEL = "gpt-4o-mini";
    process.env.LLM_CONSTRAINTS_MODEL = "gpt-4o-mini";

    const result = getLlmProviderDiagnostics();

    expect(result.configuredProvider).toBe("openai");
    expect(result.activeProvider).toBe("openai");
    expect(result.configOk).toBe(true);
    expect(result.configMessage).toBeUndefined();
    expect(result.modelDefault).toBe("gpt-4o-mini");
    expect(result.constraintsModelDefault).toBe("gpt-4o-mini");
  });
});

function restoreEnv(key: string, value: string | undefined): void {
  if (value == null) {
    delete process.env[key];
  } else {
    process.env[key] = value;
  }
}
