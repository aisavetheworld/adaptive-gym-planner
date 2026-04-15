import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  mergeStructuredConstraints,
  parseNaturalLanguageConstraints,
  readStructuredConstraints,
} from "./natural-language-constraints";

let originalProvider: string | undefined;

describe("natural-language-constraints", () => {
  beforeEach(() => {
    originalProvider = process.env.LLM_PROVIDER;
    process.env.LLM_PROVIDER = "openai";
  });

  afterEach(() => {
    if (originalProvider == null) {
      delete process.env.LLM_PROVIDER;
    } else {
      process.env.LLM_PROVIDER = originalProvider;
    }
  });

  it("skips parsing when request text is empty", async () => {
    const result = await parseNaturalLanguageConstraints({
      requestText: "   ",
      context: {
        goalType: "MUSCLE_GAIN",
        experienceLevel: "BEGINNER",
        daysPerWeek: 3,
        sessionDurationMin: 50,
        equipment: ["BODYWEIGHT", "DUMBBELL"],
      },
    });

    expect(result.requested).toBe(false);
    expect(result.parsed).toBe(false);
    expect(result.constraints).toBeNull();
  });

  it("parses strict structured constraints from llm json", async () => {
    const originalApiKey = process.env.OPENAI_API_KEY;
    const originalFetch = global.fetch;
    let requestBody: Record<string, unknown> | null = null;

    process.env.OPENAI_API_KEY = "test-key";
    global.fetch = (async (_input, init) => {
      requestBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return {
        ok: true,
        json: async () => ({
          output_text: JSON.stringify({
            blockedMovementPatterns: ["SQUAT", "LUNGE"],
            preferredMovementPatterns: ["HORIZONTAL_PULL"],
            avoidEquipment: ["BARBELL"],
            preferredEquipment: ["DUMBBELL"],
            maxSessionDurationMin: 45,
            dislikes: ["barbell back squat"],
            injuryConcerns: ["knee pain"],
            hardConstraints: ["no deep knee flexion"],
            notes: ["keep setup simple"],
          }),
        }),
      } as Response;
    }) as typeof fetch;

    try {
      const result = await parseNaturalLanguageConstraints({
        requestText: "knee pain and no barbell squats",
        context: {
          goalType: "MUSCLE_GAIN",
          experienceLevel: "BEGINNER",
          daysPerWeek: 3,
          sessionDurationMin: 50,
          equipment: ["BODYWEIGHT", "DUMBBELL", "BARBELL"],
          injuryNotes: null,
        },
      });
      const textConfig = (requestBody?.["text"] ?? null) as Record<string, unknown> | null;

      expect(result.requested).toBe(true);
      expect(result.parsed).toBe(true);
      expect(result.constraints?.blockedMovementPatterns).toEqual(["SQUAT", "LUNGE"]);
      expect(result.constraints?.avoidEquipment).toEqual(["BARBELL"]);
      expect(result.appliedFields).toBeGreaterThan(0);
      expect(textConfig).toEqual(
        expect.objectContaining({
          format: expect.objectContaining({
            type: "json_schema",
            name: "structured_planning_constraints",
            strict: true,
          }),
        }),
      );
      expect(requestBody?.["max_output_tokens"]).toBe(800);
    } finally {
      global.fetch = originalFetch;
      if (originalApiKey == null) {
        delete process.env.OPENAI_API_KEY;
      } else {
        process.env.OPENAI_API_KEY = originalApiKey;
      }
    }
  });

  it("falls back gracefully when llm parsing fails", async () => {
    const originalApiKey = process.env.OPENAI_API_KEY;
    const originalFetch = global.fetch;

    process.env.OPENAI_API_KEY = "test-key";
    global.fetch = (async () =>
      ({
        ok: true,
        json: async () => ({
          output_text: "this is not a json object",
        }),
      }) as Response) as typeof fetch;

    try {
      const result = await parseNaturalLanguageConstraints({
        requestText: "I prefer dumbbells and avoid overhead work",
        context: {
          goalType: "GENERAL_FITNESS",
          experienceLevel: "BEGINNER",
          daysPerWeek: 3,
          sessionDurationMin: 45,
          equipment: ["BODYWEIGHT", "DUMBBELL"],
        },
      });

      expect(result.requested).toBe(true);
      expect(result.parsed).toBe(false);
      expect(result.constraints).toBeNull();
      expect(result.appliedFields).toBe(0);
      expect(result.warnings.length).toBeGreaterThan(0);
    } finally {
      global.fetch = originalFetch;
      if (originalApiKey == null) {
        delete process.env.OPENAI_API_KEY;
      } else {
        process.env.OPENAI_API_KEY = originalApiKey;
      }
    }
  });

  it("skips parsing when provider is unsupported", async () => {
    process.env.LLM_PROVIDER = "ollama";

    const result = await parseNaturalLanguageConstraints({
      requestText: "Prefer low-impact training",
      context: {
        goalType: "GENERAL_FITNESS",
        experienceLevel: "BEGINNER",
        daysPerWeek: 3,
        sessionDurationMin: 45,
        equipment: ["BODYWEIGHT", "DUMBBELL"],
      },
    });

    expect(result.requested).toBe(true);
    expect(result.parsed).toBe(false);
    expect(result.constraints).toBeNull();
    expect(result.warnings.join(" ")).toContain("Unsupported LLM provider");
  });

  it("merges parsed constraints with existing structured constraints", () => {
    const merged = mergeStructuredConstraints(
      {
        source: "profile",
        structured: {
          blockedMovementPatterns: ["SQUAT"],
          avoidEquipment: ["BARBELL"],
          injuryConcerns: ["old concern"],
        },
      },
      {
        blockedMovementPatterns: ["LUNGE"],
        preferredMovementPatterns: ["HORIZONTAL_PULL"],
        avoidEquipment: ["MACHINE"],
        preferredEquipment: [],
        maxSessionDurationMin: 45,
        intensityPreference: "LOW",
        volumePreference: "MODERATE",
        trainingStyle: "BALANCED",
        dislikes: ["burpee"],
        injuryConcerns: ["knee pain"],
        hardConstraints: [],
        notes: [],
      },
    );

    const structured = readStructuredConstraints(merged.mergedConstraints);
    expect(structured.blockedMovementPatterns.sort()).toEqual(["LUNGE", "SQUAT"]);
    expect(structured.avoidEquipment.sort()).toEqual(["BARBELL", "MACHINE"]);
    expect(structured.maxSessionDurationMin).toBe(45);
    expect(structured.injuryConcerns.sort()).toEqual(["knee pain", "old concern"]);
  });
});
