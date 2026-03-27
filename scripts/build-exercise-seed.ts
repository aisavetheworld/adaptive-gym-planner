import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  EquipmentType,
  ExperienceLevel,
  MovementPattern,
  MuscleGroup,
} from "@prisma/client";

type RawExercise = {
  id: string;
  name: string;
  force?: string | null;
  level?: string | null;
  mechanic?: string | null;
  equipment?: string | null;
  primaryMuscles?: string[];
  secondaryMuscles?: string[];
  category?: string | null;
  instructions?: string[];
  images?: string[];
};

type NormalizedExercise = {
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
  metadata: Record<string, unknown>;
};

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

const RAW_DATASET_DIR = path.join(
  ROOT_DIR,
  "data",
  "free-exercise-db",
  "raw",
);
const CURATED_SLUGS_PATH = path.join(
  ROOT_DIR,
  "data",
  "free-exercise-db",
  "curation",
  "core-slugs.json",
);
const OUTPUT_PATH = path.join(
  ROOT_DIR,
  "data",
  "exercises",
  "normalized",
  "core-exercises.json",
);

const EQUIPMENT_MAP: Record<string, EquipmentType | null> = {
  bands: EquipmentType.RESISTANCE_BAND,
  barbell: EquipmentType.BARBELL,
  "body only": EquipmentType.BODYWEIGHT,
  cable: EquipmentType.CABLE,
  dumbbell: EquipmentType.DUMBBELL,
  "e-z curl bar": EquipmentType.BARBELL,
  "exercise ball": EquipmentType.BODYWEIGHT,
  "foam roll": null,
  kettlebells: EquipmentType.KETTLEBELL,
  machine: EquipmentType.MACHINE,
  "medicine ball": EquipmentType.BODYWEIGHT,
  other: null,
};

const DIFFICULTY_MAP: Record<string, ExperienceLevel> = {
  beginner: ExperienceLevel.BEGINNER,
  intermediate: ExperienceLevel.INTERMEDIATE,
  expert: ExperienceLevel.ADVANCED,
};

const MUSCLE_MAP: Record<string, MuscleGroup | null> = {
  abdominals: MuscleGroup.CORE,
  abductors: MuscleGroup.GLUTES,
  adductors: MuscleGroup.GLUTES,
  biceps: MuscleGroup.BICEPS,
  calves: MuscleGroup.CALVES,
  chest: MuscleGroup.CHEST,
  forearms: MuscleGroup.BICEPS,
  glutes: MuscleGroup.GLUTES,
  hamstrings: MuscleGroup.HAMSTRINGS,
  lats: MuscleGroup.BACK,
  "lower back": MuscleGroup.BACK,
  "middle back": MuscleGroup.BACK,
  neck: MuscleGroup.SHOULDERS,
  quadriceps: MuscleGroup.QUADS,
  shoulders: MuscleGroup.SHOULDERS,
  traps: MuscleGroup.BACK,
  triceps: MuscleGroup.TRICEPS,
};

const COACHING_CUES_BY_PATTERN: Record<MovementPattern, string[]> = {
  [MovementPattern.SQUAT]: ["Brace core", "Keep heels planted", "Control depth"],
  [MovementPattern.HINGE]: ["Push hips back", "Keep neutral spine", "Drive through mid-foot"],
  [MovementPattern.HORIZONTAL_PUSH]: ["Shoulders down and back", "Wrists stacked", "Controlled lockout"],
  [MovementPattern.HORIZONTAL_PULL]: ["Lead with elbows", "Squeeze upper back", "Avoid shrugging"],
  [MovementPattern.VERTICAL_PUSH]: ["Brace glutes and core", "Press in a vertical path", "Control lockout"],
  [MovementPattern.VERTICAL_PULL]: ["Depress scapula first", "Pull elbows down", "Pause at contraction"],
  [MovementPattern.LUNGE]: ["Stay tall", "Track front knee", "Push through front foot"],
  [MovementPattern.CARRY]: ["Tall posture", "Tight core", "Slow controlled steps"],
  [MovementPattern.CORE]: ["Breathe behind brace", "Control tempo", "Quality over quantity"],
};

const SUBSTITUTION_GROUP_RULES: Array<{
  group: string;
  test: (normalizedSlug: string) => boolean;
}> = [
  {
    group: "horizontal-push-main",
    test: (slug) =>
      /bench|pushups|chest-press|flyes|close-grip-barbell-bench-press/.test(slug),
  },
  {
    group: "vertical-push-main",
    test: (slug) => /shoulder-press|arnold|side-lateral-raise|front-dumbbell-raise/.test(slug),
  },
  {
    group: "squat-main",
    test: (slug) => /squat|step-ups|lunge/.test(slug),
  },
  {
    group: "hinge-main",
    test: (slug) => /deadlift|hip-thrust|glute-bridge|good-morning/.test(slug),
  },
  {
    group: "horizontal-pull-main",
    test: (slug) => /row/.test(slug),
  },
  {
    group: "vertical-pull-main",
    test: (slug) => /pulldown|pull-up|chin-up/.test(slug),
  },
];

async function main() {
  const rawExercises = await readRawExercises(RAW_DATASET_DIR);
  const curatedSourceSlugs = await readJsonFile<string[]>(CURATED_SLUGS_PATH);
  const curatedSet = new Set(curatedSourceSlugs);

  const rawBySourceSlug = groupBySourceSlug(rawExercises);
  const missingCuratedSlugs = curatedSourceSlugs.filter((slug) => !rawBySourceSlug.has(slug));
  if (missingCuratedSlugs.length > 0) {
    throw new Error(
      `Curated source slugs missing in raw dataset: ${missingCuratedSlugs.join(", ")}`,
    );
  }

  const usedSlugs = new Set<string>();
  const normalized: NormalizedExercise[] = [];
  const excluded: Array<{ sourceSlug: string; reason: string }> = [];

  for (const sourceSlug of curatedSourceSlugs) {
    const candidates = rawBySourceSlug.get(sourceSlug) ?? [];
    if (candidates.length === 0) {
      continue;
    }

    const candidate = pickPreferredCandidate(candidates);
    const transformed = normalizeExercise(candidate, usedSlugs);
    if (!transformed.ok) {
      excluded.push({
        sourceSlug,
        reason: transformed.reason,
      });
      continue;
    }

    normalized.push(transformed.exercise);
  }

  if (excluded.length > 0) {
    const lines = excluded.map((entry) => `${entry.sourceSlug}: ${entry.reason}`);
    throw new Error(`Failed to normalize curated exercises:\n${lines.join("\n")}`);
  }

  applySubstitutionMetadata(normalized);
  normalized.sort((a, b) => a.slug.localeCompare(b.slug));

  if (normalized.length < 50 || normalized.length > 80) {
    throw new Error(
      `Curated subset should be between 50 and 80 exercises, got ${normalized.length}`,
    );
  }

  await fs.mkdir(path.dirname(OUTPUT_PATH), { recursive: true });
  await fs.writeFile(OUTPUT_PATH, `${JSON.stringify(normalized, null, 2)}\n`, "utf8");

  const movementDistribution = normalized.reduce<Record<string, number>>((acc, exercise) => {
    acc[exercise.movementPattern] = (acc[exercise.movementPattern] ?? 0) + 1;
    return acc;
  }, {});

  console.log(`Wrote normalized exercise seed: ${OUTPUT_PATH}`);
  console.log(`Raw rows: ${rawExercises.length}`);
  console.log(`Curated rows: ${curatedSet.size}`);
  console.log(`Normalized rows: ${normalized.length}`);
  console.log("Movement distribution:", movementDistribution);
}

function groupBySourceSlug(rawExercises: RawExercise[]): Map<string, RawExercise[]> {
  const map = new Map<string, RawExercise[]>();

  for (const raw of rawExercises) {
    const sourceSlug = toSlug(raw.name);
    const existing = map.get(sourceSlug) ?? [];
    existing.push(raw);
    map.set(sourceSlug, existing);
  }

  return map;
}

function pickPreferredCandidate(candidates: RawExercise[]): RawExercise {
  const sorted = [...candidates].sort((a, b) => {
    const scoreA = candidateScore(a);
    const scoreB = candidateScore(b);
    if (scoreA !== scoreB) {
      return scoreB - scoreA;
    }

    return a.id.localeCompare(b.id);
  });

  return sorted[0];
}

function candidateScore(candidate: RawExercise): number {
  let score = 0;
  if (candidate.category === "strength") {
    score += 4;
  } else if (candidate.category === "powerlifting") {
    score += 3;
  } else if (candidate.category === "olympic weightlifting") {
    score += 2;
  }

  const mappedEquipment = mapEquipment(candidate.equipment, candidate.name);
  if (mappedEquipment) {
    score += 2;
  }

  const mappedDifficulty = mapDifficulty(candidate.level);
  if (mappedDifficulty === ExperienceLevel.BEGINNER) {
    score += 2;
  } else if (mappedDifficulty === ExperienceLevel.INTERMEDIATE) {
    score += 1;
  }

  return score;
}

function normalizeExercise(
  raw: RawExercise,
  usedSlugs: Set<string>,
): { ok: true; exercise: NormalizedExercise } | { ok: false; reason: string } {
  const movementInference = inferMovementPattern(raw);
  if (!movementInference.pattern) {
    return { ok: false, reason: "Unable to infer movement pattern" };
  }

  const equipmentType = mapEquipment(raw.equipment, raw.name);
  if (!equipmentType) {
    return { ok: false, reason: `Unsupported equipment: ${raw.equipment ?? "null"}` };
  }

  const difficulty = mapDifficulty(raw.level) ?? ExperienceLevel.INTERMEDIATE;
  const primaryMuscle =
    pickPrimaryMuscle(raw.primaryMuscles) ?? fallbackPrimaryMuscleByPattern(movementInference.pattern);
  if (!primaryMuscle) {
    return { ok: false, reason: "Primary muscle mapping failed" };
  }

  const secondaryMuscles = mapSecondaryMuscles(raw.secondaryMuscles, primaryMuscle);
  const isCompound = inferCompoundFlag(raw, movementInference.pattern);
  const beginnerFriendly = inferBeginnerFriendly(raw, difficulty, isCompound);

  const slug = ensureUniqueSlug(toSlug(raw.name), toSlug(raw.id), usedSlugs);
  const substitutionGroup = inferSubstitutionGroup(slug);
  const description = toDescription(raw.instructions);

  return {
    ok: true,
    exercise: {
      slug,
      name: normalizeName(raw.name),
      description,
      movementPattern: movementInference.pattern,
      primaryMuscle,
      secondaryMuscles,
      equipmentType,
      difficulty,
      isCompound,
      isActive: true,
      metadata: {
        source: {
          dataset: "free-exercise-db",
          sourceId: raw.id,
          sourceName: raw.name,
          category: raw.category ?? null,
          force: raw.force ?? null,
          mechanic: raw.mechanic ?? null,
          level: raw.level ?? null,
          equipment: raw.equipment ?? null,
        },
        rawMuscles: {
          primary: raw.primaryMuscles ?? [],
          secondary: raw.secondaryMuscles ?? [],
        },
        beginnerFriendly,
        substitutionGroup,
        substitutionSlugs: [],
        coachingCues: COACHING_CUES_BY_PATTERN[movementInference.pattern],
        instructions: raw.instructions ?? [],
        sourceImages: raw.images ?? [],
        normalization: {
          movementPatternReason: movementInference.reason,
          equipmentMappedTo: equipmentType,
          difficultyMappedTo: difficulty,
        },
      },
    },
  };
}

function applySubstitutionMetadata(exercises: NormalizedExercise[]): void {
  const groups = new Map<string, string[]>();

  for (const exercise of exercises) {
    const group = getMetadataString(exercise.metadata, "substitutionGroup");
    if (!group) {
      continue;
    }

    const slugs = groups.get(group) ?? [];
    slugs.push(exercise.slug);
    groups.set(group, slugs);
  }

  for (const exercise of exercises) {
    const group = getMetadataString(exercise.metadata, "substitutionGroup");
    if (!group) {
      continue;
    }

    const slugs = [...(groups.get(group) ?? [])].sort();
    const substitutions = slugs.filter((slug) => slug !== exercise.slug);
    exercise.metadata.substitutionSlugs = substitutions;
  }
}

function getMetadataString(metadata: Record<string, unknown>, key: string): string | null {
  const value = metadata[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

function mapEquipment(value: string | null | undefined, name?: string): EquipmentType | null {
  const normalized = value ? EQUIPMENT_MAP[value.toLowerCase()] ?? null : null;
  if (normalized) {
    return normalized;
  }

  if (!name) {
    return null;
  }

  const lower = name.toLowerCase();

  if (lower.includes("trap bar") || lower.includes("barbell")) {
    return EquipmentType.BARBELL;
  }
  if (lower.includes("dumbbell")) {
    return EquipmentType.DUMBBELL;
  }
  if (lower.includes("kettlebell")) {
    return EquipmentType.KETTLEBELL;
  }
  if (lower.includes("cable") || lower.includes("pulley")) {
    return EquipmentType.CABLE;
  }
  if (lower.includes("smith machine") || lower.includes("machine") || lower.includes("leverage")) {
    return EquipmentType.MACHINE;
  }
  if (lower.includes("band")) {
    return EquipmentType.RESISTANCE_BAND;
  }
  if (
    lower.includes("bodyweight") ||
    lower.includes("push-up") ||
    lower.includes("pushup") ||
    lower.includes("pull-up") ||
    lower.includes("chin-up") ||
    lower.includes("inverted row") ||
    lower.includes("plank") ||
    lower.includes("crunch") ||
    lower.includes("sit-up") ||
    lower.includes("lunge")
  ) {
    return EquipmentType.BODYWEIGHT;
  }

  return null;
}

function mapDifficulty(value: string | null | undefined): ExperienceLevel | null {
  if (!value) {
    return null;
  }

  return DIFFICULTY_MAP[value.toLowerCase()] ?? null;
}

function pickPrimaryMuscle(primaryMuscles: string[] | undefined): MuscleGroup | null {
  if (!primaryMuscles || primaryMuscles.length === 0) {
    return null;
  }

  for (const muscle of primaryMuscles) {
    const mapped = mapMuscle(muscle);
    if (mapped) {
      return mapped;
    }
  }

  return null;
}

function mapSecondaryMuscles(
  secondaryMuscles: string[] | undefined,
  primaryMuscle: MuscleGroup,
): MuscleGroup[] {
  if (!secondaryMuscles || secondaryMuscles.length === 0) {
    return [];
  }

  const mapped = secondaryMuscles
    .map((muscle) => mapMuscle(muscle))
    .filter((muscle): muscle is MuscleGroup => Boolean(muscle))
    .filter((muscle) => muscle !== primaryMuscle);

  return [...new Set(mapped)];
}

function mapMuscle(value: string | null | undefined): MuscleGroup | null {
  if (!value) {
    return null;
  }

  return MUSCLE_MAP[value.toLowerCase()] ?? null;
}

function inferMovementPattern(raw: RawExercise): { pattern: MovementPattern | null; reason: string } {
  const name = raw.name.toLowerCase();

  // Ordered pattern rules prevent ambiguous matches (e.g. split squat shouldn't fall into generic squat first).
  if (/(carry|farmer|suitcase|yoke|rickshaw)/.test(name)) {
    return { pattern: MovementPattern.CARRY, reason: "name:carry" };
  }

  if (/(plank|crunch|sit-up|situp|leg raise|reverse crunch|dead bug|ab rollout|ab roll|pike)/.test(name)) {
    return { pattern: MovementPattern.CORE, reason: "name:core" };
  }

  // We keep calf accessory work in MVP with a deterministic lower-body fallback.
  if (/(calf raise|calf press)/.test(name)) {
    return { pattern: MovementPattern.SQUAT, reason: "name:calves_fallback" };
  }

  if (/(lunge|split squat|step up|step-up)/.test(name)) {
    return { pattern: MovementPattern.LUNGE, reason: "name:lunge" };
  }

  if (/(squat|leg press|hack squat|pistol squat)/.test(name)) {
    return { pattern: MovementPattern.SQUAT, reason: "name:squat" };
  }

  if (/(deadlift|good morning|hip thrust|glute bridge|rdl|stiff-legged)/.test(name)) {
    return { pattern: MovementPattern.HINGE, reason: "name:hinge" };
  }

  if (/(pull-up|chin-up|pulldown|lat pull)/.test(name)) {
    return { pattern: MovementPattern.VERTICAL_PULL, reason: "name:vertical_pull" };
  }

  if (/(row|face pull)/.test(name)) {
    return { pattern: MovementPattern.HORIZONTAL_PULL, reason: "name:horizontal_pull" };
  }

  if (/(shoulder press|overhead press|military press|arnold|push press|jerk)/.test(name)) {
    return { pattern: MovementPattern.VERTICAL_PUSH, reason: "name:vertical_push" };
  }

  if (/(bench press|chest press|pushup|push-up|flyes|flye|dip)/.test(name)) {
    return { pattern: MovementPattern.HORIZONTAL_PUSH, reason: "name:horizontal_push" };
  }

  const primary = pickPrimaryMuscle(raw.primaryMuscles);
  if (primary) {
    const fallback = muscleToMovementPattern(primary);
    if (fallback) {
      return { pattern: fallback, reason: "primary_muscle_fallback" };
    }
  }

  return { pattern: null, reason: "no_rule_match" };
}

function muscleToMovementPattern(primary: MuscleGroup): MovementPattern | null {
  if (primary === MuscleGroup.CHEST || primary === MuscleGroup.TRICEPS) {
    return MovementPattern.HORIZONTAL_PUSH;
  }
  if (primary === MuscleGroup.BACK || primary === MuscleGroup.BICEPS) {
    return MovementPattern.HORIZONTAL_PULL;
  }
  if (primary === MuscleGroup.SHOULDERS) {
    return MovementPattern.VERTICAL_PUSH;
  }
  if (primary === MuscleGroup.QUADS) {
    return MovementPattern.SQUAT;
  }
  if (primary === MuscleGroup.HAMSTRINGS || primary === MuscleGroup.GLUTES) {
    return MovementPattern.HINGE;
  }
  if (primary === MuscleGroup.CORE) {
    return MovementPattern.CORE;
  }

  return null;
}

function fallbackPrimaryMuscleByPattern(pattern: MovementPattern): MuscleGroup | null {
  switch (pattern) {
    case MovementPattern.SQUAT:
    case MovementPattern.LUNGE:
      return MuscleGroup.QUADS;
    case MovementPattern.HINGE:
      return MuscleGroup.HAMSTRINGS;
    case MovementPattern.HORIZONTAL_PUSH:
      return MuscleGroup.CHEST;
    case MovementPattern.HORIZONTAL_PULL:
    case MovementPattern.VERTICAL_PULL:
      return MuscleGroup.BACK;
    case MovementPattern.VERTICAL_PUSH:
      return MuscleGroup.SHOULDERS;
    case MovementPattern.CORE:
      return MuscleGroup.CORE;
    case MovementPattern.CARRY:
      return MuscleGroup.FULL_BODY;
    default:
      return null;
  }
}

function inferCompoundFlag(raw: RawExercise, movementPattern: MovementPattern): boolean {
  const mechanic = raw.mechanic?.toLowerCase();
  if (mechanic === "compound") {
    return true;
  }
  if (mechanic === "isolation") {
    return false;
  }

  const name = raw.name.toLowerCase();
  if (/(curl|extension|raise|fly|crunch|plank|pushdown|kickback|shrug|side bend)/.test(name)) {
    return false;
  }
  if (movementPattern === MovementPattern.CORE) {
    return false;
  }

  return true;
}

function inferBeginnerFriendly(
  raw: RawExercise,
  difficulty: ExperienceLevel,
  isCompound: boolean,
): boolean {
  if (difficulty === ExperienceLevel.BEGINNER) {
    return true;
  }

  const name = raw.name.toLowerCase();
  if (/(bodyweight|pushup|plank|dead bug|step up)/.test(name)) {
    return true;
  }

  const equipment = mapEquipment(raw.equipment, raw.name);
  if (equipment === EquipmentType.MACHINE && isCompound) {
    return true;
  }

  return false;
}

function inferSubstitutionGroup(slug: string): string | null {
  for (const rule of SUBSTITUTION_GROUP_RULES) {
    if (rule.test(slug)) {
      return rule.group;
    }
  }

  return null;
}

function toDescription(instructions: string[] | undefined): string | undefined {
  if (!instructions || instructions.length === 0) {
    return undefined;
  }

  return instructions
    .slice(0, 2)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join(" ");
}

function normalizeName(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function ensureUniqueSlug(base: string, sourceIdSlug: string, usedSlugs: Set<string>): string {
  if (!usedSlugs.has(base)) {
    usedSlugs.add(base);
    return base;
  }

  const fallback = `${base}-${sourceIdSlug}`;
  if (!usedSlugs.has(fallback)) {
    usedSlugs.add(fallback);
    return fallback;
  }

  let counter = 2;
  while (usedSlugs.has(`${fallback}-${counter}`)) {
    counter += 1;
  }

  const unique = `${fallback}-${counter}`;
  usedSlugs.add(unique);
  return unique;
}

function toSlug(value: string): string {
  return value
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

async function readJsonFile<T>(filePath: string): Promise<T> {
  const raw = await fs.readFile(filePath, "utf8");
  return JSON.parse(raw) as T;
}

async function readRawExercises(rawDir: string): Promise<RawExercise[]> {
  const entries = await fs.readdir(rawDir, { withFileTypes: true });
  const jsonFiles = entries
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".json"))
    .map((entry) => entry.name)
    .sort();

  if (jsonFiles.length === 0) {
    throw new Error(`No JSON files found in raw dataset directory: ${rawDir}`);
  }

  const all: RawExercise[] = [];
  for (const fileName of jsonFiles) {
    const filePath = path.join(rawDir, fileName);
    const parsed = await readJsonFile<unknown>(filePath);
    const rows = parseRawExercisesPayload(parsed, filePath);
    all.push(...rows);
  }

  return all;
}

function parseRawExercisesPayload(payload: unknown, sourcePath: string): RawExercise[] {
  if (Array.isArray(payload)) {
    return payload as RawExercise[];
  }

  if (
    payload &&
    typeof payload === "object" &&
    "exercises" in payload &&
    Array.isArray((payload as { exercises?: unknown }).exercises)
  ) {
    return (payload as { exercises: RawExercise[] }).exercises;
  }

  throw new Error(
    `Unsupported raw dataset JSON shape in ${sourcePath}. Expected an array or { exercises: [] }.`,
  );
}

main().catch((error) => {
  console.error("Failed to build exercise seed:", error);
  process.exit(1);
});
