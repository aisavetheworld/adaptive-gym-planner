import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  Prisma,
  PrismaClient,
  type EquipmentType,
  type ExperienceLevel,
  type MovementPattern,
  type MuscleGroup,
} from "@prisma/client";

const prisma = new PrismaClient();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const NORMALIZED_SEED_PATH = path.join(
  ROOT_DIR,
  "data",
  "exercises",
  "normalized",
  "core-exercises.json",
);

type ExerciseSeedRow = {
  slug: string;
  name: string;
  description?: string;
  movementPattern: MovementPattern;
  primaryMuscle: MuscleGroup;
  secondaryMuscles: MuscleGroup[];
  equipmentType: EquipmentType;
  difficulty: ExperienceLevel;
  isCompound: boolean;
  isActive: boolean;
  metadata?: Prisma.InputJsonValue;
};

async function main(): Promise<void> {
  const exercises = await readSeedRows(NORMALIZED_SEED_PATH);
  assertUniqueSlugs(exercises);

  for (const exercise of exercises) {
    await prisma.exercise.upsert({
      where: { slug: exercise.slug },
      update: {
        name: exercise.name,
        description: exercise.description,
        movementPattern: exercise.movementPattern,
        primaryMuscle: exercise.primaryMuscle,
        secondaryMuscles: exercise.secondaryMuscles,
        equipmentType: exercise.equipmentType,
        difficulty: exercise.difficulty,
        isCompound: exercise.isCompound,
        isActive: exercise.isActive,
        metadata: exercise.metadata,
      },
      create: {
        slug: exercise.slug,
        name: exercise.name,
        description: exercise.description,
        movementPattern: exercise.movementPattern,
        primaryMuscle: exercise.primaryMuscle,
        secondaryMuscles: exercise.secondaryMuscles,
        equipmentType: exercise.equipmentType,
        difficulty: exercise.difficulty,
        isCompound: exercise.isCompound,
        isActive: exercise.isActive,
        metadata: exercise.metadata,
      },
    });
  }

  console.log(`Seeded ${exercises.length} exercises from normalized dataset.`);
}

async function readSeedRows(filePath: string): Promise<ExerciseSeedRow[]> {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    const parsed = JSON.parse(raw) as unknown;

    if (!Array.isArray(parsed)) {
      throw new Error("Normalized seed file must be an array.");
    }

    return parsed as ExerciseSeedRow[];
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code === "ENOENT") {
      throw new Error(
        `Normalized seed file not found at ${filePath}. Run: npm run exercise:build-seed`,
      );
    }

    throw error;
  }
}

function assertUniqueSlugs(rows: ExerciseSeedRow[]): void {
  const seen = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.slug)) {
      throw new Error(`Duplicate slug in normalized seed file: ${row.slug}`);
    }
    seen.add(row.slug);
  }
}

main()
  .catch((error) => {
    console.error("Seed failed:", error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
