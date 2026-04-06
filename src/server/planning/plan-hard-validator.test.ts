import { describe, expect, it } from "vitest";
import type { PlanGenerationInput, PlanGenerationOutput } from "../../planning/contracts";
import {
  applyAutomaticPlanRepairs,
  validateHardPlanConstraints,
} from "./plan-hard-validator";

const input: PlanGenerationInput = {
  userId: "user-validate",
  profileSnapshot: {
    goalType: "MUSCLE_GAIN",
    experienceLevel: "BEGINNER",
    daysPerWeek: 3,
    sessionDurationMin: 50,
    availableWeekdays: [1, 3, 5],
    equipment: ["BODYWEIGHT", "DUMBBELL"],
    injuryNotes: "mild shoulder pain",
  },
  options: {
    startDate: "2026-03-16",
    weeksCount: 4,
    name: "Validation Plan",
    enableLlmEnhancement: true,
  },
  exercisePoolVersion: "test-v1",
};

const exercisePool = [
  {
    id: "bench",
    name: "Bench Press",
    movementPattern: "HORIZONTAL_PUSH" as const,
    equipmentType: "BENCH" as const,
    difficulty: "BEGINNER" as const,
    isCompound: true,
  },
  {
    id: "row",
    name: "One Arm Row",
    movementPattern: "HORIZONTAL_PULL" as const,
    equipmentType: "DUMBBELL" as const,
    difficulty: "BEGINNER" as const,
    isCompound: true,
  },
  {
    id: "squat",
    name: "Goblet Squat",
    movementPattern: "SQUAT" as const,
    equipmentType: "DUMBBELL" as const,
    difficulty: "BEGINNER" as const,
    isCompound: true,
  },
  {
    id: "hinge",
    name: "RDL",
    movementPattern: "HINGE" as const,
    equipmentType: "DUMBBELL" as const,
    difficulty: "BEGINNER" as const,
    isCompound: true,
  },
  {
    id: "core",
    name: "Plank",
    movementPattern: "CORE" as const,
    equipmentType: "BODYWEIGHT" as const,
    difficulty: "BEGINNER" as const,
    isCompound: false,
  },
];

function buildOutput(): PlanGenerationOutput {
  return {
    plan: {
      name: "Broken Plan",
      goalType: "MUSCLE_GAIN",
      experienceLevel: "BEGINNER",
      startDate: "2026-03-16",
      endDate: "2026-04-12",
      weeksCount: 4,
      generatorMode: "HYBRID",
      weeks: Array.from({ length: 4 }).map((_, weekIdx) => ({
        weekNumber: weekIdx + 1,
        startDate: "2026-03-16",
        endDate: "2026-03-22",
        isDeload: weekIdx === 3,
        focus: "test",
        days: [
          {
            dayNumber: 1,
            scheduledDate: "2026-03-16",
            title: "Day A",
            estimatedDurationMin: 75,
            exercises: [
              {
                orderIndex: 1,
                exerciseId: "bench",
                setsPlanned: 6,
                repsMin: 10,
                repsMax: 8,
                targetRpeMin: 8,
                targetRpeMax: 9.5,
                restSeconds: 90,
              },
              {
                orderIndex: 2,
                exerciseId: "row",
                setsPlanned: 5,
                repsMin: 8,
                repsMax: 12,
                targetRpeMin: 7,
                targetRpeMax: 8,
                restSeconds: 90,
              },
              {
                orderIndex: 3,
                exerciseId: "core",
                setsPlanned: 5,
                repsMin: 20,
                repsMax: 25,
                targetRpeMin: 7,
                targetRpeMax: 8,
                restSeconds: 60,
              },
            ],
          },
          {
            dayNumber: 3,
            scheduledDate: "2026-03-18",
            title: "Day B",
            estimatedDurationMin: 60,
            exercises: [
              {
                orderIndex: 1,
                exerciseId: "row",
                setsPlanned: 5,
                repsMin: 8,
                repsMax: 12,
                targetRpeMin: 7,
                targetRpeMax: 8,
                restSeconds: 90,
              },
              {
                orderIndex: 2,
                exerciseId: "core",
                setsPlanned: 5,
                repsMin: 20,
                repsMax: 25,
                targetRpeMin: 7,
                targetRpeMax: 8,
                restSeconds: 60,
              },
              {
                orderIndex: 3,
                exerciseId: "row",
                setsPlanned: 5,
                repsMin: 10,
                repsMax: 12,
                targetRpeMin: 7,
                targetRpeMax: 8,
                restSeconds: 90,
              },
            ],
          },
          {
            dayNumber: 5,
            scheduledDate: "2026-03-20",
            title: "Day C",
            estimatedDurationMin: 60,
            exercises: [
              {
                orderIndex: 1,
                exerciseId: "row",
                setsPlanned: 5,
                repsMin: 8,
                repsMax: 12,
                targetRpeMin: 7,
                targetRpeMax: 8,
                restSeconds: 90,
              },
              {
                orderIndex: 2,
                exerciseId: "core",
                setsPlanned: 5,
                repsMin: 20,
                repsMax: 25,
                targetRpeMin: 7,
                targetRpeMax: 8,
                restSeconds: 60,
              },
              {
                orderIndex: 3,
                exerciseId: "row",
                setsPlanned: 5,
                repsMin: 10,
                repsMax: 12,
                targetRpeMin: 7,
                targetRpeMax: 8,
                restSeconds: 90,
              },
            ],
          },
        ],
      })),
    },
    generationMeta: {
      engineVersion: "llm-primary-v1",
      llmUsed: true,
      llmModel: "test-model",
      warnings: [],
      validationPassed: true,
      fallbackUsed: false,
      planningPath: "LLM_FIRST",
      repairsApplied: 0,
      generationSummary: "test fixture",
    },
  };
}

describe("plan-hard-validator", () => {
  it("finds hard-constraint issues for invalid llm plan", () => {
    const output = buildOutput();
    const issues = validateHardPlanConstraints(input, output, exercisePool);

    expect(issues.some((item) => item.code === "DURATION_OVER_LIMIT")).toBe(true);
    expect(issues.some((item) => item.code === "EQUIPMENT_CONFLICT")).toBe(true);
    expect(issues.some((item) => item.code === "INJURY_CONFLICT")).toBe(true);
    expect(issues.some((item) => item.code === "BEGINNER_PLAN_TOO_HEAVY")).toBe(true);
    expect(issues.some((item) => item.code === "MUSCLE_COVERAGE_IMBALANCE")).toBe(true);
  });

  it("applies automatic repairs and resolves hard issues", () => {
    const output = buildOutput();
    const repaired = applyAutomaticPlanRepairs({
      input,
      output,
      exercisePool,
    });
    const issuesAfterRepair = validateHardPlanConstraints(input, repaired.output, exercisePool);

    expect(repaired.changes.length).toBeGreaterThan(0);
    expect(issuesAfterRepair).toEqual([]);
  });

  it("does not require impossible coverage patterns for the current equipment pool", () => {
    const limitedPool = exercisePool.filter((item) => item.movementPattern !== "HINGE");
    const output: PlanGenerationOutput = {
      plan: {
        name: "Feasible Coverage Plan",
        goalType: "MUSCLE_GAIN",
        experienceLevel: "BEGINNER",
        startDate: "2026-03-16",
        endDate: "2026-04-12",
        weeksCount: 4,
        generatorMode: "DETERMINISTIC",
        weeks: Array.from({ length: 4 }).map((_, index) => ({
          weekNumber: index + 1,
          startDate: "2026-03-16",
          endDate: "2026-03-22",
          isDeload: false,
          days: [
            {
              dayNumber: 1,
              scheduledDate: "2026-03-16",
              title: "Day A",
              estimatedDurationMin: 45,
              exercises: [
                {
                  orderIndex: 1,
                  exerciseId: "squat",
                  setsPlanned: 3,
                  repsMin: 8,
                  repsMax: 10,
                  targetRpeMin: 6,
                  targetRpeMax: 7,
                  restSeconds: 90,
                },
                {
                  orderIndex: 2,
                  exerciseId: "row",
                  setsPlanned: 3,
                  repsMin: 8,
                  repsMax: 12,
                  targetRpeMin: 6,
                  targetRpeMax: 7,
                  restSeconds: 90,
                },
                {
                  orderIndex: 3,
                  exerciseId: "core",
                  setsPlanned: 3,
                  repsMin: 12,
                  repsMax: 15,
                  targetRpeMin: 6,
                  targetRpeMax: 7,
                  restSeconds: 60,
                },
              ],
            },
            {
              dayNumber: 3,
              scheduledDate: "2026-03-18",
              title: "Day B",
              estimatedDurationMin: 45,
              exercises: [
                {
                  orderIndex: 1,
                  exerciseId: "squat",
                  setsPlanned: 3,
                  repsMin: 8,
                  repsMax: 10,
                  targetRpeMin: 6,
                  targetRpeMax: 7,
                  restSeconds: 90,
                },
                {
                  orderIndex: 2,
                  exerciseId: "row",
                  setsPlanned: 3,
                  repsMin: 8,
                  repsMax: 12,
                  targetRpeMin: 6,
                  targetRpeMax: 7,
                  restSeconds: 90,
                },
                {
                  orderIndex: 3,
                  exerciseId: "core",
                  setsPlanned: 3,
                  repsMin: 12,
                  repsMax: 15,
                  targetRpeMin: 6,
                  targetRpeMax: 7,
                  restSeconds: 60,
                },
              ],
            },
            {
              dayNumber: 5,
              scheduledDate: "2026-03-20",
              title: "Day C",
              estimatedDurationMin: 45,
              exercises: [
                {
                  orderIndex: 1,
                  exerciseId: "squat",
                  setsPlanned: 3,
                  repsMin: 8,
                  repsMax: 10,
                  targetRpeMin: 6,
                  targetRpeMax: 7,
                  restSeconds: 90,
                },
                {
                  orderIndex: 2,
                  exerciseId: "row",
                  setsPlanned: 3,
                  repsMin: 8,
                  repsMax: 12,
                  targetRpeMin: 6,
                  targetRpeMax: 7,
                  restSeconds: 90,
                },
                {
                  orderIndex: 3,
                  exerciseId: "core",
                  setsPlanned: 3,
                  repsMin: 12,
                  repsMax: 15,
                  targetRpeMin: 6,
                  targetRpeMax: 7,
                  restSeconds: 60,
                },
              ],
            },
          ],
        })),
      },
      generationMeta: {
        engineVersion: "deterministic-test",
        llmUsed: false,
        warnings: [],
        validationPassed: true,
        fallbackUsed: false,
        planningPath: "DETERMINISTIC",
        repairsApplied: 0,
        generationSummary: "test",
      },
    };

    const issues = validateHardPlanConstraints(input, output, limitedPool);

    expect(issues.some((item) => item.code === "MUSCLE_COVERAGE_IMBALANCE")).toBe(false);
  });
});
