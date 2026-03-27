import { describe, expect, it } from "vitest";
import { computeReadinessScore, validateRecoveryCheckIn } from "./readiness";

describe("readiness", () => {
  it("validates check-in scales", () => {
    const errors = validateRecoveryCheckIn({
      sleepQuality: 6,
      soreness: 0,
      stress: 2,
      energy: 4,
      motivation: 3,
      painFlag: false,
    });

    expect(errors).toContain("sleepQuality must be between 1 and 5");
    expect(errors).toContain("soreness must be between 1 and 5");
  });

  it("computes readiness score deterministically", () => {
    const score = computeReadinessScore({
      sleepQuality: 4,
      soreness: 2,
      stress: 2,
      energy: 4,
      motivation: 4,
      painFlag: false,
    });

    expect(score).toBe(80);
  });

  it("applies pain penalty", () => {
    const base = computeReadinessScore({
      sleepQuality: 5,
      soreness: 1,
      stress: 1,
      energy: 5,
      motivation: 5,
      painFlag: false,
    });

    const withPain = computeReadinessScore({
      sleepQuality: 5,
      soreness: 1,
      stress: 1,
      energy: 5,
      motivation: 5,
      painFlag: true,
    });

    expect(base).toBe(100);
    expect(withPain).toBe(85);
  });

  it("throws for invalid inputs", () => {
    expect(() =>
      computeReadinessScore({
        sleepQuality: 9,
        soreness: 2,
        stress: 2,
        energy: 2,
        motivation: 2,
        painFlag: false,
      }),
    ).toThrow("sleepQuality must be between 1 and 5");
  });
});
