import {
  decideWeeklyAdaptation,
  getExerciseAdjustmentRule,
  type AdaptationDecision,
  type WeeklyMetrics,
} from "../../adaptation/weekly-adaptation";
import type { PlannedWeek } from "../../planning/contracts";

export type ExerciseMetaLookup = Record<
  string,
  {
    isCompound: boolean;
  }
>;

export type AdaptedWeekResult = {
  adaptedWeek: PlannedWeek;
  decision: AdaptationDecision;
  changesSummary: string[];
};

export function applyWeekAdaptation(
  targetWeek: PlannedWeek,
  weeklyMetrics: WeeklyMetrics,
  exerciseMetaLookup: ExerciseMetaLookup,
): AdaptedWeekResult {
  const decision = decideWeeklyAdaptation(weeklyMetrics);
  const rule = getExerciseAdjustmentRule(decision.action);

  const changesSummary: string[] = [];

  const adaptedWeek: PlannedWeek = {
    ...targetWeek,
    focus: `${targetWeek.focus ?? "Plan progression"} (${decision.action.toLowerCase()})`,
    days: targetWeek.days.map((day) => ({
      ...day,
      exercises: day.exercises.map((exercise) => {
        const isCompound = exerciseMetaLookup[exercise.exerciseId]?.isCompound ?? true;
        const shouldAdjust = !rule.accessoryOnly || !isCompound;

        if (!shouldAdjust) {
          return exercise;
        }

        const adjustedSets = clamp(
          Math.round(exercise.setsPlanned * rule.setsMultiplier),
          2,
          5,
        );

        const adjustedRpeMin = clamp(roundToHalf(exercise.targetRpeMin + rule.rpeDelta), 5, 9);
        const adjustedRpeMax = clamp(
          roundToHalf(Math.min(exercise.targetRpeMax + rule.rpeDelta, rule.rpeMaxCap)),
          5,
          9,
        );

        if (
          adjustedSets !== exercise.setsPlanned ||
          adjustedRpeMin !== exercise.targetRpeMin ||
          adjustedRpeMax !== exercise.targetRpeMax
        ) {
          changesSummary.push(
            `day ${day.dayNumber} exercise ${exercise.exerciseId}: sets ${exercise.setsPlanned}->${adjustedSets}, RPE ${exercise.targetRpeMin}-${exercise.targetRpeMax}->${adjustedRpeMin}-${adjustedRpeMax}`,
          );
        }

        return {
          ...exercise,
          setsPlanned: adjustedSets,
          targetRpeMin: adjustedRpeMin,
          targetRpeMax: adjustedRpeMax,
        };
      }),
    })),
  };

  return {
    adaptedWeek,
    decision,
    changesSummary,
  };
}

function roundToHalf(value: number): number {
  return Math.round(value * 2) / 2;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
