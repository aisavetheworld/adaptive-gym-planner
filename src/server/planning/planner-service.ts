import {
  PlanStatus,
  Prisma,
  type Exercise,
} from "@prisma/client";
import { randomUUID } from "node:crypto";
import { prisma } from "../../lib/prisma";
import { withBestEffortTransaction, type DbClient } from "../../lib/tx";
import {
  validatePlanGenerationInput,
  type PlanGenerationInput,
  type PlanGenerationOutput,
} from "../../planning/contracts";
import { generateDeterministicPlan } from "./deterministic-planner";
import { generatePlanWithLlmPrimary } from "./llm-primary-planner";
import {
  applyAutomaticPlanRepairs,
  validateHardPlanConstraints,
  type HardValidationIssue,
} from "./plan-hard-validator";

type PersistOptions = {
  activateAfterCreate?: boolean;
  engineVersion?: string;
};

export async function generatePlanForUser(
  input: PlanGenerationInput,
  options: PersistOptions = {},
): Promise<{ planId: string; output: PlanGenerationOutput }> {
  const issues = validatePlanGenerationInput(input);
  if (issues.length > 0) {
    throw new Error(`Invalid plan input: ${issues.map((item) => item.code).join(", ")}`);
  }

  const exercises = await prisma.exercise.findMany({
    where: { isActive: true },
    orderBy: { slug: "asc" },
  });

  const deterministicPool = toDeterministicPool(exercises);
  const generated = generateDeterministicPlan(
    input,
    deterministicPool,
    options.engineVersion ?? "deterministic-v1",
  );
  const deterministicValidated = enforceHardConstraints({
    input,
    output: generated.output,
    exercisePool: deterministicPool,
  });
  if (deterministicValidated.issues.length > 0) {
    throw new Error(
      `Deterministic plan failed hard constraints: ${deterministicValidated.issues
        .map((item) => item.code)
        .join(", ")}`,
    );
  }

  let finalizedOutput: PlanGenerationOutput = deterministicValidated.output;
  let finalizedRepairChanges = deterministicValidated.repairChanges;
  let finalizedPath: PlanGenerationOutput["generationMeta"]["planningPath"] =
    deterministicValidated.repairChanges.length > 0
      ? "DETERMINISTIC_REPAIRED"
      : "DETERMINISTIC";
  let llmFailureReason: string | null = null;

  if (input.options.enableLlmEnhancement) {
    try {
      const llmPrimary = await generatePlanWithLlmPrimary(
        input,
        deterministicPool,
        deterministicValidated.output,
      );
      const llmValidated = enforceHardConstraints({
        input,
        output: llmPrimary,
        exercisePool: deterministicPool,
      });

      if (llmValidated.issues.length === 0) {
        finalizedOutput = llmValidated.output;
        finalizedRepairChanges = llmValidated.repairChanges;
        finalizedPath = llmValidated.repairChanges.length > 0 ? "LLM_FIRST_REPAIRED" : "LLM_FIRST";
      } else {
        const llmRetry = await generatePlanWithLlmPrimary(
          input,
          deterministicPool,
          deterministicValidated.output,
          { repairIssues: llmValidated.issues },
        );
        const llmRetryValidated = enforceHardConstraints({
          input,
          output: llmRetry,
          exercisePool: deterministicPool,
        });

        if (llmRetryValidated.issues.length === 0) {
          finalizedOutput = llmRetryValidated.output;
          finalizedOutput.generationMeta.warnings.push(
            "LLM retry succeeded after initial hard-validation failure.",
          );
          finalizedRepairChanges = llmRetryValidated.repairChanges;
          finalizedPath =
            llmRetryValidated.repairChanges.length > 0 ? "LLM_FIRST_REPAIRED" : "LLM_FIRST";
        } else {
          finalizedOutput = structuredClone(deterministicValidated.output);
          finalizedOutput.plan.generatorMode = "DETERMINISTIC";
          finalizedOutput.generationMeta.llmUsed = false;
          finalizedOutput.generationMeta.llmModel = undefined;
          finalizedOutput.generationMeta.fallbackUsed = true;
          finalizedOutput.generationMeta.warnings.push(
            "LLM primary and retry outputs failed hard constraints. Used deterministic fallback.",
          );
          finalizedOutput.generationMeta.warnings.push(
            ...llmRetryValidated.issues
              .slice(0, 8)
              .map((item) => `hard-validation: ${item.code}`),
          );
          finalizedRepairChanges = deterministicValidated.repairChanges;
          finalizedPath = "LLM_FALLBACK";
          llmFailureReason = "LLM output failed hard-validation after retry.";
        }
      }
    } catch (error) {
      finalizedOutput = structuredClone(deterministicValidated.output);
      finalizedOutput.plan.generatorMode = "DETERMINISTIC";
      finalizedOutput.generationMeta.llmUsed = false;
      finalizedOutput.generationMeta.llmModel = undefined;
      finalizedOutput.generationMeta.fallbackUsed = true;
      finalizedOutput.generationMeta.warnings.push(
        `LLM primary generation failed. Used deterministic output. (${toErrorText(error)})`,
      );
      finalizedRepairChanges = deterministicValidated.repairChanges;
      finalizedPath = "LLM_FALLBACK";
      llmFailureReason = toErrorText(error);
    }
  }

  appendRepairWarnings(finalizedOutput, finalizedRepairChanges);
  finalizedOutput.generationMeta.planningPath = finalizedPath;
  finalizedOutput.generationMeta.repairsApplied = finalizedRepairChanges.length;
  finalizedOutput.generationMeta.fallbackUsed = finalizedPath === "LLM_FALLBACK";
  finalizedOutput.generationMeta.generationSummary = buildGenerationSummary({
    planningPath: finalizedPath,
    repairsApplied: finalizedRepairChanges.length,
    llmEnabled: input.options.enableLlmEnhancement,
    llmUsed: finalizedOutput.generationMeta.llmUsed,
    llmFailureReason,
  });

  const finalHardIssues = validateHardPlanConstraints(input, finalizedOutput, deterministicPool);
  if (finalHardIssues.length > 0) {
    throw new Error(
      `Final plan failed hard constraints and cannot be persisted: ${finalHardIssues
        .map((item) => item.code)
        .join(", ")}`,
    );
  }

  const planId = await withBestEffortTransaction(async (tx) => {
    const createdPlan = await persistPlanTree(tx, input.userId, finalizedOutput);

    await tx.planGenerationRun.create({
      data: {
        planId: createdPlan.id,
        engineVersion: finalizedOutput.generationMeta.engineVersion,
        generatorMode: finalizedOutput.plan.generatorMode,
        inputSnapshot: input as unknown as Prisma.InputJsonValue,
        outputSnapshot: finalizedOutput as unknown as Prisma.InputJsonValue,
        llmUsed: finalizedOutput.generationMeta.llmUsed,
        validationPassed: finalizedOutput.generationMeta.validationPassed,
        validationIssues: finalizedOutput.generationMeta.validationPassed
          ? undefined
          : (finalizedOutput.generationMeta.warnings as unknown as Prisma.InputJsonValue),
        fallbackUsed: finalizedOutput.generationMeta.fallbackUsed,
      },
    });

    if (options.activateAfterCreate) {
      await activatePlan(tx, input.userId, createdPlan.id);
    }

    return createdPlan.id;
  });

  return {
    planId,
    output: finalizedOutput,
  };
}

export async function activatePlanForUser(userId: string, planId: string): Promise<void> {
  await withBestEffortTransaction(async (tx) => {
    await activatePlan(tx, userId, planId);
  });
}

async function activatePlan(
  tx: DbClient,
  userId: string,
  planId: string,
): Promise<void> {
  const plan = await tx.trainingPlan.findUnique({
    where: { id: planId },
    select: { id: true, userId: true },
  });

  if (!plan || plan.userId !== userId) {
    throw new Error("Plan not found for current user");
  }

  const user = await tx.user.findUnique({
    where: { id: userId },
    select: { activePlanId: true },
  });

  if (!user) {
    throw new Error("User not found");
  }

  if (user.activePlanId && user.activePlanId !== planId) {
    await tx.trainingPlan.update({
      where: { id: user.activePlanId },
      data: {
        status: PlanStatus.COMPLETED,
      },
    });
  }

  await tx.trainingPlan.update({
    where: { id: planId },
    data: {
      status: PlanStatus.ACTIVE,
      activatedAt: new Date(),
    },
  });

  await tx.user.update({
    where: { id: userId },
    data: {
      activePlanId: planId,
    },
  });
}

async function persistPlanTree(
  tx: DbClient,
  userId: string,
  output: PlanGenerationOutput,
): Promise<{ id: string }> {
  const plan = await tx.trainingPlan.create({
    data: {
      userId,
      name: output.plan.name,
      status: PlanStatus.DRAFT,
      goalType: output.plan.goalType,
      experienceLevel: output.plan.experienceLevel,
      startDate: new Date(`${output.plan.startDate}T00:00:00.000Z`),
      endDate: new Date(`${output.plan.endDate}T00:00:00.000Z`),
      weeksCount: output.plan.weeksCount,
      generatorMode: output.plan.generatorMode,
    },
  });

  const weekRows: Prisma.TrainingWeekCreateManyInput[] = [];
  const dayRows: Prisma.WorkoutDayCreateManyInput[] = [];
  const exerciseRows: Prisma.WorkoutExerciseCreateManyInput[] = [];

  for (const week of output.plan.weeks) {
    const weekId = randomUUID();
    weekRows.push({
      id: weekId,
      planId: plan.id,
      weekNumber: week.weekNumber,
      startDate: new Date(`${week.startDate}T00:00:00.000Z`),
      endDate: new Date(`${week.endDate}T00:00:00.000Z`),
      isDeload: week.isDeload,
      focus: week.focus,
    });

    for (const day of week.days) {
      const dayId = randomUUID();
      dayRows.push({
        id: dayId,
        weekId,
        dayNumber: day.dayNumber,
        scheduledDate: new Date(`${day.scheduledDate}T00:00:00.000Z`),
        title: day.title,
        estimatedDurationMin: day.estimatedDurationMin,
      });

      for (const exercise of day.exercises) {
        exerciseRows.push({
          id: randomUUID(),
          workoutDayId: dayId,
          exerciseId: exercise.exerciseId,
          orderIndex: exercise.orderIndex,
          setsPlanned: exercise.setsPlanned,
          repsMin: exercise.repsMin,
          repsMax: exercise.repsMax,
          targetRpeMin: toDecimal(exercise.targetRpeMin),
          targetRpeMax: toDecimal(exercise.targetRpeMax),
          restSeconds: exercise.restSeconds,
          substitutionGroup: exercise.substitutionGroup,
          isOptional: exercise.isOptional ?? false,
          notes: exercise.notes,
        });
      }
    }
  }

  if (weekRows.length > 0) {
    await tx.trainingWeek.createMany({ data: weekRows });
  }

  if (dayRows.length > 0) {
    await tx.workoutDay.createMany({ data: dayRows });
  }

  if (exerciseRows.length > 0) {
    await tx.workoutExercise.createMany({ data: exerciseRows });
  }

  return { id: plan.id };
}

function toDeterministicPool(exercises: Exercise[]) {
  return exercises.map((exercise) => ({
    id: exercise.id,
    name: exercise.name,
    movementPattern: exercise.movementPattern,
    equipmentType: exercise.equipmentType,
    difficulty: exercise.difficulty,
    isCompound: exercise.isCompound,
  }));
}

function toDecimal(value: number): Prisma.Decimal {
  return new Prisma.Decimal(value);
}

function toErrorText(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return "unknown";
}

function enforceHardConstraints(params: {
  input: PlanGenerationInput;
  output: PlanGenerationOutput;
  exercisePool: ReturnType<typeof toDeterministicPool>;
}): {
  output: PlanGenerationOutput;
  issues: HardValidationIssue[];
  repairChanges: string[];
} {
  const firstIssues = validateHardPlanConstraints(
    params.input,
    params.output,
    params.exercisePool,
  );
  if (firstIssues.length === 0) {
    return {
      output: params.output,
      issues: [],
      repairChanges: [],
    };
  }

  const repaired = applyAutomaticPlanRepairs({
    input: params.input,
    output: params.output,
    exercisePool: params.exercisePool,
  });
  const secondIssues = validateHardPlanConstraints(
    params.input,
    repaired.output,
    params.exercisePool,
  );

  if (secondIssues.length === 0) {
    return {
      output: repaired.output,
      issues: [],
      repairChanges: repaired.changes,
    };
  }

  return {
    output: params.output,
    issues: secondIssues,
    repairChanges: repaired.changes,
  };
}

function appendRepairWarnings(output: PlanGenerationOutput, repairChanges: string[]): void {
  if (repairChanges.length === 0) {
    return;
  }

  output.generationMeta.warnings.push(
    `Auto-repair applied ${repairChanges.length} adjustment(s) to satisfy hard constraints.`,
  );
}

function buildGenerationSummary(params: {
  planningPath: PlanGenerationOutput["generationMeta"]["planningPath"];
  repairsApplied: number;
  llmEnabled: boolean;
  llmUsed: boolean;
  llmFailureReason: string | null;
}): string {
  const base =
    params.planningPath === "DETERMINISTIC"
      ? "Deterministic baseline persisted."
      : params.planningPath === "DETERMINISTIC_REPAIRED"
        ? "Deterministic baseline persisted after auto-repair."
        : params.planningPath === "LLM_FIRST"
          ? "LLM-first draft passed hard validation and was persisted."
          : params.planningPath === "LLM_FIRST_REPAIRED"
            ? "LLM-first draft required auto-repair before persistence."
            : "LLM path failed validation/reliability checks. Deterministic fallback persisted.";

  const repairText =
    params.repairsApplied > 0
      ? ` Repairs applied: ${params.repairsApplied}.`
      : " Repairs applied: 0.";

  const llmText =
    params.llmEnabled
      ? params.llmUsed
        ? " LLM mode: used."
        : " LLM mode: attempted but not used in final output."
      : " LLM mode: disabled.";

  const failureText =
    params.planningPath === "LLM_FALLBACK" && params.llmFailureReason
      ? ` Fallback reason: ${params.llmFailureReason}.`
      : "";

  return `${base}${repairText}${llmText}${failureText}`;
}
