import { Prisma } from "@prisma/client";
import type { EquipmentType, ExperienceLevel, GoalType } from "../../planning/contracts";
import { prisma } from "../../lib/prisma";

export type UpsertProfileCommand = {
  userId: string;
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

export async function getProfileByUserId(userId: string) {
  return prisma.userProfile.findUnique({
    where: { userId },
  });
}

export async function upsertProfile(command: UpsertProfileCommand) {
  validateProfile(command);

  return prisma.userProfile.upsert({
    where: { userId: command.userId },
    update: {
      goalType: command.goalType,
      experienceLevel: command.experienceLevel,
      heightCm: command.heightCm,
      weightKg: command.weightKg,
      daysPerWeek: command.daysPerWeek,
      sessionDurationMin: command.sessionDurationMin,
      availableWeekdays: command.availableWeekdays,
      equipment: command.equipment,
      injuryNotes: command.injuryNotes,
      constraints: toNullableJsonInput(command.constraints),
      onboardingCompletedAt: new Date(),
    },
    create: {
      userId: command.userId,
      goalType: command.goalType,
      experienceLevel: command.experienceLevel,
      heightCm: command.heightCm,
      weightKg: command.weightKg,
      daysPerWeek: command.daysPerWeek,
      sessionDurationMin: command.sessionDurationMin,
      availableWeekdays: command.availableWeekdays,
      equipment: command.equipment,
      injuryNotes: command.injuryNotes,
      constraints: toNullableJsonInput(command.constraints),
      onboardingCompletedAt: new Date(),
    },
  });
}

function validateProfile(command: UpsertProfileCommand): void {
  if (command.daysPerWeek < 2 || command.daysPerWeek > 6) {
    throw new Error("daysPerWeek must be between 2 and 6");
  }

  if (command.sessionDurationMin < 30 || command.sessionDurationMin > 120) {
    throw new Error("sessionDurationMin must be between 30 and 120");
  }

  if (command.availableWeekdays.length !== command.daysPerWeek) {
    throw new Error("availableWeekdays length must match daysPerWeek");
  }

  const invalidWeekdays = command.availableWeekdays.filter((day) => day < 1 || day > 7);
  if (invalidWeekdays.length > 0) {
    throw new Error("availableWeekdays must only include 1-7");
  }

  if (new Set(command.availableWeekdays).size !== command.availableWeekdays.length) {
    throw new Error("availableWeekdays cannot contain duplicates");
  }

  if (command.equipment.length === 0) {
    throw new Error("equipment cannot be empty");
  }
}

function toNullableJsonInput(
  value: Record<string, unknown> | undefined,
): Prisma.InputJsonValue | undefined {
  if (!value) {
    return undefined;
  }

  return value as Prisma.InputJsonValue;
}
