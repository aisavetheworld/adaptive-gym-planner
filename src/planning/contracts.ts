export const GOAL_TYPES = [
  "MUSCLE_GAIN",
  "STRENGTH",
  "FAT_LOSS",
  "GENERAL_FITNESS",
] as const;

export const EXPERIENCE_LEVELS = ["BEGINNER", "INTERMEDIATE", "ADVANCED"] as const;

export const EQUIPMENT_TYPES = [
  "BODYWEIGHT",
  "DUMBBELL",
  "BARBELL",
  "MACHINE",
  "KETTLEBELL",
  "CABLE",
  "RESISTANCE_BAND",
  "BENCH",
  "PULLUP_BAR",
] as const;

export type GoalType = (typeof GOAL_TYPES)[number];
export type ExperienceLevel = (typeof EXPERIENCE_LEVELS)[number];
export type EquipmentType = (typeof EQUIPMENT_TYPES)[number];

export type PlanGenerationInput = {
  userId: string;
  profileSnapshot: {
    goalType: GoalType;
    experienceLevel: ExperienceLevel;
    heightCm?: number;
    weightKg?: number;
    daysPerWeek: number;
    sessionDurationMin: number;
    availableWeekdays: number[];
    equipment: EquipmentType[];
    injuryNotes?: string | null;
    constraints?: Record<string, unknown>;
  };
  options: {
    name?: string;
    startDate: string;
    weeksCount: 4 | 6 | 8;
    enableLlmEnhancement: boolean;
    naturalLanguageRequest?: string;
  };
  exercisePoolVersion: string;
};

export type PlannedExercise = {
  orderIndex: number;
  exerciseId: string;
  setsPlanned: number;
  repsMin: number;
  repsMax: number;
  targetRpeMin: number;
  targetRpeMax: number;
  restSeconds: number;
  substitutionGroup?: string;
  isOptional?: boolean;
  notes?: string;
};

export type PlannedWorkoutDay = {
  dayNumber: number;
  scheduledDate: string;
  title: string;
  estimatedDurationMin: number;
  exercises: PlannedExercise[];
};

export type PlannedWeek = {
  weekNumber: number;
  startDate: string;
  endDate: string;
  isDeload: boolean;
  focus?: string;
  days: PlannedWorkoutDay[];
};

export type PlanGenerationOutput = {
  plan: {
    name: string;
    goalType: GoalType;
    experienceLevel: ExperienceLevel;
    startDate: string;
    endDate: string;
    weeksCount: number;
    generatorMode: "DETERMINISTIC" | "HYBRID";
    weeks: PlannedWeek[];
  };
  generationMeta: {
    engineVersion: string;
    llmUsed: boolean;
    llmModel?: string;
    warnings: string[];
    validationPassed: boolean;
    fallbackUsed: boolean;
    planningPath:
      | "DETERMINISTIC"
      | "DETERMINISTIC_REPAIRED"
      | "LLM_FIRST"
      | "LLM_FIRST_REPAIRED"
      | "LLM_FALLBACK";
    repairsApplied: number;
    generationSummary: string;
  };
};

export type ValidationIssue = {
  code: string;
  message: string;
  path?: string;
};

export function validatePlanGenerationInput(input: PlanGenerationInput): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  if (!input.userId) {
    issues.push({ code: "USER_ID_REQUIRED", message: "userId is required", path: "userId" });
  }

  if (input.profileSnapshot.daysPerWeek < 2 || input.profileSnapshot.daysPerWeek > 6) {
    issues.push({
      code: "DAYS_PER_WEEK_OUT_OF_RANGE",
      message: "daysPerWeek must be between 2 and 6",
      path: "profileSnapshot.daysPerWeek",
    });
  }

  if (input.profileSnapshot.sessionDurationMin < 30 || input.profileSnapshot.sessionDurationMin > 120) {
    issues.push({
      code: "SESSION_DURATION_OUT_OF_RANGE",
      message: "sessionDurationMin must be between 30 and 120",
      path: "profileSnapshot.sessionDurationMin",
    });
  }

  if (input.profileSnapshot.availableWeekdays.length !== input.profileSnapshot.daysPerWeek) {
    issues.push({
      code: "AVAILABLE_DAYS_MISMATCH",
      message: "availableWeekdays length must equal daysPerWeek",
      path: "profileSnapshot.availableWeekdays",
    });
  }

  const invalidWeekdays = input.profileSnapshot.availableWeekdays.filter((day) => day < 1 || day > 7);
  if (invalidWeekdays.length > 0) {
    issues.push({
      code: "INVALID_WEEKDAY",
      message: "availableWeekdays must contain values from 1 to 7",
      path: "profileSnapshot.availableWeekdays",
    });
  }

  const uniqueWeekdays = new Set(input.profileSnapshot.availableWeekdays);
  if (uniqueWeekdays.size !== input.profileSnapshot.availableWeekdays.length) {
    issues.push({
      code: "DUPLICATE_WEEKDAY",
      message: "availableWeekdays must not contain duplicates",
      path: "profileSnapshot.availableWeekdays",
    });
  }

  if (input.profileSnapshot.equipment.length === 0) {
    issues.push({
      code: "EQUIPMENT_REQUIRED",
      message: "at least one equipment type is required",
      path: "profileSnapshot.equipment",
    });
  }

  if (![4, 6, 8].includes(input.options.weeksCount)) {
    issues.push({
      code: "INVALID_WEEKS_COUNT",
      message: "weeksCount must be one of 4, 6, 8",
      path: "options.weeksCount",
    });
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.options.startDate)) {
    issues.push({
      code: "INVALID_START_DATE",
      message: "startDate must use YYYY-MM-DD",
      path: "options.startDate",
    });
  }

  if (!input.exercisePoolVersion) {
    issues.push({
      code: "EXERCISE_POOL_VERSION_REQUIRED",
      message: "exercisePoolVersion is required",
      path: "exercisePoolVersion",
    });
  }

  return issues;
}

export function validatePlanGenerationOutput(output: PlanGenerationOutput): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  if (output.plan.weeks.length !== output.plan.weeksCount) {
    issues.push({
      code: "WEEK_COUNT_MISMATCH",
      message: "weeks array length does not match weeksCount",
      path: "plan.weeks",
    });
  }

  for (const week of output.plan.weeks) {
    for (const day of week.days) {
      if (day.exercises.length === 0) {
        issues.push({
          code: "EMPTY_WORKOUT_DAY",
          message: `week ${week.weekNumber} day ${day.dayNumber} has no exercises`,
        });
      }

      for (const exercise of day.exercises) {
        if (exercise.repsMin > exercise.repsMax) {
          issues.push({
            code: "INVALID_REP_RANGE",
            message: `exercise ${exercise.exerciseId} has repsMin > repsMax`,
          });
        }

        if (exercise.targetRpeMin > exercise.targetRpeMax) {
          issues.push({
            code: "INVALID_RPE_RANGE",
            message: `exercise ${exercise.exerciseId} has targetRpeMin > targetRpeMax`,
          });
        }
      }
    }
  }

  return issues;
}
