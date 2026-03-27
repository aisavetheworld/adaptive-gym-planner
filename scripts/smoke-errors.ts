import "dotenv/config";
import { prisma } from "../src/lib/prisma";
import {
  activatePlanHandler,
  adaptNextWeekHandler,
  createRecoveryCheckInHandler,
  generatePlanHandler,
  getTodayWorkoutHandler,
  putProfileHandler,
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

async function main() {
  const now = new Date();
  const today = dateOnlyUtc(now);
  const startDate = dateOnlyUtc(mondayOfWeekUtc(now));

  const user = await prisma.user.create({
    data: {
      email: `smoke-errors-${Date.now()}@example.com`,
      name: "Smoke Error User",
      timezone: "UTC",
    },
    select: {
      id: true,
      email: true,
    },
  });

  const userId = user.id;

  const noPlan = await getTodayWorkoutHandler(userId);
  if (noPlan.error?.code !== "NOT_FOUND") {
    throw new Error(`Expected NOT_FOUND for no active plan, got: ${JSON.stringify(noPlan)}`);
  }

  const profile = await putProfileHandler(userId, {
    goalType: "MUSCLE_GAIN",
    experienceLevel: "BEGINNER",
    heightCm: 175,
    weightKg: 72,
    daysPerWeek: 2,
    sessionDurationMin: 50,
    availableWeekdays: [1, 3],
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
    constraints: { smokeErrors: true },
  });

  if (!profile.data?.profileUpdated) {
    throw new Error(`Profile upsert failed: ${JSON.stringify(profile)}`);
  }

  const generated = await generatePlanHandler(userId, {
    startDate,
    weeksCount: 4,
    name: "Smoke Error Plan",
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

  const insufficient = await adaptNextWeekHandler(userId, planId, { sourceWeekNumber: 1 });
  if (insufficient.error?.code !== "INSUFFICIENT_DATA") {
    throw new Error(
      `Expected INSUFFICIENT_DATA before logs/check-ins, got: ${JSON.stringify(insufficient)}`,
    );
  }

  const checkinA = await createRecoveryCheckInHandler(userId, {
    date: today,
    sleepQuality: 4,
    soreness: 2,
    stress: 2,
    energy: 4,
    motivation: 4,
    painFlag: false,
    notes: "smoke error first check-in",
  });

  if (!checkinA.data?.checkInId) {
    throw new Error(`First check-in failed: ${JSON.stringify(checkinA)}`);
  }

  const checkinDuplicate = await createRecoveryCheckInHandler(userId, {
    date: today,
    sleepQuality: 4,
    soreness: 2,
    stress: 2,
    energy: 4,
    motivation: 4,
    painFlag: false,
    notes: "smoke error duplicate check-in",
  });

  if (checkinDuplicate.error?.code !== "CONFLICT") {
    throw new Error(`Expected CONFLICT for duplicate check-in, got: ${JSON.stringify(checkinDuplicate)}`);
  }

  console.log("SMOKE_ERRORS_OK");
  console.log(
    JSON.stringify(
      {
        userId,
        email: user.email,
        planId,
        checks: {
          noActivePlan: noPlan.error.code,
          insufficientAdaptationData: insufficient.error.code,
          duplicateRecoveryCheckIn: checkinDuplicate.error.code,
        },
      },
      null,
      2,
    ),
  );
}

main()
  .catch((error) => {
    console.error("SMOKE_ERRORS_FAIL");
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
