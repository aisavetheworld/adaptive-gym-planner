import { z } from "zod";

export const putProfileSchema = z.object({
  goalType: z.enum(["MUSCLE_GAIN", "STRENGTH", "FAT_LOSS", "GENERAL_FITNESS"]),
  experienceLevel: z.enum(["BEGINNER", "INTERMEDIATE", "ADVANCED"]),
  heightCm: z.number().positive().optional(),
  weightKg: z.number().positive().optional(),
  daysPerWeek: z.number().int().min(2).max(6),
  sessionDurationMin: z.number().int().min(30).max(120),
  availableWeekdays: z.array(z.number().int().min(1).max(7)).min(2).max(6),
  equipment: z
    .array(
      z.enum([
        "BODYWEIGHT",
        "DUMBBELL",
        "BARBELL",
        "MACHINE",
        "KETTLEBELL",
        "CABLE",
        "RESISTANCE_BAND",
        "BENCH",
        "PULLUP_BAR",
      ]),
    )
    .min(1),
  injuryNotes: z.string().trim().max(1000).nullable().optional(),
  constraints: z.record(z.string(), z.unknown()).optional(),
});

export const generatePlanSchema = z.object({
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  weeksCount: z.union([z.literal(4), z.literal(6), z.literal(8)]),
  name: z.string().trim().min(1).max(120).optional(),
  enableLlmEnhancement: z.boolean(),
  naturalLanguageRequest: z.string().trim().min(1).max(1200).optional(),
});

export const patchWorkoutLogSchema = z.object({
  status: z.enum(["IN_PROGRESS", "COMPLETED", "PARTIAL", "SKIPPED"]).optional(),
  endedAt: z.string().datetime().optional(),
  durationMin: z.number().int().min(1).max(400).optional(),
  sessionRpe: z.number().min(1).max(10).optional(),
  completionRatio: z.number().min(0).max(1).optional(),
  notes: z.string().trim().max(2000).optional(),
});

export const upsertSetLogsSchema = z.object({
  sets: z
    .array(
      z.object({
        workoutExerciseId: z.string().min(1),
        setIndex: z.number().int().min(1).max(20),
        exerciseId: z.string().min(1).optional(),
        repsActual: z.number().int().min(0).max(200).optional(),
        weightKg: z.number().min(0).max(1000).optional(),
        rpe: z.number().min(1).max(10).optional(),
        completed: z.boolean(),
        isWarmup: z.boolean().optional(),
        note: z.string().trim().max(1000).optional(),
      }),
    )
    .min(1)
    .max(200),
});

export const skipWorkoutDaySchema = z.object({
  reason: z.string().trim().min(1).max(500),
});

export const recoveryCheckInSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  sleepQuality: z.number().int().min(1).max(5),
  soreness: z.number().int().min(1).max(5),
  stress: z.number().int().min(1).max(5),
  energy: z.number().int().min(1).max(5),
  motivation: z.number().int().min(1).max(5),
  painFlag: z.boolean(),
  notes: z.string().trim().max(1000).optional(),
});

export const adaptNextWeekSchema = z.object({
  sourceWeekNumber: z.number().int().min(1).max(52),
});

export type ValidationResult<T> =
  | {
      ok: true;
      data: T;
    }
  | {
      ok: false;
      error: {
        code: "VALIDATION_ERROR";
        message: string;
        details: Record<string, unknown>;
      };
    };

export async function parseJsonBody<T>(
  request: Request,
  schema: z.ZodType<T>,
): Promise<ValidationResult<T>> {
  try {
    const body = await request.json();
    const parsed = schema.safeParse(body);

    if (!parsed.success) {
      return {
        ok: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Request body validation failed",
          details: {
            issues: parsed.error.issues,
          },
        },
      };
    }

    return {
      ok: true,
      data: parsed.data,
    };
  } catch {
    return {
      ok: false,
      error: {
        code: "VALIDATION_ERROR",
        message: "Invalid JSON body",
        details: {},
      },
    };
  }
}
