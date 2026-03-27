import type {
  EquipmentType,
  ExperienceLevel,
} from "../../planning/contracts";

export type MovementPattern =
  | "SQUAT"
  | "HINGE"
  | "HORIZONTAL_PUSH"
  | "HORIZONTAL_PULL"
  | "VERTICAL_PUSH"
  | "VERTICAL_PULL"
  | "LUNGE"
  | "CARRY"
  | "CORE";

export type ExerciseCandidate = {
  id: string;
  name: string;
  movementPattern: MovementPattern;
  equipmentType: EquipmentType;
  difficulty: ExperienceLevel;
  isCompound: boolean;
};
