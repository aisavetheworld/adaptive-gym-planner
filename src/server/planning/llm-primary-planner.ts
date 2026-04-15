import { z } from "zod";
import {
  validatePlanGenerationOutput,
  type PlanGenerationInput,
  type PlanGenerationOutput,
  type PlannedExercise,
} from "../../planning/contracts";
import type { ExerciseCandidate } from "./planner-types";
import type { HardValidationIssue } from "./plan-hard-validator";
import { parseJsonResponseText } from "./llm-response-utils";
import { readStructuredConstraints } from "./natural-language-constraints";
import { getLlmProvider } from "../llm/provider-factory";
import type { LlmProvider } from "../llm/provider-types";
import {
  stripNullsFromStructuredOutput,
  toStructuredOutputJsonSchema,
} from "../llm/structured-output";
import { resolveCompatibleVerbosity } from "../llm/verbosity";

const llmOutputSchema = z.object({
  weeks: z.array(
    z.object({
      weekNumber: z.number().int().min(1).max(12),
      days: z.array(
        z.object({
          title: z.string().trim().min(1).max(90),
          exercises: z
            .array(
              z.object({
                exerciseId: z.string().trim().min(1),
                setsPlanned: z.number().int().min(1).max(8),
                repsMin: z.number().int().min(1).max(40),
                repsMax: z.number().int().min(1).max(50),
                targetRpeMin: z.number().min(5).max(10),
                targetRpeMax: z.number().min(5).max(10),
                restSeconds: z.number().int().min(30).max(360),
              }),
            )
            .min(3)
            .max(10),
        }),
      ),
    }),
  ),
});

type LlmPrimaryPayload = z.infer<typeof llmOutputSchema>;

const llmOutputJsonSchema = toStructuredOutputJsonSchema(llmOutputSchema);
const EXPERIENCE_RANK = {
  BEGINNER: 1,
  INTERMEDIATE: 2,
  ADVANCED: 3,
} as const;

export async function generatePlanWithLlmPrimary(
  input: PlanGenerationInput,
  exercisePool: ExerciseCandidate[],
  fallbackOutput: PlanGenerationOutput,
  options: {
    repairIssues?: HardValidationIssue[];
  } = {},
): Promise<PlanGenerationOutput> {
  const provider = getLlmProvider();
  const providerConfig = provider.checkConfig();
  if (!providerConfig.ok) {
    throw new Error(providerConfig.message ?? `LLM provider ${provider.name} is not configured`);
  }

  const model =
    process.env.LLM_MODEL?.trim() ||
    process.env.OPENAI_MODEL?.trim() ||
    "gpt-4o-mini";
  const timeoutMs = Number(process.env.LLM_REQUEST_TIMEOUT_MS ?? 12000);
  const maxOutputTokens = Number(process.env.LLM_PLANNER_MAX_OUTPUT_TOKENS ?? 3600);

  const payload = await requestLlmPlan({
    provider,
    model,
    timeoutMs: Number.isFinite(timeoutMs) ? timeoutMs : 12000,
    maxOutputTokens: Number.isFinite(maxOutputTokens) ? maxOutputTokens : 3600,
    input,
    exercisePool,
    fallbackOutput,
    repairIssues: options.repairIssues,
  });

  const output = normalizePayloadToPlanOutput(input, exercisePool, payload, fallbackOutput, model);
  const issues = validatePlanGenerationOutput(output);
  if (issues.length > 0) {
    throw new Error(`LLM primary output validation failed: ${issues.map((item) => item.code).join(", ")}`);
  }

  return output;
}

async function requestLlmPlan(params: {
  provider: LlmProvider;
  model: string;
  timeoutMs: number;
  maxOutputTokens: number;
  input: PlanGenerationInput;
  exercisePool: ExerciseCandidate[];
  fallbackOutput: PlanGenerationOutput;
  repairIssues?: HardValidationIssue[];
}): Promise<LlmPrimaryPayload> {
  try {
    return await requestLlmPlanAttempt({
      ...params,
      promptOptions: {
        compactWeeks: readBooleanEnv("LLM_PLANNER_COMPACT_WEEKS"),
      },
    });
  } catch (error) {
    if (!isTimeoutError(error)) {
      throw error;
    }

    return requestLlmPlanAttempt({
      ...params,
      maxOutputTokens: readOptionalPositiveIntEnv("LLM_PLANNER_RETRY_MAX_OUTPUT_TOKENS") ?? 2200,
      promptOptions: {
        compactWeeks: true,
        poolLimit: readOptionalPositiveIntEnv("LLM_PLANNER_RETRY_MAX_ALLOWED_EXERCISES") ?? 12,
      },
    });
  }
}

export function buildLlmPrimaryPrompt(
  input: PlanGenerationInput,
  exercisePool: ExerciseCandidate[],
  fallbackOutput: PlanGenerationOutput,
  repairIssues?: HardValidationIssue[],
  promptOptions: {
    compactWeeks?: boolean;
  } = {},
): string {
  const structuredConstraints = readStructuredConstraints(input.profileSnapshot.constraints);
  const blueprint = buildSessionBlueprint(input, fallbackOutput);
  const anchorExerciseIds = Array.from(
    new Set(
      fallbackOutput.plan.weeks[0]?.days.flatMap((day) =>
        day.exercises.map((exercise) => exercise.exerciseId),
      ) ?? [],
    ),
  );

  const repairHint =
    repairIssues && repairIssues.length > 0
      ? [
          "",
          "repair_issues:",
          JSON.stringify(
            repairIssues.map((item) => ({ code: item.code, message: item.message })),
          ),
        ]
      : [];

  return [
    "Generate a full multi-week training plan.",
    "Use only exerciseId values from allowed_exercises.",
    "Do not output exercise names inside the plan payload.",
    "All days need realistic prescriptions and must fit the provided profile constraints.",
    "Prefer anchor_exercise_ids when they fit, but you may choose any allowed exerciseId.",
    "Keep titles concise.",
    ...(promptOptions.compactWeeks
      ? [
          "Compact output mode is enabled.",
          "You may return only week 1 when later weeks follow the same structure.",
          "Missing weeks will be completed downstream.",
        ]
      : []),
    "",
    "planning_context:",
    JSON.stringify(
      {
        goalType: input.profileSnapshot.goalType,
        experienceLevel: input.profileSnapshot.experienceLevel,
        daysPerWeek: input.profileSnapshot.daysPerWeek,
        weeksCount: input.options.weeksCount,
        sessionDurationMin: input.profileSnapshot.sessionDurationMin,
        availableWeekdays: input.profileSnapshot.availableWeekdays,
        equipment: input.profileSnapshot.equipment,
        injuryNotes: input.profileSnapshot.injuryNotes ?? null,
        naturalLanguageRequest: input.options.naturalLanguageRequest ?? null,
        structuredConstraints,
      },
    ),
    "",
    "session_blueprint:",
    JSON.stringify(blueprint),
    "",
    "anchor_exercise_ids:",
    JSON.stringify(anchorExerciseIds),
    "",
    "allowed_exercises:",
    ...formatPromptExerciseLines(exercisePool),
    ...repairHint,
  ].join("\n");
}

export function selectLlmPromptExercisePool(
  input: PlanGenerationInput,
  exercisePool: ExerciseCandidate[],
  fallbackOutput: PlanGenerationOutput,
  maxExercisesOverride?: number,
): ExerciseCandidate[] {
  const structuredConstraints = readStructuredConstraints(input.profileSnapshot.constraints);
  const blockedPatterns = new Set(structuredConstraints.blockedMovementPatterns);
  const avoidEquipment = new Set(structuredConstraints.avoidEquipment);
  const preferredPatterns = new Set(structuredConstraints.preferredMovementPatterns);
  const fallbackExerciseIds = new Set(
    fallbackOutput.plan.weeks.flatMap((week) =>
      week.days.flatMap((day) => day.exercises.map((exercise) => exercise.exerciseId)),
    ),
  );
  const allowedEquipment = new Set(
    input.profileSnapshot.equipment.filter((item) => !avoidEquipment.has(item)),
  );
  const difficultyLimit = EXPERIENCE_RANK[input.profileSnapshot.experienceLevel];
  const maxExercises =
    maxExercisesOverride ?? readOptionalPositiveIntEnv("LLM_PLANNER_MAX_ALLOWED_EXERCISES");

  const allowed = exercisePool.filter((item) => {
    if (blockedPatterns.has(item.movementPattern)) {
      return false;
    }
    if (avoidEquipment.has(item.equipmentType)) {
      return false;
    }
    if (allowedEquipment.size > 0 && !allowedEquipment.has(item.equipmentType)) {
      return false;
    }
    return true;
  });

  const source = allowed.length > 0 ? allowed : exercisePool;
  const scored = source
    .map((item) => ({
      item,
      score: scorePromptExerciseCandidate(item, {
        difficultyLimit,
        fallbackExerciseIds,
        preferredPatterns,
      }),
    }))
    .sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name));

  const selected = new Map<string, ExerciseCandidate>();

  for (const entry of scored) {
    if (fallbackExerciseIds.has(entry.item.id)) {
      selected.set(entry.item.id, entry.item);
    }
  }

  const patterns = Array.from(new Set(scored.map((entry) => entry.item.movementPattern))).sort(
    (a, b) => a.localeCompare(b),
  );
  for (const pattern of patterns) {
    const next = scored.find((entry) => entry.item.movementPattern === pattern);
    if (next) {
      selected.set(next.item.id, next.item);
    }
  }

  for (const entry of scored) {
    if (maxExercises != null && selected.size >= maxExercises) {
      break;
    }
    selected.set(entry.item.id, entry.item);
  }

  return Array.from(selected.values()).sort(
    (a, b) => a.movementPattern.localeCompare(b.movementPattern) || a.name.localeCompare(b.name),
  );
}

function normalizePayloadToPlanOutput(
  input: PlanGenerationInput,
  exercisePool: ExerciseCandidate[],
  payload: LlmPrimaryPayload,
  fallbackOutput: PlanGenerationOutput,
  model: string,
): PlanGenerationOutput {
  const exerciseById = new Map(exercisePool.map((item) => [item.id, item]));
  const sortedWeekdays = [...input.profileSnapshot.availableWeekdays].sort((a, b) => a - b);
  const startDate = parseDate(input.options.startDate);

  const weeks = Array.from({ length: input.options.weeksCount }).map((_, index) => {
    const weekNumber = index + 1;
    const fallbackWeek = fallbackOutput.plan.weeks[index];
    const llmWeek = payload.weeks.find((item) => item.weekNumber === weekNumber);
    const weekStart = addDays(startDate, index * 7);
    const weekEnd = addDays(weekStart, 6);

    const days = sortedWeekdays.map((weekday, dayIndex) => {
      const fallbackDay = fallbackWeek?.days[dayIndex];
      const llmDay = llmWeek?.days[dayIndex];

      const normalizedExercises = normalizeExercises({
        llmExercises: llmDay?.exercises,
        fallbackExercises: fallbackDay?.exercises ?? [],
        exerciseById,
      });

      return {
        dayNumber: weekday,
        scheduledDate: formatDate(addDays(weekStart, weekday - 1)),
        title: llmDay?.title || fallbackDay?.title || `Session ${dayIndex + 1}`,
        estimatedDurationMin: estimateDuration(
          normalizedExercises,
          input.profileSnapshot.sessionDurationMin,
        ),
        exercises: normalizedExercises,
      };
    });

    return {
      weekNumber,
      startDate: formatDate(weekStart),
      endDate: formatDate(weekEnd),
      // Keep deterministic deload cadence for predictable progression.
      isDeload: fallbackWeek?.isDeload ?? false,
      focus: fallbackWeek?.focus,
      days,
    };
  });

  return {
    plan: {
      name: input.options.name ?? fallbackOutput.plan.name,
      goalType: input.profileSnapshot.goalType,
      experienceLevel: input.profileSnapshot.experienceLevel,
      startDate: input.options.startDate,
      endDate: weeks[weeks.length - 1]?.endDate ?? input.options.startDate,
      weeksCount: input.options.weeksCount,
      generatorMode: "HYBRID",
      weeks,
    },
    generationMeta: {
      engineVersion: "llm-primary-v2",
      llmUsed: true,
      llmModel: model,
      warnings: [],
      validationPassed: true,
      fallbackUsed: false,
      planningPath: "LLM_FIRST",
      repairsApplied: 0,
      generationSummary: "LLM-first draft generated before hard-validation and repair pipeline.",
    },
  };
}

function normalizeExercises(params: {
  llmExercises: LlmPrimaryPayload["weeks"][number]["days"][number]["exercises"] | undefined;
  fallbackExercises: PlannedExercise[];
  exerciseById: Map<string, ExerciseCandidate>;
}): PlannedExercise[] {
  const llmExercises =
    params.llmExercises?.filter((item) => params.exerciseById.has(item.exerciseId)) ?? [];

  const source: PlannedExercise[] =
    llmExercises.length > 0
      ? llmExercises.map((item, index) => {
          const candidate = params.exerciseById.get(item.exerciseId)!;
          const repsMin = clampInt(item.repsMin, 1, 40);
          const repsMax = clampInt(item.repsMax, repsMin, 50);
          const targetRpeMin = roundToOneDecimal(clampNumber(item.targetRpeMin, 5, 10));
          const targetRpeMax = roundToOneDecimal(clampNumber(item.targetRpeMax, targetRpeMin, 10));

          return {
            orderIndex: index + 1,
            exerciseId: item.exerciseId,
            setsPlanned: clampInt(item.setsPlanned, 1, 8),
            repsMin,
            repsMax,
            targetRpeMin,
            targetRpeMax,
            restSeconds: clampInt(item.restSeconds, 30, 360),
            substitutionGroup: candidate.movementPattern,
            notes: candidate.name,
          };
        })
      : params.fallbackExercises;

  return source.map((item, index) => ({
    ...item,
    orderIndex: index + 1,
  }));
}

function buildSessionBlueprint(
  input: PlanGenerationInput,
  fallbackOutput: PlanGenerationOutput,
): {
  weekdays: number[];
  weeksCount: number;
  dayTemplates: Array<{ dayNumber: number; title: string; targetExerciseCount: number }>;
} {
  const fallbackWeek = fallbackOutput.plan.weeks[0];
  const weekdays = [...input.profileSnapshot.availableWeekdays].sort((a, b) => a - b);

  return {
    weekdays,
    weeksCount: input.options.weeksCount,
    dayTemplates: weekdays.map((dayNumber, index) => ({
      dayNumber,
      title: fallbackWeek?.days[index]?.title ?? `Session ${index + 1}`,
      targetExerciseCount: fallbackWeek?.days[index]?.exercises.length ?? 4,
    })),
  };
}

function formatPromptExerciseLines(exercisePool: ExerciseCandidate[]): string[] {
  return exercisePool.map(
    (item) =>
      `- ${item.id}|${item.name}|${item.movementPattern}|${item.equipmentType}|${item.difficulty}|${item.isCompound ? "compound" : "isolation"}`,
  );
}

async function requestLlmPlanAttempt(params: {
  provider: LlmProvider;
  model: string;
  timeoutMs: number;
  maxOutputTokens: number;
  input: PlanGenerationInput;
  exercisePool: ExerciseCandidate[];
  fallbackOutput: PlanGenerationOutput;
  repairIssues?: HardValidationIssue[];
  promptOptions: {
    compactWeeks: boolean;
    poolLimit?: number | null;
  };
}): Promise<LlmPrimaryPayload> {
  const promptPool = selectLlmPromptExercisePool(
    params.input,
    params.exercisePool,
    params.fallbackOutput,
    params.promptOptions.poolLimit ?? undefined,
  );
  const response = await params.provider.generateText({
    model: params.model,
    timeoutMs: params.timeoutMs,
    maxOutputTokens: params.maxOutputTokens,
    verbosity: readPlannerVerbosity(params.model),
    responseFormat: {
      type: "json_schema",
      name: "training_plan_payload",
      schema: llmOutputJsonSchema,
      strict: true,
    },
    messages: [
      {
        role: "system",
        content:
          "You are a strict training planner. Return valid JSON only. No markdown. No prose outside JSON.",
      },
      {
        role: "user",
        content: buildLlmPrimaryPrompt(
          params.input,
          promptPool,
          params.fallbackOutput,
          params.repairIssues,
          {
            compactWeeks: params.promptOptions.compactWeeks,
          },
        ),
      },
    ],
  });
  const parsed = llmOutputSchema.safeParse(
    stripNullsFromStructuredOutput(parseJsonResponseText<unknown>(response.text)),
  );

  if (!parsed.success) {
    throw new Error("Invalid LLM primary output schema");
  }

  return parsed.data;
}

function scorePromptExerciseCandidate(
  exercise: ExerciseCandidate,
  params: {
    difficultyLimit: number;
    fallbackExerciseIds: Set<string>;
    preferredPatterns: Set<string>;
  },
): number {
  let score = 0;

  if (params.fallbackExerciseIds.has(exercise.id)) {
    score += 100;
  }
  if (params.preferredPatterns.has(exercise.movementPattern)) {
    score += 12;
  }
  if (exercise.isCompound) {
    score += 8;
  }

  const difficultyRank = EXPERIENCE_RANK[exercise.difficulty];
  if (difficultyRank <= params.difficultyLimit) {
    score += 12;
  } else {
    score -= 10 * (difficultyRank - params.difficultyLimit);
  }

  return score;
}

function readPlannerVerbosity(model: string): "low" | "medium" | "high" | undefined {
  return resolveCompatibleVerbosity(model, process.env.LLM_PLANNER_VERBOSITY);
}

function readBooleanEnv(name: string): boolean {
  const raw = process.env[name]?.trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes";
}

function readOptionalPositiveIntEnv(name: string): number | null {
  const raw = process.env[name]?.trim();
  if (!raw) {
    return null;
  }

  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function isTimeoutError(error: unknown): boolean {
  const text = toErrorText(error).toLowerCase();
  return text.includes("timeout") || text.includes("aborted");
}

function toErrorText(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

function estimateDuration(exercises: PlannedExercise[], sessionDurationMin: number): number {
  const totalSets = exercises.reduce((sum, item) => sum + item.setsPlanned, 0);
  const totalRest = exercises.reduce((sum, item) => sum + item.restSeconds * item.setsPlanned, 0) / 60;
  const baseWork = totalSets * 0.9 + exercises.length * 1.8;
  const estimated = Math.round(baseWork + totalRest);
  return Math.max(30, Math.min(sessionDurationMin + 12, estimated));
}

function parseDate(dateText: string): Date {
  return new Date(`${dateText}T00:00:00.000Z`);
}

function formatDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function addDays(date: Date, days: number): Date {
  const copy = new Date(date);
  copy.setUTCDate(copy.getUTCDate() + days);
  return copy;
}

function clampInt(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundToOneDecimal(value: number): number {
  return Math.round(value * 10) / 10;
}
