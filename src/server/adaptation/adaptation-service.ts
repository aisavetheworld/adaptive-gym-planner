import { AdaptationAction, Prisma, WorkoutLogStatus } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { withBestEffortTransaction } from "../../lib/tx";
import { applyWeekAdaptation } from "./apply-week-adaptation";

export type AdaptNextWeekCommand = {
  userId: string;
  planId: string;
  sourceWeekNumber: number;
};

export async function adaptNextWeek(command: AdaptNextWeekCommand): Promise<{
  targetWeekNumber: number;
  action: AdaptationAction;
  metrics: {
    plannedSessions: number;
    completedSessions: number;
    adherenceScore: number;
    avgSessionRpe: number | null;
    avgReadiness: number | null;
    painCheckInCount: number;
  };
  changesSummary: string[];
}> {
  return withBestEffortTransaction(async (tx) => {
    const plan = await tx.trainingPlan.findUnique({
      where: { id: command.planId },
      select: {
        id: true,
        userId: true,
      },
    });

    if (!plan || plan.userId !== command.userId) {
      throw new Error("Plan not found for current user");
    }

    const sourceWeek = await tx.trainingWeek.findUnique({
      where: {
        planId_weekNumber: {
          planId: command.planId,
          weekNumber: command.sourceWeekNumber,
        },
      },
      include: {
        workoutDays: {
          include: {
            workoutLog: true,
          },
        },
      },
    });

    const targetWeek = await tx.trainingWeek.findUnique({
      where: {
        planId_weekNumber: {
          planId: command.planId,
          weekNumber: command.sourceWeekNumber + 1,
        },
      },
      include: {
        workoutDays: {
          include: {
            exercises: {
              include: {
                exercise: {
                  select: {
                    id: true,
                    isCompound: true,
                  },
                },
              },
              orderBy: {
                orderIndex: "asc",
              },
            },
          },
          orderBy: {
            dayNumber: "asc",
          },
        },
      },
    });

    if (!sourceWeek || !targetWeek) {
      throw new Error("Source week or target week not found");
    }

    const existingEvent = await tx.adaptationEvent.findUnique({
      where: {
        planId_targetWeekNumber: {
          planId: command.planId,
          targetWeekNumber: targetWeek.weekNumber,
        },
      },
      select: { id: true },
    });

    if (existingEvent) {
      throw new Error("Adaptation already applied for target week");
    }

    const plannedSessions = sourceWeek.workoutDays.length;
    const logs = sourceWeek.workoutDays
      .map((day) => day.workoutLog)
      .filter((log): log is NonNullable<typeof log> => Boolean(log));

    const completedSessions = logs.filter((log) => log.status === WorkoutLogStatus.COMPLETED).length;

    const completedRpes = logs
      .map((log) => (log.sessionRpe ? Number(log.sessionRpe) : null))
      .filter((value): value is number => value !== null);

    const avgSessionRpe =
      completedRpes.length > 0
        ? Number((completedRpes.reduce((sum, value) => sum + value, 0) / completedRpes.length).toFixed(2))
        : null;

    const checkIns = await tx.recoveryCheckIn.findMany({
      where: {
        userId: command.userId,
        date: {
          gte: sourceWeek.startDate,
          lte: sourceWeek.endDate,
        },
      },
      orderBy: {
        date: "asc",
      },
    });

    const avgReadiness =
      checkIns.length > 0
        ? Math.round(
            checkIns.reduce((sum, item) => sum + item.readinessScore, 0) / checkIns.length,
          )
        : null;

    const painCheckInCount = checkIns.filter((item) => item.painFlag).length;

    if (logs.length === 0 && checkIns.length === 0) {
      throw new Error(
        "Insufficient adaptation data: complete workouts or submit recovery check-ins for source week first",
      );
    }

    const adaptationInput = {
      plannedSessions,
      completedSessions,
      avgSessionRpe,
      avgReadiness,
      painCheckInCount,
    };

    const exerciseLookup = Object.fromEntries(
      targetWeek.workoutDays
        .flatMap((day) => day.exercises)
        .map((item) => [
          item.exerciseId,
          {
            isCompound: item.exercise.isCompound,
          },
        ]),
    );

    const targetWeekModel = {
      weekNumber: targetWeek.weekNumber,
      startDate: targetWeek.startDate.toISOString().slice(0, 10),
      endDate: targetWeek.endDate.toISOString().slice(0, 10),
      isDeload: targetWeek.isDeload,
      focus: targetWeek.focus ?? undefined,
      days: targetWeek.workoutDays.map((day) => ({
        dayNumber: day.dayNumber,
        scheduledDate: day.scheduledDate.toISOString().slice(0, 10),
        title: day.title,
        estimatedDurationMin: day.estimatedDurationMin,
        exercises: day.exercises.map((exercise) => ({
          orderIndex: exercise.orderIndex,
          exerciseId: exercise.exerciseId,
          setsPlanned: exercise.setsPlanned,
          repsMin: exercise.repsMin,
          repsMax: exercise.repsMax,
          targetRpeMin: Number(exercise.targetRpeMin),
          targetRpeMax: Number(exercise.targetRpeMax),
          restSeconds: exercise.restSeconds,
          substitutionGroup: exercise.substitutionGroup ?? undefined,
          isOptional: exercise.isOptional,
          notes: exercise.notes ?? undefined,
        })),
      })),
    };

    const adaptationResult = applyWeekAdaptation(
      targetWeekModel,
      adaptationInput,
      exerciseLookup,
    );

    for (const day of adaptationResult.adaptedWeek.days) {
      const dbDay = targetWeek.workoutDays.find((item) => item.dayNumber === day.dayNumber);
      if (!dbDay) {
        throw new Error(`Missing workout day ${day.dayNumber} in target week`);
      }

      await tx.workoutDay.update({
        where: { id: dbDay.id },
        data: {
          adaptationNote: adaptationResult.decision.reasoning,
          estimatedDurationMin: day.estimatedDurationMin,
        },
      });

      for (const exercise of day.exercises) {
        await tx.workoutExercise.update({
          where: {
            workoutDayId_orderIndex: {
              workoutDayId: dbDay.id,
              orderIndex: exercise.orderIndex,
            },
          },
          data: {
            setsPlanned: exercise.setsPlanned,
            targetRpeMin: new Prisma.Decimal(exercise.targetRpeMin),
            targetRpeMax: new Prisma.Decimal(exercise.targetRpeMax),
            notes: exercise.notes,
          },
        });
      }
    }

    await tx.adaptationEvent.create({
      data: {
        planId: command.planId,
        targetWeekNumber: targetWeek.weekNumber,
        triggerType: "WEEKLY_REVIEW",
        windowStart: sourceWeek.startDate,
        windowEnd: sourceWeek.endDate,
        adherenceScore: new Prisma.Decimal(adaptationResult.decision.adherenceScore),
        avgSessionRpe:
          adaptationInput.avgSessionRpe === null
            ? null
            : new Prisma.Decimal(adaptationInput.avgSessionRpe),
        avgReadiness: adaptationInput.avgReadiness,
        painCheckInCount: adaptationInput.painCheckInCount,
        action: adaptationResult.decision.action,
        changes: adaptationResult.changesSummary as unknown as Prisma.InputJsonValue,
        reasoning: adaptationResult.decision.reasoning,
      },
    });

    return {
      targetWeekNumber: targetWeek.weekNumber,
      action: adaptationResult.decision.action,
      metrics: {
        ...adaptationInput,
        adherenceScore: adaptationResult.decision.adherenceScore,
      },
      changesSummary: adaptationResult.changesSummary,
    };
  });
}
