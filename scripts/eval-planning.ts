import "dotenv/config";
import { prisma } from "../src/lib/prisma";
import {
  validatePlanGenerationOutput,
  type PlanGenerationInput,
} from "../src/planning/contracts";
import { generateDeterministicPlan } from "../src/server/planning/deterministic-planner";
import { generatePlanWithLlmPrimary } from "../src/server/planning/llm-primary-planner";
import {
  applyAutomaticPlanRepairs,
  validateHardPlanConstraints,
} from "../src/server/planning/plan-hard-validator";
import {
  mergeStructuredConstraints,
  parseNaturalLanguageConstraints,
} from "../src/server/planning/natural-language-constraints";

type Scenario = {
  id: string;
  goalType: "MUSCLE_GAIN" | "STRENGTH" | "FAT_LOSS" | "GENERAL_FITNESS";
  experienceLevel: "BEGINNER" | "INTERMEDIATE" | "ADVANCED";
  daysPerWeek: number;
  sessionDurationMin: number;
  availableWeekdays: number[];
  equipment: Array<
    | "BODYWEIGHT"
    | "DUMBBELL"
    | "BARBELL"
    | "MACHINE"
    | "KETTLEBELL"
    | "CABLE"
    | "RESISTANCE_BAND"
    | "BENCH"
    | "PULLUP_BAR"
  >;
  injuryNotes?: string | null;
  naturalLanguageRequest?: string;
};

type PathMetrics = {
  runs: number;
  schemaValid: number;
  constraintsSatisfied: number;
};

type EvalCounters = {
  deterministic: PathMetrics;
  llmFirst: PathMetrics;
  llmFinal: PathMetrics;
  llmRuns: number;
  repairRuns: number;
  fallbackRuns: number;
};

const SCENARIOS: Scenario[] = [
  {
    id: "beginner-hypertrophy",
    goalType: "MUSCLE_GAIN",
    experienceLevel: "BEGINNER",
    daysPerWeek: 3,
    sessionDurationMin: 50,
    availableWeekdays: [1, 3, 5],
    equipment: ["BODYWEIGHT", "DUMBBELL", "BENCH", "CABLE"],
    naturalLanguageRequest:
      "Prefer dumbbells and cable work, dislike barbell back squat, keep sessions under 50 minutes, add back volume.",
  },
  {
    id: "intermediate-strength",
    goalType: "STRENGTH",
    experienceLevel: "INTERMEDIATE",
    daysPerWeek: 4,
    sessionDurationMin: 65,
    availableWeekdays: [1, 2, 4, 6],
    equipment: ["BODYWEIGHT", "BARBELL", "BENCH", "PULLUP_BAR", "DUMBBELL"],
    naturalLanguageRequest:
      "Strength focused style, avoid overhead pressing due to shoulder discomfort, keep moderate volume.",
  },
  {
    id: "fat-loss-general",
    goalType: "FAT_LOSS",
    experienceLevel: "BEGINNER",
    daysPerWeek: 3,
    sessionDurationMin: 45,
    availableWeekdays: [2, 4, 6],
    equipment: ["BODYWEIGHT", "DUMBBELL", "RESISTANCE_BAND"],
    naturalLanguageRequest:
      "General fitness style, knee pain history so avoid deep knee flexion, short sessions and low complexity.",
  },
];

function rate(numerator: number, denominator: number): number {
  if (denominator <= 0) {
    return 0;
  }

  return Number((numerator / denominator).toFixed(4));
}

function nextMondayUtc(date: Date = new Date()): string {
  const copy = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const weekday = copy.getUTCDay() === 0 ? 7 : copy.getUTCDay();
  copy.setUTCDate(copy.getUTCDate() - (weekday - 1));
  return copy.toISOString().slice(0, 10);
}

function mergeInjuryNotes(
  baseInjuryNotes: string | null | undefined,
  parsedInjuryConcerns: string[],
): string | null | undefined {
  const values: string[] = [];
  if (baseInjuryNotes?.trim()) {
    values.push(baseInjuryNotes.trim());
  }
  if (parsedInjuryConcerns.length > 0) {
    values.push(`Parsed concerns: ${parsedInjuryConcerns.join("; ")}`);
  }
  return values.length > 0 ? values.join(" | ").slice(0, 1000) : baseInjuryNotes ?? null;
}

async function main() {
  const exercises = await prisma.exercise.findMany({
    where: { isActive: true },
    orderBy: { slug: "asc" },
    select: {
      id: true,
      name: true,
      movementPattern: true,
      equipmentType: true,
      difficulty: true,
      isCompound: true,
    },
  });

  if (exercises.length === 0) {
    throw new Error("No active exercises found. Run db:seed first.");
  }

  const exercisePool = exercises.map((item) => ({
    id: item.id,
    name: item.name,
    movementPattern: item.movementPattern,
    equipmentType: item.equipmentType,
    difficulty: item.difficulty,
    isCompound: item.isCompound,
  }));

  const counters: EvalCounters = {
    deterministic: { runs: 0, schemaValid: 0, constraintsSatisfied: 0 },
    llmFirst: { runs: 0, schemaValid: 0, constraintsSatisfied: 0 },
    llmFinal: { runs: 0, schemaValid: 0, constraintsSatisfied: 0 },
    llmRuns: 0,
    repairRuns: 0,
    fallbackRuns: 0,
  };

  const scenarioRows: Array<Record<string, unknown>> = [];
  const llmEnabled = Boolean(process.env.OPENAI_API_KEY?.trim());
  const startDate = nextMondayUtc();

  for (const scenario of SCENARIOS) {
    const parsedConstraintResult = await parseNaturalLanguageConstraints({
      requestText: scenario.naturalLanguageRequest,
      context: {
        goalType: scenario.goalType,
        experienceLevel: scenario.experienceLevel,
        daysPerWeek: scenario.daysPerWeek,
        sessionDurationMin: scenario.sessionDurationMin,
        equipment: scenario.equipment,
        injuryNotes: scenario.injuryNotes,
      },
    });
    const mergedConstraints = mergeStructuredConstraints(
      undefined,
      parsedConstraintResult.constraints,
    );
    const maxSessionDuration = mergedConstraints.mergedStructured.maxSessionDurationMin;
    const effectiveSessionDuration =
      maxSessionDuration == null
        ? scenario.sessionDurationMin
        : Math.max(30, Math.min(scenario.sessionDurationMin, maxSessionDuration));

    const baseInput: PlanGenerationInput = {
      userId: `eval-${scenario.id}`,
      profileSnapshot: {
        goalType: scenario.goalType,
        experienceLevel: scenario.experienceLevel,
        daysPerWeek: scenario.daysPerWeek,
        sessionDurationMin: effectiveSessionDuration,
        availableWeekdays: scenario.availableWeekdays,
        equipment: scenario.equipment,
        injuryNotes: mergeInjuryNotes(
          scenario.injuryNotes,
          mergedConstraints.mergedStructured.injuryConcerns,
        ),
        constraints: mergedConstraints.mergedConstraints,
      },
      options: {
        name: `Eval ${scenario.id}`,
        startDate,
        weeksCount: 4,
        enableLlmEnhancement: llmEnabled,
        naturalLanguageRequest: scenario.naturalLanguageRequest,
      },
      exercisePoolVersion: "seed-v1",
    };

    const deterministic = generateDeterministicPlan(
      baseInput,
      exercisePool,
      "eval-deterministic-v1",
    ).output;
    const deterministicSchemaOk = validatePlanGenerationOutput(deterministic).length === 0;
    const deterministicHardIssues = validateHardPlanConstraints(
      baseInput,
      deterministic,
      exercisePool,
    );
    const deterministicConstraintsOk = deterministicHardIssues.length === 0;

    counters.deterministic.runs += 1;
    counters.deterministic.schemaValid += deterministicSchemaOk ? 1 : 0;
    counters.deterministic.constraintsSatisfied += deterministicConstraintsOk ? 1 : 0;

    let llmSchemaOk = false;
    let llmConstraintsOk = false;
    let finalSchemaOk = deterministicSchemaOk;
    let finalConstraintsOk = deterministicConstraintsOk;
    let repairsApplied = 0;
    let fallbackUsed = false;
    let llmError: string | null = null;

    if (llmEnabled) {
      counters.llmRuns += 1;
      counters.llmFirst.runs += 1;
      counters.llmFinal.runs += 1;

      try {
        const llmOutput = await generatePlanWithLlmPrimary(
          {
            ...baseInput,
            options: {
              ...baseInput.options,
              enableLlmEnhancement: true,
            },
          },
          exercisePool,
          deterministic,
        );
        llmSchemaOk = validatePlanGenerationOutput(llmOutput).length === 0;
        const llmIssues = validateHardPlanConstraints(baseInput, llmOutput, exercisePool);
        llmConstraintsOk = llmIssues.length === 0;

        if (!llmConstraintsOk) {
          const repaired = applyAutomaticPlanRepairs({
            input: baseInput,
            output: llmOutput,
            exercisePool,
          });
          repairsApplied = repaired.changes.length;
          if (repairsApplied > 0) {
            counters.repairRuns += 1;
          }

          const repairedIssues = validateHardPlanConstraints(
            baseInput,
            repaired.output,
            exercisePool,
          );
          if (repairedIssues.length === 0) {
            finalSchemaOk = validatePlanGenerationOutput(repaired.output).length === 0;
            finalConstraintsOk = true;
          } else {
            fallbackUsed = true;
            counters.fallbackRuns += 1;
            finalSchemaOk = deterministicSchemaOk;
            finalConstraintsOk = deterministicConstraintsOk;
          }
        } else {
          finalSchemaOk = llmSchemaOk;
          finalConstraintsOk = true;
        }
      } catch (error) {
        fallbackUsed = true;
        counters.fallbackRuns += 1;
        llmError = error instanceof Error ? error.message : String(error);
        finalSchemaOk = deterministicSchemaOk;
        finalConstraintsOk = deterministicConstraintsOk;
      }

      counters.llmFirst.schemaValid += llmSchemaOk ? 1 : 0;
      counters.llmFirst.constraintsSatisfied += llmConstraintsOk ? 1 : 0;
      counters.llmFinal.schemaValid += finalSchemaOk ? 1 : 0;
      counters.llmFinal.constraintsSatisfied += finalConstraintsOk ? 1 : 0;
    }

    scenarioRows.push({
      scenario: scenario.id,
      deterministicSchemaValid: deterministicSchemaOk,
      deterministicConstraintsSatisfied: deterministicConstraintsOk,
      llmEnabled,
      llmFirstSchemaValid: llmEnabled ? llmSchemaOk : null,
      llmFirstConstraintsSatisfied: llmEnabled ? llmConstraintsOk : null,
      repairsApplied,
      fallbackUsed,
      parseRequested: parsedConstraintResult.requested,
      parseAppliedFields: parsedConstraintResult.appliedFields,
      llmError,
    });
  }

  const report = {
    generatedAt: new Date().toISOString(),
    scenarios: SCENARIOS.length,
    llmEnabled,
    metrics: {
      deterministic: {
        schemaValidRate: rate(
          counters.deterministic.schemaValid,
          counters.deterministic.runs,
        ),
        constraintSatisfactionRate: rate(
          counters.deterministic.constraintsSatisfied,
          counters.deterministic.runs,
        ),
      },
      llmFirst: llmEnabled
        ? {
            schemaValidRate: rate(counters.llmFirst.schemaValid, counters.llmFirst.runs),
            constraintSatisfactionRate: rate(
              counters.llmFirst.constraintsSatisfied,
              counters.llmFirst.runs,
            ),
          }
        : null,
      llmFinal: llmEnabled
        ? {
            schemaValidRate: rate(counters.llmFinal.schemaValid, counters.llmFinal.runs),
            constraintSatisfactionRate: rate(
              counters.llmFinal.constraintsSatisfied,
              counters.llmFinal.runs,
            ),
          }
        : null,
      repairRate: llmEnabled ? rate(counters.repairRuns, counters.llmRuns) : null,
      fallbackRate: llmEnabled ? rate(counters.fallbackRuns, counters.llmRuns) : null,
    },
    details: scenarioRows,
  };

  console.log("EVAL_PLANNING_OK");
  console.log(JSON.stringify(report, null, 2));
}

main()
  .catch((error) => {
    console.error("EVAL_PLANNING_FAIL");
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
