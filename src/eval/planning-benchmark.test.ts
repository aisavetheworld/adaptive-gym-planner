import { describe, expect, it } from "vitest";
import benchmarkDatasetJson from "../../data/eval/planning-cases.v1.json";
import {
  buildPlanGenerationInputFromBenchmarkCase,
  classifyBenchmarkFailure,
  collectBenchmarkIssueCodes,
  evaluateBenchmarkPlan,
  nextMondayUtc,
  parseNormalizedExercisePool,
  parsePlanningBenchmarkDataset,
} from "./planning-benchmark";

describe("planning benchmark dataset", () => {
  it("validates the checked-in benchmark dataset", () => {
    const dataset = parsePlanningBenchmarkDataset(benchmarkDatasetJson);

    expect(dataset.version).toBe("planning-cases.v1");
    expect(dataset.cases.length).toBeGreaterThanOrEqual(20);
  });

  it("flags benchmark expectation violations", () => {
    const dataset = parsePlanningBenchmarkDataset({
      version: "planning-cases.v1",
      cases: [
        {
          id: "demo-case",
          title: "Demo case",
          tags: ["demo"],
          profile: {
            goalType: "GENERAL_FITNESS",
            experienceLevel: "BEGINNER",
            daysPerWeek: 2,
            sessionDurationMin: 40,
            availableWeekdays: [1, 3],
            equipment: ["BODYWEIGHT", "BARBELL"],
          },
          expectations: {
            blockedEquipment: ["BARBELL"],
            requiredMovementPatternsPerWeek: ["CORE"],
            minimumDistinctMovementPatternsPerWeek: 2,
            maxEstimatedDurationMin: 45,
          },
        },
      ],
    });
    const exercisePool = parseNormalizedExercisePool([
      {
        slug: "demo-barbell-squat",
        name: "Demo Barbell Squat",
        movementPattern: "SQUAT",
        equipmentType: "BARBELL",
        difficulty: "BEGINNER",
        isCompound: true,
        isActive: true,
      },
    ]);
    const benchmarkCase = dataset.cases[0];
    const input = buildPlanGenerationInputFromBenchmarkCase({
      benchmarkCase,
      startDate: nextMondayUtc(new Date("2026-04-06T00:00:00.000Z")),
      parsedConstraintResult: {
        requested: false,
        parsed: false,
        constraints: null,
        appliedFields: 0,
        warnings: [],
      },
      mergedConstraints: {
        mergedConstraints: undefined,
        mergedStructured: {
          injuryConcerns: [],
        },
      },
    });

    const evaluation = evaluateBenchmarkPlan({
      benchmarkCase,
      input,
      exercisePool,
      output: {
        plan: {
          name: "Demo",
          goalType: "GENERAL_FITNESS",
          experienceLevel: "BEGINNER",
          startDate: "2026-04-06",
          endDate: "2026-05-03",
          weeksCount: 4,
          generatorMode: "DETERMINISTIC",
          weeks: [
            {
              weekNumber: 1,
              startDate: "2026-04-06",
              endDate: "2026-04-12",
              isDeload: false,
              days: [
                {
                  dayNumber: 1,
                  scheduledDate: "2026-04-06",
                  title: "Demo",
                  estimatedDurationMin: 50,
                  exercises: [
                    {
                      orderIndex: 1,
                      exerciseId: "demo-barbell-squat",
                      setsPlanned: 3,
                      repsMin: 8,
                      repsMax: 10,
                      targetRpeMin: 6,
                      targetRpeMax: 7,
                      restSeconds: 90,
                    },
                  ],
                },
              ],
            },
            {
              weekNumber: 2,
              startDate: "2026-04-13",
              endDate: "2026-04-19",
              isDeload: false,
              days: [
                {
                  dayNumber: 1,
                  scheduledDate: "2026-04-13",
                  title: "Demo",
                  estimatedDurationMin: 50,
                  exercises: [
                    {
                      orderIndex: 1,
                      exerciseId: "demo-barbell-squat",
                      setsPlanned: 3,
                      repsMin: 8,
                      repsMax: 10,
                      targetRpeMin: 6,
                      targetRpeMax: 7,
                      restSeconds: 90,
                    },
                  ],
                },
              ],
            },
            {
              weekNumber: 3,
              startDate: "2026-04-20",
              endDate: "2026-04-26",
              isDeload: false,
              days: [
                {
                  dayNumber: 1,
                  scheduledDate: "2026-04-20",
                  title: "Demo",
                  estimatedDurationMin: 50,
                  exercises: [
                    {
                      orderIndex: 1,
                      exerciseId: "demo-barbell-squat",
                      setsPlanned: 3,
                      repsMin: 8,
                      repsMax: 10,
                      targetRpeMin: 6,
                      targetRpeMax: 7,
                      restSeconds: 90,
                    },
                  ],
                },
              ],
            },
            {
              weekNumber: 4,
              startDate: "2026-04-27",
              endDate: "2026-05-03",
              isDeload: false,
              days: [
                {
                  dayNumber: 1,
                  scheduledDate: "2026-04-27",
                  title: "Demo",
                  estimatedDurationMin: 50,
                  exercises: [
                    {
                      orderIndex: 1,
                      exerciseId: "demo-barbell-squat",
                      setsPlanned: 3,
                      repsMin: 8,
                      repsMax: 10,
                      targetRpeMin: 6,
                      targetRpeMax: 7,
                      restSeconds: 90,
                    },
                  ],
                },
              ],
            },
          ],
        },
        generationMeta: {
          engineVersion: "test",
          llmUsed: false,
          warnings: [],
          validationPassed: true,
          fallbackUsed: false,
          planningPath: "DETERMINISTIC",
          repairsApplied: 0,
          generationSummary: "test",
        },
      },
    });

    expect(evaluation.constraintSatisfaction).toBe(false);
    expect(evaluation.expectationIssueCodes).toContain("BLOCKED_EQUIPMENT_USED");
    expect(evaluation.expectationIssueCodes).toContain("REQUIRED_MOVEMENT_PATTERN_MISSING");
    expect(evaluation.expectationIssueCodes).toContain("DAY_DURATION_OVER_EXPECTATION");
  });

  it("classifies failures and collects issue codes", () => {
    expect(
      classifyBenchmarkFailure({
        evaluation: null,
        errorText: "Invalid LLM primary output schema",
      }),
    ).toBe("generation_error");
    expect(
      classifyBenchmarkFailure({
        evaluation: {
          schemaValid: true,
          hardConstraintsSatisfied: false,
          expectationsSatisfied: true,
          constraintSatisfaction: false,
          schemaIssueCodes: [],
          hardIssueCodes: ["DAY_VOLUME_OVER_LIMIT"],
          expectationIssueCodes: [],
          issueMessages: ["DAY_VOLUME_OVER_LIMIT: too many sets"],
        },
      }),
    ).toBe("hard_constraints");
    expect(
      collectBenchmarkIssueCodes({
        evaluation: {
          schemaValid: false,
          hardConstraintsSatisfied: false,
          expectationsSatisfied: false,
          constraintSatisfaction: false,
          schemaIssueCodes: ["WEEK_COUNT_MISMATCH"],
          hardIssueCodes: ["DAY_VOLUME_OVER_LIMIT"],
          expectationIssueCodes: ["DAY_DURATION_OVER_EXPECTATION"],
          issueMessages: [],
        },
      }),
    ).toEqual([
      "WEEK_COUNT_MISMATCH",
      "DAY_VOLUME_OVER_LIMIT",
      "DAY_DURATION_OVER_EXPECTATION",
    ]);
  });
});
