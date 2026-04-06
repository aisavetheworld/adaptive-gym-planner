import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PlanGenerationInput, PlanGenerationOutput } from "../../planning/contracts";
import {
  generatePlanWithLlmPrimary,
  selectLlmPromptExercisePool,
} from "./llm-primary-planner";

let originalProvider: string | undefined;
let originalMaxAllowedExercises: string | undefined;
let originalPlannerVerbosity: string | undefined;

const input: PlanGenerationInput = {
  userId: "user-llm",
  profileSnapshot: {
    goalType: "MUSCLE_GAIN",
    experienceLevel: "BEGINNER",
    daysPerWeek: 3,
    sessionDurationMin: 55,
    availableWeekdays: [1, 3, 5],
    equipment: ["BODYWEIGHT", "DUMBBELL", "BENCH"],
  },
  options: {
    name: "LLM Primary Plan",
    startDate: "2026-03-16",
    weeksCount: 4,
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
    name: "Row",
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
    id: "deadlift",
    name: "Deadlift",
    movementPattern: "HINGE" as const,
    equipmentType: "BARBELL" as const,
    difficulty: "ADVANCED" as const,
    isCompound: true,
  },
];

const fallbackOutput: PlanGenerationOutput = {
  plan: {
    name: "Deterministic Fallback",
    goalType: "MUSCLE_GAIN",
    experienceLevel: "BEGINNER",
    startDate: "2026-03-16",
    endDate: "2026-04-12",
    weeksCount: 4,
    generatorMode: "DETERMINISTIC",
    weeks: Array.from({ length: 4 }).map((_, weekIdx) => ({
      weekNumber: weekIdx + 1,
      startDate: "2026-03-16",
      endDate: "2026-03-22",
      isDeload: weekIdx === 3,
      focus: "Fallback focus",
      days: [1, 3, 5].map((dayNumber) => ({
        dayNumber,
        scheduledDate: "2026-03-16",
        title: "Fallback Day",
        estimatedDurationMin: 50,
        exercises: [
          {
            orderIndex: 1,
            exerciseId: "bench",
            setsPlanned: 3,
            repsMin: 8,
            repsMax: 10,
            targetRpeMin: 7,
            targetRpeMax: 8,
            restSeconds: 90,
            notes: "Fallback",
          },
        ],
      })),
    })),
  },
  generationMeta: {
    engineVersion: "deterministic-v1",
    llmUsed: false,
    warnings: [],
    validationPassed: true,
    fallbackUsed: false,
    planningPath: "DETERMINISTIC",
    repairsApplied: 0,
    generationSummary: "Deterministic fallback test fixture.",
  },
};

describe("llm-primary-planner", () => {
  beforeEach(() => {
    originalProvider = process.env.LLM_PROVIDER;
    originalMaxAllowedExercises = process.env.LLM_PLANNER_MAX_ALLOWED_EXERCISES;
    originalPlannerVerbosity = process.env.LLM_PLANNER_VERBOSITY;
    process.env.LLM_PROVIDER = "openai";
  });

  afterEach(() => {
    if (originalProvider == null) {
      delete process.env.LLM_PROVIDER;
    } else {
      process.env.LLM_PROVIDER = originalProvider;
    }
    if (originalMaxAllowedExercises == null) {
      delete process.env.LLM_PLANNER_MAX_ALLOWED_EXERCISES;
    } else {
      process.env.LLM_PLANNER_MAX_ALLOWED_EXERCISES = originalMaxAllowedExercises;
    }
    if (originalPlannerVerbosity == null) {
      delete process.env.LLM_PLANNER_VERBOSITY;
    } else {
      process.env.LLM_PLANNER_VERBOSITY = originalPlannerVerbosity;
    }
  });

  it("throws when OPENAI_API_KEY is missing", async () => {
    const originalApiKey = process.env.OPENAI_API_KEY;
    delete process.env.OPENAI_API_KEY;

    try {
      await expect(
        generatePlanWithLlmPrimary(input, exercisePool, fallbackOutput),
      ).rejects.toThrow("OPENAI_API_KEY");
    } finally {
      if (originalApiKey == null) {
        delete process.env.OPENAI_API_KEY;
      } else {
        process.env.OPENAI_API_KEY = originalApiKey;
      }
    }
  });

  it("generates HYBRID output from llm response and preserves schedule constraints", async () => {
    const originalApiKey = process.env.OPENAI_API_KEY;
    const originalModel = process.env.OPENAI_MODEL;
    const originalFetch = global.fetch;
    let requestBody: Record<string, unknown> | null = null;

    process.env.OPENAI_API_KEY = "test-key";
    process.env.OPENAI_MODEL = "test-model";
    process.env.LLM_PLANNER_VERBOSITY = "low";

    global.fetch = (async (_input, init) => {
      requestBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return {
        ok: true,
        json: async () => ({
          output_text: JSON.stringify({
            weeks: [
              {
                weekNumber: 1,
                isDeload: false,
                focus: "Build base volume",
                days: [
                  {
                    title: "LLM Day A",
                    exercises: [
                      {
                        exerciseId: "bench",
                        setsPlanned: 4,
                        repsMin: 8,
                        repsMax: 10,
                        targetRpeMin: 7,
                        targetRpeMax: 8,
                        restSeconds: 90,
                      },
                      {
                        exerciseId: "row",
                        setsPlanned: 4,
                        repsMin: 8,
                        repsMax: 10,
                        targetRpeMin: 7,
                        targetRpeMax: 8,
                        restSeconds: 90,
                      },
                      {
                        exerciseId: "squat",
                        setsPlanned: 3,
                        repsMin: 8,
                        repsMax: 12,
                        targetRpeMin: 7,
                        targetRpeMax: 8,
                        restSeconds: 120,
                      },
                    ],
                  },
                  {
                    title: "LLM Day B",
                    exercises: [
                      {
                        exerciseId: "row",
                        setsPlanned: 3,
                        repsMin: 10,
                        repsMax: 12,
                        targetRpeMin: 7,
                        targetRpeMax: 8,
                        restSeconds: 90,
                      },
                      {
                        exerciseId: "bench",
                        setsPlanned: 3,
                        repsMin: 8,
                        repsMax: 10,
                        targetRpeMin: 7,
                        targetRpeMax: 8,
                        restSeconds: 90,
                      },
                      {
                        exerciseId: "squat",
                        setsPlanned: 3,
                        repsMin: 10,
                        repsMax: 12,
                        targetRpeMin: 6.5,
                        targetRpeMax: 7.5,
                        restSeconds: 120,
                      },
                    ],
                  },
                  {
                    title: "LLM Day C",
                    exercises: [
                      {
                        exerciseId: "squat",
                        setsPlanned: 3,
                        repsMin: 8,
                        repsMax: 10,
                        targetRpeMin: 7,
                        targetRpeMax: 8,
                        restSeconds: 120,
                      },
                      {
                        exerciseId: "bench",
                        setsPlanned: 3,
                        repsMin: 8,
                        repsMax: 10,
                        targetRpeMin: 7,
                        targetRpeMax: 8,
                        restSeconds: 90,
                      },
                      {
                        exerciseId: "row",
                        setsPlanned: 3,
                        repsMin: 10,
                        repsMax: 12,
                        targetRpeMin: 7,
                        targetRpeMax: 8,
                        restSeconds: 90,
                      },
                    ],
                  },
                ],
              },
            ],
          }),
        }),
      } as Response;
    }) as typeof fetch;

    try {
      const result = await generatePlanWithLlmPrimary(input, exercisePool, fallbackOutput);
      const textConfig = (requestBody?.["text"] ?? null) as Record<string, unknown> | null;

      expect(result.plan.generatorMode).toBe("HYBRID");
      expect(result.generationMeta.llmUsed).toBe(true);
      expect(result.generationMeta.llmModel).toBe("test-model");
      expect(result.plan.weeks).toHaveLength(4);
      expect(result.plan.weeks[0]?.days.map((day) => day.dayNumber)).toEqual([1, 3, 5]);
      expect(result.plan.weeks[0]?.days[0]?.title).toBe("LLM Day A");
      expect(result.plan.weeks[0]?.days[0]?.exercises[0]?.exerciseId).toBe("bench");
      expect(textConfig).toEqual(
        expect.objectContaining({
          verbosity: "low",
          format: expect.objectContaining({
            type: "json_schema",
            name: "training_plan_payload",
            strict: true,
          }),
        }),
      );
      expect(requestBody?.["max_output_tokens"]).toBe(3600);
    } finally {
      global.fetch = originalFetch;
      if (originalApiKey == null) {
        delete process.env.OPENAI_API_KEY;
      } else {
        process.env.OPENAI_API_KEY = originalApiKey;
      }
      if (originalModel == null) {
        delete process.env.OPENAI_MODEL;
      } else {
        process.env.OPENAI_MODEL = originalModel;
      }
    }
  });

  it("builds a compact allowed-exercise pool for prompt routing", () => {
    process.env.LLM_PLANNER_MAX_ALLOWED_EXERCISES = "2";

    const selected = selectLlmPromptExercisePool(input, exercisePool, fallbackOutput);

    expect(selected.map((item) => item.id)).not.toContain("deadlift");
    expect(selected.length).toBeLessThanOrEqual(3);
    expect(selected.some((item) => item.id === "bench")).toBe(true);
  });

  it("throws when llm response is not valid json object", async () => {
    const originalApiKey = process.env.OPENAI_API_KEY;
    const originalFetch = global.fetch;

    process.env.OPENAI_API_KEY = "test-key";

    global.fetch = (async () =>
      ({
        ok: true,
        json: async () => ({
          output_text: "bad-output",
        }),
      }) as Response) as typeof fetch;

    try {
      await expect(
        generatePlanWithLlmPrimary(input, exercisePool, fallbackOutput),
      ).rejects.toThrow("does not contain JSON object");
    } finally {
      global.fetch = originalFetch;
      if (originalApiKey == null) {
        delete process.env.OPENAI_API_KEY;
      } else {
        process.env.OPENAI_API_KEY = originalApiKey;
      }
    }
  });
});
