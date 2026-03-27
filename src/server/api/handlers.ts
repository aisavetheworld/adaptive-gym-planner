import type {
  AdaptNextWeekRequest,
  AdaptNextWeekResponse,
  RecoveryCheckInRequest,
  RecoveryCheckInResponse,
  GeneratePlanRequest,
  GeneratePlanResponse,
  GetDashboardSummaryResponse,
  GetActivePlanResponse,
  GetProfileResponse,
  GetTodayWorkoutResponse,
  PutProfileRequest,
  PutProfileResponse,
  SkipWorkoutDayRequest,
  SkipWorkoutDayResponse,
  StartWorkoutResponse,
  UpsertSetLogsRequest,
  UpsertSetLogsResponse,
  PatchWorkoutLogRequest,
  PatchWorkoutLogResponse,
  ActivatePlanResponse,
} from "../../api/contracts";
import { getProfileByUserId, upsertProfile } from "../profile/profile-service";
import { activatePlanForUser, generatePlanForUser } from "../planning/planner-service";
import { getActivePlanSummary } from "../planning/plan-query-service";
import { getDashboardSummary } from "../dashboard/dashboard-query-service";
import {
  mergeStructuredConstraints,
  parseNaturalLanguageConstraints,
} from "../planning/natural-language-constraints";
import {
  finishWorkoutLog,
  skipWorkoutDay,
  startWorkoutForDay,
  upsertSetLogs,
} from "../workout/workout-log-service";
import { getTodayWorkoutForUser } from "../workout/workout-query-service";
import { createRecoveryCheckIn } from "../recovery/recovery-service";
import { adaptNextWeek } from "../adaptation/adaptation-service";

export async function getProfileHandler(userId: string): Promise<GetProfileResponse> {
  try {
    const profile = await getProfileByUserId(userId);

    if (!profile) {
      return {
        error: {
          code: "PROFILE_NOT_FOUND",
          message: "Profile not found",
        },
      };
    }

    return {
      data: {
        profile: {
          goalType: profile.goalType,
          experienceLevel: profile.experienceLevel,
          heightCm: profile.heightCm == null ? undefined : Number(profile.heightCm),
          weightKg: profile.weightKg == null ? undefined : Number(profile.weightKg),
          daysPerWeek: profile.daysPerWeek,
          sessionDurationMin: profile.sessionDurationMin,
          availableWeekdays: profile.availableWeekdays,
          equipment: profile.equipment,
          injuryNotes: profile.injuryNotes,
          constraints:
            profile.constraints == null || typeof profile.constraints !== "object"
              ? undefined
              : (profile.constraints as Record<string, unknown>),
        },
      },
    };
  } catch (error) {
    return toUnhandledError(error);
  }
}

export async function putProfileHandler(
  userId: string,
  body: PutProfileRequest,
): Promise<PutProfileResponse> {
  try {
    await upsertProfile({
      userId,
      ...body,
    });

    return {
      data: {
        profileUpdated: true,
      },
    };
  } catch (error) {
    return toHandledError(error);
  }
}

export async function generatePlanHandler(
  userId: string,
  body: GeneratePlanRequest,
): Promise<GeneratePlanResponse> {
  try {
    const profile = await getProfileByUserId(userId);
    if (!profile) {
      return {
        error: {
          code: "PROFILE_NOT_FOUND",
          message: "Profile not found",
        },
      };
    }

    const existingConstraints =
      profile.constraints == null || typeof profile.constraints !== "object"
        ? undefined
        : (profile.constraints as Record<string, unknown>);

    const parsedConstraintResult = await parseNaturalLanguageConstraints({
      requestText: body.naturalLanguageRequest,
      context: {
        goalType: profile.goalType,
        experienceLevel: profile.experienceLevel,
        daysPerWeek: profile.daysPerWeek,
        sessionDurationMin: profile.sessionDurationMin,
        equipment: profile.equipment,
        injuryNotes: profile.injuryNotes,
      },
    });

    const mergedConstraintResult = mergeStructuredConstraints(
      existingConstraints,
      parsedConstraintResult.constraints,
    );
    const maxSessionDuration = mergedConstraintResult.mergedStructured.maxSessionDurationMin;
    const effectiveSessionDuration =
      maxSessionDuration == null
        ? profile.sessionDurationMin
        : Math.max(30, Math.min(profile.sessionDurationMin, maxSessionDuration));
    const effectiveInjuryNotes = mergeInjuryNotes(
      profile.injuryNotes,
      mergedConstraintResult.mergedStructured.injuryConcerns,
    );

    const generated = await generatePlanForUser(
      {
        userId,
        profileSnapshot: {
          goalType: profile.goalType,
          experienceLevel: profile.experienceLevel,
          heightCm: profile.heightCm == null ? undefined : Number(profile.heightCm),
          weightKg: profile.weightKg == null ? undefined : Number(profile.weightKg),
          daysPerWeek: profile.daysPerWeek,
          sessionDurationMin: effectiveSessionDuration,
          availableWeekdays: profile.availableWeekdays,
          equipment: profile.equipment,
          injuryNotes: effectiveInjuryNotes,
          constraints: mergedConstraintResult.mergedConstraints,
        },
        options: {
          startDate: body.startDate,
          weeksCount: body.weeksCount,
          name: body.name,
          enableLlmEnhancement: body.enableLlmEnhancement,
          naturalLanguageRequest: body.naturalLanguageRequest,
        },
        exercisePoolVersion: "seed-v1",
      },
      {
        activateAfterCreate: false,
      },
    );

    return {
      data: {
        planId: generated.planId,
        status: "DRAFT",
        generatorMode: generated.output.plan.generatorMode,
        planningPath: generated.output.generationMeta.planningPath,
        repairsApplied: generated.output.generationMeta.repairsApplied,
        generationSummary: generated.output.generationMeta.generationSummary,
        warnings: [
          ...generated.output.generationMeta.warnings,
          ...parsedConstraintResult.warnings,
        ],
        constraintParsing: {
          requested: parsedConstraintResult.requested,
          parsed: parsedConstraintResult.parsed,
          appliedFields: parsedConstraintResult.appliedFields,
          model: parsedConstraintResult.model,
          warnings: parsedConstraintResult.warnings,
          parsedConstraints: parsedConstraintResult.constraints,
        },
        summary: {
          weeksCount: generated.output.plan.weeksCount,
          daysPerWeek: generated.output.plan.weeks[0]?.days.length ?? profile.daysPerWeek,
          startDate: generated.output.plan.startDate,
          endDate: generated.output.plan.endDate,
        },
      },
    };
  } catch (error) {
    return toHandledError(error);
  }
}

function mergeInjuryNotes(
  baseInjuryNotes: string | null | undefined,
  parsedInjuryConcerns: string[],
): string | null | undefined {
  const values: string[] = [];

  const baseText = baseInjuryNotes?.trim();
  if (baseText) {
    values.push(baseText);
  }

  if (parsedInjuryConcerns.length > 0) {
    values.push(`Parsed concerns: ${parsedInjuryConcerns.join("; ")}`);
  }

  if (values.length === 0) {
    return baseInjuryNotes ?? null;
  }

  return values.join(" | ").slice(0, 1000);
}

export async function activatePlanHandler(
  userId: string,
  planId: string,
): Promise<ActivatePlanResponse> {
  try {
    await activatePlanForUser(userId, planId);

    return {
      data: {
        activePlanId: planId,
      },
    };
  } catch (error) {
    return toHandledError(error);
  }
}

export async function getActivePlanHandler(userId: string): Promise<GetActivePlanResponse> {
  try {
    const activePlan = await getActivePlanSummary(userId);
    if (!activePlan) {
      return {
        error: {
          code: "NOT_FOUND",
          message: "Active plan not found",
        },
      };
    }

    return {
      data: {
        plan: {
          id: activePlan.id,
          name: activePlan.name,
          startDate: activePlan.startDate,
          endDate: activePlan.endDate,
          weeksCount: activePlan.weeksCount,
          status: activePlan.status,
        },
        currentWeekNumber: activePlan.currentWeekNumber,
      },
    };
  } catch (error) {
    return toHandledError(error);
  }
}

export async function getDashboardSummaryHandler(
  userId: string,
): Promise<GetDashboardSummaryResponse> {
  try {
    const summary = await getDashboardSummary(userId);
    return {
      data: {
        summary,
      },
    };
  } catch (error) {
    return toHandledError(error);
  }
}

export async function startWorkoutHandler(
  userId: string,
  workoutDayId: string,
): Promise<StartWorkoutResponse> {
  try {
    const workoutLogId = await startWorkoutForDay(userId, workoutDayId);

    return {
      data: {
        workoutLogId,
        status: "IN_PROGRESS",
        startedAt: new Date().toISOString(),
      },
    };
  } catch (error) {
    return toHandledError(error);
  }
}

export async function getTodayWorkoutHandler(userId: string): Promise<GetTodayWorkoutResponse> {
  try {
    const result = await getTodayWorkoutForUser(userId);
    if (result.kind === "active_plan_missing") {
      return {
        error: {
          code: "NOT_FOUND",
          message: "Active plan not found",
        },
      };
    }

    if (result.kind === "no_workout_today") {
      return {
        error: {
          code: "NOT_FOUND",
          message: "No workout scheduled today",
        },
      };
    }

    return {
      data: result.workout,
    };
  } catch (error) {
    return toHandledError(error);
  }
}

export async function upsertSetLogsHandler(
  userId: string,
  workoutLogId: string,
  body: UpsertSetLogsRequest,
): Promise<UpsertSetLogsResponse> {
  try {
    const saved = await upsertSetLogs(userId, workoutLogId, body.sets);

    return {
      data: {
        saved,
      },
    };
  } catch (error) {
    return toHandledError(error);
  }
}

export async function patchWorkoutLogHandler(
  userId: string,
  workoutLogId: string,
  body: PatchWorkoutLogRequest,
): Promise<PatchWorkoutLogResponse> {
  try {
    if (!body.status || body.status === "IN_PROGRESS") {
      return {
        error: {
          code: "INVALID_STATUS_TRANSITION",
          message: "status must be COMPLETED, PARTIAL or SKIPPED",
        },
      };
    }

    await finishWorkoutLog(userId, workoutLogId, {
      status: body.status,
      endedAt: body.endedAt ? new Date(body.endedAt) : undefined,
      durationMin: body.durationMin,
      sessionRpe: body.sessionRpe,
      completionRatio: body.completionRatio,
      notes: body.notes,
    });

    return {
      data: {
        workoutLogId,
        status: body.status,
      },
    };
  } catch (error) {
    return toHandledError(error);
  }
}

export async function skipWorkoutDayHandler(
  userId: string,
  workoutDayId: string,
  body: SkipWorkoutDayRequest,
): Promise<SkipWorkoutDayResponse> {
  try {
    await skipWorkoutDay(userId, workoutDayId, body.reason);

    return {
      data: {
        workoutDayId,
        status: "SKIPPED",
      },
    };
  } catch (error) {
    return toHandledError(error);
  }
}

export async function createRecoveryCheckInHandler(
  userId: string,
  body: RecoveryCheckInRequest,
): Promise<RecoveryCheckInResponse> {
  try {
    const created = await createRecoveryCheckIn({
      userId,
      date: body.date,
      sleepQuality: body.sleepQuality,
      soreness: body.soreness,
      stress: body.stress,
      energy: body.energy,
      motivation: body.motivation,
      painFlag: body.painFlag,
      notes: body.notes,
    });

    return {
      data: {
        checkInId: created.checkInId,
        readinessScore: created.readinessScore,
      },
    };
  } catch (error) {
    return toHandledError(error);
  }
}

export async function adaptNextWeekHandler(
  userId: string,
  planId: string,
  body: AdaptNextWeekRequest,
): Promise<AdaptNextWeekResponse> {
  try {
    const result = await adaptNextWeek({
      userId,
      planId,
      sourceWeekNumber: body.sourceWeekNumber,
    });

    return {
      data: {
        targetWeekNumber: result.targetWeekNumber,
        action: result.action,
        metrics: result.metrics,
        changesSummary: result.changesSummary,
      },
    };
  } catch (error) {
    return toHandledError(error);
  }
}

type BaseErrorResponse = {
  error: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
  };
};

function toHandledError<T>(error: unknown): T & BaseErrorResponse {
  if (error instanceof Error) {
    const normalizedMessage = normalizeErrorMessage(error.message);
    return {
      error: {
        code: inferErrorCode(error.message),
        message: normalizedMessage,
      },
    } as T & BaseErrorResponse;
  }

  return {
    error: {
      code: "INTERNAL_ERROR",
      message: "Unknown error",
    },
  } as T & BaseErrorResponse;
}

function toUnhandledError<T>(error: unknown): T & BaseErrorResponse {
  if (error instanceof Error) {
    return {
      error: {
        code: "INTERNAL_ERROR",
        message: error.message,
      },
    } as T & BaseErrorResponse;
  }

  return {
    error: {
      code: "INTERNAL_ERROR",
      message: "Unknown error",
    },
  } as T & BaseErrorResponse;
}

function inferErrorCode(message: string): string {
  const normalized = message.toLowerCase();

  if (normalized.includes("can't reach database server") || normalized.includes("p1001")) {
    return "DB_UNAVAILABLE";
  }

  if (normalized.includes("not found")) {
    return "NOT_FOUND";
  }

  if (normalized.includes("invalid")) {
    return "VALIDATION_ERROR";
  }

  if (normalized.includes("already")) {
    return "CONFLICT";
  }

  if (normalized.includes("insufficient")) {
    return "INSUFFICIENT_DATA";
  }

  return "BAD_REQUEST";
}

function normalizeErrorMessage(message: string): string {
  const normalized = message.toLowerCase();
  if (normalized.includes("can't reach database server") || normalized.includes("p1001")) {
    return "Database unavailable. Check DATABASE_URL/network and retry.";
  }

  return message;
}
