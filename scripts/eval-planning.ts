import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildPlanGenerationInputFromBenchmarkCase,
  classifyBenchmarkFailure,
  collectBenchmarkIssueCodes,
  evaluateBenchmarkPlan,
  nextMondayUtc,
  parseNormalizedExercisePool,
  parsePlanningBenchmarkDataset,
  rate,
  type BenchmarkFailureCategory,
  type BenchmarkPlanEvaluation,
  type PlanningBenchmarkCase,
} from "../src/eval/planning-benchmark";
import { getLlmProviderDiagnostics } from "../src/server/llm/provider-diagnostics";
import { generateDeterministicPlan } from "../src/server/planning/deterministic-planner";
import { generatePlanWithLlmPrimary } from "../src/server/planning/llm-primary-planner";
import {
  applyAutomaticPlanRepairs,
  validateHardPlanConstraints,
} from "../src/server/planning/plan-hard-validator";
import {
  mergeStructuredConstraints,
  parseNaturalLanguageConstraints,
  type NaturalLanguageConstraintParseResult,
} from "../src/server/planning/natural-language-constraints";

type PathCounters = {
  runs: number;
  schemaValid: number;
  constraintSatisfied: number;
};

type ParsingCounters = {
  requested: number;
  parsed: number;
  appliedFieldsTotal: number;
};

type TagAggregate = {
  cases: number;
  deterministicSatisfied: number;
  llmRawSatisfied: number;
  finalSatisfied: number;
  fallbacks: number;
};

type PerCaseRow = {
  caseId: string;
  title: string;
  tags: string;
  parseRequested: boolean;
  parseSuccess: boolean;
  parseAppliedFields: number;
  parseDurationMs: number;
  deterministicSchemaValid: boolean;
  deterministicConstraintSatisfied: boolean;
  deterministicDurationMs: number | null;
  llmRawSchemaValid: boolean | null;
  llmRawConstraintSatisfied: boolean | null;
  llmRawDurationMs: number | null;
  finalSchemaValid: boolean;
  finalConstraintSatisfied: boolean;
  finalPlanningPath: string;
  repairsApplied: number;
  fallbackUsed: boolean;
  deterministicIssueCount: number;
  llmRawIssueCount: number | null;
  finalIssueCount: number;
  deterministicFailureCategory: BenchmarkFailureCategory;
  llmRawFailureCategory: BenchmarkFailureCategory;
  finalFailureCategory: BenchmarkFailureCategory;
  deterministicIssueCodes: string;
  llmRawIssueCodes: string;
  finalIssueCodes: string;
  totalCaseDurationMs: number;
  llmError: string | null;
};

type LatencyCounters = {
  parseMsTotal: number;
  parseRuns: number;
  deterministicMsTotal: number;
  deterministicRuns: number;
  llmRawMsTotal: number;
  llmRawRuns: number;
  totalCaseMsTotal: number;
  totalCaseRuns: number;
};

type ThresholdCheck = {
  key: string;
  metric: string;
  operator: ">=" | "<=";
  actual: number;
  expected: number;
  passed: boolean;
};

type BenchmarkRuntimeConfig = {
  llmDisabledByEval: boolean;
  llmAvailable: boolean;
  llmTimeoutOverrideMs: number | null;
  originalLlmRequestTimeout: string | undefined;
};

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const CASE_DATASET_PATH = path.join(ROOT_DIR, "data", "eval", "planning-cases.v1.json");
const EXERCISE_SEED_PATH = path.join(
  ROOT_DIR,
  "data",
  "exercises",
  "normalized",
  "core-exercises.json",
);
const ARTIFACT_DIR = path.join(ROOT_DIR, "artifacts", "eval");

async function main() {
  const dataset = parsePlanningBenchmarkDataset(await readJsonFile(CASE_DATASET_PATH));
  const selectedCases = applyCaseFilters(dataset.cases);
  if (selectedCases.length === 0) {
    throw new Error("No benchmark cases selected after applying EVAL_CASE_IDS/EVAL_TAGS/EVAL_CASE_LIMIT.");
  }

  const exercisePool = parseNormalizedExercisePool(await readJsonFile(EXERCISE_SEED_PATH));
  const providerDiagnostics = getLlmProviderDiagnostics();
  const runtimeConfig = applyBenchmarkRuntimeConfig(providerDiagnostics);
  const llmAvailable = runtimeConfig.llmAvailable;
  const startDate = nextMondayUtc();

  const parsingCounters: ParsingCounters = {
    requested: 0,
    parsed: 0,
    appliedFieldsTotal: 0,
  };
  const deterministicCounters: PathCounters = {
    runs: 0,
    schemaValid: 0,
    constraintSatisfied: 0,
  };
  const llmRawCounters: PathCounters = {
    runs: 0,
    schemaValid: 0,
    constraintSatisfied: 0,
  };
  const finalCounters: PathCounters = {
    runs: 0,
    schemaValid: 0,
    constraintSatisfied: 0,
  };
  const pathDistribution = new Map<string, number>();
  const tagAggregates = new Map<string, TagAggregate>();
  const perCaseRows: PerCaseRow[] = [];
  const deterministicFailureCategories = new Map<string, number>();
  const llmRawFailureCategories = new Map<string, number>();
  const finalFailureCategories = new Map<string, number>();
  const deterministicIssueCodeCounts = new Map<string, number>();
  const llmRawIssueCodeCounts = new Map<string, number>();
  const finalIssueCodeCounts = new Map<string, number>();
  const llmErrorCategories = new Map<string, number>();
  const latencyCounters: LatencyCounters = {
    parseMsTotal: 0,
    parseRuns: 0,
    deterministicMsTotal: 0,
    deterministicRuns: 0,
    llmRawMsTotal: 0,
    llmRawRuns: 0,
    totalCaseMsTotal: 0,
    totalCaseRuns: 0,
  };

  let llmRuns = 0;
  let repairRuns = 0;
  let repairsAppliedTotal = 0;
  let fallbackRuns = 0;
  let improvedVsDeterministic = 0;
  let regressedVsDeterministic = 0;

  for (const benchmarkCase of selectedCases) {
    const caseStartedAt = Date.now();
    const parseStartedAt = Date.now();
    const parsedConstraintResult = runtimeConfig.llmDisabledByEval
      ? buildDisabledParseResult(benchmarkCase.naturalLanguageRequest)
      : await parseNaturalLanguageConstraints({
          requestText: benchmarkCase.naturalLanguageRequest,
          context: {
            goalType: benchmarkCase.profile.goalType,
            experienceLevel: benchmarkCase.profile.experienceLevel,
            daysPerWeek: benchmarkCase.profile.daysPerWeek,
            sessionDurationMin: benchmarkCase.profile.sessionDurationMin,
            equipment: benchmarkCase.profile.equipment,
            injuryNotes: benchmarkCase.profile.injuryNotes,
          },
        });
    const parseDurationMs = Date.now() - parseStartedAt;

    parsingCounters.requested += parsedConstraintResult.requested ? 1 : 0;
    parsingCounters.parsed += parsedConstraintResult.parsed ? 1 : 0;
    parsingCounters.appliedFieldsTotal += parsedConstraintResult.appliedFields;
    latencyCounters.parseMsTotal += parseDurationMs;
    latencyCounters.parseRuns += 1;

    const mergedConstraints = mergeStructuredConstraints(
      undefined,
      parsedConstraintResult.constraints,
    );
    const baseInput = buildPlanGenerationInputFromBenchmarkCase({
      benchmarkCase,
      startDate,
      parsedConstraintResult,
      mergedConstraints: {
        mergedConstraints: mergedConstraints.mergedConstraints,
        mergedStructured: {
          injuryConcerns: mergedConstraints.mergedStructured.injuryConcerns,
          maxSessionDurationMin: mergedConstraints.mergedStructured.maxSessionDurationMin,
        },
      },
      enableLlmEnhancement: llmAvailable,
      exercisePoolVersion: "normalized-core-exercises-v1",
    });

    try {
      const deterministicStartedAt = Date.now();
      const deterministicOutput = generateDeterministicPlan(
        baseInput,
        exercisePool,
        "eval-deterministic-v2",
      ).output;
      const deterministicDurationMs = Date.now() - deterministicStartedAt;
      const deterministicEvaluation = evaluateBenchmarkPlan({
        benchmarkCase,
        input: baseInput,
        output: deterministicOutput,
        exercisePool,
      });
      const deterministicFailureCategory = classifyBenchmarkFailure({
        evaluation: deterministicEvaluation,
      });
      const deterministicIssueCodes = collectBenchmarkIssueCodes({
        evaluation: deterministicEvaluation,
      });
      updateCounters(deterministicCounters, deterministicEvaluation);
      latencyCounters.deterministicMsTotal += deterministicDurationMs;
      latencyCounters.deterministicRuns += 1;
      incrementCounter(deterministicFailureCategories, deterministicFailureCategory);
      incrementMany(deterministicIssueCodeCounts, deterministicIssueCodes);

      let llmRawEvaluation: BenchmarkPlanEvaluation | null = null;
      let finalEvaluation = deterministicEvaluation;
      let finalPlanningPath = "DETERMINISTIC";
      let repairsApplied = 0;
      let fallbackUsed = false;
      let llmError: string | null = null;
      let llmRawDurationMs: number | null = null;
      let llmStartedAt: number | null = null;

      if (llmAvailable) {
        llmRuns += 1;
        llmRawCounters.runs += 1;

        try {
          llmStartedAt = Date.now();
          const llmOutput = await generatePlanWithLlmPrimary(
            {
              ...baseInput,
              options: {
                ...baseInput.options,
                enableLlmEnhancement: true,
              },
            },
            exercisePool,
            deterministicOutput,
          );
          llmRawDurationMs = Date.now() - llmStartedAt;
          latencyCounters.llmRawMsTotal += llmRawDurationMs;
          latencyCounters.llmRawRuns += 1;

          llmRawEvaluation = evaluateBenchmarkPlan({
            benchmarkCase,
            input: baseInput,
            output: llmOutput,
            exercisePool,
          });
          llmRawCounters.schemaValid += llmRawEvaluation.schemaValid ? 1 : 0;
          llmRawCounters.constraintSatisfied += llmRawEvaluation.constraintSatisfaction ? 1 : 0;

          const llmHardIssues = validateHardPlanConstraints(baseInput, llmOutput, exercisePool);
          if (llmHardIssues.length === 0) {
            finalEvaluation = llmRawEvaluation;
            finalPlanningPath = "LLM_FIRST";
          } else {
            const repaired = applyAutomaticPlanRepairs({
              input: baseInput,
              output: llmOutput,
              exercisePool,
            });
            repairsApplied = repaired.changes.length;
            repairsAppliedTotal += repairsApplied;
            if (repairsApplied > 0) {
              repairRuns += 1;
            }

            const repairedHardIssues = validateHardPlanConstraints(
              baseInput,
              repaired.output,
              exercisePool,
            );
            if (repairedHardIssues.length === 0) {
              finalEvaluation = evaluateBenchmarkPlan({
                benchmarkCase,
                input: baseInput,
                output: repaired.output,
                exercisePool,
              });
              finalPlanningPath =
                repairsApplied > 0 ? "LLM_FIRST_REPAIRED" : "LLM_FIRST";
            } else {
              fallbackUsed = true;
              fallbackRuns += 1;
              finalEvaluation = deterministicEvaluation;
              finalPlanningPath = "LLM_FALLBACK";
            }
          }
        } catch (error) {
          if (llmStartedAt != null) {
            llmRawDurationMs = Date.now() - llmStartedAt;
            latencyCounters.llmRawMsTotal += llmRawDurationMs;
            latencyCounters.llmRawRuns += 1;
          }
          fallbackUsed = true;
          fallbackRuns += 1;
          llmError = toErrorText(error);
          finalEvaluation = deterministicEvaluation;
          finalPlanningPath = "LLM_FALLBACK";
        }
      }

      const llmRawFailureCategory = llmAvailable
        ? classifyBenchmarkFailure({
            evaluation: llmRawEvaluation,
            errorText: llmError,
          })
        : "not_run";
      const llmRawIssueCodes = llmAvailable
        ? collectBenchmarkIssueCodes({
            evaluation: llmRawEvaluation,
            errorText: llmError,
          })
        : [];
      const finalFailureCategory = classifyBenchmarkFailure({
        evaluation: finalEvaluation,
      });
      const finalIssueCodes = collectBenchmarkIssueCodes({
        evaluation: finalEvaluation,
      });

      updateCounters(finalCounters, finalEvaluation);
      incrementCounter(llmRawFailureCategories, llmRawFailureCategory);
      incrementMany(llmRawIssueCodeCounts, llmRawIssueCodes);
      incrementCounter(finalFailureCategories, finalFailureCategory);
      incrementMany(finalIssueCodeCounts, finalIssueCodes);
      if (llmError) {
        incrementCounter(llmErrorCategories, categorizeRuntimeError(llmError));
      }
      pathDistribution.set(
        finalPlanningPath,
        (pathDistribution.get(finalPlanningPath) ?? 0) + 1,
      );
      updateTagAggregates(tagAggregates, benchmarkCase, {
        deterministic: deterministicEvaluation,
        llmRaw: llmRawEvaluation,
        final: finalEvaluation,
        fallbackUsed,
      });

      if (finalEvaluation.constraintSatisfaction && !deterministicEvaluation.constraintSatisfaction) {
        improvedVsDeterministic += 1;
      }
      if (!finalEvaluation.constraintSatisfaction && deterministicEvaluation.constraintSatisfaction) {
        regressedVsDeterministic += 1;
      }

      perCaseRows.push({
        caseId: benchmarkCase.id,
        title: benchmarkCase.title,
        tags: benchmarkCase.tags.join("|"),
        parseRequested: parsedConstraintResult.requested,
        parseSuccess: parsedConstraintResult.parsed,
        parseAppliedFields: parsedConstraintResult.appliedFields,
        parseDurationMs,
        deterministicSchemaValid: deterministicEvaluation.schemaValid,
        deterministicConstraintSatisfied: deterministicEvaluation.constraintSatisfaction,
        deterministicDurationMs,
        llmRawSchemaValid: llmRawEvaluation?.schemaValid ?? null,
        llmRawConstraintSatisfied: llmRawEvaluation?.constraintSatisfaction ?? null,
        llmRawDurationMs,
        finalSchemaValid: finalEvaluation.schemaValid,
        finalConstraintSatisfied: finalEvaluation.constraintSatisfaction,
        finalPlanningPath,
        repairsApplied,
        fallbackUsed,
        deterministicIssueCount: deterministicEvaluation.issueMessages.length,
        llmRawIssueCount: llmRawEvaluation?.issueMessages.length ?? null,
        finalIssueCount: finalEvaluation.issueMessages.length,
        deterministicFailureCategory,
        llmRawFailureCategory,
        finalFailureCategory,
        deterministicIssueCodes: deterministicIssueCodes.join("|"),
        llmRawIssueCodes: llmRawIssueCodes.join("|"),
        finalIssueCodes: finalIssueCodes.join("|"),
        totalCaseDurationMs: Date.now() - caseStartedAt,
        llmError,
      });
      latencyCounters.totalCaseMsTotal += Date.now() - caseStartedAt;
      latencyCounters.totalCaseRuns += 1;
    } catch (error) {
      const generationError = toErrorText(error);
      const failedEvaluation = buildGenerationErrorEvaluation(generationError);
      updateCounters(deterministicCounters, failedEvaluation);
      updateCounters(finalCounters, failedEvaluation);
      incrementCounter(deterministicFailureCategories, "generation_error");
      incrementMany(deterministicIssueCodeCounts, ["GENERATION_ERROR"]);
      incrementCounter(finalFailureCategories, "generation_error");
      incrementMany(finalIssueCodeCounts, ["GENERATION_ERROR"]);
      pathDistribution.set(
        "DETERMINISTIC_ERROR",
        (pathDistribution.get("DETERMINISTIC_ERROR") ?? 0) + 1,
      );
      updateTagAggregates(tagAggregates, benchmarkCase, {
        deterministic: failedEvaluation,
        llmRaw: null,
        final: failedEvaluation,
        fallbackUsed: false,
      });

      perCaseRows.push({
        caseId: benchmarkCase.id,
        title: benchmarkCase.title,
        tags: benchmarkCase.tags.join("|"),
        parseRequested: parsedConstraintResult.requested,
        parseSuccess: parsedConstraintResult.parsed,
        parseAppliedFields: parsedConstraintResult.appliedFields,
        parseDurationMs,
        deterministicSchemaValid: false,
        deterministicConstraintSatisfied: false,
        deterministicDurationMs: null,
        llmRawSchemaValid: null,
        llmRawConstraintSatisfied: null,
        llmRawDurationMs: null,
        finalSchemaValid: false,
        finalConstraintSatisfied: false,
        finalPlanningPath: "DETERMINISTIC_ERROR",
        repairsApplied: 0,
        fallbackUsed: false,
        deterministicIssueCount: failedEvaluation.issueMessages.length,
        llmRawIssueCount: null,
        finalIssueCount: failedEvaluation.issueMessages.length,
        deterministicFailureCategory: "generation_error",
        llmRawFailureCategory: "not_run",
        finalFailureCategory: "generation_error",
        deterministicIssueCodes: "GENERATION_ERROR",
        llmRawIssueCodes: "",
        finalIssueCodes: "GENERATION_ERROR",
        totalCaseDurationMs: Date.now() - caseStartedAt,
        llmError: generationError,
      });
      latencyCounters.totalCaseMsTotal += Date.now() - caseStartedAt;
      latencyCounters.totalCaseRuns += 1;
    }
  }

  const summary = {
    generatedAt: new Date().toISOString(),
    dataset: {
      version: dataset.version,
      totalCases: dataset.cases.length,
      selectedCases: selectedCases.length,
      sourcePath: path.relative(ROOT_DIR, CASE_DATASET_PATH),
      filters: {
        caseIds: readCsvEnv("EVAL_CASE_IDS"),
        tags: readCsvEnv("EVAL_TAGS"),
        limit: readOptionalIntEnv("EVAL_CASE_LIMIT"),
      },
    },
    exercisePool: {
      size: exercisePool.length,
      sourcePath: path.relative(ROOT_DIR, EXERCISE_SEED_PATH),
    },
    llm: {
      available: llmAvailable,
      disabledByEval: runtimeConfig.llmDisabledByEval,
      configuredProvider: providerDiagnostics.configuredProvider,
      activeProvider: providerDiagnostics.activeProvider,
      configOk: providerDiagnostics.configOk,
      configMessage: providerDiagnostics.configMessage,
      modelDefault: providerDiagnostics.modelDefault,
      constraintsModelDefault: providerDiagnostics.constraintsModelDefault,
      requestTimeoutMsOverride: runtimeConfig.llmTimeoutOverrideMs,
    },
    metrics: {
      parsing: {
        requestedCases: parsingCounters.requested,
        parsedCases: parsingCounters.parsed,
        parseSuccessRate: rate(parsingCounters.parsed, parsingCounters.requested),
        averageAppliedFields:
          parsingCounters.requested > 0
            ? Number(
                (parsingCounters.appliedFieldsTotal / parsingCounters.requested).toFixed(2),
              )
            : 0,
      },
      deterministic: toPathMetricSummary(deterministicCounters),
      llmFirstRaw: llmAvailable ? toPathMetricSummary(llmRawCounters) : null,
      finalPersisted: toPathMetricSummary(finalCounters),
      repairRate: llmAvailable ? rate(repairRuns, llmRuns) : null,
      fallbackRate: llmAvailable ? rate(fallbackRuns, llmRuns) : null,
      averageRepairsApplied:
        llmAvailable && llmRuns > 0 ? Number((repairsAppliedTotal / llmRuns).toFixed(2)) : null,
      improvedVsDeterministicRate: rate(improvedVsDeterministic, selectedCases.length),
      regressedVsDeterministicRate: rate(regressedVsDeterministic, selectedCases.length),
      latencyMs: {
        averageParseMs: average(latencyCounters.parseMsTotal, latencyCounters.parseRuns),
        averageDeterministicMs: average(
          latencyCounters.deterministicMsTotal,
          latencyCounters.deterministicRuns,
        ),
        averageLlmRawMs: llmAvailable
          ? average(latencyCounters.llmRawMsTotal, latencyCounters.llmRawRuns)
          : null,
        averageTotalCaseMs: average(
          latencyCounters.totalCaseMsTotal,
          latencyCounters.totalCaseRuns,
        ),
      },
      finalPathDistribution: Object.fromEntries(
        Array.from(pathDistribution.entries()).sort(([a], [b]) => a.localeCompare(b)),
      ),
    },
    failureAnalysis: {
      deterministicFailureCategories: sortCounterObject(deterministicFailureCategories),
      llmRawFailureCategories: sortCounterObject(llmRawFailureCategories),
      finalFailureCategories: sortCounterObject(finalFailureCategories),
      deterministicIssueCodes: sortCounterObject(deterministicIssueCodeCounts),
      llmRawIssueCodes: sortCounterObject(llmRawIssueCodeCounts),
      finalIssueCodes: sortCounterObject(finalIssueCodeCounts),
      llmRuntimeErrors: sortCounterObject(llmErrorCategories),
    },
    byTag: Object.fromEntries(
      Array.from(tagAggregates.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([tag, aggregate]) => [
          tag,
          {
            cases: aggregate.cases,
            deterministicConstraintSatisfactionRate: rate(
              aggregate.deterministicSatisfied,
              aggregate.cases,
            ),
            llmRawConstraintSatisfactionRate: llmAvailable
              ? rate(aggregate.llmRawSatisfied, aggregate.cases)
              : null,
            finalConstraintSatisfactionRate: rate(
              aggregate.finalSatisfied,
              aggregate.cases,
            ),
            fallbackRate: llmAvailable ? rate(aggregate.fallbacks, aggregate.cases) : null,
          },
        ]),
    ),
  };
  const thresholds = buildThresholdSummary(summary, llmRuns);
  const summaryWithThresholds = {
    ...summary,
    thresholds,
  };

  await writeArtifacts(summaryWithThresholds, perCaseRows);
  restoreBenchmarkRuntimeConfig(runtimeConfig);

  console.log("EVAL_PLANNING_OK");
  console.log(
    JSON.stringify(
      {
        ...summaryWithThresholds,
        artifacts: {
          summaryJson: "artifacts/eval/latest-summary.json",
          perCaseCsv: "artifacts/eval/latest-per-case.csv",
          reportMd: "artifacts/eval/latest-report.md",
        },
      },
      null,
      2,
    ),
  );

  if (thresholds.enforced && !thresholds.passed) {
    console.error("EVAL_PLANNING_THRESHOLD_FAIL");
    for (const check of thresholds.failedChecks) {
      console.error(
        `${check.key}: expected ${check.metric} ${check.operator} ${check.expected}, got ${check.actual}`,
      );
    }
    process.exitCode = 1;
  }
}

function applyCaseFilters(cases: PlanningBenchmarkCase[]): PlanningBenchmarkCase[] {
  let filtered = [...cases];
  const wantedIds = new Set(readCsvEnv("EVAL_CASE_IDS"));
  const wantedTags = new Set(readCsvEnv("EVAL_TAGS"));
  const limit = readOptionalIntEnv("EVAL_CASE_LIMIT");

  if (wantedIds.size > 0) {
    filtered = filtered.filter((item) => wantedIds.has(item.id));
  }

  if (wantedTags.size > 0) {
    filtered = filtered.filter((item) => item.tags.some((tag) => wantedTags.has(tag)));
  }

  if (limit != null && limit > 0) {
    filtered = filtered.slice(0, limit);
  }

  return filtered;
}

function updateCounters(counters: PathCounters, evaluation: BenchmarkPlanEvaluation): void {
  counters.runs += 1;
  counters.schemaValid += evaluation.schemaValid ? 1 : 0;
  counters.constraintSatisfied += evaluation.constraintSatisfaction ? 1 : 0;
}

function toPathMetricSummary(counters: PathCounters) {
  return {
    runs: counters.runs,
    schemaValidRate: rate(counters.schemaValid, counters.runs),
    constraintSatisfactionRate: rate(counters.constraintSatisfied, counters.runs),
  };
}

function updateTagAggregates(
  aggregates: Map<string, TagAggregate>,
  benchmarkCase: PlanningBenchmarkCase,
  result: {
    deterministic: BenchmarkPlanEvaluation;
    llmRaw: BenchmarkPlanEvaluation | null;
    final: BenchmarkPlanEvaluation;
    fallbackUsed: boolean;
  },
): void {
  for (const tag of benchmarkCase.tags) {
    const aggregate = aggregates.get(tag) ?? {
      cases: 0,
      deterministicSatisfied: 0,
      llmRawSatisfied: 0,
      finalSatisfied: 0,
      fallbacks: 0,
    };

    aggregate.cases += 1;
    aggregate.deterministicSatisfied += result.deterministic.constraintSatisfaction ? 1 : 0;
    aggregate.llmRawSatisfied += result.llmRaw?.constraintSatisfaction ? 1 : 0;
    aggregate.finalSatisfied += result.final.constraintSatisfaction ? 1 : 0;
    aggregate.fallbacks += result.fallbackUsed ? 1 : 0;

    aggregates.set(tag, aggregate);
  }
}

async function writeArtifacts(summary: object, rows: PerCaseRow[]): Promise<void> {
  await fs.mkdir(ARTIFACT_DIR, { recursive: true });

  await fs.writeFile(
    path.join(ARTIFACT_DIR, "latest-summary.json"),
    `${JSON.stringify(summary, null, 2)}\n`,
    "utf8",
  );
  await fs.writeFile(
    path.join(ARTIFACT_DIR, "latest-per-case.csv"),
    toCsv(rows),
    "utf8",
  );
  await fs.writeFile(
    path.join(ARTIFACT_DIR, "latest-report.md"),
    buildMarkdownReport(summary, rows),
    "utf8",
  );
}

function buildMarkdownReport(summary: any, rows: PerCaseRow[]): string {
  const topFailures = rows
    .filter((item) => !item.finalConstraintSatisfied)
    .sort((a, b) => b.finalIssueCount - a.finalIssueCount)
    .slice(0, 10);
  const fallbackRows = rows.filter((item) => item.fallbackUsed);
  const tagEntries = Object.entries(summary.byTag as Record<string, any>).slice(0, 20);
  const failureAnalysis = summary.failureAnalysis as Record<string, Record<string, number>>;
  const thresholds = summary.thresholds as {
    enforced: boolean;
    passed: boolean;
    checks: ThresholdCheck[];
    failedChecks: ThresholdCheck[];
  };

  return [
    "# Planning Benchmark Report",
    "",
    `Generated: ${summary.generatedAt}`,
    `Dataset: ${summary.dataset.sourcePath} (${summary.dataset.selectedCases}/${summary.dataset.totalCases} cases)`,
    `Exercise pool: ${summary.exercisePool.sourcePath} (${summary.exercisePool.size} exercises)`,
    `LLM available: ${summary.llm.available ? "yes" : "no"}${summary.llm.activeProvider ? ` (${summary.llm.activeProvider})` : ""}`,
    "",
    "## Core Metrics",
    "",
    "| Path | Runs | Schema valid rate | Constraint satisfaction rate |",
    "| --- | ---: | ---: | ---: |",
    `| Deterministic | ${summary.metrics.deterministic.runs} | ${formatRate(summary.metrics.deterministic.schemaValidRate)} | ${formatRate(summary.metrics.deterministic.constraintSatisfactionRate)} |`,
    summary.metrics.llmFirstRaw
      ? `| LLM-first raw | ${summary.metrics.llmFirstRaw.runs} | ${formatRate(summary.metrics.llmFirstRaw.schemaValidRate)} | ${formatRate(summary.metrics.llmFirstRaw.constraintSatisfactionRate)} |`
      : `| LLM-first raw | 0 | n/a | n/a |`,
    `| Final persisted | ${summary.metrics.finalPersisted.runs} | ${formatRate(summary.metrics.finalPersisted.schemaValidRate)} | ${formatRate(summary.metrics.finalPersisted.constraintSatisfactionRate)} |`,
    "",
    "## Pipeline Metrics",
    "",
    `- Parse success rate: ${formatRate(summary.metrics.parsing.parseSuccessRate)} (${summary.metrics.parsing.parsedCases}/${summary.metrics.parsing.requestedCases})`,
    `- Repair rate: ${summary.metrics.repairRate == null ? "n/a" : formatRate(summary.metrics.repairRate)}`,
    `- Fallback rate: ${summary.metrics.fallbackRate == null ? "n/a" : formatRate(summary.metrics.fallbackRate)}`,
    `- Improved vs deterministic rate: ${formatRate(summary.metrics.improvedVsDeterministicRate)}`,
    `- Regressed vs deterministic rate: ${formatRate(summary.metrics.regressedVsDeterministicRate)}`,
    `- Avg parse latency: ${summary.metrics.latencyMs.averageParseMs} ms`,
    `- Avg deterministic latency: ${summary.metrics.latencyMs.averageDeterministicMs} ms`,
    `- Avg LLM raw latency: ${summary.metrics.latencyMs.averageLlmRawMs ?? "n/a"} ms`,
    `- Avg total case latency: ${summary.metrics.latencyMs.averageTotalCaseMs} ms`,
    "",
    "## Final Path Distribution",
    "",
    ...Object.entries(summary.metrics.finalPathDistribution as Record<string, number>).map(
      ([key, value]) => `- ${key}: ${value}`,
    ),
    "",
    "## Failure Categories",
    "",
    "| Category | Deterministic | LLM-first raw | Final persisted |",
    "| --- | ---: | ---: | ---: |",
    ...unionKeys(
      failureAnalysis.deterministicFailureCategories,
      failureAnalysis.llmRawFailureCategories,
      failureAnalysis.finalFailureCategories,
    ).map(
      (key) =>
        `| ${key} | ${failureAnalysis.deterministicFailureCategories[key] ?? 0} | ${failureAnalysis.llmRawFailureCategories[key] ?? 0} | ${failureAnalysis.finalFailureCategories[key] ?? 0} |`,
    ),
    "",
    "## Issue Code Breakdown",
    "",
    "Deterministic:",
    ...formatCounterLines(failureAnalysis.deterministicIssueCodes),
    "",
    "LLM-first raw:",
    ...formatCounterLines(failureAnalysis.llmRawIssueCodes),
    "",
    "Final persisted:",
    ...formatCounterLines(failureAnalysis.finalIssueCodes),
    "",
    "LLM runtime errors:",
    ...formatCounterLines(failureAnalysis.llmRuntimeErrors),
    "",
    "## Thresholds",
    "",
    thresholds.enforced
      ? `Enforced: ${thresholds.passed ? "pass" : "fail"}`
      : "Enforced: no",
    ...(
      thresholds.checks.length > 0
        ? [
            "| Key | Metric | Rule | Actual | Expected | Passed |",
            "| --- | --- | --- | ---: | ---: | --- |",
            ...thresholds.checks.map(
              (item) =>
                `| ${item.key} | ${item.metric} | ${item.operator} | ${item.actual} | ${item.expected} | ${item.passed ? "yes" : "no"} |`,
            ),
          ]
        : ["No threshold checks configured."]
    ),
    "",
    "## Fallback Cases",
    "",
    fallbackRows.length > 0
      ? [
          "| Case | Final path | Raw failure | Repairs | LLM error |",
          "| --- | --- | --- | ---: | --- |",
          ...fallbackRows.map(
            (item) =>
              `| ${item.caseId} | ${item.finalPlanningPath} | ${item.llmRawFailureCategory} | ${item.repairsApplied} | ${item.llmError ?? ""} |`,
          ),
        ].join("\n")
      : "No fallback cases.",
    "",
    "## Hardest Remaining Cases",
    "",
    topFailures.length > 0
      ? [
          "| Case | Final path | Final issue count | Tags |",
          "| --- | --- | ---: | --- |",
          ...topFailures.map(
            (item) =>
              `| ${item.caseId} | ${item.finalPlanningPath} | ${item.finalIssueCount} | ${item.tags} |`,
          ),
        ].join("\n")
      : "All selected cases satisfied benchmark constraints.",
    "",
    "## Tag Breakdown",
    "",
    "| Tag | Cases | Deterministic | Final persisted | Fallback rate |",
    "| --- | ---: | ---: | ---: | ---: |",
    ...tagEntries.map(
      ([tag, value]) =>
        `| ${tag} | ${value.cases} | ${formatRate(value.deterministicConstraintSatisfactionRate)} | ${formatRate(value.finalConstraintSatisfactionRate)} | ${value.fallbackRate == null ? "n/a" : formatRate(value.fallbackRate)} |`,
    ),
    "",
  ].join("\n");
}

function toCsv(rows: PerCaseRow[]): string {
  const headers = [
    "caseId",
    "title",
    "tags",
    "parseRequested",
    "parseSuccess",
    "parseAppliedFields",
    "parseDurationMs",
    "deterministicSchemaValid",
    "deterministicConstraintSatisfied",
    "deterministicDurationMs",
    "llmRawSchemaValid",
    "llmRawConstraintSatisfied",
    "llmRawDurationMs",
    "finalSchemaValid",
    "finalConstraintSatisfied",
    "finalPlanningPath",
    "repairsApplied",
    "fallbackUsed",
    "deterministicIssueCount",
    "llmRawIssueCount",
    "finalIssueCount",
    "deterministicFailureCategory",
    "llmRawFailureCategory",
    "finalFailureCategory",
    "deterministicIssueCodes",
    "llmRawIssueCodes",
    "finalIssueCodes",
    "totalCaseDurationMs",
    "llmError",
  ];

  const lines = [
    headers.join(","),
    ...rows.map((row) =>
      headers.map((header) => escapeCsvValue((row as Record<string, unknown>)[header])).join(","),
    ),
  ];

  return `${lines.join("\n")}\n`;
}

function escapeCsvValue(value: unknown): string {
  if (value == null) {
    return "";
  }

  const text = String(value);
  if (!/[",\n]/.test(text)) {
    return text;
  }

  return `"${text.replaceAll('"', '""')}"`;
}

async function readJsonFile(filePath: string): Promise<unknown> {
  const raw = await fs.readFile(filePath, "utf8");
  return JSON.parse(raw) as unknown;
}

function readCsvEnv(name: string): string[] {
  return (process.env[name] ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function readBooleanEnv(name: string): boolean {
  const raw = process.env[name]?.trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes";
}

function readOptionalIntEnv(name: string): number | null {
  const raw = process.env[name]?.trim();
  if (!raw) {
    return null;
  }

  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : null;
}

function readOptionalFloatEnv(name: string): number | null {
  const raw = process.env[name]?.trim();
  if (!raw) {
    return null;
  }

  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

function formatRate(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function average(total: number, runs: number): number {
  if (runs <= 0) {
    return 0;
  }

  return Number((total / runs).toFixed(2));
}

function incrementCounter(counter: Map<string, number>, key: string): void {
  counter.set(key, (counter.get(key) ?? 0) + 1);
}

function incrementMany(counter: Map<string, number>, keys: string[]): void {
  for (const key of new Set(keys)) {
    incrementCounter(counter, key);
  }
}

function sortCounterObject(counter: Map<string, number>): Record<string, number> {
  return Object.fromEntries(
    Array.from(counter.entries()).sort(([a], [b]) => a.localeCompare(b)),
  );
}

function unionKeys(...items: Array<Record<string, number>>): string[] {
  const keys = new Set<string>();
  for (const item of items) {
    for (const key of Object.keys(item)) {
      keys.add(key);
    }
  }
  return Array.from(keys).sort((a, b) => a.localeCompare(b));
}

function formatCounterLines(counter: Record<string, number>): string[] {
  const entries = Object.entries(counter);
  if (entries.length === 0) {
    return ["- none"];
  }

  return entries
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `- ${key}: ${value}`);
}

function categorizeRuntimeError(message: string): string {
  const text = message.toLowerCase();
  if (text.includes("timeout") || text.includes("aborted")) {
    return "timeout";
  }
  if (text.includes("openai api")) {
    return "provider_api_error";
  }
  if (text.includes("invalid llm primary output schema")) {
    return "llm_output_schema_error";
  }
  if (text.includes("unsupported llm provider")) {
    return "provider_unsupported";
  }
  return "other_runtime_error";
}

function buildDisabledParseResult(
  requestText?: string,
): NaturalLanguageConstraintParseResult {
  const requested = Boolean(requestText?.trim());

  return {
    requested,
    parsed: false,
    constraints: null,
    appliedFields: 0,
    warnings: requested
      ? ["Natural-language parsing disabled by benchmark runtime."]
      : [],
  };
}

function applyBenchmarkRuntimeConfig(providerDiagnostics: ReturnType<typeof getLlmProviderDiagnostics>): BenchmarkRuntimeConfig {
  const llmDisabledByEval = readBooleanEnv("EVAL_DISABLE_LLM");
  const llmTimeoutOverrideMs = readOptionalIntEnv("EVAL_LLM_REQUEST_TIMEOUT_MS");
  const originalLlmRequestTimeout = process.env.LLM_REQUEST_TIMEOUT_MS;

  if (!llmDisabledByEval && llmTimeoutOverrideMs != null) {
    process.env.LLM_REQUEST_TIMEOUT_MS = String(llmTimeoutOverrideMs);
  }

  return {
    llmDisabledByEval,
    llmAvailable: !llmDisabledByEval && providerDiagnostics.configOk,
    llmTimeoutOverrideMs,
    originalLlmRequestTimeout,
  };
}

function restoreBenchmarkRuntimeConfig(config: BenchmarkRuntimeConfig): void {
  if (config.originalLlmRequestTimeout == null) {
    delete process.env.LLM_REQUEST_TIMEOUT_MS;
  } else {
    process.env.LLM_REQUEST_TIMEOUT_MS = config.originalLlmRequestTimeout;
  }
}

function buildThresholdSummary(summary: {
  metrics: {
    deterministic: { schemaValidRate: number; constraintSatisfactionRate: number };
    finalPersisted: { schemaValidRate: number; constraintSatisfactionRate: number };
    fallbackRate: number | null;
  };
  failureAnalysis: {
    llmRawFailureCategories: Record<string, number>;
  };
  dataset: { selectedCases: number };
}, llmRuns: number) {
  const checks: ThresholdCheck[] = [];

  pushMinThreshold(
    checks,
    "EVAL_MIN_DETERMINISTIC_SCHEMA_RATE",
    "deterministic.schemaValidRate",
    summary.metrics.deterministic.schemaValidRate,
  );
  pushMinThreshold(
    checks,
    "EVAL_MIN_DETERMINISTIC_CONSTRAINT_RATE",
    "deterministic.constraintSatisfactionRate",
    summary.metrics.deterministic.constraintSatisfactionRate,
  );
  pushMinThreshold(
    checks,
    "EVAL_MIN_FINAL_SCHEMA_RATE",
    "finalPersisted.schemaValidRate",
    summary.metrics.finalPersisted.schemaValidRate,
  );
  pushMinThreshold(
    checks,
    "EVAL_MIN_FINAL_CONSTRAINT_RATE",
    "finalPersisted.constraintSatisfactionRate",
    summary.metrics.finalPersisted.constraintSatisfactionRate,
  );

  if (summary.metrics.fallbackRate != null) {
    pushMaxThreshold(
      checks,
      "EVAL_MAX_FALLBACK_RATE",
      "fallbackRate",
      summary.metrics.fallbackRate,
    );
  }

  if (llmRuns > 0) {
    const generationErrors = summary.failureAnalysis.llmRawFailureCategories.generation_error ?? 0;
    pushMaxThreshold(
      checks,
      "EVAL_MAX_LLM_GENERATION_ERROR_RATE",
      "llmRaw.generationErrorRate",
      rate(generationErrors, llmRuns),
    );
  }

  return {
    enforced: readBooleanEnv("EVAL_ENFORCE_THRESHOLDS"),
    checks,
    passed: checks.every((item) => item.passed),
    failedChecks: checks.filter((item) => !item.passed),
  };
}

function pushMinThreshold(
  checks: ThresholdCheck[],
  envKey: string,
  metric: string,
  actual: number,
): void {
  const expected = readOptionalFloatEnv(envKey);
  if (expected == null) {
    return;
  }

  checks.push({
    key: envKey,
    metric,
    operator: ">=",
    actual,
    expected,
    passed: actual >= expected,
  });
}

function pushMaxThreshold(
  checks: ThresholdCheck[],
  envKey: string,
  metric: string,
  actual: number,
): void {
  const expected = readOptionalFloatEnv(envKey);
  if (expected == null) {
    return;
  }

  checks.push({
    key: envKey,
    metric,
    operator: "<=",
    actual,
    expected,
    passed: actual <= expected,
  });
}

function buildGenerationErrorEvaluation(message: string): BenchmarkPlanEvaluation {
  return {
    schemaValid: false,
    hardConstraintsSatisfied: false,
    expectationsSatisfied: false,
    constraintSatisfaction: false,
    schemaIssueCodes: [],
    hardIssueCodes: [],
    expectationIssueCodes: [],
    issueMessages: [`GENERATION_ERROR: ${message}`],
  };
}

function toErrorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

main().catch((error) => {
  console.error("EVAL_PLANNING_FAIL");
  console.error(toErrorText(error));
  process.exitCode = 1;
});
