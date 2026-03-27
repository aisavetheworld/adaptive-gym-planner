"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { GetDashboardSummaryResponse, UserProfileDto } from "@/src/api/contracts";
import { apiRequest } from "@/src/client/api";
import { getStoredSession } from "@/src/client/session";
import { AppShell } from "@/src/components/app-shell";
import { DevSessionCard } from "@/src/components/dev-session-card";
import {
  ActionButton,
  Badge,
  MetricCard,
  SectionCard,
  StatePanel,
} from "@/src/components/ui-kit";
import {
  adaptationActionLabel,
  planStatusLabel,
  t,
  todayWorkoutStateLabel,
  workoutStatusLabel,
} from "@/src/i18n/labels";
import { useUiLanguage } from "@/src/i18n/ui-language";

type DashboardSummary = NonNullable<GetDashboardSummaryResponse["data"]>["summary"];

type GeneratePlanData = {
  planId: string;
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
};

type AdaptData = {
  targetWeekNumber: number;
  action: "PROGRESS" | "MAINTAIN" | "REDUCE_VOLUME" | "DELOAD";
  metrics: {
    plannedSessions: number;
    completedSessions: number;
    adherenceScore: number;
    avgSessionRpe: number | null;
    avgReadiness: number | null;
    painCheckInCount: number;
  };
  changesSummary: string[];
};

const todayDate = new Date().toISOString().slice(0, 10);

export default function DashboardPage() {
  const { language } = useUiLanguage();
  const [userId, setUserId] = useState<string | null>(null);
  const [profile, setProfile] = useState<UserProfileDto | null>(null);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);

  const [newPlanWeeks, setNewPlanWeeks] = useState<4 | 6 | 8>(4);
  const [newPlanName, setNewPlanName] = useState("Regenerated Plan");
  const [newPlanStartDate, setNewPlanStartDate] = useState(todayDate);
  const [enableLlmEnhancement, setEnableLlmEnhancement] = useState(false);
  const [naturalLanguageRequest, setNaturalLanguageRequest] = useState("");
  const [generatedPlanId, setGeneratedPlanId] = useState<string | null>(null);
  const [generationResult, setGenerationResult] = useState<GeneratePlanData | null>(null);

  const [sourceWeekNumber, setSourceWeekNumber] = useState("1");
  const [busy, setBusy] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionErrorCode, setActionErrorCode] = useState<string | null>(null);

  useEffect(() => {
    const stored = getStoredSession();
    if (stored) {
      setUserId(stored.userId);
    }
  }, []);

  useEffect(() => {
    void refreshData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  useEffect(() => {
    if (summary?.currentWeek?.weekNumber) {
      setSourceWeekNumber(String(summary.currentWeek.weekNumber));
    }
  }, [summary?.currentWeek?.weekNumber]);

  async function refreshData() {
    if (!userId) {
      setProfile(null);
      setSummary(null);
      setSummaryError(null);
      return;
    }

    setLoadingSummary(true);
    setSummaryError(null);

    const [profileRes, summaryRes] = await Promise.all([
      apiRequest<{ profile: UserProfileDto }>("/api/v1/me/profile", { userId }),
      apiRequest<{ summary: DashboardSummary }>("/api/v1/dashboard/summary", { userId }),
    ]);

    setLoadingSummary(false);
    setProfile(profileRes.data?.profile ?? null);

    if (summaryRes.error || !summaryRes.data?.summary) {
      setSummary(null);
      setSummaryError(
        summaryRes.error?.message ?? t(language, "Failed to load dashboard summary.", "加载仪表盘概览失败。"),
      );
      return;
    }

    setSummary(summaryRes.data.summary);
  }

  function resetActionState() {
    setActionError(null);
    setActionErrorCode(null);
    setActionMessage(null);
  }

  async function generatePlan() {
    if (!userId) {
      setActionErrorCode("UNAUTHORIZED");
      setActionError(t(language, "Create/load dev session first.", "请先创建或加载开发会话。"));
      return;
    }

    setBusy(true);
    resetActionState();
    setActionMessage(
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
        startDate: newPlanStartDate,
        weeksCount: newPlanWeeks,
        name: newPlanName.trim() || undefined,
        enableLlmEnhancement,
        naturalLanguageRequest: naturalLanguageRequest.trim() || undefined,
      },
    });

    setBusy(false);

    if (result.error || !result.data) {
      setActionErrorCode(result.error?.code ?? "INTERNAL_ERROR");
      setActionError(result.error?.message ?? t(language, "Generate plan failed.", "生成计划失败。"));
      setGenerationResult(null);
      return;
    }

    setGenerationResult(result.data);
    setGeneratedPlanId(result.data.planId);
    setActionMessage(
      t(
        language,
        `Draft created: ${result.data.planId} (${result.data.planningPath})`,
        `草案已创建：${result.data.planId}（${result.data.planningPath}）`,
      ),
    );
  }

  async function activatePlan() {
    if (!userId || !generatedPlanId) {
      setActionErrorCode("INVALID_STATE");
      setActionError(t(language, "Generate a draft plan first.", "请先生成计划草案。"));
      return;
    }

    setBusy(true);
    resetActionState();

    const result = await apiRequest<{ activePlanId: string }>(
      `/api/v1/plans/${generatedPlanId}/activate`,
      {
        method: "POST",
        userId,
      },
    );

    setBusy(false);

    if (result.error || !result.data) {
      setActionErrorCode(result.error?.code ?? "INTERNAL_ERROR");
      setActionError(result.error?.message ?? t(language, "Activate plan failed.", "激活计划失败。"));
      return;
    }

    setActionMessage(t(language, `Plan activated: ${result.data.activePlanId}`, `计划已激活：${result.data.activePlanId}`));
    await refreshData();
  }

  async function adaptNextWeek() {
    if (!userId || !summary?.activePlan?.id) {
      setActionErrorCode("NO_ACTIVE_PLAN");
      setActionError(t(language, "No active plan found.", "未找到当前激活计划。"));
      return;
    }

    setBusy(true);
    resetActionState();

    const result = await apiRequest<AdaptData>(
      `/api/v1/plans/${summary.activePlan.id}/adapt-next-week`,
      {
        method: "POST",
        userId,
        body: {
          sourceWeekNumber: Number(sourceWeekNumber),
        },
      },
    );

    setBusy(false);

    if (result.error || !result.data) {
      if (result.error?.code === "INSUFFICIENT_DATA") {
        setActionErrorCode("INSUFFICIENT_DATA");
        setActionError(
          t(
            language,
            "Insufficient adaptation data. Complete at least one workout or recovery check-in in the source week.",
            "自适应数据不足。请先在来源周至少完成一次训练记录或恢复打卡。",
          ),
        );
        return;
      }

      setActionErrorCode(result.error?.code ?? "INTERNAL_ERROR");
      setActionError(result.error?.message ?? t(language, "Adaptation failed.", "周级自适应失败。"));
      return;
    }

    setActionMessage(
      t(
        language,
        `Week ${result.data.targetWeekNumber}: ${result.data.action} (adherence ${Math.round(
          result.data.metrics.adherenceScore * 100,
        )}%).`,
        `第 ${result.data.targetWeekNumber} 周：${adaptationActionLabel(language, result.data.action)}（执行率 ${Math.round(
          result.data.metrics.adherenceScore * 100,
        )}%）。`,
      ),
    );
    await refreshData();
  }

  const adherencePercent = useMemo(() => {
    if (summary?.adherence.score == null) {
      return t(language, "N/A", "无数据");
    }

    return `${Math.round(summary.adherence.score * 100)}%`;
  }, [language, summary?.adherence.score]);

  const adherenceTone: "default" | "good" | "warn" | "quiet" =
    summary?.adherence.score == null
      ? "quiet"
      : summary.adherence.score >= 0.8
        ? "good"
        : summary.adherence.score < 0.6
          ? "warn"
          : "default";

  const readinessTone: "good" | "warn" | "quiet" =
    summary?.readiness.weekAverage == null
      ? "quiet"
      : summary.readiness.weekAverage >= 65
        ? "good"
        : "warn";

  const todayTone: "good" | "warn" | "quiet" = summary?.todayWorkout
    ? "good"
    : summary?.todayWorkoutState === "NO_ACTIVE_PLAN"
      ? "warn"
      : "quiet";

  return (
    <AppShell
      title={t(language, "Dashboard", "仪表盘")}
      subtitle={t(
        language,
        "Your command center for active plan health, this week execution, and adaptation decisions.",
        "查看激活计划健康度、本周执行情况与自适应决策的核心面板。",
      )}
    >
      <DevSessionCard onSessionChange={setUserId} />

      <div className="status-stack">
        {!userId ? (
          <StatePanel
            kind="empty"
            title={t(language, "No dev session yet", "暂无开发会话")}
            description={t(
              language,
              "Create or load a dev session above to load your planning data.",
              "请先在上方创建或加载开发会话，再读取你的训练数据。",
            )}
          />
        ) : null}

        {loadingSummary ? (
          <StatePanel
            kind="loading"
            title={t(language, "Refreshing dashboard", "正在刷新仪表盘")}
            description={t(
              language,
              "Syncing active plan, current week, adherence, and readiness signals...",
              "正在同步激活计划、本周进度、执行率与恢复信号...",
            )}
          />
        ) : null}

        {summaryError ? (
          <StatePanel
            kind="error"
            title={t(language, "Dashboard unavailable", "仪表盘暂不可用")}
            description={summaryError}
            action={
              <ActionButton variant="ghost" size="sm" onClick={refreshData} disabled={busy}>
                {t(language, "Retry", "重试")}
              </ActionButton>
            }
          />
        ) : null}
      </div>

      {summary ? (
        <div className="dashboard-layout">
          <SectionCard
            title={t(language, "Performance Snapshot", "核心概览")}
            subtitle={t(
              language,
              "Six core signals for plan status, execution quality, and adaptation readiness.",
              "六个核心信号，快速判断计划状态、执行质量与自适应准备度。",
            )}
            actions={
              <ActionButton variant="ghost" size="sm" onClick={refreshData} disabled={busy}>
                {t(language, "Refresh", "刷新")}
              </ActionButton>
            }
          >
            <div className="dashboard-intro">
              <p className="muted">
                {t(
                  language,
                  "Read from left to right: plan context, this week execution, then recovery and adaptation outcome.",
                  "从左到右阅读：计划背景、本周执行、恢复状态与自适应结果。",
                )}
              </p>
              <div className="dashboard-intro-actions">
                <Link href="/today" className="inline-link">
                  {t(language, "Open Today", "打开今日训练")}
                </Link>
                <Link href="/onboarding" className="inline-link">
                  {t(language, "Edit Onboarding", "编辑入门设置")}
                </Link>
              </div>
            </div>

            <div className="summary-grid">
              <MetricCard
                label={t(language, "Active Plan", "当前计划")}
                value={
                  summary.activePlan
                    ? t(language, `${summary.activePlan.weeksCount} weeks`, `${summary.activePlan.weeksCount} 周`)
                    : t(language, "No Active Plan", "无激活计划")
                }
                hint={
                  summary.activePlan
                    ? `${summary.activePlan.name} · ${summary.activePlan.startDate} → ${summary.activePlan.endDate}`
                    : t(
                        language,
                        "Generate and activate from Onboarding or Control Panel",
                        "请在入门设置或控制面板中生成并激活计划",
                      )
                }
                tone={summary.activePlan ? "good" : "warn"}
                className="metric-card-strong"
                footer={
                  <Badge tone={summary.activePlan ? "good" : "warn"}>
                    {summary.activePlan
                      ? planStatusLabel(language, summary.activePlan.status)
                      : t(language, "ACTION REQUIRED", "需要操作")}
                  </Badge>
                }
              />

              <MetricCard
                label={t(language, "Current Week", "当前周")}
                value={
                  summary.currentWeek
                    ? t(language, `Week ${summary.currentWeek.weekNumber}`, `第 ${summary.currentWeek.weekNumber} 周`)
                    : t(language, "Out of Range", "不在计划范围")
                }
                hint={
                  summary.currentWeek
                    ? `${summary.currentWeek.startDate} → ${summary.currentWeek.endDate}`
                    : t(language, "Date is outside active plan range", "当前日期超出激活计划范围")
                }
                tone={summary.currentWeek ? "default" : "quiet"}
                className="metric-card-strong"
              />

              <MetricCard
                label={t(language, "Today's Workout", "今日训练")}
                value={
                  summary.todayWorkout
                    ? t(
                        language,
                        `${summary.todayWorkout.exerciseCount} Exercises`,
                        `${summary.todayWorkout.exerciseCount} 个动作`,
                      )
                    : summary.todayWorkoutState === "REST_DAY"
                      ? t(language, "Rest Day", "休息日")
                      : t(language, "No Plan", "无计划")
                }
                hint={
                  summary.todayWorkout
                    ? `${summary.todayWorkout.title} · ${workoutStatusLabel(language, summary.todayWorkout.status)}`
                    : summary.todayWorkoutState === "REST_DAY"
                      ? t(language, "No workout scheduled today", "今天没有安排训练")
                    : t(language, "No active plan linked", "未关联激活计划")
                }
                tone={todayTone}
                className="metric-card-strong"
                footer={
                  <div className="summary-quick">
                    <Badge tone={summary.todayWorkout ? "good" : "quiet"}>
                      {todayWorkoutStateLabel(language, summary.todayWorkoutState)}
                    </Badge>
                    {summary.todayWorkout ? (
                      <Link href="/today" className="inline-link">
                        {t(language, "Open Today", "打开今日训练")}
                      </Link>
                    ) : null}
                  </div>
                }
              />

              <MetricCard
                label={t(language, "Adherence", "执行率")}
                value={adherencePercent}
                hint={t(
                  language,
                  `${summary.adherence.completedSessions}/${summary.adherence.plannedSessions} sessions completed`,
                  `已完成 ${summary.adherence.completedSessions}/${summary.adherence.plannedSessions} 次训练`,
                )}
                tone={adherenceTone}
                footer={
                  <Badge tone={adherenceTone}>
                    {t(language, `${summary.adherence.completedSessions} done`, `${summary.adherence.completedSessions} 次完成`)}
                  </Badge>
                }
              />

              <MetricCard
                label={t(language, "Readiness", "恢复准备度")}
                value={
                  summary.readiness.weekAverage == null
                    ? t(language, "N/A", "无数据")
                    : `${summary.readiness.weekAverage}/100`
                }
                hint={
                  summary.readiness.latestScore == null
                    ? t(language, "No check-ins submitted this week", "本周尚未提交恢复打卡")
                    : t(
                        language,
                        `Latest ${summary.readiness.latestScore}/100 on ${summary.readiness.latestDate}`,
                        `最新 ${summary.readiness.latestDate}：${summary.readiness.latestScore}/100`,
                      )
                }
                tone={readinessTone}
                footer={
                  <Badge tone={summary.readiness.painFlagsThisWeek > 0 ? "warn" : "quiet"}>
                    {t(
                      language,
                      `Pain flags: ${summary.readiness.painFlagsThisWeek}`,
                      `疼痛标记：${summary.readiness.painFlagsThisWeek}`,
                    )}
                  </Badge>
                }
              />

              <MetricCard
                label={t(language, "Latest Adaptation", "最近一次自适应")}
                value={
                  summary.latestAdaptation
                    ? adaptationActionLabel(language, summary.latestAdaptation.action)
                    : t(language, "Not Run", "未执行")
                }
                hint={
                  summary.latestAdaptation
                    ? t(
                        language,
                        `Target week ${summary.latestAdaptation.targetWeekNumber} · ${new Date(
                          summary.latestAdaptation.createdAt,
                        )
                          .toISOString()
                          .slice(0, 10)}`,
                        `目标周：第 ${summary.latestAdaptation.targetWeekNumber} 周 · ${new Date(
                          summary.latestAdaptation.createdAt,
                        )
                          .toISOString()
                          .slice(0, 10)}`,
                      )
                    : t(language, "Run adaptation after workout + recovery data exist", "有训练和恢复数据后即可执行自适应")
                }
                tone={summary.latestAdaptation ? "default" : "quiet"}
                footer={
                  summary.latestAdaptation ? (
                    <Badge tone="quiet">
                      {t(language, `Week ${summary.latestAdaptation.targetWeekNumber}`, `第 ${summary.latestAdaptation.targetWeekNumber} 周`)}
                    </Badge>
                  ) : (
                    <Badge tone="quiet">{t(language, "Pending", "待执行")}</Badge>
                  )
                }
              />
            </div>
          </SectionCard>

          <SectionCard
            title={t(language, "Plan Generation Transparency", "计划生成透明度")}
            subtitle={t(
              language,
              "Shows how the active plan was produced and whether repairs/fallback were required.",
              "展示当前计划的生成路径，以及是否发生修复/回退。",
            )}
          >
            {summary.latestGeneration ? (
              <div className="adaptation-grid">
                <div className="info-stack">
                  <p className="mono-line">
                    {t(language, "Planning path: ", "生成路径：")}
                    <span>{summary.latestGeneration.planningPath}</span>
                  </p>
                  <p className="mono-line">
                    {t(language, "Repairs applied: ", "修复次数：")}
                    <span>{summary.latestGeneration.repairsApplied}</span>
                  </p>
                  <p className="muted">{summary.latestGeneration.generationSummary}</p>
                </div>

                <div className="info-stack">
                  <MetricCard
                    label={t(language, "LLM Used", "是否使用 LLM")}
                    value={summary.latestGeneration.llmUsed ? t(language, "Yes", "是") : t(language, "No", "否")}
                    tone={summary.latestGeneration.llmUsed ? "default" : "quiet"}
                  />
                  <MetricCard
                    label={t(language, "Fallback", "是否回退")}
                    value={summary.latestGeneration.fallbackUsed ? t(language, "Yes", "是") : t(language, "No", "否")}
                    tone={summary.latestGeneration.fallbackUsed ? "warn" : "good"}
                  />
                  <MetricCard
                    label={t(language, "Model", "模型")}
                    value={summary.latestGeneration.llmModel ?? t(language, "N/A", "无数据")}
                    tone="quiet"
                  />
                </div>
              </div>
            ) : (
              <StatePanel
                kind="info"
                title={t(language, "No generation run found", "暂无生成记录")}
                description={t(
                  language,
                  "Generate a plan draft to see planning path and repair transparency here.",
                  "生成一个计划草案后，可在这里查看路径和修复透明信息。",
                )}
              />
            )}
          </SectionCard>

          {!summary.activePlan ? (
            <StatePanel
              kind="empty"
              title={t(language, "No active plan", "无激活计划")}
              description={t(
                language,
                "Finish onboarding and activate a plan before using daily execution and adaptation workflows.",
                "请先完成入门设置并激活计划，再使用每日执行与周级自适应。",
              )}
              actions={
                <>
                  <Link href="/onboarding" className="inline-link">
                    {t(language, "Go to Onboarding", "前往入门设置")}
                  </Link>
                  <Link href="/today" className="inline-link">
                    {t(language, "Open Today", "打开今日训练")}
                  </Link>
                </>
              }
            />
          ) : null}

          <SectionCard
            title={t(language, "Latest Adaptation Result", "最近一次自适应详情")}
            subtitle={t(language, "Most recent deterministic weekly decision with supporting signals.", "最近一次确定性周决策与支撑指标。")}
          >
            {summary.latestAdaptation ? (
              <div className="adaptation-grid">
                <div className="info-stack">
                  <p className="adaptation-action">
                    <span>{t(language, "Decision", "决策")}</span>
                    <strong>{adaptationActionLabel(language, summary.latestAdaptation.action)}</strong>
                  </p>
                  <p className="mono-line">
                    {t(language, "Target week: ", "目标周：")}
                    <span>{summary.latestAdaptation.targetWeekNumber}</span>
                  </p>
                  <p className="mono-line">
                    {t(language, "Adherence at decision: ", "决策时执行率：")}
                    <span>{Math.round(summary.latestAdaptation.adherenceScore * 100)}%</span>
                  </p>
                  <p className="muted">
                    {summary.latestAdaptation.reasoning ??
                      t(
                        language,
                        "No reasoning text captured. MVP adaptation still ran with deterministic metrics.",
                        "未记录推理文本。MVP 仍按确定性指标完成自适应。",
                      )}
                  </p>
                </div>
                <div className="info-stack">
                  <MetricCard
                    label={t(language, "Avg Readiness", "平均恢复度")}
                    value={
                      summary.latestAdaptation.avgReadiness == null
                        ? t(language, "N/A", "无数据")
                        : `${summary.latestAdaptation.avgReadiness}/100`
                    }
                    tone="quiet"
                  />
                  <MetricCard
                    label={t(language, "Avg Session RPE", "平均训练 RPE")}
                    value={
                      summary.latestAdaptation.avgSessionRpe == null
                        ? t(language, "N/A", "无数据")
                        : String(summary.latestAdaptation.avgSessionRpe)
                    }
                    tone="quiet"
                  />
                  <MetricCard
                    label={t(language, "Pain Check-Ins", "疼痛打卡数")}
                    value={String(summary.latestAdaptation.painCheckInCount)}
                    tone={summary.latestAdaptation.painCheckInCount > 0 ? "warn" : "good"}
                  />
                </div>
              </div>
            ) : (
              <StatePanel
                kind="info"
                title={t(language, "No adaptation event yet", "暂无自适应事件")}
                description={t(
                  language,
                  "Run adaptation after this week has at least workout logs or recovery check-ins.",
                  "当本周至少有训练记录或恢复打卡后，即可运行自适应。",
                )}
              />
            )}
          </SectionCard>
        </div>
      ) : null}

      <SectionCard
        title={t(language, "Control Panel", "控制面板")}
        subtitle={t(language, "Regenerate/activate plans and trigger deterministic next-week adaptation.", "重新生成/激活计划，并触发下一周确定性自适应。")}
      >
        {!profile ? (
          <StatePanel
            kind="empty"
            title={t(language, "Profile missing", "档案未完善")}
            description={t(language, "Complete onboarding profile fields before generating plans.", "生成计划前请先完成入门档案。")}
            action={
              <Link href="/onboarding" className="inline-link">
                {t(language, "Complete Onboarding", "完成入门设置")}
              </Link>
            }
          />
        ) : (
          <>
            <div className="field-grid">
              <label>
                {t(language, "Start date", "开始日期")}
                <input
                  type="date"
                  value={newPlanStartDate}
                  onChange={(event) => setNewPlanStartDate(event.target.value)}
                />
              </label>
              <label>
                {t(language, "Weeks", "周数")}
                <select
                  value={newPlanWeeks}
                  onChange={(event) => setNewPlanWeeks(Number(event.target.value) as 4 | 6 | 8)}
                >
                  <option value={4}>4</option>
                  <option value={6}>6</option>
                  <option value={8}>8</option>
                </select>
              </label>
              <label>
                {t(language, "Plan name", "计划名称")}
                <input value={newPlanName} onChange={(event) => setNewPlanName(event.target.value)} />
              </label>
            </div>

            <label className="checkbox-field">
              <input
                type="checkbox"
                checked={enableLlmEnhancement}
                onChange={(event) => setEnableLlmEnhancement(event.target.checked)}
              />
              {t(language, "Enable LLM-led generation for this draft (optional)", "为该草案启用 LLM 主导生成（可选）")}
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
                  "e.g. dislike overhead pressing, right knee pain, prefer bodybuilding style, keep intensity moderate",
                  "例如：不喜欢过头推举、右膝疼痛、偏健美风格、强度保持中等",
                )}
                value={naturalLanguageRequest}
                onChange={(event) => setNaturalLanguageRequest(event.target.value)}
              />
            </label>

            <div className="button-row">
              <ActionButton variant="secondary" onClick={generatePlan} disabled={busy}>
                {busy ? t(language, "Generating...", "生成中...") : t(language, "Generate Draft", "生成草案")}
              </ActionButton>
              <ActionButton
                variant="primary"
                onClick={activatePlan}
                disabled={busy || !generatedPlanId}
              >
                {t(language, "Activate Draft", "激活草案")}
              </ActionButton>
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

            <div className="field-grid">
              <label>
                {t(language, "Source week number", "来源周编号")}
                <input value={sourceWeekNumber} onChange={(event) => setSourceWeekNumber(event.target.value)} />
              </label>
            </div>

            <div className="button-row">
              <ActionButton
                variant="primary"
                onClick={adaptNextWeek}
                disabled={busy || !summary?.activePlan?.id}
              >
                {t(language, "Run Week Adaptation", "执行周级自适应")}
              </ActionButton>
            </div>
          </>
        )}

        <div className="status-stack">
          {actionMessage ? (
            <StatePanel kind="info" title={t(language, "Action completed", "操作已完成")} description={actionMessage} />
          ) : null}

          {actionError ? (
            <StatePanel
              kind={actionErrorCode === "INSUFFICIENT_DATA" ? "empty" : "error"}
              title={
                actionErrorCode === "INSUFFICIENT_DATA"
                  ? t(language, "Insufficient adaptation data", "自适应数据不足")
                  : t(language, "Action failed", "操作失败")
              }
              description={actionError}
              actions={
                actionErrorCode === "INSUFFICIENT_DATA" ? (
                  <>
                    <Link href="/today" className="inline-link">
                      {t(language, "Log Today Workout", "记录今日训练")}
                    </Link>
                    <ActionButton variant="ghost" size="sm" onClick={refreshData} disabled={busy}>
                      {t(language, "Refresh Summary", "刷新概览")}
                    </ActionButton>
                  </>
                ) : (
                  <ActionButton variant="ghost" size="sm" onClick={refreshData} disabled={busy}>
                    {t(language, "Refresh Summary", "刷新概览")}
                  </ActionButton>
                )
              }
            />
          ) : null}
        </div>
      </SectionCard>
    </AppShell>
  );
}
