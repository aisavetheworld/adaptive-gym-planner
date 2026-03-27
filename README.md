# adaptive-gym-planner

Adaptive Gym Planner is an AI-assisted workout planning web app that prioritizes **structured programming + daily execution + feedback-driven adaptation** over chat-style advice.

## Product Focus

- Generate deterministic multi-week plans from profile constraints
- Execute daily workouts with set-level logging
- Collect recovery check-ins
- Adapt upcoming weeks based on adherence and fatigue signals
- Keep domain model and training logic app-owned (not outsourced to raw datasets)

## Core Pages

- `/onboarding`: profile setup, plan generation, activation
- `/dashboard`: active plan + current week + adherence + readiness + latest adaptation summary
- `/today`: daily workout execution, set logging, workout completion, recovery check-in

## Architecture

```mermaid
flowchart LR
  U[User] --> FE[Next.js App Router UI]
  FE --> API[Route Handlers /api/v1/*]
  API --> H[Server Handlers]
  H --> P[Deterministic Planning Service]
  H --> W[Workout Log Service]
  H --> R[Recovery + Readiness Service]
  H --> A[Week Adaptation Service]
  P --> DB[(PostgreSQL via Prisma)]
  W --> DB
  R --> DB
  A --> DB
  H --> Q[Dashboard / Query Services]
  Q --> DB
```

## Exercise Dataset Pipeline

Raw source uses `free-exercise-db`, but app logic only consumes our normalized internal seed format.

```mermaid
flowchart LR
  SRC[free-exercise-db raw JSON] --> CURATE[Curated MVP slug list<br/>50-80 core lifts]
  CURATE --> XFORM[Deterministic transformer<br/>slug/equipment/muscle/pattern rules]
  XFORM --> NORM[data/exercises/normalized/core-exercises.json]
  NORM --> SEED[prisma/seed.ts upsert]
  SEED --> EX[(Exercise table)]
```

Pipeline files:
- Raw input: `data/free-exercise-db/raw/*.json`
- Curation list: `data/free-exercise-db/curation/core-slugs.json`
- Transformer: `scripts/build-exercise-seed.ts`
- Normalized output: `data/exercises/normalized/core-exercises.json`
- DB seed entrypoint: `npm run db:seed`

## LLM-First with Rule Guardrails

Current MVP supports both paths:

- Deterministic generation works without LLM dependency
- LLM-primary generation is available behind `enableLlmEnhancement=true`
- Natural-language preferences are parsed into strict structured constraints before planning
- Week adaptation decisions are still rule-based and reproducible
- API + database contracts remain stable regardless of model availability

This keeps the product reliable, testable, and portfolio-friendly.

## LLM-First Planner Pipeline

When `enableLlmEnhancement=true`, generation uses this flow:

1. LLM-primary planner generates full multi-week draft (split, day focus, exercise stack, set/rep/RPE/rest).
   - Inputs include structured profile + parsed natural-language constraints.
2. Hard validator enforces non-negotiable constraints:
   - duration limit
   - day/week set-volume caps
   - equipment compatibility
   - injury keyword conflicts
   - reps/RPE sanity
   - weekly movement coverage balance
   - beginner overload limits
3. Auto-repair tries deterministic fixes (replace incompatible exercises, clamp prescriptions, rebalance coverage).
4. If still invalid, one LLM retry is attempted with explicit validation failures.
5. If retry still fails, deterministic baseline is used.
6. Only hard-validated output is persisted.

Every generated draft returns transparent metadata:
- `planningPath`: `DETERMINISTIC`, `DETERMINISTIC_REPAIRED`, `LLM_FIRST`, `LLM_FIRST_REPAIRED`, `LLM_FALLBACK`
- `repairsApplied`: number of auto-repair adjustments in final persisted output
- `generationSummary`: short plain-language explanation of the path

## Natural-Language Constraint Parsing

Free text (preferences/dislikes/injury/style/constraints) is parsed before planning:

1. User enters `naturalLanguageRequest`.
2. LLM parser maps text into strict JSON constraint schema.
3. Parsed JSON is validated with Zod (`strict()`).
4. Valid parsed constraints are merged safely into `profileSnapshot.constraints`.
5. Planner consumes merged constraints; parse failure does not block generation (warning + continue).
6. UI surfaces parse status plus parsed structured constraints payload for transparency.
7. Hard deterministic validation and repair/fallback pipeline still gate final persistence.

## Quickstart

### Prerequisites

- Node.js 20+
- PostgreSQL 15+

### Setup

1. Copy `.env.example` to `.env`
2. Set `DATABASE_URL` (and optionally `DIRECT_URL`)
3. Validate DB env and network reachability: `npm run db:check-env`
4. Optional: set `OPENAI_API_KEY` (and optionally `OPENAI_MODEL`) to enable LLM-led generation
   - Default model is `gpt-4o-mini` when `OPENAI_MODEL` is not set
5. Install dependencies: `npm install`
6. Apply schema:
   - `npm run prisma:migrate -- --name init`
   - or `npm run prisma:push`
7. Seed exercises: `npm run db:seed`
8. Start app: `npm run dev`

If `db:check-env` reports placeholder tokens or missing `sslmode=require`, fix `.env` first.
For local Next.js dev with Supabase pooler, use `connection_limit=5` and `pool_timeout=30` to reduce Prisma pool timeout errors.

UI supports English/Chinese switching from the top header language selector.

## Testing

- Unit tests: `npm run test`
- Watch mode: `npm run test:watch`
- API integration tests: `npm run test:integration` (requires database schema + seed)
- Smoke happy path: `npm run smoke:e2e`
- Smoke error cases: `npm run smoke:errors`
- Planning evaluation: `npm run eval:planning`

The repository includes CI at `.github/workflows/ci.yml` and runs unit tests, typecheck, build,
schema push, seed, happy-path smoke, and error-path smoke on pull requests.

## Smoke E2E

Run:

```bash
npm run smoke:e2e
```

What it validates end-to-end:

1. Create/load dev session
2. Save profile
3. Generate draft plan
4. Activate plan
5. Fetch today workout
6. Start workout
7. Save set logs
8. Complete workout
9. Submit recovery check-in
10. Run next-week adaptation

Expected output includes `SMOKE_OK` and object counts (plans/weeks/workout logs/set logs/recovery/adaptation events).

## Screenshots (Demo)

Place screenshots under `docs/screenshots/` using this naming:

1. `01-home-dev-session.png`
2. `02-onboarding-profile.png`
3. `03-onboarding-activate.png`
4. `04-dashboard-summary.png`
5. `05-today-workout-start.png`
6. `06-today-set-logging.png`
7. `07-recovery-checkin.png`
8. `08-dashboard-adaptation.png`

Suggested capture flow: `docs/demo-checklist.md`.

Current uploaded screenshots:

| Page | Screenshot |
| --- | --- |
| Home / Dev Session | ![Home](docs/screenshots/01-home-dev-session.png) |
| Dashboard Summary | ![Dashboard Summary](docs/screenshots/04-dashboard-summary.png) |
| Today Set Logging | ![Today Set Logging](docs/screenshots/06-today-set-logging.png) |

Planned next captures:
- `02-onboarding-profile.png`
- `03-onboarding-activate.png`
- `05-today-workout-start.png`
- `07-recovery-checkin.png`
- `08-dashboard-adaptation.png`

## API Surface (MVP)

- `GET/PUT /api/v1/me/profile`
- `GET /api/v1/dashboard/summary`
- `POST /api/v1/plans/generate`
- `GET /api/v1/plans/active`
- `POST /api/v1/plans/:planId/activate`
- `GET /api/v1/workouts/today`
- `POST /api/v1/workout-days/:workoutDayId/start`
- `POST /api/v1/workout-days/:workoutDayId/skip`
- `PUT /api/v1/workout-logs/:workoutLogId/sets`
- `PATCH /api/v1/workout-logs/:workoutLogId`
- `POST /api/v1/recovery-checkins`
- `POST /api/v1/plans/:planId/adapt-next-week`

`POST /api/v1/plans/generate` behavior:
- `enableLlmEnhancement=false`: deterministic engine only
- `enableLlmEnhancement=true`: LLM-primary generation with automatic deterministic fallback
- `naturalLanguageRequest` (optional): free-text preferences/constraints for LLM-first planning
- Response includes planning transparency fields:
  - `planningPath`
  - `repairsApplied`
  - `generationSummary`
  - `constraintParsing` (`requested`, `parsed`, `appliedFields`, `warnings`, `parsedConstraints`)

`GET /api/v1/dashboard/summary` includes persisted planning transparency for the active plan:
- `latestGeneration.planningPath`
- `latestGeneration.repairsApplied`
- `latestGeneration.generationSummary`
- `latestGeneration.llmUsed` / `latestGeneration.llmModel` / `latestGeneration.fallbackUsed`

## Evaluation Flow

Run:

```bash
npm run eval:planning
```

What it reports (implementation-focused MVP metrics):
- schema valid rate
- constraint satisfaction rate
- repair rate
- fallback rate

Comparison is done across deterministic baseline, LLM-first raw output, and final repaired/fallback pipeline outcome.

## Notes

- Dev auth is intentionally simple for MVP (`x-user-id` / local session bootstrap).
- Supabase pooler URLs are supported for runtime.
- Interactive transaction fallback can be controlled with `DISABLE_INTERACTIVE_TX=true`.
