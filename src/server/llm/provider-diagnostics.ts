import { getLlmProvider, getLlmProviderNameFromEnv } from "./provider-factory";

export type LlmProviderDiagnostics = {
  configuredProvider: string;
  activeProvider: string | null;
  configOk: boolean;
  configMessage?: string;
  modelDefault: string;
  constraintsModelDefault: string;
};

export function getLlmProviderDiagnostics(): LlmProviderDiagnostics {
  const configuredProvider = getLlmProviderNameFromEnv();
  const modelDefault =
    process.env.LLM_MODEL?.trim() ||
    process.env.OPENAI_MODEL?.trim() ||
    "gpt-4o-mini";
  const constraintsModelDefault =
    process.env.LLM_CONSTRAINTS_MODEL?.trim() ||
    process.env.OPENAI_CONSTRAINTS_MODEL?.trim() ||
    modelDefault;

  try {
    const provider = getLlmProvider();
    const config = provider.checkConfig();

    return {
      configuredProvider,
      activeProvider: provider.name,
      configOk: config.ok,
      configMessage: config.message,
      modelDefault,
      constraintsModelDefault,
    };
  } catch (error) {
    return {
      configuredProvider,
      activeProvider: null,
      configOk: false,
      configMessage: toErrorText(error),
      modelDefault,
      constraintsModelDefault,
    };
  }
}

function toErrorText(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}
