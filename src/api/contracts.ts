import type {
  AdaptationAction,
  WeeklyMetrics,
} from "../adaptation/weekly-adaptation";
import type {
  EquipmentType,
  ExperienceLevel,
  GoalType,
  PlanGenerationInput,
  PlanGenerationOutput,
} from "../planning/contracts";

export type ApiError = {
  code: string;
  message: string;
  details?: Record<string, unknown>;
};

export type ApiResult<T> = {
  data?: T;
  error?: ApiError;
};

export type UserProfileDto = {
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

export type PutProfileRequest = UserProfileDto;
export type PutProfileResponse = ApiResult<{ profileUpdated: true }>;
export type GetProfileResponse = ApiResult<{ profile: UserProfileDto }>;

export type GeneratePlanRequest = {
  startDate: string;
  weeksCount: 4 | 6 | 8;
  name?: string;
  enableLlmEnhancement: boolean;
  naturalLanguageRequest?: string;
};

export type GeneratePlanResponse = ApiResult<{
  planId: string;
  status: "DRAFT";
  generatorMode: PlanGenerationOutput["plan"]["generatorMode"];
  planningPath: PlanGenerationOutput["generationMeta"]["planningPath"];
  repairsApplied: number;
  generationSummary: string;
  warnings: string[];
  constraintParsing: {
    requested: boolean;
    parsed: boolean;
    appliedFields: number;
    model?: string;
    warnings: string[];
    parsedConstraints?: Record<string, unknown> | null;
  };
  summary: {
    weeksCount: number;
    daysPerWeek: number;
    startDate: string;
    endDate: string;
  };
}>;

export type ActivatePlanResponse = ApiResult<{ activePlanId: string }>;
export type GetActivePlanResponse = ApiResult<{
  plan: {
    id: string;
    name: string;
    startDate: string;
    endDate: string;
    weeksCount: number;
    status: "ACTIVE" | "DRAFT" | "COMPLETED" | "ARCHIVED";
  };
  currentWeekNumber: number | null;
}>;

export type GetDashboardSummaryResponse = ApiResult<{
  summary: {
    activePlan: {
      id: string;
      name: string;
      status: "ACTIVE" | "DRAFT" | "COMPLETED" | "ARCHIVED";
      weeksCount: number;
      startDate: string;
      endDate: string;
    } | null;
    currentWeek: {
      weekNumber: number;
      startDate: string;
      endDate: string;
    } | null;
    adherence: {
      plannedSessions: number;
      completedSessions: number;
      score: number | null;
    };
    readiness: {
      weekAverage: number | null;
      latestScore: number | null;
      latestDate: string | null;
      painFlagsThisWeek: number;
    };
    todayWorkoutState: "SCHEDULED" | "REST_DAY" | "NO_ACTIVE_PLAN";
    todayWorkout: {
      workoutDayId: string;
      title: string;
      scheduledDate: string;
      status: "PLANNED" | "COMPLETED" | "SKIPPED";
      exerciseCount: number;
    } | null;
    latestAdaptation: {
      targetWeekNumber: number;
      action: "PROGRESS" | "MAINTAIN" | "REDUCE_VOLUME" | "DELOAD";
      adherenceScore: number;
      avgSessionRpe: number | null;
      avgReadiness: number | null;
      painCheckInCount: number;
      reasoning: string | null;
      createdAt: string;
    } | null;
    latestGeneration: {
      planningPath:
        | "DETERMINISTIC"
        | "DETERMINISTIC_REPAIRED"
        | "LLM_FIRST"
        | "LLM_FIRST_REPAIRED"
        | "LLM_FALLBACK";
      repairsApplied: number;
      generationSummary: string;
      llmUsed: boolean;
      llmModel: string | null;
      fallbackUsed: boolean;
      createdAt: string;
    } | null;
  };
}>;

export type GetTodayWorkoutResponse = ApiResult<{
  workoutDayId: string;
  scheduledDate: string;
  title: string;
  status: "PLANNED" | "COMPLETED" | "SKIPPED";
  exercises: Array<{
    workoutExerciseId: string;
    orderIndex: number;
    exerciseId: string;
    name: string;
    setsPlanned: number;
    repsMin: number;
    repsMax: number;
    targetRpeMin: number;
    targetRpeMax: number;
    restSeconds: number;
  }>;
}>;

export type StartWorkoutResponse = ApiResult<{
  workoutLogId: string;
  status: "IN_PROGRESS";
  startedAt: string;
}>;

export type UpsertSetLogItem = {
  workoutExerciseId: string;
  setIndex: number;
  exerciseId?: string;
  repsActual?: number;
  weightKg?: number;
  rpe?: number;
  completed: boolean;
  isWarmup?: boolean;
  note?: string;
};

export type UpsertSetLogsRequest = {
  sets: UpsertSetLogItem[];
};

export type UpsertSetLogsResponse = ApiResult<{ saved: number }>;

export type PatchWorkoutLogRequest = {
  status?: "IN_PROGRESS" | "COMPLETED" | "PARTIAL" | "SKIPPED";
  endedAt?: string;
  durationMin?: number;
  sessionRpe?: number;
  completionRatio?: number;
  notes?: string;
};

export type PatchWorkoutLogResponse = ApiResult<{
  workoutLogId: string;
  status: "IN_PROGRESS" | "COMPLETED" | "PARTIAL" | "SKIPPED";
}>;

export type SkipWorkoutDayRequest = {
  reason: string;
};

export type SkipWorkoutDayResponse = ApiResult<{
  workoutDayId: string;
  status: "SKIPPED";
}>;

export type RecoveryCheckInRequest = {
  date: string;
  sleepQuality: number;
  soreness: number;
  stress: number;
  energy: number;
  motivation: number;
  painFlag: boolean;
  notes?: string;
};

export type RecoveryCheckInResponse = ApiResult<{
  checkInId: string;
  readinessScore: number;
}>;

export type AdaptNextWeekRequest = {
  sourceWeekNumber: number;
};

export type AdaptNextWeekResponse = ApiResult<{
  targetWeekNumber: number;
  action: AdaptationAction;
  metrics: WeeklyMetrics & { adherenceScore: number };
  changesSummary: string[];
}>;

export type InternalGenerationContext = {
  input: PlanGenerationInput;
  output: PlanGenerationOutput;
};
