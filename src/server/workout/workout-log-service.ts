import { Prisma, WorkoutDayStatus, WorkoutLogStatus } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { withBestEffortTransaction } from "../../lib/tx";

export async function startWorkoutForDay(userId: string, workoutDayId: string): Promise<string> {
  const day = await prisma.workoutDay.findUnique({
    where: { id: workoutDayId },
    include: {
      week: {
        include: {
          plan: {
            select: {
              userId: true,
            },
          },
        },
      },
      workoutLog: true,
    },
  });

  if (!day || day.week.plan.userId !== userId) {
    throw new Error("Workout day not found for current user");
  }

  if (day.status === WorkoutDayStatus.SKIPPED) {
    throw new Error("Cannot start a skipped workout day");
  }

  if (day.workoutLog) {
    return day.workoutLog.id;
  }

  const log = await prisma.workoutLog.create({
    data: {
      userId,
      workoutDayId,
      status: WorkoutLogStatus.IN_PROGRESS,
      prescriptionSnapshot: serializeWorkoutPrescription(day),
    },
  });

  return log.id;
}

export async function upsertSetLogs(
  userId: string,
  workoutLogId: string,
  sets: Array<{
    workoutExerciseId: string;
    setIndex: number;
    exerciseId?: string;
    repsActual?: number;
    weightKg?: number;
    rpe?: number;
    completed: boolean;
    isWarmup?: boolean;
    note?: string;
  }>,
): Promise<number> {
  const log = await prisma.workoutLog.findUnique({
    where: { id: workoutLogId },
    select: {
      id: true,
      userId: true,
      status: true,
      workoutDay: {
        select: {
          id: true,
        },
      },
    },
  });

  if (!log || log.userId !== userId) {
    throw new Error("Workout log not found for current user");
  }

  if (log.status !== WorkoutLogStatus.IN_PROGRESS) {
    throw new Error("Workout log is not editable");
  }

  await prisma.$transaction(
    sets.map((item) =>
      prisma.setLog.upsert({
        where: {
          workoutLogId_workoutExerciseId_setIndex: {
            workoutLogId,
            workoutExerciseId: item.workoutExerciseId,
            setIndex: item.setIndex,
          },
        },
        update: {
          exerciseId: item.exerciseId,
          repsActual: item.repsActual,
          weightKg: item.weightKg == null ? null : new Prisma.Decimal(item.weightKg),
          rpe: item.rpe == null ? null : new Prisma.Decimal(item.rpe),
          completed: item.completed,
          isWarmup: item.isWarmup ?? false,
          note: item.note,
        },
        create: {
          workoutLogId,
          workoutExerciseId: item.workoutExerciseId,
          exerciseId: item.exerciseId,
          setIndex: item.setIndex,
          repsActual: item.repsActual,
          weightKg: item.weightKg == null ? null : new Prisma.Decimal(item.weightKg),
          rpe: item.rpe == null ? null : new Prisma.Decimal(item.rpe),
          completed: item.completed,
          isWarmup: item.isWarmup ?? false,
          note: item.note,
        },
      }),
    ),
  );

  return sets.length;
}

export async function finishWorkoutLog(
  userId: string,
  workoutLogId: string,
  payload: {
    status: Extract<WorkoutLogStatus, "COMPLETED" | "PARTIAL" | "SKIPPED">;
    endedAt?: Date;
    durationMin?: number;
    sessionRpe?: number;
    completionRatio?: number;
    notes?: string;
  },
): Promise<void> {
  const log = await prisma.workoutLog.findUnique({
    where: { id: workoutLogId },
    include: {
      workoutDay: {
        select: { id: true },
      },
    },
  });

  if (!log || log.userId !== userId) {
    throw new Error("Workout log not found for current user");
  }

  await withBestEffortTransaction(async (tx) => {
    await tx.workoutLog.update({
      where: { id: workoutLogId },
      data: {
        status: payload.status,
        endedAt: payload.endedAt ?? new Date(),
        durationMin: payload.durationMin,
        sessionRpe: payload.sessionRpe == null ? null : new Prisma.Decimal(payload.sessionRpe),
        completionRatio:
          payload.completionRatio == null ? null : new Prisma.Decimal(payload.completionRatio),
        notes: payload.notes,
      },
    });

    await tx.workoutDay.update({
      where: { id: log.workoutDayId },
      data: {
        status:
          payload.status === WorkoutLogStatus.COMPLETED
            ? WorkoutDayStatus.COMPLETED
            : payload.status === WorkoutLogStatus.SKIPPED
              ? WorkoutDayStatus.SKIPPED
              : WorkoutDayStatus.PLANNED,
      },
    });
  });
}

export async function skipWorkoutDay(userId: string, workoutDayId: string, reason: string): Promise<void> {
  const day = await prisma.workoutDay.findUnique({
    where: { id: workoutDayId },
    include: {
      week: {
        include: {
          plan: {
            select: {
              userId: true,
            },
          },
        },
      },
      workoutLog: true,
    },
  });

  if (!day || day.week.plan.userId !== userId) {
    throw new Error("Workout day not found for current user");
  }

  if (day.workoutLog?.status === WorkoutLogStatus.COMPLETED) {
    throw new Error("Cannot skip a completed workout day");
  }

  await withBestEffortTransaction(async (tx) => {
    await tx.workoutDay.update({
      where: { id: workoutDayId },
      data: {
        status: WorkoutDayStatus.SKIPPED,
        adaptationNote: reason,
      },
    });

    if (day.workoutLog) {
      await tx.workoutLog.update({
        where: { id: day.workoutLog.id },
        data: {
          status: WorkoutLogStatus.SKIPPED,
          endedAt: new Date(),
          notes: reason,
        },
      });
    }
  });
}

function serializeWorkoutPrescription(day: {
  id: string;
  dayNumber: number;
  title: string;
  scheduledDate: Date;
  estimatedDurationMin: number;
}): Prisma.InputJsonValue {
  return {
    workoutDayId: day.id,
    dayNumber: day.dayNumber,
    title: day.title,
    scheduledDate: day.scheduledDate.toISOString().slice(0, 10),
    estimatedDurationMin: day.estimatedDurationMin,
  } as Prisma.InputJsonValue;
}
