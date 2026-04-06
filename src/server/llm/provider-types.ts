export type LlmMessage = {
  role: "system" | "user";
  content: string;
};

export type LlmResponseFormat =
  | {
      type: "text";
    }
  | {
      type: "json_schema";
      name: string;
      schema: Record<string, unknown>;
      strict?: boolean;
    };

export type LlmGenerateTextRequest = {
  model: string;
  timeoutMs: number;
  messages: LlmMessage[];
  responseFormat?: LlmResponseFormat;
  verbosity?: "low" | "medium" | "high";
  maxOutputTokens?: number;
};

export type LlmGenerateTextResponse = {
  provider: string;
  model: string;
  text: string;
};

export type LlmProviderConfigCheck = {
  ok: boolean;
  message?: string;
};

export interface LlmProvider {
  readonly name: string;
  checkConfig(): LlmProviderConfigCheck;
  generateText(request: LlmGenerateTextRequest): Promise<LlmGenerateTextResponse>;
}
