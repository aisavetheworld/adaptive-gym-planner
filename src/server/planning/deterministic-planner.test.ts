import { describe, expect, it } from "vitest";
import type { PlanGenerationInput } from "../../planning/contracts";
import { generateDeterministicPlan } from "./deterministic-planner";

type Candidate = Parameters<typeof generateDeterministicPlan>[1][number];

const baseInput: PlanGenerationInput = {
  userId: "user-1",
  profileSnapshot: {
    goalType: "MUSCLE_GAIN",
    experienceLevel: "BEGINNER",
    daysPerWeek: 3,
    sessionDurationMin: 55,
    availableWeekdays: [1, 3, 5],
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
  },
  options: {
    startDate: "2026-03-16",
    weeksCount: 4,
    name: "Deterministic Test Plan",
    enableLlmEnhancement: false,
  },
  exercisePoolVersion: "test-v1",
};

const richPool: Candidate[] = [
  {
    id: "squat-1",
    name: "Barbell Squat",
    movementPattern: "SQUAT",
    equipmentType: "BARBELL",
    difficulty: "BEGINNER",
    isCompound: true,
  },
  {
    id: "hinge-1",
    name: "Romanian Deadlift",
    movementPattern: "HINGE",
    equipmentType: "BARBELL",
    difficulty: "BEGINNER",
    isCompound: true,
  },
  {
    id: "hpush-1",
    name: "Dumbbell Bench Press",
    movementPattern: "HORIZONTAL_PUSH",
    equipmentType: "DUMBBELL",
    difficulty: "BEGINNER",
    isCompound: true,
  },
  {
    id: "hpull-1",
    name: "Seated Cable Row",
    movementPattern: "HORIZONTAL_PULL",
    equipmentType: "CABLE",
    difficulty: "BEGINNER",
    isCompound: true,
  },
  {
    id: "vpush-1",
    name: "Dumbbell Shoulder Press",
    movementPattern: "VERTICAL_PUSH",
    equipmentType: "DUMBBELL",
    difficulty: "BEGINNER",
    isCompound: true,
  },
  {
    id: "vpull-1",
    name: "Lat Pulldown",
    movementPattern: "VERTICAL_PULL",
    equipmentType: "MACHINE",
    difficulty: "BEGINNER",
    isCompound: true,
  },
  {
    id: "lunge-1",
    name: "Dumbbell Lunge",
    movementPattern: "LUNGE",
    equipmentType: "DUMBBELL",
    difficulty: "BEGINNER",
    isCompound: true,
  },
  {
    id: "carry-1",
    name: "Farmer Carry",
    movementPattern: "CARRY",
    equipmentType: "DUMBBELL",
    difficulty: "BEGINNER",
    isCompound: true,
  },
  {
    id: "core-1",
    name: "Plank",
    movementPattern: "CORE",
    equipmentType: "BODYWEIGHT",
    difficulty: "BEGINNER",
    isCompound: false,
  },
  {
    id: "core-2",
    name: "Dead Bug",
    movementPattern: "CORE",
    equipmentType: "BODYWEIGHT",
    difficulty: "BEGINNER",
    isCompound: false,
  },
];

describe("deterministic-planner", () => {
  it("generates stable output for identical input", () => {
    const runA = generateDeterministicPlan(baseInput, richPool, "deterministic-test");
    const runB = generateDeterministicPlan(baseInput, richPool, "deterministic-test");

    expect(runA.output).toEqual(runB.output);
    expect(runA.output.plan.generatorMode).toBe("DETERMINISTIC");
    expect(runA.output.plan.weeks).toHaveLength(4);
  });

  it("produces warnings when using fallback difficulty selection", () => {
    const fallbackPool: Candidate[] = richPool.map((item) =>
      item.movementPattern === "CARRY"
        ? { ...item, difficulty: "ADVANCED" as const }
        : item,
    );

    const result = generateDeterministicPlan(baseInput, fallbackPool, "deterministic-test");

    expect(
      result.warnings.some((warning) => warning.includes("Pattern CARRY used fallback difficulty")),
    ).toBe(true);
  });

  it("falls back to a substitute pattern when the requested pattern is unavailable", () => {
    const poolWithoutCarry = richPool.filter((item) => item.movementPattern !== "CARRY");

    const result = generateDeterministicPlan(baseInput, poolWithoutCarry, "deterministic-test");

    expect(
      result.warnings.some((warning) =>
        warning.includes("Pattern CARRY replaced with"),
      ),
    ).toBe(true);
    expect(result.output.plan.weeks[0]?.days[2]?.exercises.length).toBeGreaterThan(0);
  });

  it("throws for invalid input", () => {
    const invalidInput: PlanGenerationInput = {
      ...baseInput,
      profileSnapshot: {
        ...baseInput.profileSnapshot,
        daysPerWeek: 1,
        availableWeekdays: [1],
      },
    };

    expect(() => generateDeterministicPlan(invalidInput, richPool, "deterministic-test")).toThrow(
      "Invalid plan generation input",
    );
  });

  it("throws when exercise pool is empty", () => {
    expect(() => generateDeterministicPlan(baseInput, [], "deterministic-test")).toThrow(
      "Exercise pool is empty",
    );
  });
});
