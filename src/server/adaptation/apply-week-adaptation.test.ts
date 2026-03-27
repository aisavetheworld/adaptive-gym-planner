import { describe, expect, it } from "vitest";
import type { PlannedWeek } from "../../planning/contracts";
import { applyWeekAdaptation } from "./apply-week-adaptation";

function makeWeek(): PlannedWeek {
  return {
    weekNumber: 2,
    startDate: "2026-03-16",
    endDate: "2026-03-22",
    isDeload: false,
    focus: "Hypertrophy progression",
    days: [
      {
        dayNumber: 1,
        scheduledDate: "2026-03-16",
        title: "Upper A",
        estimatedDurationMin: 55,
        exercises: [
          {
            orderIndex: 1,
            exerciseId: "barbell-bench-press",
            setsPlanned: 4,
            repsMin: 6,
            repsMax: 10,
            targetRpeMin: 7,
            targetRpeMax: 8,
            restSeconds: 120,
          },
          {
            orderIndex: 2,
            exerciseId: "triceps-pushdown",
            setsPlanned: 3,
            repsMin: 10,
            repsMax: 15,
            targetRpeMin: 7,
            targetRpeMax: 8,
            restSeconds: 75,
          },
        ],
      },
    ],
  };
}

describe("applyWeekAdaptation", () => {
  it("applies REDUCE_VOLUME to accessory movements only", () => {
    const inputWeek = makeWeek();

    const result = applyWeekAdaptation(
      inputWeek,
      {
        plannedSessions: 5,
        completedSessions: 2,
        avgSessionRpe: 7,
        avgReadiness: 70,
        painCheckInCount: 0,
      },
      {
        "barbell-bench-press": { isCompound: true },
        "triceps-pushdown": { isCompound: false },
      },
    );

    expect(result.decision.action).toBe("REDUCE_VOLUME");

    const compound = result.adaptedWeek.days[0].exercises[0];
    const accessory = result.adaptedWeek.days[0].exercises[1];

    expect(compound.setsPlanned).toBe(4);
    expect(compound.targetRpeMin).toBe(7);
    expect(compound.targetRpeMax).toBe(8);

    expect(accessory.setsPlanned).toBe(3); // round(3 * 0.85) = 3
    expect(accessory.targetRpeMin).toBe(7);
    expect(accessory.targetRpeMax).toBe(8);
  });

  it("applies DELOAD set and rpe reductions with clamping", () => {
    const inputWeek = makeWeek();

    const result = applyWeekAdaptation(
      inputWeek,
      {
        plannedSessions: 4,
        completedSessions: 4,
        avgSessionRpe: 8,
        avgReadiness: 30,
        painCheckInCount: 0,
      },
      {
        "barbell-bench-press": { isCompound: true },
        "triceps-pushdown": { isCompound: false },
      },
    );

    expect(result.decision.action).toBe("DELOAD");
    expect(result.adaptedWeek.focus).toContain("deload");

    const bench = result.adaptedWeek.days[0].exercises[0];
    expect(bench.setsPlanned).toBe(3); // round(4 * 0.7)
    expect(bench.targetRpeMin).toBe(6);
    expect(bench.targetRpeMax).toBe(7);

    expect(result.changesSummary.length).toBeGreaterThan(0);
  });

  it("applies PROGRESS and increases training stimulus within cap", () => {
    const inputWeek = makeWeek();

    const result = applyWeekAdaptation(
      inputWeek,
      {
        plannedSessions: 5,
        completedSessions: 5,
        avgSessionRpe: 7,
        avgReadiness: 75,
        painCheckInCount: 0,
      },
      {
        "barbell-bench-press": { isCompound: true },
        "triceps-pushdown": { isCompound: false },
      },
    );

    expect(result.decision.action).toBe("PROGRESS");

    const bench = result.adaptedWeek.days[0].exercises[0];
    expect(bench.setsPlanned).toBe(4); // round(4 * 1.1) => 4
    expect(bench.targetRpeMin).toBe(7.5);
    expect(bench.targetRpeMax).toBe(8.5);
  });
});
