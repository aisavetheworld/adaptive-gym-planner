import { prisma } from "../../lib/prisma";

export type TodayWorkout = {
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
};

export type TodayWorkoutQueryResult =
  | { kind: "active_plan_missing" }
  | { kind: "no_workout_today" }
  | { kind: "ok"; workout: TodayWorkout };

export async function getTodayWorkoutForUser(userId: string): Promise<TodayWorkoutQueryResult> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      activePlanId: true,
      timezone: true,
    },
  });

  if (!user?.activePlanId) {
    return { kind: "active_plan_missing" };
  }

  const todayDate = toDateInTimeZone(user.timezone);

  const day = await prisma.workoutDay.findFirst({
    where: {
      week: {
        planId: user.activePlanId,
      },
      scheduledDate: todayDate,
    },
    include: {
      exercises: {
        include: {
          exercise: {
            select: {
              id: true,
              name: true,
            },
          },
        },
        orderBy: {
          orderIndex: "asc",
        },
      },
    },
  });

  if (!day) {
    return { kind: "no_workout_today" };
  }

  return {
    kind: "ok",
    workout: {
      workoutDayId: day.id,
      scheduledDate: day.scheduledDate.toISOString().slice(0, 10),
      title: day.title,
      status: day.status,
      exercises: day.exercises.map((exercise) => ({
        workoutExerciseId: exercise.id,
        orderIndex: exercise.orderIndex,
        exerciseId: exercise.exerciseId,
        name: exercise.exercise.name,
        setsPlanned: exercise.setsPlanned,
        repsMin: exercise.repsMin,
        repsMax: exercise.repsMax,
        targetRpeMin: Number(exercise.targetRpeMin),
        targetRpeMax: Number(exercise.targetRpeMax),
        restSeconds: exercise.restSeconds,
      })),
    },
  };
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
