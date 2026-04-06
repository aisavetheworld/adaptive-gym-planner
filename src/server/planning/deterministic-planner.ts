import {
  validatePlanGenerationInput,
  validatePlanGenerationOutput,
  type EquipmentType,
  type ExperienceLevel,
  type GoalType,
  type PlanGenerationInput,
  type PlanGenerationOutput,
  type PlannedExercise,
  type PlannedWorkoutDay,
  type PlannedWeek,
} from "../../planning/contracts";
import type { ExerciseCandidate, MovementPattern } from "./planner-types";
import { readStructuredConstraints, toMovementPatternSet } from "./natural-language-constraints";

type DayTemplate =
  | "FULL_BODY_A"
  | "FULL_BODY_B"
  | "FULL_BODY_C"
  | "UPPER_A"
  | "LOWER_A"
  | "UPPER_B"
  | "LOWER_B"
  | "PUSH"
  | "PULL"
  | "LEGS";

const TEMPLATE_MAP: Record<DayTemplate, MovementPattern[]> = {
  FULL_BODY_A: ["SQUAT", "HORIZONTAL_PUSH", "HORIZONTAL_PULL", "HINGE", "CORE"],
  FULL_BODY_B: ["HINGE", "VERTICAL_PUSH", "VERTICAL_PULL", "LUNGE", "CORE"],
  FULL_BODY_C: ["SQUAT", "HORIZONTAL_PULL", "HORIZONTAL_PUSH", "CARRY", "CORE"],
  UPPER_A: ["HORIZONTAL_PUSH", "HORIZONTAL_PULL", "VERTICAL_PUSH", "VERTICAL_PULL", "CORE"],
  LOWER_A: ["SQUAT", "HINGE", "LUNGE", "CORE"],
  UPPER_B: ["VERTICAL_PUSH", "VERTICAL_PULL", "HORIZONTAL_PUSH", "HORIZONTAL_PULL", "CORE"],
  LOWER_B: ["HINGE", "SQUAT", "LUNGE", "CARRY", "CORE"],
  PUSH: ["HORIZONTAL_PUSH", "VERTICAL_PUSH", "HORIZONTAL_PUSH", "CORE"],
  PULL: ["HORIZONTAL_PULL", "VERTICAL_PULL", "HORIZONTAL_PULL", "CORE"],
  LEGS: ["SQUAT", "HINGE", "LUNGE", "CARRY", "CORE"],
};

const TEMPLATE_LABELS: Record<DayTemplate, string> = {
  FULL_BODY_A: "Full Body A",
  FULL_BODY_B: "Full Body B",
  FULL_BODY_C: "Full Body C",
  UPPER_A: "Upper Body A",
  LOWER_A: "Lower Body A",
  UPPER_B: "Upper Body B",
  LOWER_B: "Lower Body B",
  PUSH: "Push",
  PULL: "Pull",
  LEGS: "Legs",
};

export type DeterministicPlannerResult = {
  output: PlanGenerationOutput;
  warnings: string[];
};

export function generateDeterministicPlan(
  input: PlanGenerationInput,
  exercisePool: ExerciseCandidate[],
  engineVersion = "deterministic-v1",
): DeterministicPlannerResult {
  const inputIssues = validatePlanGenerationInput(input);
  if (inputIssues.length > 0) {
    const message = inputIssues.map((issue) => issue.code).join(", ");
    throw new Error(`Invalid plan generation input: ${message}`);
  }

  if (exercisePool.length === 0) {
    throw new Error("Exercise pool is empty. Seed exercises before generating plans.");
  }

  const warnings: string[] = [];
  const templates = pickTemplates(input.profileSnapshot.daysPerWeek);
  const weekdays = [...input.profileSnapshot.availableWeekdays].sort((a, b) => a - b);
  const startDate = parseDate(input.options.startDate);
  const structuredConstraints = readStructuredConstraints(input.profileSnapshot.constraints);
  const blockedPatterns = toMovementPatternSet(structuredConstraints);
  const dislikedKeywords = [
    ...structuredConstraints.dislikes,
    ...structuredConstraints.hardConstraints,
  ].map((item) => item.toLowerCase());
  const effectiveEquipment = input.profileSnapshot.equipment.filter(
    (item) => !structuredConstraints.avoidEquipment.includes(item),
  );
  const allowedEquipment =
    effectiveEquipment.length > 0 ? effectiveEquipment : input.profileSnapshot.equipment;
  const effectiveSessionDurationMin =
    structuredConstraints.maxSessionDurationMin == null
      ? input.profileSnapshot.sessionDurationMin
      : Math.max(30, Math.min(input.profileSnapshot.sessionDurationMin, structuredConstraints.maxSessionDurationMin));

  if (effectiveEquipment.length === 0 && structuredConstraints.avoidEquipment.length > 0) {
    warnings.push(
      "Parsed constraints excluded all selected equipment. Planner kept original equipment access as fallback.",
    );
  }

  const weeks: PlannedWeek[] = [];
  for (let weekNumber = 1; weekNumber <= input.options.weeksCount; weekNumber += 1) {
    const weekStart = addDays(startDate, (weekNumber - 1) * 7);
    const weekEnd = addDays(weekStart, 6);
    const isDeload = shouldDeload(weekNumber, input.options.weeksCount);

    const days: PlannedWorkoutDay[] = [];
    for (let dayIndex = 0; dayIndex < templates.length; dayIndex += 1) {
      const template = templates[dayIndex];
      const dayNumber = weekdays[dayIndex];
      const scheduledDate = addDays(weekStart, dayNumber - 1);
      const usedExerciseIds = new Set<string>();

      const exercises = TEMPLATE_MAP[template].map((pattern, patternIndex) => {
        const resolvedPattern = resolveBlockedPattern(pattern, blockedPatterns, warnings);
        const candidate = pickExercise({
          pattern: resolvedPattern,
          patternIndex,
          weekNumber,
          dayIndex,
          usedExerciseIds,
          experienceLevel: input.profileSnapshot.experienceLevel,
          allowedEquipment,
          blockedPatterns,
          dislikedKeywords,
          exercisePool,
          warnings,
        });

        usedExerciseIds.add(candidate.id);

        const prescription = buildPrescription({
          goalType: input.profileSnapshot.goalType,
          experienceLevel: input.profileSnapshot.experienceLevel,
          isCompound: candidate.isCompound,
          weekNumber,
          isDeload,
        });

        const plannedExercise: PlannedExercise = {
          orderIndex: patternIndex + 1,
          exerciseId: candidate.id,
          setsPlanned: prescription.setsPlanned,
          repsMin: prescription.repsMin,
          repsMax: prescription.repsMax,
          targetRpeMin: prescription.targetRpeMin,
          targetRpeMax: prescription.targetRpeMax,
          restSeconds: prescription.restSeconds,
          substitutionGroup: pattern,
          notes: candidate.name,
        };

        return plannedExercise;
      });

      const estimatedDurationMin = estimateWorkoutDuration(exercises);
      const boundedEstimatedDuration = Math.min(
        estimatedDurationMin,
        effectiveSessionDurationMin + 10,
      );

      days.push({
        dayNumber,
        scheduledDate: formatDate(scheduledDate),
        title: TEMPLATE_LABELS[template],
        estimatedDurationMin: boundedEstimatedDuration,
        exercises,
      });
    }

    weeks.push({
      weekNumber,
      startDate: formatDate(weekStart),
      endDate: formatDate(weekEnd),
      isDeload,
      focus: weekFocusLabel(input.profileSnapshot.goalType, weekNumber, isDeload),
      days,
    });
  }

  const output: PlanGenerationOutput = {
    plan: {
      name: input.options.name ?? defaultPlanName(input.profileSnapshot.goalType, input.options.weeksCount),
      goalType: input.profileSnapshot.goalType,
      experienceLevel: input.profileSnapshot.experienceLevel,
      startDate: input.options.startDate,
      endDate: weeks[weeks.length - 1]?.endDate ?? input.options.startDate,
      weeksCount: input.options.weeksCount,
      generatorMode: "DETERMINISTIC",
      weeks,
    },
    generationMeta: {
      engineVersion,
      llmUsed: false,
      warnings,
      validationPassed: true,
      fallbackUsed: false,
      planningPath: "DETERMINISTIC",
      repairsApplied: 0,
      generationSummary: "Deterministic baseline generated.",
    },
  };

  const outputIssues = validatePlanGenerationOutput(output);
  if (outputIssues.length > 0) {
    output.generationMeta.validationPassed = false;
    output.generationMeta.warnings.push(
      ...outputIssues.map((issue) => `${issue.code}: ${issue.message}`),
    );
  }

  return { output, warnings };
}

function pickTemplates(daysPerWeek: number): DayTemplate[] {
  switch (daysPerWeek) {
    case 2:
      return ["FULL_BODY_A", "FULL_BODY_B"];
    case 3:
      return ["FULL_BODY_A", "FULL_BODY_B", "FULL_BODY_C"];
    case 4:
      return ["UPPER_A", "LOWER_A", "UPPER_B", "LOWER_B"];
    case 5:
      return ["PUSH", "PULL", "LEGS", "UPPER_A", "LOWER_A"];
    case 6:
      return ["PUSH", "PULL", "LEGS", "PUSH", "PULL", "LEGS"];
    default:
      throw new Error("Unsupported daysPerWeek for template generation");
  }
}

function pickExercise(params: {
  pattern: MovementPattern;
  patternIndex: number;
  weekNumber: number;
  dayIndex: number;
  usedExerciseIds: Set<string>;
  experienceLevel: ExperienceLevel;
  allowedEquipment: EquipmentType[];
  blockedPatterns: Set<MovementPattern>;
  dislikedKeywords: string[];
  exercisePool: ExerciseCandidate[];
  warnings: string[];
}): ExerciseCandidate {
  const direct = findExerciseCandidate(params, params.pattern, true);
  if (direct) {
    return direct;
  }

  const difficultyFallback = findExerciseCandidate(params, params.pattern, false);
  if (difficultyFallback) {
    params.warnings.push(
      `Pattern ${params.pattern} used fallback difficulty ${difficultyFallback.difficulty}.`,
    );
    return difficultyFallback;
  }

  for (const fallbackPattern of availabilityFallbackPriority(params.pattern)) {
    if (params.blockedPatterns.has(fallbackPattern)) {
      continue;
    }

    const fallbackExact = findExerciseCandidate(params, fallbackPattern, true);
    if (fallbackExact) {
      params.warnings.push(
        `Pattern ${params.pattern} replaced with ${fallbackPattern} due to exercise pool availability.`,
      );
      return fallbackExact;
    }

    const fallbackAnyDifficulty = findExerciseCandidate(params, fallbackPattern, false);
    if (fallbackAnyDifficulty) {
      params.warnings.push(
        `Pattern ${params.pattern} replaced with ${fallbackPattern} using fallback difficulty ${fallbackAnyDifficulty.difficulty}.`,
      );
      return fallbackAnyDifficulty;
    }
  }

  throw new Error(`No available exercise for movement pattern ${params.pattern}.`);
}

function findExerciseCandidate(
  params: {
    pattern: MovementPattern;
    patternIndex: number;
    weekNumber: number;
    dayIndex: number;
    usedExerciseIds: Set<string>;
    experienceLevel: ExperienceLevel;
    allowedEquipment: EquipmentType[];
    blockedPatterns: Set<MovementPattern>;
    dislikedKeywords: string[];
    exercisePool: ExerciseCandidate[];
    warnings: string[];
  },
  pattern: MovementPattern,
  enforceDifficulty: boolean,
): ExerciseCandidate | null {
  const levelRank = rankExperience(params.experienceLevel);
  const candidates = params.exercisePool.filter((exercise) => {
    const equipmentAllowed =
      params.allowedEquipment.includes(exercise.equipmentType) ||
      exercise.equipmentType === "BODYWEIGHT";

    return (
      exercise.movementPattern === pattern &&
      equipmentAllowed &&
      !params.blockedPatterns.has(exercise.movementPattern) &&
      !isExerciseDisliked(exercise.name, params.dislikedKeywords) &&
      (!enforceDifficulty || rankExperience(exercise.difficulty) <= levelRank) &&
      !params.usedExerciseIds.has(exercise.id)
    );
  });

  if (candidates.length === 0) {
    return null;
  }

  const seed = params.weekNumber + params.dayIndex + params.patternIndex;
  return candidates[seed % candidates.length];
}

function resolveBlockedPattern(
  pattern: MovementPattern,
  blockedPatterns: Set<MovementPattern>,
  warnings: string[],
): MovementPattern {
  if (!blockedPatterns.has(pattern)) {
    return pattern;
  }

  const fallbackPriority: MovementPattern[] = [
    "HORIZONTAL_PULL",
    "CORE",
    "SQUAT",
    "HINGE",
    "LUNGE",
    "VERTICAL_PULL",
    "CARRY",
    "HORIZONTAL_PUSH",
    "VERTICAL_PUSH",
  ];
  const replacement = fallbackPriority.find((item) => !blockedPatterns.has(item));
  if (replacement) {
    warnings.push(`Blocked pattern ${pattern} replaced with ${replacement} due to parsed constraints.`);
    return replacement;
  }

  warnings.push(`Blocked pattern ${pattern} had no alternative. Fallback to CORE.`);
  return "CORE";
}

function availabilityFallbackPriority(pattern: MovementPattern): MovementPattern[] {
  switch (pattern) {
    case "CARRY":
      return ["CORE", "LUNGE", "SQUAT", "HINGE", "HORIZONTAL_PULL"];
    case "HINGE":
      return ["SQUAT", "LUNGE", "HORIZONTAL_PULL", "CORE", "VERTICAL_PULL"];
    case "LUNGE":
      return ["SQUAT", "HINGE", "CARRY", "CORE"];
    case "SQUAT":
      return ["LUNGE", "HINGE", "CORE", "HORIZONTAL_PULL"];
    case "HORIZONTAL_PUSH":
      return ["VERTICAL_PUSH", "HORIZONTAL_PULL", "CORE"];
    case "VERTICAL_PUSH":
      return ["HORIZONTAL_PUSH", "HORIZONTAL_PULL", "CORE"];
    case "HORIZONTAL_PULL":
      return ["VERTICAL_PULL", "CORE", "HINGE"];
    case "VERTICAL_PULL":
      return ["HORIZONTAL_PULL", "CORE"];
    case "CORE":
    default:
      return ["HORIZONTAL_PULL", "SQUAT", "LUNGE"];
  }
}

function isExerciseDisliked(name: string, dislikedKeywords: string[]): boolean {
  if (dislikedKeywords.length === 0) {
    return false;
  }

  const lowered = name.toLowerCase();
  return dislikedKeywords.some((keyword) => keyword.length >= 3 && lowered.includes(keyword));
}

function buildPrescription(params: {
  goalType: GoalType;
  experienceLevel: ExperienceLevel;
  isCompound: boolean;
  weekNumber: number;
  isDeload: boolean;
}): {
  setsPlanned: number;
  repsMin: number;
  repsMax: number;
  targetRpeMin: number;
  targetRpeMax: number;
  restSeconds: number;
} {
  const repRange = targetRepRange(params.goalType, params.isCompound);
  const baseSets = params.isCompound ? 3 : 2;
  const progressionStep = Math.floor((params.weekNumber - 1) / 2);

  const setsPlanned = params.isDeload
    ? Math.max(2, Math.round(baseSets * 0.7))
    : Math.min(params.isCompound ? 5 : 4, baseSets + progressionStep);

  const [baseRpeMin, baseRpeMax] = baseRpeByExperience(params.experienceLevel);
  const progressedRpeMin = params.isDeload ? 5.5 : roundToHalf(baseRpeMin + progressionStep * 0.25);
  const progressedRpeMax = params.isDeload
    ? 7
    : Math.min(9, roundToHalf(baseRpeMax + progressionStep * 0.25));

  const restSeconds =
    params.goalType === "STRENGTH"
      ? params.isCompound
        ? 180
        : 90
      : params.isCompound
        ? 120
        : 75;

  return {
    setsPlanned,
    repsMin: repRange.min,
    repsMax: repRange.max,
    targetRpeMin: progressedRpeMin,
    targetRpeMax: progressedRpeMax,
    restSeconds,
  };
}

function targetRepRange(goalType: GoalType, isCompound: boolean): { min: number; max: number } {
  if (goalType === "STRENGTH") {
    return isCompound ? { min: 3, max: 6 } : { min: 6, max: 10 };
  }

  if (goalType === "MUSCLE_GAIN") {
    return isCompound ? { min: 6, max: 10 } : { min: 10, max: 15 };
  }

  if (goalType === "FAT_LOSS") {
    return isCompound ? { min: 8, max: 12 } : { min: 12, max: 15 };
  }

  return isCompound ? { min: 6, max: 10 } : { min: 10, max: 15 };
}

function baseRpeByExperience(experienceLevel: ExperienceLevel): [number, number] {
  if (experienceLevel === "BEGINNER") {
    return [6, 7.5];
  }

  if (experienceLevel === "INTERMEDIATE") {
    return [6.5, 8];
  }

  return [7, 8.5];
}

function weekFocusLabel(goalType: GoalType, weekNumber: number, isDeload: boolean): string {
  if (isDeload) {
    return "Deload and recovery";
  }

  if (goalType === "STRENGTH") {
    return weekNumber <= 2 ? "Skill accumulation" : "Intensity progression";
  }

  if (goalType === "MUSCLE_GAIN") {
    return weekNumber <= 2 ? "Volume base" : "Hypertrophy progression";
  }

  if (goalType === "FAT_LOSS") {
    return "Consistency and work capacity";
  }

  return "General performance and consistency";
}

function defaultPlanName(goalType: GoalType, weeksCount: number): string {
  const label =
    goalType === "MUSCLE_GAIN"
      ? "Hypertrophy"
      : goalType === "STRENGTH"
        ? "Strength"
        : goalType === "FAT_LOSS"
          ? "Fat Loss"
          : "Fitness";

  return `${label} ${weeksCount}-Week Block`;
}

function shouldDeload(weekNumber: number, weeksCount: number): boolean {
  if (weeksCount < 4) {
    return false;
  }

  return weekNumber % 4 === 0;
}

function estimateWorkoutDuration(exercises: PlannedExercise[]): number {
  let totalSeconds = 0;

  for (const exercise of exercises) {
    const avgSetWorkSeconds = 45;
    const setSeconds = exercise.setsPlanned * (avgSetWorkSeconds + exercise.restSeconds);
    totalSeconds += setSeconds;
  }

  return Math.round(totalSeconds / 60);
}

function rankExperience(level: ExperienceLevel): number {
  if (level === "BEGINNER") {
    return 1;
  }

  if (level === "INTERMEDIATE") {
    return 2;
  }

  return 3;
}

function roundToHalf(value: number): number {
  return Math.round(value * 2) / 2;
}

function parseDate(dateText: string): Date {
  return new Date(`${dateText}T00:00:00.000Z`);
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date.getTime());
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

function formatDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}
