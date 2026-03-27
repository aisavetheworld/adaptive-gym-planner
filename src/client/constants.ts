import type { EquipmentType, ExperienceLevel, GoalType } from "../planning/contracts";

export const GOAL_OPTIONS: GoalType[] = [
  "MUSCLE_GAIN",
  "STRENGTH",
  "FAT_LOSS",
  "GENERAL_FITNESS",
];

export const EXPERIENCE_OPTIONS: ExperienceLevel[] = [
  "BEGINNER",
  "INTERMEDIATE",
  "ADVANCED",
];

export const EQUIPMENT_OPTIONS: EquipmentType[] = [
  "BODYWEIGHT",
  "DUMBBELL",
  "BARBELL",
  "MACHINE",
  "KETTLEBELL",
  "CABLE",
  "RESISTANCE_BAND",
  "BENCH",
  "PULLUP_BAR",
];

export const WEEKDAY_OPTIONS = [
  { value: 1, label: "Mon" },
  { value: 2, label: "Tue" },
  { value: 3, label: "Wed" },
  { value: 4, label: "Thu" },
  { value: 5, label: "Fri" },
  { value: 6, label: "Sat" },
  { value: 7, label: "Sun" },
];
