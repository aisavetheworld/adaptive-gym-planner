export const ADAPTATION_ACTIONS = [
  "PROGRESS",
  "MAINTAIN",
  "REDUCE_VOLUME",
  "DELOAD",
] as const;

export type AdaptationAction = (typeof ADAPTATION_ACTIONS)[number];

export type WeeklyMetrics = {
  plannedSessions: number;
  completedSessions: number;
  avgSessionRpe: number | null;
  avgReadiness: number | null;
  painCheckInCount: number;
};

export type AdaptationDecision = {
  action: AdaptationAction;
  adherenceScore: number;
  reasoning: string;
};

export type ExerciseAdjustmentRule = {
  setsMultiplier: number;
  rpeDelta: number;
  rpeMaxCap: number;
  accessoryOnly?: boolean;
};

export function calculateAdherenceScore(metrics: WeeklyMetrics): number {
  if (metrics.plannedSessions <= 0) {
    return 0;
  }

  return Number((metrics.completedSessions / metrics.plannedSessions).toFixed(3));
}

export function decideWeeklyAdaptation(metrics: WeeklyMetrics): AdaptationDecision {
  const adherenceScore = calculateAdherenceScore(metrics);

  if (metrics.painCheckInCount >= 2 || (metrics.avgReadiness ?? 100) < 40) {
    return {
      action: "DELOAD",
      adherenceScore,
      reasoning: "Pain frequency or very low readiness crossed deload threshold.",
    };
  }

  if (adherenceScore < 0.6) {
    return {
      action: "REDUCE_VOLUME",
      adherenceScore,
      reasoning: "Adherence below 60%; simplify next week to improve consistency.",
    };
  }

  if (
    adherenceScore >= 0.8 &&
    (metrics.avgReadiness ?? 0) >= 65 &&
    (metrics.avgSessionRpe ?? 10) <= 8
  ) {
    return {
      action: "PROGRESS",
      adherenceScore,
      reasoning: "High adherence with manageable effort and readiness; progress volume/intensity.",
    };
  }

  return {
    action: "MAINTAIN",
    adherenceScore,
    reasoning: "Signals are mixed; keep progression steady for one more week.",
  };
}

export function getExerciseAdjustmentRule(action: AdaptationAction): ExerciseAdjustmentRule {
  switch (action) {
    case "DELOAD":
      return {
        setsMultiplier: 0.7,
        rpeDelta: -1,
        rpeMaxCap: 7.0,
      };
    case "REDUCE_VOLUME":
      return {
        setsMultiplier: 0.85,
        rpeDelta: 0,
        rpeMaxCap: 8.0,
        accessoryOnly: true,
      };
    case "PROGRESS":
      return {
        setsMultiplier: 1.1,
        rpeDelta: 0.5,
        rpeMaxCap: 8.5,
      };
    case "MAINTAIN":
    default:
      return {
        setsMultiplier: 1,
        rpeDelta: 0,
        rpeMaxCap: 8.5,
      };
  }
}
