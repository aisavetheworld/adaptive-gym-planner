import { describe, expect, it } from "vitest";
import { prisma } from "../../lib/prisma";
import {
  createRecoveryCheckInHandler,
  getProfileHandler,
  getTodayWorkoutHandler,
  patchWorkoutLogHandler,
  putProfileHandler,
  startWorkoutHandler,
  upsertSetLogsHandler,
  adaptNextWeekHandler,
} from "./handlers";

function dateOnlyUtc(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

function parseDate(dateText: string): Date {
  return new Date(`${dateText}T00:00:00.000Z`);
}

function addDays(dateText: string, days: number): string {
  const base = parseDate(dateText);
  base.setUTCDate(base.getUTCDate() + days);
  return dateOnlyUtc(base);
}

function isoWeekdayUtc(date: Date = new Date()): number {
  const day = date.getUTCDay();
  return day === 0 ? 7 : day;
}

async function createTestUser(tag: string): Promise<{ id: string; email: string }> {
  const nonce = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  return prisma.user.create({
    data: {
      email: `${tag}-${nonce}@example.com`,
      name: `Integration ${tag}`,
      timezone: "UTC",
    },
    select: {
      id: true,
      email: true,
    },
  });
}

async function cleanupUser(userId: string): Promise<void> {
  await prisma.user.delete({ where: { id: userId } }).catch(() => undefined);
}

async function createTestExercise(tag: string): Promise<{ id: string; slug: string }> {
  const nonce = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const slug = `${tag}-${nonce}`;

  const exercise = await prisma.exercise.create({
    data: {
      slug,
      name: `Integration Exercise ${tag}`,
      movementPattern: "HORIZONTAL_PUSH",
      primaryMuscle: "CHEST",
      secondaryMuscles: ["TRICEPS"],
      equipmentType: "DUMBBELL",
      difficulty: "BEGINNER",
      isCompound: true,
      isActive: true,
      metadata: { source: "integration-test" },
    },
    select: {
      id: true,
      slug: true,
    },
  });

  return exercise;
}

async function cleanupExercise(exerciseId: string): Promise<void> {
  await prisma.exercise.delete({ where: { id: exerciseId } }).catch(() => undefined);
}

describe("api handlers integration", () => {
  it("returns PROFILE_NOT_FOUND when profile does not exist", async () => {
    const user = await createTestUser("profile-missing");

    try {
      const result = await getProfileHandler(user.id);
      expect(result.error?.code).toBe("PROFILE_NOT_FOUND");
      expect(result.data).toBeUndefined();
    } finally {
      await cleanupUser(user.id);
    }
  });

  it("creates and reads profile via handlers", async () => {
    const user = await createTestUser("profile-upsert");

    try {
      const put = await putProfileHandler(user.id, {
        goalType: "MUSCLE_GAIN",
        experienceLevel: "BEGINNER",
        heightCm: 178,
        weightKg: 74,
        daysPerWeek: 3,
        sessionDurationMin: 55,
        availableWeekdays: [1, 3, 5],
        equipment: ["BODYWEIGHT", "DUMBBELL", "BENCH"],
        injuryNotes: null,
        constraints: { source: "integration-test" },
      });

      expect(put.data?.profileUpdated).toBe(true);

      const get = await getProfileHandler(user.id);
      expect(get.error).toBeUndefined();
      expect(get.data?.profile.daysPerWeek).toBe(3);
      expect(get.data?.profile.equipment).toEqual(["BODYWEIGHT", "DUMBBELL", "BENCH"]);
      expect(get.data?.profile.goalType).toBe("MUSCLE_GAIN");
    } finally {
      await cleanupUser(user.id);
    }
  });

  it("returns NOT_FOUND for today workout when active plan is missing", async () => {
    const user = await createTestUser("today-no-plan");

    try {
      const result = await getTodayWorkoutHandler(user.id);
      expect(result.error?.code).toBe("NOT_FOUND");
      expect(result.error?.message).toContain("Active plan");
    } finally {
      await cleanupUser(user.id);
    }
  });

  it("returns NOT_FOUND when active plan exists but no workout is scheduled today", async () => {
    const user = await createTestUser("today-rest-day");
    const today = dateOnlyUtc();
    const tomorrow = addDays(today, 1);

    try {
      const plan = await prisma.trainingPlan.create({
        data: {
          userId: user.id,
          name: "Integration Rest Day Plan",
          status: "ACTIVE",
          goalType: "MUSCLE_GAIN",
          experienceLevel: "BEGINNER",
          startDate: parseDate(today),
          endDate: parseDate(addDays(today, 13)),
          weeksCount: 4,
          generatorMode: "DETERMINISTIC",
          activatedAt: new Date(),
        },
      });

      await prisma.user.update({
        where: { id: user.id },
        data: { activePlanId: plan.id },
      });

      const week = await prisma.trainingWeek.create({
        data: {
          planId: plan.id,
          weekNumber: 1,
          startDate: parseDate(today),
          endDate: parseDate(addDays(today, 6)),
          isDeload: false,
        },
      });

      await prisma.workoutDay.create({
        data: {
          weekId: week.id,
          dayNumber: isoWeekdayUtc(parseDate(tomorrow)),
          scheduledDate: parseDate(tomorrow),
          title: "Tomorrow Session",
          estimatedDurationMin: 50,
          status: "PLANNED",
        },
      });

      const result = await getTodayWorkoutHandler(user.id);
      expect(result.error?.code).toBe("NOT_FOUND");
      expect(result.error?.message).toContain("No workout scheduled today");
    } finally {
      await cleanupUser(user.id);
    }
  });

  it("supports today workout execution flow via handlers", async () => {
    const user = await createTestUser("today-happy");
    const exercise = await createTestExercise("today-happy");
    const today = dateOnlyUtc();

    try {
      const plan = await prisma.trainingPlan.create({
        data: {
          userId: user.id,
          name: "Integration Happy Plan",
          status: "ACTIVE",
          goalType: "MUSCLE_GAIN",
          experienceLevel: "BEGINNER",
          startDate: parseDate(today),
          endDate: parseDate(addDays(today, 13)),
          weeksCount: 4,
          generatorMode: "DETERMINISTIC",
          activatedAt: new Date(),
        },
      });

      await prisma.user.update({ where: { id: user.id }, data: { activePlanId: plan.id } });

      const week = await prisma.trainingWeek.create({
        data: {
          planId: plan.id,
          weekNumber: 1,
          startDate: parseDate(today),
          endDate: parseDate(addDays(today, 6)),
          isDeload: false,
        },
      });

      const day = await prisma.workoutDay.create({
        data: {
          weekId: week.id,
          dayNumber: isoWeekdayUtc(),
          scheduledDate: parseDate(today),
          title: "Today Integration Session",
          estimatedDurationMin: 48,
          status: "PLANNED",
        },
      });

      await prisma.workoutExercise.create({
        data: {
          workoutDayId: day.id,
          exerciseId: exercise.id,
          orderIndex: 1,
          setsPlanned: 3,
          repsMin: 8,
          repsMax: 10,
          targetRpeMin: 7,
          targetRpeMax: 8,
          restSeconds: 90,
        },
      });

      const todayResult = await getTodayWorkoutHandler(user.id);
      expect(todayResult.error).toBeUndefined();
      expect(todayResult.data?.workoutDayId).toBe(day.id);
      expect(todayResult.data?.exercises.length).toBe(1);

      const started = await startWorkoutHandler(user.id, day.id);
      expect(started.data?.status).toBe("IN_PROGRESS");
      const workoutLogId = started.data?.workoutLogId;
      expect(workoutLogId).toBeTruthy();

      const workoutExerciseId = todayResult.data?.exercises[0]?.workoutExerciseId;
      expect(workoutExerciseId).toBeTruthy();

      const setSave = await upsertSetLogsHandler(user.id, workoutLogId!, {
        sets: [
          {
            workoutExerciseId: workoutExerciseId!,
            exerciseId: exercise.id,
            setIndex: 1,
            repsActual: 9,
            weightKg: 22.5,
            rpe: 7.5,
            completed: true,
            isWarmup: false,
            note: "integration",
          },
        ],
      });

      expect(setSave.data?.saved).toBe(1);

      const patched = await patchWorkoutLogHandler(user.id, workoutLogId!, {
        status: "COMPLETED",
        durationMin: 45,
        sessionRpe: 7.5,
        completionRatio: 1,
      });

      expect(patched.data?.status).toBe("COMPLETED");

      const updatedDay = await prisma.workoutDay.findUnique({
        where: { id: day.id },
        select: { status: true },
      });
      expect(updatedDay?.status).toBe("COMPLETED");
    } finally {
      await cleanupUser(user.id);
      await cleanupExercise(exercise.id);
    }
  });

  it("returns INVALID_STATUS_TRANSITION for non-terminal workout patch status", async () => {
    const result = await patchWorkoutLogHandler("user-any", "log-any", {
      status: "IN_PROGRESS",
    });

    expect(result.error?.code).toBe("INVALID_STATUS_TRANSITION");
    expect(result.error?.message).toContain("status must be COMPLETED");
  });

  it("returns CONFLICT for duplicate recovery check-in on same date", async () => {
    const user = await createTestUser("recovery-duplicate");
    const today = dateOnlyUtc();

    try {
      const first = await createRecoveryCheckInHandler(user.id, {
        date: today,
        sleepQuality: 4,
        soreness: 2,
        stress: 2,
        energy: 4,
        motivation: 4,
        painFlag: false,
        notes: "integration first",
      });

      expect(first.data?.checkInId).toBeTruthy();

      const second = await createRecoveryCheckInHandler(user.id, {
        date: today,
        sleepQuality: 4,
        soreness: 2,
        stress: 2,
        energy: 4,
        motivation: 4,
        painFlag: false,
        notes: "integration duplicate",
      });

      expect(second.error?.code).toBe("CONFLICT");
      expect(second.error?.message.toLowerCase()).toContain("already");
    } finally {
      await cleanupUser(user.id);
    }
  });

  it("returns INSUFFICIENT_DATA when adaptation has no logs and no check-ins", async () => {
    const user = await createTestUser("adapt-insufficient");
    const today = dateOnlyUtc();

    try {
      const plan = await prisma.trainingPlan.create({
        data: {
          userId: user.id,
          name: "Adapt Insufficient Plan",
          status: "ACTIVE",
          goalType: "MUSCLE_GAIN",
          experienceLevel: "BEGINNER",
          startDate: parseDate(today),
          endDate: parseDate(addDays(today, 20)),
          weeksCount: 4,
          generatorMode: "DETERMINISTIC",
          activatedAt: new Date(),
        },
      });

      await prisma.trainingWeek.create({
        data: {
          planId: plan.id,
          weekNumber: 1,
          startDate: parseDate(today),
          endDate: parseDate(addDays(today, 6)),
          isDeload: false,
        },
      });

      await prisma.trainingWeek.create({
        data: {
          planId: plan.id,
          weekNumber: 2,
          startDate: parseDate(addDays(today, 7)),
          endDate: parseDate(addDays(today, 13)),
          isDeload: false,
        },
      });

      const result = await adaptNextWeekHandler(user.id, plan.id, {
        sourceWeekNumber: 1,
      });

      expect(result.error?.code).toBe("INSUFFICIENT_DATA");
      expect(result.error?.message.toLowerCase()).toContain("insufficient");
    } finally {
      await cleanupUser(user.id);
    }
  });
});
