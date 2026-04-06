import { z } from "zod";
import { EQUIPMENT_TYPES, type EquipmentType } from "../../planning/contracts";
import type { GoalType, ExperienceLevel } from "../../planning/contracts";
import type { MovementPattern } from "./planner-types";
import { parseJsonResponseText } from "./llm-response-utils";
import { getLlmProvider } from "../llm/provider-factory";
import type { LlmProvider } from "../llm/provider-types";
import { toStructuredOutputJsonSchema } from "../llm/structured-output";
import { resolveCompatibleVerbosity } from "../llm/verbosity";

const MOVEMENT_PATTERN_VALUES = [
  "SQUAT",
  "HINGE",
  "HORIZONTAL_PUSH",
  "HORIZONTAL_PULL",
  "VERTICAL_PUSH",
  "VERTICAL_PULL",
  "LUNGE",
  "CARRY",
  "CORE",
] as const;

const PREFERENCE_LEVEL_VALUES = ["LOW", "MODERATE", "HIGH"] as const;
const TRAINING_STYLE_VALUES = [
  "BALANCED",
  "STRENGTH_FOCUSED",
  "HYPERTROPHY_FOCUSED",
  "TECHNIQUE_FOCUSED",
  "ATHLETIC",
] as const;

const constraintSchema = z
  .object({
    blockedMovementPatterns: z.array(z.enum(MOVEMENT_PATTERN_VALUES)).max(9).default([]),
    preferredMovementPatterns: z.array(z.enum(MOVEMENT_PATTERN_VALUES)).max(9).default([]),
    avoidEquipment: z.array(z.enum(EQUIPMENT_TYPES)).max(9).default([]),
    preferredEquipment: z.array(z.enum(EQUIPMENT_TYPES)).max(9).default([]),
    maxSessionDurationMin: z.number().int().min(30).max(120).optional(),
    intensityPreference: z.enum(PREFERENCE_LEVEL_VALUES).optional(),
    volumePreference: z.enum(PREFERENCE_LEVEL_VALUES).optional(),
    trainingStyle: z.enum(TRAINING_STYLE_VALUES).optional(),
    dislikes: z.array(z.string().trim().min(1).max(120)).max(20).default([]),
    injuryConcerns: z.array(z.string().trim().min(1).max(160)).max(20).default([]),
    hardConstraints: z.array(z.string().trim().min(1).max(160)).max(20).default([]),
    notes: z.array(z.string().trim().min(1).max(160)).max(20).default([]),
  })
  .strict();

export type StructuredPlanningConstraints = z.infer<typeof constraintSchema>;

export type NaturalLanguageConstraintParseResult = {
  requested: boolean;
  parsed: boolean;
  model?: string;
  constraints: StructuredPlanningConstraints | null;
  appliedFields: number;
  warnings: string[];
};

const EMPTY_CONSTRAINTS: StructuredPlanningConstraints = {
  blockedMovementPatterns: [],
  preferredMovementPatterns: [],
  avoidEquipment: [],
  preferredEquipment: [],
  dislikes: [],
  injuryConcerns: [],
  hardConstraints: [],
  notes: [],
};

const constraintJsonSchema = toStructuredOutputJsonSchema(constraintSchema);

export async function parseNaturalLanguageConstraints(params: {
  requestText?: string;
  context: {
    goalType: GoalType;
    experienceLevel: ExperienceLevel;
    daysPerWeek: number;
    sessionDurationMin: number;
    equipment: EquipmentType[];
    injuryNotes?: string | null;
  };
}): Promise<NaturalLanguageConstraintParseResult> {
  const requestText = params.requestText?.trim() ?? "";
  if (!requestText) {
    return {
      requested: false,
      parsed: false,
      constraints: null,
      appliedFields: 0,
      warnings: [],
    };
  }

  let provider: LlmProvider;
  try {
    provider = getLlmProvider();
  } catch (error) {
    return {
      requested: true,
      parsed: false,
      constraints: null,
      appliedFields: 0,
      warnings: [
        `Natural-language constraints skipped: ${toErrorText(error)}`,
      ],
    };
  }

  const providerConfig = provider.checkConfig();
  if (!providerConfig.ok) {
    return {
      requested: true,
      parsed: false,
      constraints: null,
      appliedFields: 0,
      warnings: [
        `Natural-language constraints skipped: ${
          providerConfig.message ?? `LLM provider ${provider.name} is not configured.`
        }`,
      ],
    };
  }

  const model =
    process.env.LLM_CONSTRAINTS_MODEL?.trim() ||
    process.env.OPENAI_CONSTRAINTS_MODEL?.trim() ||
    process.env.LLM_MODEL?.trim() ||
    process.env.OPENAI_MODEL?.trim() ||
    "gpt-4o-mini";
  const timeoutMs = Number(process.env.LLM_CONSTRAINTS_TIMEOUT_MS ?? 10000);
  const maxOutputTokens = Number(process.env.LLM_CONSTRAINTS_MAX_OUTPUT_TOKENS ?? 800);

  try {
    const rawConstraints = await requestConstraintParse({
      provider,
      model,
      timeoutMs: Number.isFinite(timeoutMs) ? timeoutMs : 10000,
      maxOutputTokens: Number.isFinite(maxOutputTokens) ? maxOutputTokens : 800,
      requestText,
      context: params.context,
    });
    const constraints = normalizeConstraints(rawConstraints);

    return {
      requested: true,
      parsed: true,
      model,
      constraints,
      appliedFields: countAppliedConstraintFields(constraints),
      warnings: [],
    };
  } catch (error) {
    return {
      requested: true,
      parsed: false,
      model,
      constraints: null,
      appliedFields: 0,
      warnings: [
        `Natural-language constraint parse failed. Continuing without parsed constraints. (${toErrorText(error)})`,
      ],
    };
  }
}

export function mergeStructuredConstraints(
  existingConstraints: Record<string, unknown> | undefined,
  parsedConstraints: StructuredPlanningConstraints | null,
): { mergedConstraints: Record<string, unknown> | undefined; mergedStructured: StructuredPlanningConstraints } {
  const base =
    existingConstraints && typeof existingConstraints === "object"
      ? { ...existingConstraints }
      : {};

  const existingStructured = readStructuredConstraints(existingConstraints);
  const mergedStructured: StructuredPlanningConstraints = parsedConstraints
    ? normalizeConstraints({
        blockedMovementPatterns: uniq([
          ...existingStructured.blockedMovementPatterns,
          ...parsedConstraints.blockedMovementPatterns,
        ]),
        preferredMovementPatterns: uniq([
          ...existingStructured.preferredMovementPatterns,
          ...parsedConstraints.preferredMovementPatterns,
        ]),
        avoidEquipment: uniq([...existingStructured.avoidEquipment, ...parsedConstraints.avoidEquipment]),
        preferredEquipment: uniq([
          ...existingStructured.preferredEquipment,
          ...parsedConstraints.preferredEquipment,
        ]),
        maxSessionDurationMin:
          parsedConstraints.maxSessionDurationMin ?? existingStructured.maxSessionDurationMin,
        intensityPreference: parsedConstraints.intensityPreference ?? existingStructured.intensityPreference,
        volumePreference: parsedConstraints.volumePreference ?? existingStructured.volumePreference,
        trainingStyle: parsedConstraints.trainingStyle ?? existingStructured.trainingStyle,
        dislikes: uniq([...existingStructured.dislikes, ...parsedConstraints.dislikes]),
        injuryConcerns: uniq([
          ...existingStructured.injuryConcerns,
          ...parsedConstraints.injuryConcerns,
        ]),
        hardConstraints: uniq([
          ...existingStructured.hardConstraints,
          ...parsedConstraints.hardConstraints,
        ]),
        notes: uniq([...existingStructured.notes, ...parsedConstraints.notes]),
      })
    : existingStructured;

  if (countAppliedConstraintFields(mergedStructured) === 0) {
    const { structured: _omit, ...rest } = base as { structured?: unknown };
    return {
      mergedConstraints: Object.keys(rest).length > 0 ? rest : undefined,
      mergedStructured,
    };
  }

  return {
    mergedConstraints: {
      ...base,
      structured: mergedStructured,
    },
    mergedStructured,
  };
}

export function readStructuredConstraints(
  constraints: Record<string, unknown> | undefined,
): StructuredPlanningConstraints {
  if (!constraints || typeof constraints !== "object") {
    return { ...EMPTY_CONSTRAINTS };
  }

  const withStructured = (constraints as { structured?: unknown }).structured;
  const source =
    withStructured && typeof withStructured === "object"
      ? (withStructured as Record<string, unknown>)
      : (constraints as Record<string, unknown>);

  return normalizeConstraints(source);
}

export function countAppliedConstraintFields(constraints: StructuredPlanningConstraints): number {
  let count = 0;

  if (constraints.blockedMovementPatterns.length > 0) count += 1;
  if (constraints.preferredMovementPatterns.length > 0) count += 1;
  if (constraints.avoidEquipment.length > 0) count += 1;
  if (constraints.preferredEquipment.length > 0) count += 1;
  if (constraints.maxSessionDurationMin != null) count += 1;
  if (constraints.intensityPreference != null) count += 1;
  if (constraints.volumePreference != null) count += 1;
  if (constraints.trainingStyle != null) count += 1;
  if (constraints.dislikes.length > 0) count += 1;
  if (constraints.injuryConcerns.length > 0) count += 1;
  if (constraints.hardConstraints.length > 0) count += 1;
  if (constraints.notes.length > 0) count += 1;

  return count;
}

async function requestConstraintParse(params: {
  provider: LlmProvider;
  model: string;
  timeoutMs: number;
  maxOutputTokens: number;
  requestText: string;
  context: {
    goalType: GoalType;
    experienceLevel: ExperienceLevel;
    daysPerWeek: number;
    sessionDurationMin: number;
    equipment: EquipmentType[];
    injuryNotes?: string | null;
  };
}): Promise<StructuredPlanningConstraints> {
  const response = await params.provider.generateText({
    model: params.model,
    timeoutMs: params.timeoutMs,
    maxOutputTokens: params.maxOutputTokens,
    verbosity: resolveCompatibleVerbosity(
      params.model,
      process.env.LLM_CONSTRAINTS_VERBOSITY,
    ),
    responseFormat: {
      type: "json_schema",
      name: "structured_planning_constraints",
      schema: constraintJsonSchema,
      strict: true,
    },
    messages: [
      {
        role: "system",
        content:
          "Parse user training preferences into strict JSON constraints. Return JSON only. No markdown.",
      },
      {
        role: "user",
        content: buildParserPrompt(params.requestText, params.context),
      },
    ],
  });

  const parsedJson = parseJsonResponseText<unknown>(response.text);
  const normalized = normalizeConstraints(parsedJson);
  const strict = constraintSchema.safeParse(normalized);
  if (!strict.success) {
    throw new Error("Natural-language constraints do not match strict schema");
  }

  return strict.data;
}

function buildParserPrompt(
  requestText: string,
  context: {
    goalType: GoalType;
    experienceLevel: ExperienceLevel;
    daysPerWeek: number;
    sessionDurationMin: number;
    equipment: EquipmentType[];
    injuryNotes?: string | null;
  },
): string {
  return [
    "Convert the following natural-language request into structured constraints.",
    "If a field is not explicitly implied, leave it empty.",
    "Never invent injuries or hard constraints.",
    "",
    "Output JSON object with EXACT keys:",
    "{",
    '  "blockedMovementPatterns": MovementPattern[],',
    '  "preferredMovementPatterns": MovementPattern[],',
    '  "avoidEquipment": EquipmentType[],',
    '  "preferredEquipment": EquipmentType[],',
    '  "maxSessionDurationMin": number (optional),',
    '  "intensityPreference": "LOW"|"MODERATE"|"HIGH" (optional),',
    '  "volumePreference": "LOW"|"MODERATE"|"HIGH" (optional),',
    '  "trainingStyle": "BALANCED"|"STRENGTH_FOCUSED"|"HYPERTROPHY_FOCUSED"|"TECHNIQUE_FOCUSED"|"ATHLETIC" (optional),',
    '  "dislikes": string[],',
    '  "injuryConcerns": string[],',
    '  "hardConstraints": string[],',
    '  "notes": string[]',
    "}",
    "",
    "MovementPattern enum:",
    JSON.stringify(MOVEMENT_PATTERN_VALUES),
    "EquipmentType enum:",
    JSON.stringify(EQUIPMENT_TYPES),
    "",
    "Profile context:",
    JSON.stringify(context, null, 2),
    "",
    "User request:",
    requestText,
  ].join("\n");
}

function normalizeConstraints(input: unknown): StructuredPlanningConstraints {
  const record = input && typeof input === "object" ? (input as Record<string, unknown>) : {};

  const candidate = {
    blockedMovementPatterns: uniq(
      asEnumArray(record.blockedMovementPatterns, MOVEMENT_PATTERN_VALUES),
    ),
    preferredMovementPatterns: uniq(
      asEnumArray(record.preferredMovementPatterns, MOVEMENT_PATTERN_VALUES),
    ),
    avoidEquipment: uniq(asEnumArray(record.avoidEquipment, EQUIPMENT_TYPES)),
    preferredEquipment: uniq(asEnumArray(record.preferredEquipment, EQUIPMENT_TYPES)),
    maxSessionDurationMin: asOptionalInt(record.maxSessionDurationMin),
    intensityPreference: asOptionalEnum(record.intensityPreference, PREFERENCE_LEVEL_VALUES),
    volumePreference: asOptionalEnum(record.volumePreference, PREFERENCE_LEVEL_VALUES),
    trainingStyle: asOptionalEnum(record.trainingStyle, TRAINING_STYLE_VALUES),
    dislikes: uniq(asStringArray(record.dislikes, 120)),
    injuryConcerns: uniq(asStringArray(record.injuryConcerns, 160)),
    hardConstraints: uniq(asStringArray(record.hardConstraints, 160)),
    notes: uniq(asStringArray(record.notes, 160)),
  };

  const parsed = constraintSchema.safeParse(candidate);
  if (!parsed.success) {
    return { ...EMPTY_CONSTRAINTS };
  }

  return parsed.data;
}

function asStringArray(value: unknown, maxLen: number): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .filter((item) => typeof item === "string")
    .map((item) => item.trim())
    .filter((item) => item.length > 0 && item.length <= maxLen);
}

function asOptionalInt(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return undefined;
  }
  return Math.round(value);
}

function asEnumArray<T extends readonly string[]>(value: unknown, allowed: T): T[number][] {
  if (!Array.isArray(value)) {
    return [];
  }

  const allowedSet = new Set<string>(allowed);
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter((item): item is T[number] => allowedSet.has(item));
}

function asOptionalEnum<T extends readonly string[]>(
  value: unknown,
  allowed: T,
): T[number] | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const normalized = value.trim();
  return (allowed as readonly string[]).includes(normalized)
    ? (normalized as T[number])
    : undefined;
}

function uniq<T>(items: T[]): T[] {
  return Array.from(new Set(items));
}

function toErrorText(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}

export function toMovementPatternSet(
  constraints: StructuredPlanningConstraints,
): Set<MovementPattern> {
  return new Set<MovementPattern>(constraints.blockedMovementPatterns as MovementPattern[]);
}
