import { describe, expect, it } from "vitest";
import {
  calculateAdherenceScore,
  decideWeeklyAdaptation,
  getExerciseAdjustmentRule,
  type WeeklyMetrics,
} from "./weekly-adaptation";

describe("weekly-adaptation", () => {
  it("calculates adherence score with three-decimal precision", () => {
    expect(
      calculateAdherenceScore({
        plannedSessions: 3,
        completedSessions: 2,
        avgSessionRpe: null,
        avgReadiness: null,
        painCheckInCount: 0,
      }),
    ).toBe(0.667);
  });

  it("returns 0 adherence when planned sessions is zero", () => {
    expect(
      calculateAdherenceScore({
        plannedSessions: 0,
        completedSessions: 0,
        avgSessionRpe: null,
        avgReadiness: null,
        painCheckInCount: 0,
      }),
    ).toBe(0);
  });

  it("selects DELOAD when pain frequency crosses threshold", () => {
    const metrics: WeeklyMetrics = {
      plannedSessions: 4,
      completedSessions: 3,
      avgSessionRpe: 7.5,
      avgReadiness: 70,
      painCheckInCount: 2,
    };

    const decision = decideWeeklyAdaptation(metrics);
    expect(decision.action).toBe("DELOAD");
    expect(decision.reasoning.toLowerCase()).toContain("pain");
  });

  it("selects DELOAD when readiness is very low", () => {
    const metrics: WeeklyMetrics = {
      plannedSessions: 4,
      completedSessions: 4,
      avgSessionRpe: 6.5,
      avgReadiness: 35,
      painCheckInCount: 0,
    };

    expect(decideWeeklyAdaptation(metrics).action).toBe("DELOAD");
  });

  it("selects REDUCE_VOLUME when adherence is below 60%", () => {
    const metrics: WeeklyMetrics = {
      plannedSessions: 5,
      completedSessions: 2,
      avgSessionRpe: 6.5,
      avgReadiness: 75,
      painCheckInCount: 0,
    };

    expect(decideWeeklyAdaptation(metrics).action).toBe("REDUCE_VOLUME");
  });

  it("selects PROGRESS when adherence/readiness/effort are all favorable", () => {
    const metrics: WeeklyMetrics = {
      plannedSessions: 5,
      completedSessions: 5,
      avgSessionRpe: 7.5,
      avgReadiness: 72,
      painCheckInCount: 0,
    };

    expect(decideWeeklyAdaptation(metrics).action).toBe("PROGRESS");
  });

  it("selects MAINTAIN for mixed signals", () => {
    const metrics: WeeklyMetrics = {
      plannedSessions: 4,
      completedSessions: 3,
      avgSessionRpe: 8.5,
      avgReadiness: 62,
      painCheckInCount: 0,
    };

    expect(decideWeeklyAdaptation(metrics).action).toBe("MAINTAIN");
  });

  it("returns stable adjustment rules for each action", () => {
    expect(getExerciseAdjustmentRule("DELOAD")).toEqual({
      setsMultiplier: 0.7,
      rpeDelta: -1,
      rpeMaxCap: 7,
    });

    expect(getExerciseAdjustmentRule("REDUCE_VOLUME")).toEqual({
      setsMultiplier: 0.85,
      rpeDelta: 0,
      rpeMaxCap: 8,
      accessoryOnly: true,
    });

    expect(getExerciseAdjustmentRule("PROGRESS")).toEqual({
      setsMultiplier: 1.1,
      rpeDelta: 0.5,
      rpeMaxCap: 8.5,
    });

    expect(getExerciseAdjustmentRule("MAINTAIN")).toEqual({
      setsMultiplier: 1,
      rpeDelta: 0,
      rpeMaxCap: 8.5,
    });
  });
});
