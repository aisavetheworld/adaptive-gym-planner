import { z } from "zod";

export function toStructuredOutputJsonSchema(schema: z.ZodType): Record<string, unknown> {
  return normalizeForOpenAiStructuredOutput(
    stripSchemaMetadata(z.toJSONSchema(schema)),
  ) as Record<string, unknown>;
}

function stripSchemaMetadata(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripSchemaMetadata);
  }

  if (!value || typeof value !== "object") {
    return value;
  }

  const record = value as Record<string, unknown>;
  const next: Record<string, unknown> = {};

  for (const [key, child] of Object.entries(record)) {
    if (key === "$schema") {
      continue;
    }
    next[key] = stripSchemaMetadata(child);
  }

  return next;
}

function normalizeForOpenAiStructuredOutput(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(normalizeForOpenAiStructuredOutput);
  }

  if (!value || typeof value !== "object") {
    return value;
  }

  const record = value as Record<string, unknown>;

  if (record.type === "object" && isPlainObject(record.properties)) {
    const properties = record.properties as Record<string, unknown>;
    const originalRequired = new Set(
      Array.isArray(record.required)
        ? record.required.filter((item): item is string => typeof item === "string")
        : [],
    );
    const normalizedProperties = Object.fromEntries(
      Object.entries(properties).map(([key, child]) => {
        const normalizedChild = normalizeForOpenAiStructuredOutput(child);
        return [
          key,
          originalRequired.has(key) ? normalizedChild : makeNullableSchema(normalizedChild),
        ];
      }),
    );

    return {
      ...copyWithoutKeys(record, ["properties", "required", "default"]),
      properties: normalizedProperties,
      required: Object.keys(normalizedProperties),
      additionalProperties: false,
    };
  }

  if (record.type === "array" && record.items != null) {
    return {
      ...copyWithoutKeys(record, ["items", "default"]),
      items: normalizeForOpenAiStructuredOutput(record.items),
    };
  }

  const next: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(record)) {
    if (key === "default") {
      continue;
    }
    next[key] = normalizeForOpenAiStructuredOutput(child);
  }
  return next;
}

function makeNullableSchema(value: unknown): unknown {
  if (!value || typeof value !== "object") {
    return { anyOf: [value, { type: "null" }] };
  }

  const record = value as Record<string, unknown>;
  if (Array.isArray(record.anyOf)) {
    const hasNull = record.anyOf.some(
      (item) => !!item && typeof item === "object" && (item as { type?: unknown }).type === "null",
    );
    if (hasNull) {
      return record;
    }
  }

  return {
    anyOf: [record, { type: "null" }],
  };
}

function copyWithoutKeys(
  record: Record<string, unknown>,
  keys: string[],
): Record<string, unknown> {
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (!keys.includes(key)) {
      next[key] = value;
    }
  }
  return next;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function stripNullsFromStructuredOutput(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripNullsFromStructuredOutput);
  }

  if (!value || typeof value !== "object") {
    return value;
  }

  const next: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (child === null) {
      continue;
    }
    next[key] = stripNullsFromStructuredOutput(child);
  }
  return next;
}
