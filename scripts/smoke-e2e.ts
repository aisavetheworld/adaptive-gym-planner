import "dotenv/config";
import { prisma } from "../src/lib/prisma";
import {
  activatePlanHandler,
  adaptNextWeekHandler,
  createRecoveryCheckInHandler,
  generatePlanHandler,
  getActivePlanHandler,
  getTodayWorkoutHandler,
  patchWorkoutLogHandler,
  putProfileHandler,
  startWorkoutHandler,
  upsertSetLogsHandler,
} from "../src/server/api/handlers";

function dateOnlyUtc(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function isoWeekdayUtc(date: Date): number {
  const day = date.getUTCDay();
  return day === 0 ? 7 : day;
}

function mondayOfWeekUtc(date: Date): Date {
  const weekday = isoWeekdayUtc(date);
  const base = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  base.setUTCDate(base.getUTCDate() - (weekday - 1));
  return base;
}

function pickWeekdaysIncludingToday(todayWeekday: number): [number, number] {
  const second = todayWeekday >= 6 ? 3 : todayWeekday + 1;
  const sorted = [todayWeekday, second].sort((a, b) => a - b);
  return [sorted[0], sorted[1]];
}

async function main() {
  const now = new Date();
  const today = dateOnlyUtc(now);
  const weekday = isoWeekdayUtc(now);
  const startDate = dateOnlyUtc(mondayOfWeekUtc(now));
  const [weekdayA, weekdayB] = pickWeekdaysIncludingToday(weekday);

  const user = await prisma.user.create({
    data: {
      email: `smoke-${Date.now()}@example.com`,
      name: "Smoke User",
      timezone: "UTC",
    },
    select: {
      id: true,
      email: true,
    },
  });

  const userId = user.id;

  const profile = await putProfileHandler(userId, {
    goalType: "MUSCLE_GAIN",
    experienceLevel: "BEGINNER",
    heightCm: 175,
    weightKg: 72,
    daysPerWeek: 2,
    sessionDurationMin: 50,
    availableWeekdays: [weekdayA, weekdayB],
    equipment: [
      "BODYWEIGHT",
      "DUMBBELL",
      "BARBELL",
      "MACHINE",
      "KETTLEBELL",
      "CABLE",
      "RESISTANCE_BAND",
      "BENCH",
      "PULLUP_BAR",
    ],
    injuryNotes: null,
    constraints: { smoke: true },
  });

  if (!profile.data?.profileUpdated) {
    throw new Error(`Profile upsert failed: ${JSON.stringify(profile)}`);
  }

  const generated = await generatePlanHandler(userId, {
    startDate,
    weeksCount: 4,
    name: "Smoke Plan",
    enableLlmEnhancement: false,
  });

  const planId = generated.data?.planId;
  if (!planId) {
    throw new Error(`Plan generation failed: ${JSON.stringify(generated)}`);
  }

  const activated = await activatePlanHandler(userId, planId);
  if (!activated.data?.activePlanId) {
    throw new Error(`Plan activation failed: ${JSON.stringify(activated)}`);
  }

  const active = await getActivePlanHandler(userId);
  if (!active.data?.plan.id) {
    throw new Error(`Get active plan failed: ${JSON.stringify(active)}`);
  }

  const todayWorkoutResult = await getTodayWorkoutHandler(userId);
  const todayWorkout = todayWorkoutResult.data;
  if (!todayWorkout?.workoutDayId) {
    throw new Error(
      `Get today workout failed (today=${today}, weekday=${weekday}, startDate=${startDate}): ${JSON.stringify(
        todayWorkoutResult,
      )}`,
    );
  }

  const started = await startWorkoutHandler(userId, todayWorkout.workoutDayId);
  const workoutLogId = started.data?.workoutLogId;
  if (!workoutLogId) {
    throw new Error(`Start workout failed: ${JSON.stringify(started)}`);
  }

  const setPayload = {
    sets: todayWorkout.exercises.slice(0, 2).map((exercise, index) => ({
      workoutExerciseId: exercise.workoutExerciseId,
      exerciseId: exercise.exerciseId,
      setIndex: 1,
      repsActual: exercise.repsMin + 1,
      weightKg: index === 0 ? 20 : 10,
      rpe: 7,
      completed: true,
      isWarmup: false,
      note: "smoke",
    })),
  };

  const setSaved = await upsertSetLogsHandler(userId, workoutLogId, setPayload);
  if (!setSaved.data || setSaved.data.saved < 1) {
    throw new Error(`Set log upsert failed: ${JSON.stringify(setSaved)}`);
  }

  const completed = await patchWorkoutLogHandler(userId, workoutLogId, {
    status: "COMPLETED",
    durationMin: 45,
    sessionRpe: 7.5,
    completionRatio: 0.9,
    notes: "smoke done",
  });

  if (completed.data?.status !== "COMPLETED") {
    throw new Error(`Complete workout failed: ${JSON.stringify(completed)}`);
  }

  const checkin = await createRecoveryCheckInHandler(userId, {
    date: today,
    sleepQuality: 4,
    soreness: 2,
    stress: 2,
    energy: 4,
    motivation: 4,
    painFlag: false,
    notes: "smoke check-in",
  });

  if (!checkin.data?.checkInId) {
    throw new Error(`Recovery check-in failed: ${JSON.stringify(checkin)}`);
  }

  const adapted = await adaptNextWeekHandler(userId, planId, { sourceWeekNumber: 1 });
  if (!adapted.data?.targetWeekNumber) {
    throw new Error(`Adapt next week failed: ${JSON.stringify(adapted)}`);
  }

  const [plans, weeks, workoutDays, workoutLogs, setLogs, recoveryCheckIns, adaptationEvents] =
    await prisma.$transaction([
      prisma.trainingPlan.count({ where: { userId } }),
      prisma.trainingWeek.count({ where: { planId } }),
      prisma.workoutDay.count({ where: { week: { planId } } }),
      prisma.workoutLog.count({ where: { userId } }),
      prisma.setLog.count({ where: { workoutLog: { userId } } }),
      prisma.recoveryCheckIn.count({ where: { userId } }),
      prisma.adaptationEvent.count({ where: { planId } }),
    ]);

  console.log("SMOKE_OK");
  console.log(
    JSON.stringify(
      {
        userId,
        email: user.email,
        planId,
        today,
        startDate,
        weekday,
        availableWeekdays: [weekdayA, weekdayB],
        activePlanStatus: active.data.plan.status,
        todayWorkoutId: todayWorkout.workoutDayId,
        workoutLogId,
        adaptationAction: adapted.data.action,
        counts: {
          plans,
          weeks,
          workoutDays,
          workoutLogs,
          setLogs,
          recoveryCheckIns,
          adaptationEvents,
        },
      },
      null,
      2,
    ),
  );
}

main()
  .catch((error) => {
    console.error("SMOKE_FAIL");
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
