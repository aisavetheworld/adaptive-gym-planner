import { z } from "zod";
import {
  validatePlanGenerationOutput,
  type PlanGenerationInput,
  type PlanGenerationOutput,
  type PlannedExercise,
} from "../../planning/contracts";
import type { ExerciseCandidate } from "./planner-types";
import type { HardValidationIssue } from "./plan-hard-validator";
import { extractJsonObject, extractResponseText } from "./llm-response-utils";
import { readStructuredConstraints } from "./natural-language-constraints";

const OPENAI_RESPONSES_API = "https://api.openai.com/v1/responses";

const llmOutputSchema = z.object({
  weeks: z.array(
    z.object({
      weekNumber: z.number().int().min(1).max(12),
      isDeload: z.boolean().optional(),
      focus: z.string().trim().min(1).max(140).optional(),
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
                substitutionGroup: z.string().trim().min(1).max(60).optional(),
                notes: z.string().trim().min(1).max(220).optional(),
              }),
            )
            .min(3)
            .max(10),
        }),
      ),
    }),
  ),
  warnings: z.array(z.string().trim().min(1).max(200)).max(20).optional(),
});

type LlmPrimaryPayload = z.infer<typeof llmOutputSchema>;

export async function generatePlanWithLlmPrimary(
  input: PlanGenerationInput,
  exercisePool: ExerciseCandidate[],
  fallbackOutput: PlanGenerationOutput,
  options: {
    repairIssues?: HardValidationIssue[];
  } = {},
): Promise<PlanGenerationOutput> {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("OPENAI_API_KEY is not set");
  }

  const model = process.env.OPENAI_MODEL?.trim() || "gpt-4o-mini";
  const timeoutMs = Number(process.env.LLM_REQUEST_TIMEOUT_MS ?? 12000);

  const payload = await requestLlmPlan({
    apiKey,
    model,
    timeoutMs: Number.isFinite(timeoutMs) ? timeoutMs : 12000,
    input,
    exercisePool,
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
  apiKey: string;
  model: string;
  timeoutMs: number;
  input: PlanGenerationInput;
  exercisePool: ExerciseCandidate[];
  repairIssues?: HardValidationIssue[];
}): Promise<LlmPrimaryPayload> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), params.timeoutMs);

  try {
    const response = await fetch(OPENAI_RESPONSES_API, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${params.apiKey}`,
      },
      body: JSON.stringify({
        model: params.model,
        input: [
          {
            role: "system",
            content:
              "You are a strict training planner. Return valid JSON only. No markdown. No prose outside JSON.",
          },
          {
            role: "user",
            content: buildPrompt(params.input, params.exercisePool, params.repairIssues),
          },
        ],
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`OpenAI API ${response.status}`);
    }

    const raw = (await response.json()) as Record<string, unknown>;
    const text = extractResponseText(raw);
    const jsonText = extractJsonObject(text);
    const parsed = llmOutputSchema.safeParse(JSON.parse(jsonText));

    if (!parsed.success) {
      throw new Error("Invalid LLM primary output schema");
    }

    return parsed.data;
  } finally {
    clearTimeout(timeout);
  }
}

function buildPrompt(
  input: PlanGenerationInput,
  exercisePool: ExerciseCandidate[],
  repairIssues?: HardValidationIssue[],
): string {
  const structuredConstraints = readStructuredConstraints(input.profileSnapshot.constraints);
  const compactPool = exercisePool.map((item) => ({
    id: item.id,
    name: item.name,
    movementPattern: item.movementPattern,
    equipmentType: item.equipmentType,
    difficulty: item.difficulty,
    isCompound: item.isCompound,
  }));

  const repairHint =
    repairIssues && repairIssues.length > 0
      ? [
          "",
          "Previous attempt failed these hard constraints. Fix all of them:",
          JSON.stringify(
            repairIssues.map((item) => ({ code: item.code, message: item.message })),
            null,
            2,
          ),
        ]
      : [];

  return [
    "Generate a full multi-week training plan from scratch.",
    "This is LLM-primary generation, not a note enhancer.",
    "Use ONLY exerciseId values from allowed_exercises.",
    "Do not output exercise names in plan body, only exerciseId.",
    "For each week include days and exercises with complete prescriptions.",
    "Reps/rpe must be realistic and internally consistent.",
    "Do not include markdown.",
    "",
    "Return JSON object shape:",
    "{",
    '  "weeks": [',
    "    {",
    '      "weekNumber": number,',
    '      "isDeload": boolean,',
    '      "focus": string,',
    '      "days": [',
    "        {",
    '          "title": string,',
    '          "exercises": [',
    "            {",
    '              "exerciseId": string,',
    '              "setsPlanned": number,',
    '              "repsMin": number,',
    '              "repsMax": number,',
    '              "targetRpeMin": number,',
    '              "targetRpeMax": number,',
    '              "restSeconds": number,',
    '              "substitutionGroup": string (optional),',
    '              "notes": string (optional)',
    "            }",
    "          ]",
    "        }",
    "      ]",
    "    }",
    "  ],",
    '  "warnings": [string] (optional)',
    "}",
    "",
    "constraints:",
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
      null,
      2,
    ),
    "",
    "allowed_exercises:",
    JSON.stringify(compactPool, null, 2),
    ...repairHint,
  ].join("\n");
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
      focus: llmWeek?.focus || fallbackWeek?.focus,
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
      engineVersion: "llm-primary-v1",
      llmUsed: true,
      llmModel: model,
      warnings: payload.warnings ?? [],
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
            substitutionGroup: item.substitutionGroup || candidate.movementPattern,
            notes: item.notes || candidate.name,
          };
        })
      : params.fallbackExercises;

  return source.map((item, index) => ({
    ...item,
    orderIndex: index + 1,
  }));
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
