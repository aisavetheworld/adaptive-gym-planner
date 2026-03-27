import { WorkoutLogStatus } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { getTodayWorkoutForUser } from "../workout/workout-query-service";

type PlanningPath =
  | "DETERMINISTIC"
  | "DETERMINISTIC_REPAIRED"
  | "LLM_FIRST"
  | "LLM_FIRST_REPAIRED"
  | "LLM_FALLBACK";

export type DashboardSummary = {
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
    planningPath: PlanningPath;
    repairsApplied: number;
    generationSummary: string;
    llmUsed: boolean;
    llmModel: string | null;
    fallbackUsed: boolean;
    createdAt: string;
  } | null;
};

export async function getDashboardSummary(userId: string): Promise<DashboardSummary> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      activePlanId: true,
      timezone: true,
    },
  });

  if (!user) {
    throw new Error("User not found");
  }

  const todayWorkoutResult = await getTodayWorkoutForUser(userId);
  const latestCheckIn = await prisma.recoveryCheckIn.findFirst({
    where: { userId },
    orderBy: { date: "desc" },
    select: {
      date: true,
      readinessScore: true,
    },
  });

  if (!user.activePlanId) {
    return {
      activePlan: null,
      currentWeek: null,
      adherence: {
        plannedSessions: 0,
        completedSessions: 0,
        score: null,
      },
      readiness: {
        weekAverage: null,
        latestScore: latestCheckIn?.readinessScore ?? null,
        latestDate: latestCheckIn ? formatDate(latestCheckIn.date) : null,
        painFlagsThisWeek: 0,
      },
      todayWorkoutState: "NO_ACTIVE_PLAN",
      todayWorkout: null,
      latestAdaptation: null,
      latestGeneration: null,
    };
  }

  const plan = await prisma.trainingPlan.findUnique({
    where: { id: user.activePlanId },
    include: {
      weeks: {
        orderBy: { weekNumber: "asc" },
      },
      adaptationEvents: {
        orderBy: {
          createdAt: "desc",
        },
        take: 1,
      },
      generationRuns: {
        orderBy: {
          createdAt: "desc",
        },
        take: 1,
        select: {
          createdAt: true,
          llmUsed: true,
          llmModel: true,
          fallbackUsed: true,
          outputSnapshot: true,
        },
      },
    },
  });

  if (!plan) {
    return {
      activePlan: null,
      currentWeek: null,
      adherence: {
        plannedSessions: 0,
        completedSessions: 0,
        score: null,
      },
      readiness: {
        weekAverage: null,
        latestScore: latestCheckIn?.readinessScore ?? null,
        latestDate: latestCheckIn ? formatDate(latestCheckIn.date) : null,
        painFlagsThisWeek: 0,
      },
      todayWorkoutState: "NO_ACTIVE_PLAN",
      todayWorkout: null,
      latestAdaptation: null,
      latestGeneration: null,
    };
  }

  const today = toDateInTimeZone(user.timezone);
  const currentWeek = plan.weeks.find((week) => week.startDate <= today && week.endDate >= today) ?? null;

  let plannedSessions = 0;
  let completedSessions = 0;
  let weekReadinessAverage: number | null = null;
  let weekPainFlags = 0;

  if (currentWeek) {
    const weekDays = await prisma.workoutDay.findMany({
      where: {
        weekId: currentWeek.id,
      },
      include: {
        workoutLog: {
          select: {
            status: true,
          },
        },
      },
    });

    plannedSessions = weekDays.length;
    completedSessions = weekDays.filter((day) => day.workoutLog?.status === WorkoutLogStatus.COMPLETED).length;

    const weekCheckIns = await prisma.recoveryCheckIn.findMany({
      where: {
        userId,
        date: {
          gte: currentWeek.startDate,
          lte: currentWeek.endDate,
        },
      },
      select: {
        readinessScore: true,
        painFlag: true,
      },
    });

    weekReadinessAverage =
      weekCheckIns.length > 0
        ? Math.round(
            weekCheckIns.reduce((sum, item) => sum + item.readinessScore, 0) / weekCheckIns.length,
          )
        : null;
    weekPainFlags = weekCheckIns.filter((item) => item.painFlag).length;
  }

  const adherenceScore =
    plannedSessions > 0 ? Number((completedSessions / plannedSessions).toFixed(3)) : null;

  const latestAdaptationEvent = plan.adaptationEvents[0] ?? null;
  const latestAdaptation = latestAdaptationEvent
    ? {
        targetWeekNumber: latestAdaptationEvent.targetWeekNumber,
        action: latestAdaptationEvent.action,
        adherenceScore: Number(latestAdaptationEvent.adherenceScore),
        avgSessionRpe:
          latestAdaptationEvent.avgSessionRpe == null ? null : Number(latestAdaptationEvent.avgSessionRpe),
        avgReadiness: latestAdaptationEvent.avgReadiness,
        painCheckInCount: latestAdaptationEvent.painCheckInCount,
        reasoning: latestAdaptationEvent.reasoning,
        createdAt: latestAdaptationEvent.createdAt.toISOString(),
      }
    : null;

  const latestGenerationRun = plan.generationRuns[0] ?? null;
  const latestGenerationMeta = latestGenerationRun
    ? readGenerationMeta(latestGenerationRun.outputSnapshot)
    : null;
  const latestGeneration: DashboardSummary["latestGeneration"] = latestGenerationRun
    ? {
        planningPath:
          latestGenerationMeta?.planningPath ??
          inferPlanningPath(latestGenerationRun.llmUsed, latestGenerationRun.fallbackUsed),
        repairsApplied: latestGenerationMeta?.repairsApplied ?? 0,
        generationSummary:
          latestGenerationMeta?.generationSummary ??
          defaultGenerationSummary(
            latestGenerationMeta?.planningPath ??
              inferPlanningPath(latestGenerationRun.llmUsed, latestGenerationRun.fallbackUsed),
          ),
        llmUsed: latestGenerationRun.llmUsed,
        llmModel: latestGenerationRun.llmModel ?? null,
        fallbackUsed: latestGenerationRun.fallbackUsed,
        createdAt: latestGenerationRun.createdAt.toISOString(),
      }
    : null;

  return {
    activePlan: {
      id: plan.id,
      name: plan.name,
      status: plan.status,
      weeksCount: plan.weeksCount,
      startDate: formatDate(plan.startDate),
      endDate: formatDate(plan.endDate),
    },
    currentWeek: currentWeek
      ? {
          weekNumber: currentWeek.weekNumber,
          startDate: formatDate(currentWeek.startDate),
          endDate: formatDate(currentWeek.endDate),
        }
      : null,
    adherence: {
      plannedSessions,
      completedSessions,
      score: adherenceScore,
    },
    readiness: {
      weekAverage: weekReadinessAverage,
      latestScore: latestCheckIn?.readinessScore ?? null,
      latestDate: latestCheckIn ? formatDate(latestCheckIn.date) : null,
      painFlagsThisWeek: weekPainFlags,
    },
    todayWorkoutState:
      todayWorkoutResult.kind === "ok"
        ? "SCHEDULED"
        : todayWorkoutResult.kind === "no_workout_today"
          ? "REST_DAY"
          : "NO_ACTIVE_PLAN",
    todayWorkout:
      todayWorkoutResult.kind === "ok"
        ? {
            workoutDayId: todayWorkoutResult.workout.workoutDayId,
            title: todayWorkoutResult.workout.title,
            scheduledDate: todayWorkoutResult.workout.scheduledDate,
            status: todayWorkoutResult.workout.status,
            exerciseCount: todayWorkoutResult.workout.exercises.length,
          }
        : null,
    latestAdaptation,
    latestGeneration,
  };
}

function readGenerationMeta(outputSnapshot: unknown): {
  planningPath?: PlanningPath;
  repairsApplied?: number;
  generationSummary?: string;
} | null {
  if (!outputSnapshot || typeof outputSnapshot !== "object") {
    return null;
  }

  const generationMeta = (outputSnapshot as { generationMeta?: unknown }).generationMeta;
  if (!generationMeta || typeof generationMeta !== "object") {
    return null;
  }

  const planningPath = asPlanningPath(
    (generationMeta as { planningPath?: unknown }).planningPath,
  );
  const repairsApplied = asNonNegativeInt(
    (generationMeta as { repairsApplied?: unknown }).repairsApplied,
  );
  const generationSummary = asString(
    (generationMeta as { generationSummary?: unknown }).generationSummary,
  );

  return {
    planningPath,
    repairsApplied,
    generationSummary,
  };
}

function asPlanningPath(value: unknown): PlanningPath | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const allowed: PlanningPath[] = [
    "DETERMINISTIC",
    "DETERMINISTIC_REPAIRED",
    "LLM_FIRST",
    "LLM_FIRST_REPAIRED",
    "LLM_FALLBACK",
  ];

  return allowed.includes(value as PlanningPath) ? (value as PlanningPath) : undefined;
}

function asNonNegativeInt(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return undefined;
  }

  const normalized = Math.floor(value);
  return normalized >= 0 ? normalized : undefined;
}

function asString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function inferPlanningPath(llmUsed: boolean, fallbackUsed: boolean): PlanningPath {
  if (fallbackUsed) {
    return "LLM_FALLBACK";
  }

  if (llmUsed) {
    return "LLM_FIRST";
  }

  return "DETERMINISTIC";
}

function defaultGenerationSummary(path: PlanningPath): string {
  switch (path) {
    case "DETERMINISTIC":
      return "Deterministic baseline generated.";
    case "DETERMINISTIC_REPAIRED":
      return "Deterministic baseline generated with deterministic repair adjustments.";
    case "LLM_FIRST":
      return "LLM-first generation passed hard validation.";
    case "LLM_FIRST_REPAIRED":
      return "LLM-first generation passed after deterministic repairs.";
    case "LLM_FALLBACK":
      return "LLM generation fell back to deterministic baseline after hard-validation failure.";
  }
}

function toDateInTimeZone(timezone: string): Date {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone || "UTC",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });

  const parts = formatter.formatToParts(new Date());
  const year = parts.find((item) => item.type === "year")?.value;
  const month = parts.find((item) => item.type === "month")?.value;
  const day = parts.find((item) => item.type === "day")?.value;

  if (!year || !month || !day) {
    return new Date(new Date().toISOString().slice(0, 10) + "T00:00:00.000Z");
  }

  return new Date(`${year}-${month}-${day}T00:00:00.000Z`);
}

function formatDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}
