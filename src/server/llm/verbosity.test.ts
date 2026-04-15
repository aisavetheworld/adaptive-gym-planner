import { describe, expect, it } from "vitest";
import { resolveCompatibleVerbosity } from "./verbosity";

describe("resolveCompatibleVerbosity", () => {
  it("downgrades low verbosity for gpt-4o-mini", () => {
    expect(resolveCompatibleVerbosity("gpt-4o-mini", "low")).toBe("medium");
  });

  it("keeps supported verbosity values for other models", () => {
    expect(resolveCompatibleVerbosity("test-model", "low")).toBe("low");
    expect(resolveCompatibleVerbosity("test-model", "medium")).toBe("medium");
    expect(resolveCompatibleVerbosity("test-model", "high")).toBe("high");
  });

  it("returns undefined for empty or unsupported values", () => {
    expect(resolveCompatibleVerbosity("gpt-4o-mini", undefined)).toBeUndefined();
    expect(resolveCompatibleVerbosity("gpt-4o-mini", "weird")).toBeUndefined();
  });
});
