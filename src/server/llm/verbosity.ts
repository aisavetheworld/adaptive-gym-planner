export function resolveCompatibleVerbosity(
  model: string,
  requested: string | undefined,
): "low" | "medium" | "high" | undefined {
  const normalized = requested?.trim().toLowerCase();
  if (!normalized) {
    return undefined;
  }

  if (normalized !== "low" && normalized !== "medium" && normalized !== "high") {
    return undefined;
  }

  if (normalized === "low" && model.includes("gpt-4o-mini")) {
    return "medium";
  }

  return normalized;
}
