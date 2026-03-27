"use client";

import { useEffect, useMemo, useState } from "react";
import type { EquipmentType, ExperienceLevel, GoalType } from "@/src/planning/contracts";
import type { UserProfileDto } from "@/src/api/contracts";
import { apiRequest } from "@/src/client/api";
import {
  EQUIPMENT_OPTIONS,
  EXPERIENCE_OPTIONS,
  GOAL_OPTIONS,
  WEEKDAY_OPTIONS,
} from "@/src/client/constants";
import { getStoredSession } from "@/src/client/session";
import { AppShell } from "@/src/components/app-shell";
import { DevSessionCard } from "@/src/components/dev-session-card";
import { SectionCard, StatePanel } from "@/src/components/ui-kit";
import {
  equipmentLabel,
  experienceLabel,
  goalLabel,
  t,
  weekdayLabel,
} from "@/src/i18n/labels";
import { useUiLanguage } from "@/src/i18n/ui-language";

type GeneratePlanData = {
  planId: string;
  status: "DRAFT";
  generatorMode: "DETERMINISTIC" | "HYBRID";
  planningPath:
    | "DETERMINISTIC"
    | "DETERMINISTIC_REPAIRED"
    | "LLM_FIRST"
    | "LLM_FIRST_REPAIRED"
    | "LLM_FALLBACK";
  repairsApplied: number;
  generationSummary: string;
  constraintParsing: {
    requested: boolean;
    parsed: boolean;
    appliedFields: number;
    model?: string;
    warnings: string[];
    parsedConstraints?: Record<string, unknown> | null;
  };
  warnings: string[];
  summary: {
    weeksCount: number;
    daysPerWeek: number;
    startDate: string;
    endDate: string;
  };
};

const todayDate = new Date().toISOString().slice(0, 10);

export default function OnboardingPage() {
  const { language } = useUiLanguage();
  const [userId, setUserId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [generatedPlanId, setGeneratedPlanId] = useState<string | null>(null);
  const [generationResult, setGenerationResult] = useState<GeneratePlanData | null>(null);
  const [profileLoaded, setProfileLoaded] = useState(false);

  const [goalType, setGoalType] = useState<GoalType>("MUSCLE_GAIN");
  const [experienceLevel, setExperienceLevel] = useState<ExperienceLevel>("BEGINNER");
  const [heightCm, setHeightCm] = useState("175");
  const [weightKg, setWeightKg] = useState("72");
  const [daysPerWeek, setDaysPerWeek] = useState("3");
  const [sessionDurationMin, setSessionDurationMin] = useState("50");
  const [availableWeekdays, setAvailableWeekdays] = useState<number[]>([1, 3, 5]);
  const [equipment, setEquipment] = useState<EquipmentType[]>(["BODYWEIGHT", "DUMBBELL", "BENCH"]);
  const [injuryNotes, setInjuryNotes] = useState("");

  const [planStartDate, setPlanStartDate] = useState(todayDate);
  const [planWeeksCount, setPlanWeeksCount] = useState<4 | 6 | 8>(4);
  const [planName, setPlanName] = useState("My Adaptive Plan");
  const [enableLlmEnhancement, setEnableLlmEnhancement] = useState(false);
  const [naturalLanguageRequest, setNaturalLanguageRequest] = useState("");

  useEffect(() => {
    const stored = getStoredSession();
    if (!stored) {
      return;
    }

    setUserId(stored.userId);
  }, []);

  useEffect(() => {
    async function loadProfile() {
      if (!userId) {
        setProfileLoaded(false);
        return;
      }

      const profileResult = await apiRequest<{ profile: UserProfileDto }>("/api/v1/me/profile", {
        userId,
      });

      if (profileResult.error || !profileResult.data?.profile) {
        setProfileLoaded(false);
        return;
      }

      const profile = profileResult.data.profile;
      setGoalType(profile.goalType);
      setExperienceLevel(profile.experienceLevel);
      setHeightCm(profile.heightCm == null ? "" : String(profile.heightCm));
      setWeightKg(profile.weightKg == null ? "" : String(profile.weightKg));
      setDaysPerWeek(String(profile.daysPerWeek));
      setSessionDurationMin(String(profile.sessionDurationMin));
      setAvailableWeekdays(profile.availableWeekdays);
      setEquipment(profile.equipment);
      setInjuryNotes(profile.injuryNotes ?? "");
      setProfileLoaded(true);
    }

    void loadProfile();
  }, [userId]);

  const weekdayCountMismatch = useMemo(
    () => availableWeekdays.length !== Number(daysPerWeek),
    [availableWeekdays, daysPerWeek],
  );

  function toggleWeekday(value: number) {
    setAvailableWeekdays((prev) =>
      prev.includes(value) ? prev.filter((item) => item !== value) : [...prev, value].sort((a, b) => a - b),
    );
  }

  function toggleEquipment(value: EquipmentType) {
    setEquipment((prev) =>
      prev.includes(value) ? prev.filter((item) => item !== value) : [...prev, value],
    );
  }

  async function saveProfile() {
    if (!userId) {
      setErrorMessage(t(language, "Create or load a dev session first.", "请先创建或加载开发会话。"));
      return;
    }

    setBusy(true);
    setErrorMessage(null);
    setInfoMessage(null);

    const result = await apiRequest<{ profileUpdated: true }>("/api/v1/me/profile", {
      method: "PUT",
      userId,
      body: {
        goalType,
        experienceLevel,
        heightCm: heightCm ? Number(heightCm) : undefined,
        weightKg: weightKg ? Number(weightKg) : undefined,
        daysPerWeek: Number(daysPerWeek),
        sessionDurationMin: Number(sessionDurationMin),
        availableWeekdays,
        equipment,
        injuryNotes: injuryNotes.trim() ? injuryNotes.trim() : null,
      },
    });

    setBusy(false);

    if (result.error || !result.data) {
      setErrorMessage(result.error?.message ?? t(language, "Failed to save profile.", "保存档案失败。"));
      return;
    }

    setProfileLoaded(true);
    setInfoMessage(t(language, "Profile saved. You can generate a plan now.", "档案已保存，可以开始生成计划。"));
  }

  async function generatePlan() {
    if (!userId) {
      setErrorMessage(t(language, "Create or load a dev session first.", "请先创建或加载开发会话。"));
      return;
    }

    setBusy(true);
    setErrorMessage(null);
    setInfoMessage(
      t(
        language,
        "Generating plan... this may take around 10-30 seconds when LLM-led mode is enabled.",
        "正在生成计划... 开启 LLM 主导模式时通常需要 10-30 秒。",
      ),
    );

    const result = await apiRequest<GeneratePlanData>("/api/v1/plans/generate", {
      method: "POST",
      userId,
      timeoutMs: enableLlmEnhancement ? 120000 : 60000,
      body: {
        startDate: planStartDate,
        weeksCount: planWeeksCount,
        name: planName.trim() || undefined,
        enableLlmEnhancement,
        naturalLanguageRequest: naturalLanguageRequest.trim() || undefined,
      },
    });

    setBusy(false);

    if (result.error || !result.data) {
      setErrorMessage(result.error?.message ?? t(language, "Failed to generate plan.", "生成计划失败。"));
      setGenerationResult(null);
      return;
    }

    setGenerationResult(result.data);
    setGeneratedPlanId(result.data.planId);
    setInfoMessage(
      t(
        language,
        `Draft generated: ${result.data.planId} (${result.data.planningPath})`,
        `草案已生成：${result.data.planId}（${result.data.planningPath}）`,
      ),
    );
  }

  async function activateGeneratedPlan() {
    if (!userId || !generatedPlanId) {
      setErrorMessage(t(language, "Generate a draft plan first.", "请先生成计划草案。"));
      return;
    }

    setBusy(true);
    setErrorMessage(null);
    setInfoMessage(null);

    const result = await apiRequest<{ activePlanId: string }>(
      `/api/v1/plans/${generatedPlanId}/activate`,
      {
        method: "POST",
        userId,
      },
    );

    setBusy(false);

    if (result.error || !result.data) {
      setErrorMessage(result.error?.message ?? t(language, "Failed to activate plan.", "激活计划失败。"));
      return;
    }

    setInfoMessage(t(language, `Plan activated: ${result.data.activePlanId}`, `计划已激活：${result.data.activePlanId}`));
  }

  return (
    <AppShell
      title={t(language, "Onboarding", "入门设置")}
      subtitle={t(
        language,
        "Capture athlete constraints, generate plan draft, and activate your current cycle.",
        "填写训练约束、生成计划草案，并激活当前周期。",
      )}
    >
      <DevSessionCard onSessionChange={setUserId} />

      {!userId ? (
        <StatePanel
          kind="empty"
          title={t(language, "No dev session", "暂无开发会话")}
          description={t(
            language,
            "Create a local development session above before onboarding.",
            "开始入门设置前，请先在上方创建本地开发会话。",
          )}
        />
      ) : null}

      {profileLoaded ? (
        <StatePanel
          kind="info"
          title={t(language, "Profile loaded", "档案已加载")}
          description={t(
            language,
            "Saved profile values were loaded from API and are editable.",
            "已从 API 加载保存的档案，可继续编辑。",
          )}
        />
      ) : null}

      <SectionCard
        title={t(language, "Profile Builder", "档案配置")}
        subtitle={t(language, "Set goal, weekly capacity, equipment, and constraints.", "设置目标、每周训练能力、器械与限制条件。")}
      >
        <div className="field-grid">
          <label>
            {t(language, "Goal", "目标")}
            <select value={goalType} onChange={(event) => setGoalType(event.target.value as GoalType)}>
              {GOAL_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {goalLabel(language, option)}
                </option>
              ))}
            </select>
          </label>

          <label>
            {t(language, "Experience", "经验")}
            <select
              value={experienceLevel}
              onChange={(event) => setExperienceLevel(event.target.value as ExperienceLevel)}
            >
              {EXPERIENCE_OPTIONS.map((option) => (
                <option key={option} value={option}>
                  {experienceLabel(language, option)}
                </option>
              ))}
            </select>
          </label>

          <label>
            {t(language, "Height (cm)", "身高 (cm)")}
            <input value={heightCm} onChange={(event) => setHeightCm(event.target.value)} />
          </label>

          <label>
            {t(language, "Weight (kg)", "体重 (kg)")}
            <input value={weightKg} onChange={(event) => setWeightKg(event.target.value)} />
          </label>

          <label>
            {t(language, "Days per week", "每周训练天数")}
            <input value={daysPerWeek} onChange={(event) => setDaysPerWeek(event.target.value)} />
          </label>

          <label>
            {t(language, "Session duration (min)", "单次时长 (分钟)")}
            <input
              value={sessionDurationMin}
              onChange={(event) => setSessionDurationMin(event.target.value)}
            />
          </label>
        </div>

        <p className="muted">
          {t(
            language,
            `Available weekdays (select exactly ${daysPerWeek})`,
            `可训练日（需精确选择 ${daysPerWeek} 天）`,
          )}
        </p>
        <div className="chip-row">
          {WEEKDAY_OPTIONS.map((item) => (
            <button
              key={item.value}
              type="button"
              className={availableWeekdays.includes(item.value) ? "chip active" : "chip"}
              onClick={() => toggleWeekday(item.value)}
            >
              {weekdayLabel(language, item.value)}
            </button>
          ))}
        </div>

        <p className="muted">{t(language, "Equipment access", "可用器械")}</p>
        <div className="chip-row">
          {EQUIPMENT_OPTIONS.map((item) => (
            <button
              key={item}
              type="button"
              className={equipment.includes(item) ? "chip active" : "chip"}
              onClick={() => toggleEquipment(item)}
            >
              {equipmentLabel(language, item)}
            </button>
          ))}
        </div>

        <label>
          {t(language, "Injury or constraint notes", "伤病或限制备注")}
          <textarea value={injuryNotes} onChange={(event) => setInjuryNotes(event.target.value)} />
        </label>

        {weekdayCountMismatch ? (
          <StatePanel
            kind="error"
            title={t(language, "Weekday mismatch", "训练日不匹配")}
            description={t(
              language,
              "availableWeekdays count must match daysPerWeek before saving.",
              "保存前，availableWeekdays 的数量必须与 daysPerWeek 一致。",
            )}
          />
        ) : null}

        <div className="button-row">
          <button type="button" onClick={saveProfile} disabled={busy || weekdayCountMismatch}>
            {t(language, "Save Profile", "保存档案")}
          </button>
        </div>
      </SectionCard>

      <SectionCard
        title={t(language, "Plan Draft", "计划草案")}
        subtitle={t(language, "Generate deterministic draft and activate it as current plan.", "生成确定性草案并激活为当前计划。")}
      >
        <div className="field-grid">
          <label>
            {t(language, "Start date", "开始日期")}
            <input type="date" value={planStartDate} onChange={(event) => setPlanStartDate(event.target.value)} />
          </label>
          <label>
            {t(language, "Weeks", "周数")}
            <select
              value={planWeeksCount}
              onChange={(event) => setPlanWeeksCount(Number(event.target.value) as 4 | 6 | 8)}
            >
              <option value={4}>4</option>
              <option value={6}>6</option>
              <option value={8}>8</option>
            </select>
          </label>
          <label>
            {t(language, "Plan name", "计划名称")}
            <input value={planName} onChange={(event) => setPlanName(event.target.value)} />
          </label>
        </div>

        <label className="checkbox-field">
          <input
            type="checkbox"
            checked={enableLlmEnhancement}
            onChange={(event) => setEnableLlmEnhancement(event.target.checked)}
          />
          {t(
            language,
            "Enable LLM-led generation (optional, deterministic fallback on failure)",
            "启用 LLM 主导生成（可选，失败时回退到确定性规则）",
          )}
        </label>
        {enableLlmEnhancement ? (
          <p className="muted">{t(language, "LLM-first generation usually completes in 10-30 seconds.", "LLM 主导生成通常在 10-30 秒内完成。")}</p>
        ) : null}

        <label>
          {t(
            language,
            "Natural language preferences and constraints (optional)",
            "自然语言偏好与限制（可选）",
          )}
          <textarea
            placeholder={t(
              language,
              "e.g. prefer dumbbells, dislike barbell squats, left shoulder impingement, bodybuilding style, keep sessions <= 50 min",
              "例如：偏好哑铃，不喜欢杠铃深蹲，左肩夹挤，偏健美训练风格，单次不超过 50 分钟",
            )}
            value={naturalLanguageRequest}
            onChange={(event) => setNaturalLanguageRequest(event.target.value)}
          />
        </label>

        <div className="button-row">
          <button type="button" onClick={generatePlan} disabled={busy}>
            {busy ? t(language, "Generating...", "生成中...") : t(language, "Generate Draft", "生成草案")}
          </button>
          <button
            type="button"
            onClick={activateGeneratedPlan}
            className="primary-cta"
            disabled={busy || !generatedPlanId}
          >
            {t(language, "Activate Draft", "激活草案")}
          </button>
        </div>

        <p className="mono-line">
          {t(language, "Draft plan id: ", "草案计划 ID：")}
          <span>{generatedPlanId ?? t(language, "None", "无")}</span>
        </p>

        {generationResult ? (
          <div className="info-stack">
            <p className="mono-line">
              {t(language, "Planning path: ", "生成路径：")}
              <span>{generationResult.planningPath}</span>
            </p>
            <p className="mono-line">
              {t(language, "Repairs applied: ", "修复次数：")}
              <span>{generationResult.repairsApplied}</span>
            </p>
            <p className="muted">{generationResult.generationSummary}</p>
            {generationResult.constraintParsing.requested ? (
              <>
                <p className="muted">
                  {t(
                    language,
                    `Natural-language parse: ${
                      generationResult.constraintParsing.parsed ? "parsed" : "failed/skipped"
                    }, fields applied ${generationResult.constraintParsing.appliedFields}.`,
                    `自然语言解析：${
                      generationResult.constraintParsing.parsed ? "成功" : "失败/跳过"
                    }，生效字段 ${generationResult.constraintParsing.appliedFields} 个。`,
                  )}
                </p>
                {generationResult.constraintParsing.parsedConstraints ? (
                  <>
                    <p className="muted">
                      {t(language, "Parsed constraints (structured):", "解析后的结构化约束：")}
                    </p>
                    <pre className="json-preview">
                      {JSON.stringify(generationResult.constraintParsing.parsedConstraints, null, 2)}
                    </pre>
                  </>
                ) : null}
              </>
            ) : null}
          </div>
        ) : null}
      </SectionCard>

      {infoMessage ? <p className="status-line">{infoMessage}</p> : null}
      {errorMessage ? <p className="status-line error">{errorMessage}</p> : null}
    </AppShell>
  );
}
