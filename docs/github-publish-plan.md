# GitHub Publish Plan

Use a small, intentional commit stack instead of one large "final polish" dump.

## Recommended Commit Sequence

1. `feat(core): ship mvp training planner flows`
   - Prisma schema
   - seed pipeline
   - onboarding/dashboard/today flow
   - workout logging and recovery check-ins

2. `feat(llm): add provider abstraction and natural-language constraint parsing`
   - provider layer
   - OpenAI provider
   - structured parsing
   - validation / repair / fallback plumbing

3. `feat(eval): add planning benchmark dataset and artifact pipeline`
   - `planning-cases.v1.json`
   - `eval:planning`
   - CI benchmark
   - failure analysis artifacts

4. `feat(eval): add matrix benchmark and compact planner experiments`
   - `eval:planning:matrix`
   - `eval:planning:llm:compact`
   - structured-output compatibility fixes
   - timeout-aware retry and compact-week comparison

5. `docs(readme): polish architecture and benchmark presentation`
   - architecture diagram
   - dataset pipeline diagram
   - benchmark suite table
   - screenshot section

## Recommended PR Titles

1. `MVP training planner foundation`
2. `LLM-first planner pipeline with validation and fallback`
3. `Planning benchmark dataset, reports, and CI checks`
4. `Benchmark matrix and compact LLM planner experiments`
5. `README polish and demo assets`

## What To Include In The First Public Repo Version

- passing `npm run typecheck`
- passing `npm run test`
- passing `npm run eval:planning:ci`
- generated matrix artifacts from a recent local run
- README screenshots only after UI feels stable enough to preserve
