export type RecoveryCheckInInput = {
  sleepQuality: number;
  soreness: number;
  stress: number;
  energy: number;
  motivation: number;
  painFlag: boolean;
};

export function validateRecoveryCheckIn(input: RecoveryCheckInInput): string[] {
  const errors: string[] = [];

  if (!isScaleValue(input.sleepQuality)) {
    errors.push("sleepQuality must be between 1 and 5");
  }

  if (!isScaleValue(input.soreness)) {
    errors.push("soreness must be between 1 and 5");
  }

  if (!isScaleValue(input.stress)) {
    errors.push("stress must be between 1 and 5");
  }

  if (!isScaleValue(input.energy)) {
    errors.push("energy must be between 1 and 5");
  }

  if (!isScaleValue(input.motivation)) {
    errors.push("motivation must be between 1 and 5");
  }

  return errors;
}

export function computeReadinessScore(input: RecoveryCheckInInput): number {
  const validatedErrors = validateRecoveryCheckIn(input);
  if (validatedErrors.length > 0) {
    throw new Error(validatedErrors.join("; "));
  }

  const sleepComponent = input.sleepQuality * 0.25;
  const sorenessComponent = (6 - input.soreness) * 0.25;
  const stressComponent = (6 - input.stress) * 0.2;
  const energyComponent = input.energy * 0.2;
  const motivationComponent = input.motivation * 0.1;

  const weightedFivePointScore =
    sleepComponent + sorenessComponent + stressComponent + energyComponent + motivationComponent;

  const baseScore = Math.round((weightedFivePointScore / 5) * 100);
  const painPenalty = input.painFlag ? 15 : 0;

  return clamp(baseScore - painPenalty, 0, 100);
}

function isScaleValue(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= 5;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
