# Backend Domain Implementation Status

## Completed

- Prisma schema for MVP domain (`prisma/schema.prisma`)
- Exercise seed script (`prisma/seed.ts`)
- Planning contracts and validators (`src/planning/contracts.ts`)
- API DTO contracts (`src/api/contracts.ts`)
- Request validation schemas and route helpers (`src/server/api/*.ts`)
- Deterministic planning engine (`src/server/planning/deterministic-planner.ts`)
- Plan persistence and activation service (`src/server/planning/planner-service.ts`)
- Plan/workout query services for dashboard-style endpoints
- Recovery readiness scoring (`src/server/recovery/readiness.ts`)
- Recovery check-in persistence service (`src/server/recovery/recovery-service.ts`)
- Workout logging services (`src/server/workout/workout-log-service.ts`)
- Week-level adaptation decision and application services
  - `src/adaptation/weekly-adaptation.ts`
  - `src/server/adaptation/apply-week-adaptation.ts`
  - `src/server/adaptation/adaptation-service.ts`
- App router API endpoints (`app/api/v1/**`)

## Pending

- Auth/session wiring (replace dev header stub)
- Migration generation and DB runtime verification
- Unit/integration tests
