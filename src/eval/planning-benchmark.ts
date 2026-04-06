import { z } from "zod";
import {
  EQUIPMENT_TYPES,
  EXPERIENCE_LEVELS,
  GOAL_TYPES,
  validatePlanGenerationOutput,
  type EquipmentType,
  type PlanGenerationInput,
  type PlanGenerationOutput,
} from "../planning/contracts";
import { validateHardPlanConstraints, type HardValidationIssue } from "../server/planning/plan-hard-validator";
import type { ExerciseCandidate, MovementPattern } from "../server/planning/planner-types";
import type { NaturalLanguageConstraintParseResult } from "../server/planning/natural-language-constraints";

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

const planningBenchmarkProfileSchema = z
  .object({
    goalType: z.enum(GOAL_TYPES),
    experienceLevel: z.enum(EXPERIENCE_LEVELS),
    heightCm: z.number().int().min(120).max(250).optional(),
    weightKg: z.number().min(35).max(250).optional(),
    daysPerWeek: z.number().int().min(2).max(6),
    sessionDurationMin: z.number().int().min(30).max(120),
    availableWeekdays: z.array(z.number().int().min(1).max(7)).min(2).max(6),
    equipment: z.array(z.enum(EQUIPMENT_TYPES)).min(1).max(EQUIPMENT_TYPES.length),
    injuryNotes: z.string().trim().min(1).max(300).nullable().optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.availableWeekdays.length !== value.daysPerWeek) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "availableWeekdays length must equal daysPerWeek",
        path: ["availableWeekdays"],
      });
    }

    if (new Set(value.availableWeekdays).size !== value.availableWeekdays.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "availableWeekdays must not contain duplicates",
        path: ["availableWeekdays"],
      });
    }
  });

const planningBenchmarkExpectationsSchema = z
  .object({
    blockedEquipment: z.array(z.enum(EQUIPMENT_TYPES)).max(9).default([]),
    blockedMovementPatterns: z.array(z.enum(MOVEMENT_PATTERN_VALUES)).max(9).default([]),
    forbiddenExerciseNameKeywords: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
    requiredMovementPatternsPerWeek: z.array(z.enum(MOVEMENT_PATTERN_VALUES)).max(9).default([]),
    minimumDistinctMovementPatternsPerWeek: z.number().int().min(1).max(9).optional(),
    maxEstimatedDurationMin: z.number().int().min(30).max(140).optional(),
  })
  .strict();

const planningBenchmarkCaseSchema = z.object({
  id: z.string().trim().min(1).max(80).regex(/^[a-z0-9-]+$/),
  title: z.string().trim().min(1).max(140),
  tags: z.array(z.string().trim().min(1).max(48)).min(1).max(16),
  profile: planningBenchmarkProfileSchema,
  options: z
    .object({
      weeksCount: z.union([z.literal(4), z.literal(6), z.literal(8)]).default(4),
    })
    .strict()
    .default({ weeksCount: 4 }),
  naturalLanguageRequest: z.string().trim().min(1).max(600).optional(),
  expectations: planningBenchmarkExpectationsSchema.default({
    blockedEquipment: [],
    blockedMovementPatterns: [],
    forbiddenExerciseNameKeywords: [],
    requiredMovementPatternsPerWeek: [],
  }),
  notes: z.string().trim().min(1).max(400).optional(),
});

const planningBenchmarkDatasetSchema = z
  .object({
    version: z.literal("planning-cases.v1"),
    cases: z.array(planningBenchmarkCaseSchema).min(1),
  })
  .strict()
  .superRefine((value, ctx) => {
    const seen = new Set<string>();
    for (const item of value.cases) {
      if (seen.has(item.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Duplicate benchmark case id: ${item.id}`,
          path: ["cases"],
        });
        return;
      }
      seen.add(item.id);
    }
  });

const normalizedExerciseSeedRowSchema = z.object({
  slug: z.string().trim().min(1).max(160),
  name: z.string().trim().min(1).max(160),
  movementPattern: z.enum(MOVEMENT_PATTERN_VALUES),
  equipmentType: z.enum(EQUIPMENT_TYPES),
  difficulty: z.enum(EXPERIENCE_LEVELS),
  isCompound: z.boolean(),
  isActive: z.boolean(),
});

export type PlanningBenchmarkCase = z.infer<typeof planningBenchmarkCaseSchema>;
export type PlanningBenchmarkDataset = z.infer<typeof planningBenchmarkDatasetSchema>;

export type BenchmarkExpectationIssueCode =
  | "BLOCKED_EQUIPMENT_USED"
  | "BLOCKED_MOVEMENT_PATTERN_USED"
  | "FORBIDDEN_EXERCISE_KEYWORD_USED"
  | "REQUIRED_MOVEMENT_PATTERN_MISSING"
  | "MIN_DISTINCT_PATTERNS_NOT_MET"
  | "DAY_DURATION_OVER_EXPECTATION";

export type BenchmarkExpectationIssue = {
  code: BenchmarkExpectationIssueCode;
  message: string;
};

export type BenchmarkPlanEvaluation = {
  schemaValid: boolean;
  hardConstraintsSatisfied: boolean;
  expectationsSatisfied: boolean;
  constraintSatisfaction: boolean;
  schemaIssueCodes: string[];
  hardIssueCodes: HardValidationIssue["code"][];
  expectationIssueCodes: BenchmarkExpectationIssueCode[];
  issueMessages: string[];
};

export type BenchmarkFailureCategory =
  | "ok"
  | "not_run"
  | "generation_error"
  | "schema_invalid"
  | "hard_constraints"
  | "expectation_constraints"
  | "schema_and_hard"
  | "schema_and_expectation"
  | "hard_and_expectation"
  | "schema_hard_and_expectation"
  | "unknown_failure";

export function parsePlanningBenchmarkDataset(input: unknown): PlanningBenchmarkDataset {
  return planningBenchmarkDatasetSchema.parse(input);
}

export function parseNormalizedExercisePool(input: unknown): ExerciseCandidate[] {
  const parsed = z.array(normalizedExerciseSeedRowSchema).parse(input);
  const slugs = new Set<string>();
  const pool: ExerciseCandidate[] = [];

  for (const item of parsed) {
    if (!item.isActive) {
      continue;
    }

    if (slugs.has(item.slug)) {
      throw new Error(`Duplicate exercise slug in normalized seed file: ${item.slug}`);
    }

    slugs.add(item.slug);
    pool.push({
      id: item.slug,
      name: item.name,
      movementPattern: item.movementPattern,
      equipmentType: item.equipmentType,
      difficulty: item.difficulty,
      isCompound: item.isCompound,
    });
  }

  if (pool.length === 0) {
    throw new Error("Normalized exercise seed file contains no active exercises.");
  }

  return pool;
}

export function buildPlanGenerationInputFromBenchmarkCase(params: {
  benchmarkCase: PlanningBenchmarkCase;
  startDate: string;
  parsedConstraintResult: NaturalLanguageConstraintParseResult;
  mergedConstraints: {
    mergedConstraints: Record<string, unknown> | undefined;
    mergedStructured: {
      injuryConcerns: string[];
      maxSessionDurationMin?: number;
    };
  };
  userIdPrefix?: string;
  exercisePoolVersion?: string;
  enableLlmEnhancement?: boolean;
}): PlanGenerationInput {
  const { benchmarkCase, parsedConstraintResult, mergedConstraints } = params;
  const maxSessionDuration = mergedConstraints.mergedStructured.maxSessionDurationMin;
  const effectiveSessionDuration =
    maxSessionDuration == null
      ? benchmarkCase.profile.sessionDurationMin
      : Math.max(
          30,
          Math.min(benchmarkCase.profile.sessionDurationMin, maxSessionDuration),
        );

  return {
    userId: `${params.userIdPrefix ?? "eval"}-${benchmarkCase.id}`,
    profileSnapshot: {
      goalType: benchmarkCase.profile.goalType,
      experienceLevel: benchmarkCase.profile.experienceLevel,
      heightCm: benchmarkCase.profile.heightCm,
      weightKg: benchmarkCase.profile.weightKg,
      daysPerWeek: benchmarkCase.profile.daysPerWeek,
      sessionDurationMin: effectiveSessionDuration,
      availableWeekdays: benchmarkCase.profile.availableWeekdays,
      equipment: benchmarkCase.profile.equipment,
      injuryNotes: mergeInjuryNotes(
        benchmarkCase.profile.injuryNotes,
        mergedConstraints.mergedStructured.injuryConcerns,
      ),
      constraints: mergedConstraints.mergedConstraints,
    },
    options: {
      name: `Eval ${benchmarkCase.id}`,
      startDate: params.startDate,
      weeksCount: benchmarkCase.options.weeksCount,
      enableLlmEnhancement: params.enableLlmEnhancement ?? false,
      naturalLanguageRequest: benchmarkCase.naturalLanguageRequest,
    },
    exercisePoolVersion:
      params.exercisePoolVersion ??
      `benchmark-seed:${parsedConstraintResult.model ?? "deterministic"}`,
  };
}

export function evaluateBenchmarkPlan(params: {
  benchmarkCase: PlanningBenchmarkCase;
  input: PlanGenerationInput;
  output: PlanGenerationOutput;
  exercisePool: ExerciseCandidate[];
}): BenchmarkPlanEvaluation {
  const schemaIssues = validatePlanGenerationOutput(params.output);
  const hardIssues = validateHardPlanConstraints(params.input, params.output, params.exercisePool);
  const expectationIssues = validateBenchmarkExpectations(
    params.benchmarkCase,
    params.output,
    params.exercisePool,
  );

  return {
    schemaValid: schemaIssues.length === 0,
    hardConstraintsSatisfied: hardIssues.length === 0,
    expectationsSatisfied: expectationIssues.length === 0,
    constraintSatisfaction: hardIssues.length === 0 && expectationIssues.length === 0,
    schemaIssueCodes: schemaIssues.map((item) => item.code),
    hardIssueCodes: hardIssues.map((item) => item.code),
    expectationIssueCodes: expectationIssues.map((item) => item.code),
    issueMessages: [
      ...schemaIssues.map((item) => `${item.code}: ${item.message}`),
      ...hardIssues.map((item) => `${item.code}: ${item.message}`),
      ...expectationIssues.map((item) => `${item.code}: ${item.message}`),
    ],
  };
}

export function classifyBenchmarkFailure(params: {
  evaluation: BenchmarkPlanEvaluation | null;
  errorText?: string | null;
}): BenchmarkFailureCategory {
  const errorText = params.errorText?.trim();
  if (errorText || params.evaluation?.issueMessages.some((item) => item.startsWith("GENERATION_ERROR:"))) {
    return "generation_error";
  }

  if (!params.evaluation) {
    return "not_run";
  }

  const hasSchema = !params.evaluation.schemaValid || params.evaluation.schemaIssueCodes.length > 0;
  const hasHard = params.evaluation.hardIssueCodes.length > 0;
  const hasExpectation = params.evaluation.expectationIssueCodes.length > 0;

  if (!hasSchema && !hasHard && !hasExpectation && params.evaluation.constraintSatisfaction) {
    return "ok";
  }

  if (hasSchema && hasHard && hasExpectation) {
    return "schema_hard_and_expectation";
  }
  if (hasSchema && hasHard) {
    return "schema_and_hard";
  }
  if (hasSchema && hasExpectation) {
    return "schema_and_expectation";
  }
  if (hasHard && hasExpectation) {
    return "hard_and_expectation";
  }
  if (hasSchema) {
    return "schema_invalid";
  }
  if (hasHard) {
    return "hard_constraints";
  }
  if (hasExpectation) {
    return "expectation_constraints";
  }

  return "unknown_failure";
}

export function collectBenchmarkIssueCodes(params: {
  evaluation: BenchmarkPlanEvaluation | null;
  errorText?: string | null;
}): string[] {
  const errorText = params.errorText?.trim();
  if (errorText) {
    return ["GENERATION_ERROR"];
  }

  if (!params.evaluation) {
    return [];
  }

  const codes = [
    ...params.evaluation.schemaIssueCodes,
    ...params.evaluation.hardIssueCodes,
    ...params.evaluation.expectationIssueCodes,
  ];

  return Array.from(new Set(codes));
}

export function nextMondayUtc(date: Date = new Date()): string {
  const copy = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const weekday = copy.getUTCDay() === 0 ? 7 : copy.getUTCDay();
  copy.setUTCDate(copy.getUTCDate() - (weekday - 1));
  return copy.toISOString().slice(0, 10);
}

export function rate(numerator: number, denominator: number): number {
  if (denominator <= 0) {
    return 0;
  }

  return Number((numerator / denominator).toFixed(4));
}

export function mergeInjuryNotes(
  baseInjuryNotes: string | null | undefined,
  parsedInjuryConcerns: string[],
): string | null | undefined {
  const values: string[] = [];
  if (baseInjuryNotes?.trim()) {
    values.push(baseInjuryNotes.trim());
  }
  if (parsedInjuryConcerns.length > 0) {
    values.push(`Parsed concerns: ${parsedInjuryConcerns.join("; ")}`);
  }
  return values.length > 0 ? values.join(" | ").slice(0, 1000) : baseInjuryNotes ?? null;
}

function validateBenchmarkExpectations(
  benchmarkCase: PlanningBenchmarkCase,
  output: PlanGenerationOutput,
  exercisePool: ExerciseCandidate[],
): BenchmarkExpectationIssue[] {
  const issues: BenchmarkExpectationIssue[] = [];
  const seen = new Set<string>();
  const byId = new Map(exercisePool.map((item) => [item.id, item]));
  const blockedEquipment = new Set(benchmarkCase.expectations.blockedEquipment);
  const blockedPatterns = new Set(benchmarkCase.expectations.blockedMovementPatterns);
  const requiredPatterns = new Set(benchmarkCase.expectations.requiredMovementPatternsPerWeek);
  const forbiddenKeywords = benchmarkCase.expectations.forbiddenExerciseNameKeywords.map((item) =>
    item.toLowerCase(),
  );

  for (const week of output.plan.weeks) {
    const weekPatterns = new Set<MovementPattern>();

    for (const day of week.days) {
      if (
        benchmarkCase.expectations.maxEstimatedDurationMin != null &&
        day.estimatedDurationMin > benchmarkCase.expectations.maxEstimatedDurationMin
      ) {
        pushUniqueIssue(
          issues,
          seen,
          `duration:${week.weekNumber}:${day.dayNumber}`,
          "DAY_DURATION_OVER_EXPECTATION",
          `week ${week.weekNumber} day ${day.dayNumber} duration ${day.estimatedDurationMin} exceeds expectation ${benchmarkCase.expectations.maxEstimatedDurationMin}`,
        );
      }

      for (const planned of day.exercises) {
        const exercise = byId.get(planned.exerciseId);
        if (!exercise) {
          continue;
        }

        weekPatterns.add(exercise.movementPattern);

        if (blockedEquipment.has(exercise.equipmentType)) {
          pushUniqueIssue(
            issues,
            seen,
            `equipment:${week.weekNumber}:${day.dayNumber}:${exercise.id}`,
            "BLOCKED_EQUIPMENT_USED",
            `${exercise.name} uses blocked equipment ${exercise.equipmentType}`,
          );
        }

        if (blockedPatterns.has(exercise.movementPattern)) {
          pushUniqueIssue(
            issues,
            seen,
            `pattern:${week.weekNumber}:${day.dayNumber}:${exercise.id}`,
            "BLOCKED_MOVEMENT_PATTERN_USED",
            `${exercise.name} uses blocked movement pattern ${exercise.movementPattern}`,
          );
        }

        const keyword = forbiddenKeywords.find((item) =>
          exercise.name.toLowerCase().includes(item),
        );
        if (keyword) {
          pushUniqueIssue(
            issues,
            seen,
            `keyword:${week.weekNumber}:${day.dayNumber}:${exercise.id}:${keyword}`,
            "FORBIDDEN_EXERCISE_KEYWORD_USED",
            `${exercise.name} matched forbidden keyword "${keyword}"`,
          );
        }
      }
    }

    for (const pattern of requiredPatterns) {
      if (!weekPatterns.has(pattern)) {
        pushUniqueIssue(
          issues,
          seen,
          `required:${week.weekNumber}:${pattern}`,
          "REQUIRED_MOVEMENT_PATTERN_MISSING",
          `week ${week.weekNumber} is missing required movement pattern ${pattern}`,
        );
      }
    }

    if (
      benchmarkCase.expectations.minimumDistinctMovementPatternsPerWeek != null &&
      weekPatterns.size < benchmarkCase.expectations.minimumDistinctMovementPatternsPerWeek
    ) {
      pushUniqueIssue(
        issues,
        seen,
        `distinct:${week.weekNumber}`,
        "MIN_DISTINCT_PATTERNS_NOT_MET",
        `week ${week.weekNumber} only has ${weekPatterns.size} distinct patterns (expected at least ${benchmarkCase.expectations.minimumDistinctMovementPatternsPerWeek})`,
      );
    }
  }

  return issues;
}

function pushUniqueIssue(
  issues: BenchmarkExpectationIssue[],
  seen: Set<string>,
  key: string,
  code: BenchmarkExpectationIssueCode,
  message: string,
): void {
  if (seen.has(key)) {
    return;
  }

  seen.add(key);
  issues.push({ code, message });
}
