import type { EquipmentType, ExperienceLevel, GoalType } from "@/src/planning/contracts";
import type { UiLanguage } from "@/src/i18n/ui-language";

export function t(language: UiLanguage, en: string, zh: string): string {
  return language === "zh" ? zh : en;
}

export function goalLabel(language: UiLanguage, value: GoalType): string {
  const map: Record<GoalType, string> = {
    MUSCLE_GAIN: "增肌",
    STRENGTH: "力量",
    FAT_LOSS: "减脂",
    GENERAL_FITNESS: "综合体能",
  };
  return language === "zh" ? map[value] : value;
}

export function experienceLabel(language: UiLanguage, value: ExperienceLevel): string {
  const map: Record<ExperienceLevel, string> = {
    BEGINNER: "新手",
    INTERMEDIATE: "中级",
    ADVANCED: "高级",
  };
  return language === "zh" ? map[value] : value;
}

export function equipmentLabel(language: UiLanguage, value: EquipmentType): string {
  const map: Record<EquipmentType, string> = {
    BODYWEIGHT: "自重",
    DUMBBELL: "哑铃",
    BARBELL: "杠铃",
    MACHINE: "固定器械",
    KETTLEBELL: "壶铃",
    CABLE: "拉力器",
    RESISTANCE_BAND: "弹力带",
    BENCH: "卧推凳",
    PULLUP_BAR: "引体向上杆",
  };
  return language === "zh" ? map[value] : value;
}

export function weekdayLabel(language: UiLanguage, day: number): string {
  const en: Record<number, string> = {
    1: "Mon",
    2: "Tue",
    3: "Wed",
    4: "Thu",
    5: "Fri",
    6: "Sat",
    7: "Sun",
  };
  const zh: Record<number, string> = {
    1: "周一",
    2: "周二",
    3: "周三",
    4: "周四",
    5: "周五",
    6: "周六",
    7: "周日",
  };
  return language === "zh" ? zh[day] ?? String(day) : en[day] ?? String(day);
}

export function adaptationActionLabel(
  language: UiLanguage,
  action: "PROGRESS" | "MAINTAIN" | "REDUCE_VOLUME" | "DELOAD",
): string {
  if (language !== "zh") {
    return action;
  }

  const map = {
    PROGRESS: "进阶",
    MAINTAIN: "维持",
    REDUCE_VOLUME: "降训练量",
    DELOAD: "减载周",
  } as const;
  return map[action];
}

export function workoutStatusLabel(
  language: UiLanguage,
  status: "PLANNED" | "COMPLETED" | "SKIPPED",
): string {
  if (language !== "zh") {
    return status;
  }

  const map = {
    PLANNED: "计划中",
    COMPLETED: "已完成",
    SKIPPED: "已跳过",
  } as const;
  return map[status];
}

export function planStatusLabel(
  language: UiLanguage,
  status: "ACTIVE" | "DRAFT" | "COMPLETED" | "ARCHIVED",
): string {
  if (language !== "zh") {
    return status;
  }

  const map = {
    ACTIVE: "进行中",
    DRAFT: "草案",
    COMPLETED: "已完成",
    ARCHIVED: "已归档",
  } as const;
  return map[status];
}

export function todayWorkoutStateLabel(
  language: UiLanguage,
  state: "SCHEDULED" | "REST_DAY" | "NO_ACTIVE_PLAN",
): string {
  if (language !== "zh") {
    return state;
  }

  const map = {
    SCHEDULED: "已安排",
    REST_DAY: "休息日",
    NO_ACTIVE_PLAN: "无激活计划",
  } as const;
  return map[state];
}
