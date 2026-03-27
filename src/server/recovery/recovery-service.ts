import { prisma } from "../../lib/prisma";
import {
  computeReadinessScore,
  validateRecoveryCheckIn,
  type RecoveryCheckInInput,
} from "./readiness";

export type CreateRecoveryCheckInCommand = RecoveryCheckInInput & {
  userId: string;
  date: string;
  notes?: string;
};

export async function createRecoveryCheckIn(command: CreateRecoveryCheckInCommand): Promise<{
  checkInId: string;
  readinessScore: number;
}> {
  const validationErrors = validateRecoveryCheckIn(command);
  if (validationErrors.length > 0) {
    throw new Error(`Invalid recovery input: ${validationErrors.join(", ")}`);
  }

  const readinessScore = computeReadinessScore(command);
  const checkInDate = new Date(`${command.date}T00:00:00.000Z`);

  const existing = await prisma.recoveryCheckIn.findUnique({
    where: {
      userId_date: {
        userId: command.userId,
        date: checkInDate,
      },
    },
    select: {
      id: true,
    },
  });

  if (existing) {
    throw new Error("Recovery check-in already exists for this date");
  }

  const checkIn = await prisma.recoveryCheckIn.create({
    data: {
      userId: command.userId,
      date: checkInDate,
      sleepQuality: command.sleepQuality,
      soreness: command.soreness,
      stress: command.stress,
      energy: command.energy,
      motivation: command.motivation,
      painFlag: command.painFlag,
      notes: command.notes,
      readinessScore,
    },
  });

  return {
    checkInId: checkIn.id,
    readinessScore,
  };
}
