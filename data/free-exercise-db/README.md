# free-exercise-db Integration

This folder stores the local raw input used to build Adaptive Gym Planner's curated exercise seed.

## Source

- Dataset: `free-exercise-db`
- Upstream repo: `https://github.com/yuhonas/free-exercise-db`
- Raw files checked in here: `raw/*.json` (currently `raw/exercises.json`)

## Important

- The raw dataset shape is **not** used directly in app logic.
- We transform it into our internal `Exercise` model via deterministic mapping rules.
- Curated slugs for MVP are defined in `curation/core-slugs.json`.

## Build pipeline

1. `raw/*.json` (external raw source; single file or split files)
2. `scripts/build-exercise-seed.ts` (normalization + curation)
3. `data/exercises/normalized/core-exercises.json` (internal seed input)
4. `prisma/seed.ts` upserts into `Exercise` table
