import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

type SuiteConfig = {
  id: string;
  description: string;
  env: Record<string, string>;
};

type SuiteRunSummary = {
  id: string;
  description: string;
  commandOk: boolean;
  exitCode: number | null;
  selectedCases: number;
  llmAvailable: boolean;
  deterministicConstraintSatisfactionRate: number | null;
  llmRawConstraintSatisfactionRate: number | null;
  finalConstraintSatisfactionRate: number | null;
  fallbackRate: number | null;
  repairRate: number | null;
  generationErrorRate: number | null;
  averageLlmRawMs: number | null;
  summaryPath: string | null;
  reportPath: string | null;
};

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const ARTIFACT_DIR = path.join(ROOT_DIR, "artifacts", "eval");
const MATRIX_ARTIFACT_DIR = path.join(ARTIFACT_DIR, "matrix");

const suites: SuiteConfig[] = [
  {
    id: "deterministic_ci",
    description: "Small deterministic guardrail suite used for CI threshold enforcement.",
    env: {
      EVAL_TAGS: "suite:ci",
      EVAL_DISABLE_LLM: "true",
      EVAL_ENFORCE_THRESHOLDS: "true",
      EVAL_MIN_DETERMINISTIC_SCHEMA_RATE: "1",
      EVAL_MIN_FINAL_SCHEMA_RATE: "1",
      EVAL_MIN_DETERMINISTIC_CONSTRAINT_RATE: "0.75",
      EVAL_MIN_FINAL_CONSTRAINT_RATE: "0.75",
    },
  },
  {
    id: "llm_smoke",
    description: "Small LLM-first suite for raw/repair/fallback benchmark behavior.",
    env: {
      EVAL_TAGS: "suite:llm",
      EVAL_LLM_REQUEST_TIMEOUT_MS: "45000",
      LLM_PLANNER_MAX_ALLOWED_EXERCISES: "24",
      LLM_PLANNER_MAX_OUTPUT_TOKENS: "3200",
      LLM_PLANNER_VERBOSITY: "low",
    },
  },
  {
    id: "llm_compact",
    description: "Compact-week LLM suite to compare lower latency against raw/final quality.",
    env: {
      EVAL_TAGS: "suite:llm",
      EVAL_LLM_REQUEST_TIMEOUT_MS: "45000",
      LLM_PLANNER_MAX_ALLOWED_EXERCISES: "24",
      LLM_PLANNER_MAX_OUTPUT_TOKENS: "3200",
      LLM_PLANNER_VERBOSITY: "low",
      LLM_PLANNER_COMPACT_WEEKS: "true",
    },
  },
];

async function main() {
  await fs.mkdir(MATRIX_ARTIFACT_DIR, { recursive: true });

  const suiteRuns: SuiteRunSummary[] = [];

  for (const suite of suites) {
    const result = spawnSync(process.execPath, ["--import", "tsx", "scripts/eval-planning.ts"], {
      cwd: ROOT_DIR,
      env: {
        ...process.env,
        ...suite.env,
      },
      encoding: "utf8",
    });

    const latestSummaryPath = path.join(ARTIFACT_DIR, "latest-summary.json");
    const latestReportPath = path.join(ARTIFACT_DIR, "latest-report.md");
    const latestPerCasePath = path.join(ARTIFACT_DIR, "latest-per-case.csv");

    const suiteSummaryPath = path.join(MATRIX_ARTIFACT_DIR, `${suite.id}-summary.json`);
    const suiteReportPath = path.join(MATRIX_ARTIFACT_DIR, `${suite.id}-report.md`);
    const suitePerCasePath = path.join(MATRIX_ARTIFACT_DIR, `${suite.id}-per-case.csv`);

    let parsedSummary: any = null;
    if (await fileExists(latestSummaryPath)) {
      await fs.copyFile(latestSummaryPath, suiteSummaryPath);
      parsedSummary = JSON.parse(await fs.readFile(latestSummaryPath, "utf8")) as any;
    }
    if (await fileExists(latestReportPath)) {
      await fs.copyFile(latestReportPath, suiteReportPath);
    }
    if (await fileExists(latestPerCasePath)) {
      await fs.copyFile(latestPerCasePath, suitePerCasePath);
    }

    const llmRawFailureCategories =
      (parsedSummary?.failureAnalysis?.llmRawFailureCategories as Record<string, number> | undefined) ??
      {};
    const llmRawRuns = parsedSummary?.metrics?.llmFirstRaw?.runs ?? 0;

    suiteRuns.push({
      id: suite.id,
      description: suite.description,
      commandOk: result.status === 0,
      exitCode: result.status,
      selectedCases: parsedSummary?.dataset?.selectedCases ?? 0,
      llmAvailable: Boolean(parsedSummary?.llm?.available),
      deterministicConstraintSatisfactionRate:
        parsedSummary?.metrics?.deterministic?.constraintSatisfactionRate ?? null,
      llmRawConstraintSatisfactionRate:
        parsedSummary?.metrics?.llmFirstRaw?.constraintSatisfactionRate ?? null,
      finalConstraintSatisfactionRate:
        parsedSummary?.metrics?.finalPersisted?.constraintSatisfactionRate ?? null,
      fallbackRate: parsedSummary?.metrics?.fallbackRate ?? null,
      repairRate: parsedSummary?.metrics?.repairRate ?? null,
      generationErrorRate:
        llmRawRuns > 0 ? Number(((llmRawFailureCategories.generation_error ?? 0) / llmRawRuns).toFixed(4)) : null,
      averageLlmRawMs: parsedSummary?.metrics?.latencyMs?.averageLlmRawMs ?? null,
      summaryPath: parsedSummary ? path.relative(ROOT_DIR, suiteSummaryPath) : null,
      reportPath: parsedSummary ? path.relative(ROOT_DIR, suiteReportPath) : null,
    });
  }

  const matrixSummary = {
    generatedAt: new Date().toISOString(),
    suites: suiteRuns,
  };

  await fs.writeFile(
    path.join(ARTIFACT_DIR, "latest-matrix.json"),
    `${JSON.stringify(matrixSummary, null, 2)}\n`,
    "utf8",
  );
  await fs.writeFile(
    path.join(ARTIFACT_DIR, "latest-matrix-report.md"),
    buildMatrixReport(suiteRuns),
    "utf8",
  );

  console.log("EVAL_PLANNING_MATRIX_OK");
  console.log(
    JSON.stringify(
      {
        ...matrixSummary,
        artifacts: {
          matrixJson: "artifacts/eval/latest-matrix.json",
          matrixReportMd: "artifacts/eval/latest-matrix-report.md",
          suiteDir: "artifacts/eval/matrix",
        },
      },
      null,
      2,
    ),
  );
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

function buildMatrixReport(suiteRuns: SuiteRunSummary[]): string {
  return [
    "# Planning Benchmark Matrix",
    "",
    `Generated: ${new Date().toISOString()}`,
    "",
    "| Suite | Cases | Command | LLM available | Deterministic | LLM raw | Final | Fallback | Repair | Gen error | Avg LLM ms |",
    "| --- | ---: | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...suiteRuns.map(
      (suite) =>
        `| ${suite.id} | ${suite.selectedCases} | ${suite.commandOk ? "ok" : `fail (${suite.exitCode ?? "?"})`} | ${suite.llmAvailable ? "yes" : "no"} | ${formatRate(suite.deterministicConstraintSatisfactionRate)} | ${formatRate(suite.llmRawConstraintSatisfactionRate)} | ${formatRate(suite.finalConstraintSatisfactionRate)} | ${formatRate(suite.fallbackRate)} | ${formatRate(suite.repairRate)} | ${formatRate(suite.generationErrorRate)} | ${suite.averageLlmRawMs ?? "n/a"} |`,
    ),
    "",
    "## Suite Artifacts",
    "",
    ...suiteRuns.map(
      (suite) =>
        `- ${suite.id}: ${suite.summaryPath ?? "no summary"}${suite.reportPath ? `, ${suite.reportPath}` : ""}`,
    ),
    "",
  ].join("\n");
}

function formatRate(value: number | null): string {
  if (value == null) {
    return "n/a";
  }
  return `${(value * 100).toFixed(1)}%`;
}

main().catch((error) => {
  console.error("EVAL_PLANNING_MATRIX_FAIL");
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exitCode = 1;
});
