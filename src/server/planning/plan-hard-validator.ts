import type {
  ExperienceLevel,
  PlanGenerationInput,
  PlanGenerationOutput,
  PlannedExercise,
} from "../../planning/contracts";
import type { ExerciseCandidate, MovementPattern } from "./planner-types";
import { readStructuredConstraints, toMovementPatternSet } from "./natural-language-constraints";

export type HardValidationIssue = {
  code:
    | "UNKNOWN_EXERCISE_ID"
    | "DURATION_OVER_LIMIT"
    | "DAY_VOLUME_OVER_LIMIT"
    | "WEEK_VOLUME_OVER_LIMIT"
    | "EQUIPMENT_CONFLICT"
    | "INJURY_CONFLICT"
    | "REP_RPE_OUT_OF_RANGE"
    | "MUSCLE_COVERAGE_IMBALANCE"
    | "BEGINNER_PLAN_TOO_HEAVY";
  message: string;
  path?: string;
};

const DAY_SET_CAP: Record<ExperienceLevel, number> = {
  BEGINNER: 20,
  INTERMEDIATE: 26,
  ADVANCED: 32,
};

const BEGINNER_MAX_RPE = 8.5;

const INJURY_KEYWORDS: Array<{ keywords: string[]; blocked: MovementPattern[] }> = [
  { keywords: ["knee", "knees", "patella"], blocked: ["SQUAT", "LUNGE"] },
  { keywords: ["back", "lower back", "lumbar", "spine"], blocked: ["HINGE", "CARRY"] },
  { keywords: ["shoulder", "rotator cuff"], blocked: ["VERTICAL_PUSH", "HORIZONTAL_PUSH"] },
  { keywords: ["elbow", "wrist"], blocked: ["HORIZONTAL_PUSH", "VERTICAL_PUSH"] },
];

export function validateHardPlanConstraints(
  input: PlanGenerationInput,
  output: PlanGenerationOutput,
  exercisePool: ExerciseCandidate[],
): HardValidationIssue[] {
  const issues: HardValidationIssue[] = [];
  const byId = new Map(exercisePool.map((item) => [item.id, item]));
  const structuredConstraints = readStructuredConstraints(input.profileSnapshot.constraints);
  const effectiveEquipment = input.profileSnapshot.equipment.filter(
    (item) => !structuredConstraints.avoidEquipment.includes(item),
  );
  const allowedEquipment = new Set(
    effectiveEquipment.length > 0 ? effectiveEquipment : input.profileSnapshot.equipment,
  );
  const blockedPatterns = new Set([
    ...inferBlockedPatterns(input.profileSnapshot.injuryNotes),
    ...toMovementPatternSet(structuredConstraints),
  ]);
  const dayCap = DAY_SET_CAP[input.profileSnapshot.experienceLevel];
  const effectiveSessionDuration =
    structuredConstraints.maxSessionDurationMin == null
      ? input.profileSnapshot.sessionDurationMin
      : Math.max(30, Math.min(input.profileSnapshot.sessionDurationMin, structuredConstraints.maxSessionDurationMin));
  const dayDurationLimit = effectiveSessionDuration + 10;

  for (const week of output.plan.weeks) {
    let weekSets = 0;
    const weekPatternCounts = new Map<MovementPattern, number>();

    for (const day of week.days) {
      let daySets = 0;

      if (day.estimatedDurationMin > dayDurationLimit) {
        issues.push({
          code: "DURATION_OVER_LIMIT",
          message: `week ${week.weekNumber} day ${day.dayNumber} duration ${day.estimatedDurationMin} exceeds limit ${dayDurationLimit}`,
          path: `plan.weeks[${week.weekNumber - 1}].days[${day.dayNumber}]`,
        });
      }

      for (const exercise of day.exercises) {
        daySets += exercise.setsPlanned;
        weekSets += exercise.setsPlanned;

        const candidate = byId.get(exercise.exerciseId);
        if (!candidate) {
          issues.push({
            code: "UNKNOWN_EXERCISE_ID",
            message: `exerciseId ${exercise.exerciseId} is not in active exercise pool`,
          });
          continue;
        }

        weekPatternCounts.set(
          candidate.movementPattern,
          (weekPatternCounts.get(candidate.movementPattern) ?? 0) + 1,
        );

        if (
          candidate.equipmentType !== "BODYWEIGHT" &&
          !allowedEquipment.has(candidate.equipmentType)
        ) {
          issues.push({
            code: "EQUIPMENT_CONFLICT",
            message: `${candidate.name} requires ${candidate.equipmentType} but user does not have it`,
          });
        }

        if (blockedPatterns.has(candidate.movementPattern)) {
          issues.push({
            code: "INJURY_CONFLICT",
            message: `${candidate.name} conflicts with injury constraints (${candidate.movementPattern})`,
          });
        }

        if (
          exercise.repsMin < 1 ||
          exercise.repsMax < exercise.repsMin ||
          exercise.targetRpeMin < 5 ||
          exercise.targetRpeMax < exercise.targetRpeMin ||
          exercise.targetRpeMax > 10
        ) {
          issues.push({
            code: "REP_RPE_OUT_OF_RANGE",
            message: `exercise ${exercise.exerciseId} has invalid reps/RPE range`,
          });
        }

        if (
          input.profileSnapshot.experienceLevel === "BEGINNER" &&
          (exercise.targetRpeMax > BEGINNER_MAX_RPE || exercise.setsPlanned > 4)
        ) {
          issues.push({
            code: "BEGINNER_PLAN_TOO_HEAVY",
            message: `beginner plan too heavy on ${exercise.exerciseId} (sets=${exercise.setsPlanned}, rpeMax=${exercise.targetRpeMax})`,
          });
        }
      }

      if (daySets > dayCap) {
        issues.push({
          code: "DAY_VOLUME_OVER_LIMIT",
          message: `week ${week.weekNumber} day ${day.dayNumber} has ${daySets} sets (cap ${dayCap})`,
        });
      }
    }

    const weekCap = dayCap * input.profileSnapshot.daysPerWeek;
    if (weekSets > weekCap) {
      issues.push({
        code: "WEEK_VOLUME_OVER_LIMIT",
        message: `week ${week.weekNumber} has ${weekSets} sets (cap ${weekCap})`,
      });
    }

    const missingCoverage = coverageIssues(
      weekPatternCounts,
      input.profileSnapshot.daysPerWeek,
      exercisePool,
      allowedEquipment,
      blockedPatterns,
    );
    issues.push(...missingCoverage);
  }

  return issues;
}

export function applyAutomaticPlanRepairs(params: {
  input: PlanGenerationInput;
  output: PlanGenerationOutput;
  exercisePool: ExerciseCandidate[];
}): { output: PlanGenerationOutput; changes: string[] } {
  const output = structuredClone(params.output);
  const changes: string[] = [];
  const byId = new Map(params.exercisePool.map((item) => [item.id, item]));
  const structuredConstraints = readStructuredConstraints(params.input.profileSnapshot.constraints);
  const effectiveEquipment = params.input.profileSnapshot.equipment.filter(
    (item) => !structuredConstraints.avoidEquipment.includes(item),
  );
  const allowedEquipment = new Set(
    effectiveEquipment.length > 0 ? effectiveEquipment : params.input.profileSnapshot.equipment,
  );
  const blockedPatterns = new Set([
    ...inferBlockedPatterns(params.input.profileSnapshot.injuryNotes),
    ...toMovementPatternSet(structuredConstraints),
  ]);
  const dayCap = DAY_SET_CAP[params.input.profileSnapshot.experienceLevel];

  for (const week of output.plan.weeks) {
    for (const day of week.days) {
      for (const exercise of day.exercises) {
        const candidate = byId.get(exercise.exerciseId);
        const needsReplacement =
          !candidate ||
          (candidate.equipmentType !== "BODYWEIGHT" && !allowedEquipment.has(candidate.equipmentType)) ||
          (candidate ? blockedPatterns.has(candidate.movementPattern) : false);

        if (needsReplacement) {
          const patternHint = candidate?.movementPattern ?? inferPatternFromExercise(exercise, byId);
          const replacement = pickReplacement({
            pattern: patternHint,
            exercisePool: params.exercisePool,
            allowedEquipment,
            blockedPatterns,
            experienceLevel: params.input.profileSnapshot.experienceLevel,
          });

          if (replacement) {
            const previous = exercise.exerciseId;
            exercise.exerciseId = replacement.id;
            exercise.substitutionGroup = exercise.substitutionGroup ?? replacement.movementPattern;
            exercise.notes = `Auto-replaced from ${previous} to ${replacement.name}`;
            changes.push(`replaced ${previous} -> ${replacement.id}`);
          }
        }

        const clamped = clampPrescription(
          exercise,
          params.input.profileSnapshot.experienceLevel,
        );
        if (clamped.changed) {
          changes.push(`clamped prescription for ${exercise.exerciseId}`);
        }
      }

      clampDayVolume(day.exercises, dayCap, changes);
      day.estimatedDurationMin = estimateDuration(
        day.exercises,
        params.input.profileSnapshot.sessionDurationMin,
      );
    }

    rebalanceWeekCoverage({
      week,
      exercisePool: params.exercisePool,
      allowedEquipment,
      blockedPatterns,
      experienceLevel: params.input.profileSnapshot.experienceLevel,
      byId,
      changes,
    });
  }

  return { output, changes };
}

function clampPrescription(exercise: PlannedExercise, level: ExperienceLevel): { changed: boolean } {
  const before = JSON.stringify(exercise);
  const maxSets = level === "BEGINNER" ? 4 : level === "INTERMEDIATE" ? 5 : 6;
  const maxRpe = level === "BEGINNER" ? 8.5 : level === "INTERMEDIATE" ? 9 : 9.5;

  exercise.setsPlanned = clampInt(exercise.setsPlanned, 1, maxSets);
  exercise.repsMin = clampInt(exercise.repsMin, 1, 25);
  exercise.repsMax = clampInt(exercise.repsMax, exercise.repsMin, 30);
  exercise.targetRpeMin = roundToOneDecimal(clampNumber(exercise.targetRpeMin, 5, maxRpe));
  exercise.targetRpeMax = roundToOneDecimal(
    clampNumber(exercise.targetRpeMax, exercise.targetRpeMin, maxRpe),
  );
  exercise.restSeconds = clampInt(exercise.restSeconds, 30, 300);

  return { changed: before !== JSON.stringify(exercise) };
}

function clampDayVolume(exercises: PlannedExercise[], dayCap: number, changes: string[]): void {
  let total = exercises.reduce((sum, item) => sum + item.setsPlanned, 0);
  if (total <= dayCap) {
    return;
  }

  for (let cursor = exercises.length - 1; cursor >= 0 && total > dayCap; cursor -= 1) {
    while (exercises[cursor] && exercises[cursor].setsPlanned > 2 && total > dayCap) {
      exercises[cursor].setsPlanned -= 1;
      total -= 1;
      changes.push(`reduced sets on ${exercises[cursor].exerciseId} to fit day volume cap`);
    }
  }
}

function rebalanceWeekCoverage(params: {
  week: PlanGenerationOutput["plan"]["weeks"][number];
  exercisePool: ExerciseCandidate[];
  allowedEquipment: Set<ExerciseCandidate["equipmentType"]>;
  blockedPatterns: Set<MovementPattern>;
  experienceLevel: ExperienceLevel;
  byId: Map<string, ExerciseCandidate>;
  changes: string[];
}): void {
  const counts = new Map<MovementPattern, number>();
  for (const day of params.week.days) {
    for (const exercise of day.exercises) {
      const candidate = params.byId.get(exercise.exerciseId);
      if (!candidate) {
        continue;
      }
      counts.set(candidate.movementPattern, (counts.get(candidate.movementPattern) ?? 0) + 1);
    }
  }

  const missing = requiredCoveragePatterns(params.week.days.length).filter(
    (pattern) =>
      (counts.get(pattern) ?? 0) === 0 &&
      feasibleCoveragePatterns(
        params.week.days.length,
        params.exercisePool,
        params.allowedEquipment,
        params.blockedPatterns,
      ).includes(pattern),
  );

  for (const missingPattern of missing) {
    const replacement = pickReplacement({
      pattern: missingPattern,
      exercisePool: params.exercisePool,
      allowedEquipment: params.allowedEquipment,
      blockedPatterns: params.blockedPatterns,
      experienceLevel: params.experienceLevel,
    });

    if (!replacement) {
      continue;
    }

    const targetDay = params.week.days[0];
    const targetExercise = targetDay?.exercises[targetDay.exercises.length - 1];
    if (!targetExercise) {
      continue;
    }

    const previous = targetExercise.exerciseId;
    targetExercise.exerciseId = replacement.id;
    targetExercise.substitutionGroup = replacement.movementPattern;
    targetExercise.notes = `Auto-rebalanced from ${previous} to ${replacement.name}`;
    params.changes.push(`rebalanced coverage: ${previous} -> ${replacement.id}`);
  }
}

function pickReplacement(params: {
  pattern: MovementPattern;
  exercisePool: ExerciseCandidate[];
  allowedEquipment: Set<ExerciseCandidate["equipmentType"]>;
  blockedPatterns: Set<MovementPattern>;
  experienceLevel: ExperienceLevel;
}): ExerciseCandidate | null {
  const levelRank = rankLevel(params.experienceLevel);
  const candidates = params.exercisePool.filter((item) => {
    const equipmentOk =
      item.equipmentType === "BODYWEIGHT" || params.allowedEquipment.has(item.equipmentType);
    return (
      item.movementPattern === params.pattern &&
      equipmentOk &&
      !params.blockedPatterns.has(item.movementPattern) &&
      rankLevel(item.difficulty) <= levelRank
    );
  });

  if (candidates.length > 0) {
    return candidates[0];
  }

  // If exact-pattern replacement is unavailable, use conservative safe fallback.
  const safePatternPriority: MovementPattern[] = [
    "SQUAT",
    "HINGE",
    "HORIZONTAL_PULL",
    "CORE",
    "LUNGE",
    "VERTICAL_PULL",
    "CARRY",
  ];

  for (const pattern of safePatternPriority) {
    if (params.blockedPatterns.has(pattern)) {
      continue;
    }

    const fallback = params.exercisePool.find((item) => {
      const equipmentOk =
        item.equipmentType === "BODYWEIGHT" || params.allowedEquipment.has(item.equipmentType);
      return (
        item.movementPattern === pattern &&
        equipmentOk &&
        !params.blockedPatterns.has(item.movementPattern) &&
        rankLevel(item.difficulty) <= levelRank
      );
    });

    if (fallback) {
      return fallback;
    }
  }

  return null;
}

function inferPatternFromExercise(
  exercise: PlannedExercise,
  byId: Map<string, ExerciseCandidate>,
): MovementPattern {
  const group = exercise.substitutionGroup;
  if (
    group === "SQUAT" ||
    group === "HINGE" ||
    group === "HORIZONTAL_PUSH" ||
    group === "HORIZONTAL_PULL" ||
    group === "VERTICAL_PUSH" ||
    group === "VERTICAL_PULL" ||
    group === "LUNGE" ||
    group === "CARRY" ||
    group === "CORE"
  ) {
    return group;
  }

  return byId.get(exercise.exerciseId)?.movementPattern ?? "CORE";
}

function coverageIssues(
  patternCounts: Map<MovementPattern, number>,
  daysPerWeek: number,
  exercisePool: ExerciseCandidate[],
  allowedEquipment: Set<ExerciseCandidate["equipmentType"]>,
  blockedPatterns: Set<MovementPattern>,
): HardValidationIssue[] {
  const required = feasibleCoveragePatterns(
    daysPerWeek,
    exercisePool,
    allowedEquipment,
    blockedPatterns,
  );
  const missing = required.filter((pattern) => (patternCounts.get(pattern) ?? 0) === 0);
  if (missing.length === 0) {
    return [];
  }

  return [
    {
      code: "MUSCLE_COVERAGE_IMBALANCE",
      message: `missing movement coverage: ${missing.join(", ")}`,
    },
  ];
}

function feasibleCoveragePatterns(
  daysPerWeek: number,
  exercisePool: ExerciseCandidate[],
  allowedEquipment: Set<ExerciseCandidate["equipmentType"]>,
  blockedPatterns: Set<MovementPattern>,
): MovementPattern[] {
  return requiredCoveragePatterns(daysPerWeek).filter((pattern) => {
    if (blockedPatterns.has(pattern)) {
      return false;
    }

    return exercisePool.some((item) => {
      const equipmentOk =
        item.equipmentType === "BODYWEIGHT" || allowedEquipment.has(item.equipmentType);
      return equipmentOk && item.movementPattern === pattern && !blockedPatterns.has(item.movementPattern);
    });
  });
}

function requiredCoveragePatterns(daysPerWeek: number): MovementPattern[] {
  if (daysPerWeek <= 2) {
    return ["SQUAT", "HORIZONTAL_PUSH", "HORIZONTAL_PULL", "CORE"];
  }

  return ["SQUAT", "HINGE", "HORIZONTAL_PUSH", "HORIZONTAL_PULL", "CORE"];
}

function inferBlockedPatterns(injuryNotes?: string | null): Set<MovementPattern> {
  const blocked = new Set<MovementPattern>();
  const text = (injuryNotes ?? "").toLowerCase();
  if (!text) {
    return blocked;
  }

  for (const entry of INJURY_KEYWORDS) {
    if (entry.keywords.some((keyword) => text.includes(keyword))) {
      for (const pattern of entry.blocked) {
        blocked.add(pattern);
      }
    }
  }

  return blocked;
}

function estimateDuration(exercises: PlannedExercise[], sessionDurationMin: number): number {
  const totalSets = exercises.reduce((sum, item) => sum + item.setsPlanned, 0);
  const totalRest = exercises.reduce((sum, item) => sum + item.restSeconds * item.setsPlanned, 0) / 60;
  const baseWork = totalSets * 0.85 + exercises.length * 2;
  const estimated = Math.round(baseWork + totalRest);
  return Math.max(30, Math.min(sessionDurationMin + 10, estimated));
}

function rankLevel(level: ExperienceLevel): number {
  if (level === "BEGINNER") {
    return 1;
  }
  if (level === "INTERMEDIATE") {
    return 2;
  }
  return 3;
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
