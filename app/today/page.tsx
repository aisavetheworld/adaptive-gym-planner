"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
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
import { t, workoutStatusLabel } from "@/src/i18n/labels";
import { useUiLanguage } from "@/src/i18n/ui-language";

type TodayWorkoutData = {
  workoutDayId: string;
  scheduledDate: string;
  title: string;
  status: "PLANNED" | "COMPLETED" | "SKIPPED";
  exercises: Array<{
    workoutExerciseId: string;
    orderIndex: number;
    exerciseId: string;
    name: string;
    setsPlanned: number;
    repsMin: number;
    repsMax: number;
    targetRpeMin: number;
    targetRpeMax: number;
    restSeconds: number;
  }>;
};

type SetInputRow = {
  workoutExerciseId: string;
  exerciseId: string;
  setIndex: number;
  repsActual: string;
  weightKg: string;
  rpe: string;
  completed: boolean;
};

type TodayPageState = "loading" | "ready" | "no_plan" | "rest_day" | "error";

const todayDate = new Date().toISOString().slice(0, 10);

export default function TodayPage() {
  const { language } = useUiLanguage();
  const [userId, setUserId] = useState<string | null>(null);

  const [pageState, setPageState] = useState<TodayPageState>("loading");
  const [todayWorkout, setTodayWorkout] = useState<TodayWorkoutData | null>(null);
  const [stateDescription, setStateDescription] = useState(
    t(language, "Loading today's training...", "正在加载今日训练..."),
  );

  const [workoutLogId, setWorkoutLogId] = useState<string | null>(null);
  const [setRows, setSetRows] = useState<SetInputRow[]>([]);
  const [skipReason, setSkipReason] = useState(
    t(language, "Need extra recovery", "今天需要更多恢复"),
  );

  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);

  const [sleepQuality, setSleepQuality] = useState("4");
  const [soreness, setSoreness] = useState("2");
  const [stress, setStress] = useState("2");
  const [energy, setEnergy] = useState("4");
  const [motivation, setMotivation] = useState("4");
  const [painFlag, setPainFlag] = useState(false);
  const [checkinNote, setCheckinNote] = useState("");

  useEffect(() => {
    const stored = getStoredSession();
    if (stored) {
      setUserId(stored.userId);
      return;
    }

    setPageState("error");
    setStateDescription(
      t(
        language,
        "No development session found. Create one from Home or the panel above.",
        "未找到开发会话，请先在首页或上方面板创建。",
      ),
    );
  }, [language]);

  useEffect(() => {
    void loadTodayWorkout();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  const groupedRows = useMemo(() => {
    const map = new Map<string, SetInputRow[]>();
    for (const row of setRows) {
      const key = row.workoutExerciseId;
      const bucket = map.get(key) ?? [];
      bucket.push(row);
      map.set(key, bucket);
    }

    return map;
  }, [setRows]);

  const totalSets = setRows.length;
  const completedSets = setRows.filter((row) => row.completed).length;
  const setProgressPercent = totalSets > 0 ? Math.round((completedSets / totalSets) * 100) : 0;
  const workoutStarted = Boolean(workoutLogId);
  const progressTone: "default" | "good" | "warn" | "quiet" =
    setProgressPercent >= 85 ? "good" : setProgressPercent >= 50 ? "default" : "warn";

  async function loadTodayWorkout() {
    if (!userId) {
      return;
    }

    setPageState("loading");
    setErrorMessage(null);
    setErrorCode(null);
    setMessage(null);

    const result = await apiRequest<TodayWorkoutData>("/api/v1/workouts/today", { userId });

    if (result.data) {
      setTodayWorkout(result.data);
      setPageState("ready");
      setStateDescription(t(language, "Workout loaded.", "训练已加载。"));
      setWorkoutLogId(null);
      setSetRows(buildSetRows(result.data));
      return;
    }

    const fallback = result.error?.message ?? t(language, "Failed to load workout.", "加载训练失败。");
    if (fallback.toLowerCase().includes("active plan")) {
      setPageState("no_plan");
      setStateDescription(
        t(
          language,
          "No active plan. Generate and activate a plan from Onboarding.",
          "当前没有激活计划，请在入门设置中生成并激活计划。",
        ),
      );
      setTodayWorkout(null);
      return;
    }

    if (fallback.toLowerCase().includes("no workout scheduled")) {
      setPageState("rest_day");
      setStateDescription(
        t(
          language,
          "No workout scheduled for today. Use today for recovery and check-in.",
          "今天没有安排训练，可用于恢复与状态打卡。",
        ),
      );
      setTodayWorkout(null);
      return;
    }

    setPageState("error");
    setStateDescription(fallback);
    setTodayWorkout(null);
  }

  function buildSetRows(workout: TodayWorkoutData): SetInputRow[] {
    return workout.exercises.flatMap((exercise) =>
      Array.from({ length: exercise.setsPlanned }).map((_, index) => ({
        workoutExerciseId: exercise.workoutExerciseId,
        exerciseId: exercise.exerciseId,
        setIndex: index + 1,
        repsActual: String(exercise.repsMin),
        weightKg: "",
        rpe: String(exercise.targetRpeMin),
        completed: true,
      })),
    );
  }

  function updateSetRow(
    workoutExerciseId: string,
    setIndex: number,
    key: keyof SetInputRow,
    value: string | boolean,
  ) {
    setSetRows((previous) =>
      previous.map((row) =>
        row.workoutExerciseId === workoutExerciseId && row.setIndex === setIndex
          ? { ...row, [key]: value }
          : row,
      ),
    );
  }

  function setExerciseCompletion(workoutExerciseId: string, completed: boolean) {
    setSetRows((previous) =>
      previous.map((row) =>
        row.workoutExerciseId === workoutExerciseId ? { ...row, completed } : row,
      ),
    );
  }

  function resetActionState() {
    setErrorMessage(null);
    setErrorCode(null);
    setMessage(null);
  }

  async function startWorkout() {
    if (!userId || !todayWorkout) {
      return;
    }

    setBusy(true);
    resetActionState();

    const result = await apiRequest<{ workoutLogId: string }>(
      `/api/v1/workout-days/${todayWorkout.workoutDayId}/start`,
      {
        method: "POST",
        userId,
      },
    );

    setBusy(false);

    if (result.error || !result.data) {
      setErrorCode(result.error?.code ?? "INTERNAL_ERROR");
      setErrorMessage(result.error?.message ?? t(language, "Failed to start workout.", "开始训练失败。"));
      return;
    }

    setWorkoutLogId(result.data.workoutLogId);
    setMessage(t(language, "Workout started. Log sets and finish when done.", "训练已开始，请记录组数据并在结束后完成训练。"));
  }

  async function saveSetLogs() {
    if (!userId || !workoutLogId) {
      setErrorCode("INVALID_STATE");
      setErrorMessage(t(language, "Start workout before logging sets.", "请先开始训练，再记录组数据。"));
      return;
    }

    setBusy(true);
    resetActionState();

    const result = await apiRequest<{ saved: number }>(
      `/api/v1/workout-logs/${workoutLogId}/sets`,
      {
        method: "PUT",
        userId,
        body: {
          sets: setRows.map((row) => ({
            workoutExerciseId: row.workoutExerciseId,
            setIndex: row.setIndex,
            exerciseId: row.exerciseId,
            repsActual: row.repsActual ? Number(row.repsActual) : undefined,
            weightKg: row.weightKg ? Number(row.weightKg) : undefined,
            rpe: row.rpe ? Number(row.rpe) : undefined,
            completed: row.completed,
            isWarmup: false,
          })),
        },
      },
    );

    setBusy(false);

    if (result.error || !result.data) {
      setErrorCode(result.error?.code ?? "INTERNAL_ERROR");
      setErrorMessage(result.error?.message ?? t(language, "Set logging failed.", "组记录保存失败。"));
      return;
    }

    setMessage(t(language, `Saved ${result.data.saved} set logs.`, `已保存 ${result.data.saved} 条组记录。`));
  }

  async function finishWorkout() {
    if (!userId || !workoutLogId) {
      setErrorCode("INVALID_STATE");
      setErrorMessage(t(language, "Start workout before finishing.", "请先开始训练，再进行完成操作。"));
      return;
    }

    setBusy(true);
    resetActionState();

    const result = await apiRequest<{ workoutLogId: string; status: "COMPLETED" }>(
      `/api/v1/workout-logs/${workoutLogId}`,
      {
        method: "PATCH",
        userId,
        body: {
          status: "COMPLETED",
          durationMin: 45,
          sessionRpe: 7.5,
          completionRatio: totalSets === 0 ? 0 : Number((completedSets / totalSets).toFixed(2)),
        },
      },
    );

    setBusy(false);

    if (result.error || !result.data) {
      setErrorCode(result.error?.code ?? "INTERNAL_ERROR");
      setErrorMessage(result.error?.message ?? t(language, "Failed to finish workout.", "完成训练失败。"));
      return;
    }

    setMessage(t(language, "Workout completed.", "训练已完成。"));
    await loadTodayWorkout();
  }

  async function skipWorkoutDay() {
    if (!userId || !todayWorkout?.workoutDayId) {
      return;
    }

    setBusy(true);
    resetActionState();

    const result = await apiRequest<{ workoutDayId: string }>(
      `/api/v1/workout-days/${todayWorkout.workoutDayId}/skip`,
      {
        method: "POST",
        userId,
        body: {
          reason: skipReason,
        },
      },
    );

    setBusy(false);

    if (result.error || !result.data) {
      setErrorCode(result.error?.code ?? "INTERNAL_ERROR");
      setErrorMessage(result.error?.message ?? t(language, "Failed to skip workout.", "跳过训练失败。"));
      return;
    }

    setMessage(t(language, "Workout day marked as skipped.", "今日训练已标记为跳过。"));
    await loadTodayWorkout();
  }

  async function submitRecoveryCheckIn() {
    if (!userId) {
      setErrorCode("UNAUTHORIZED");
      setErrorMessage(t(language, "Create/load dev session first.", "请先创建或加载开发会话。"));
      return;
    }

    setBusy(true);
    resetActionState();

    const result = await apiRequest<{ checkInId: string; readinessScore: number }>(
      "/api/v1/recovery-checkins",
      {
        method: "POST",
        userId,
        body: {
          date: todayDate,
          sleepQuality: Number(sleepQuality),
          soreness: Number(soreness),
          stress: Number(stress),
          energy: Number(energy),
          motivation: Number(motivation),
          painFlag,
          notes: checkinNote.trim() || undefined,
        },
      },
    );

    setBusy(false);

    if (result.error || !result.data) {
      if (result.error?.code === "CONFLICT") {
        setErrorCode("CONFLICT");
        setErrorMessage(t(language, "You already submitted a recovery check-in for today.", "今天已经提交过恢复打卡。"));
        return;
      }

      setErrorCode(result.error?.code ?? "INTERNAL_ERROR");
      setErrorMessage(result.error?.message ?? t(language, "Recovery check-in failed.", "恢复打卡失败。"));
      return;
    }

    setMessage(t(language, `Recovery check-in saved. Readiness ${result.data.readinessScore}/100.`, `恢复打卡已保存，准备度 ${result.data.readinessScore}/100。`));
  }

  return (
    <AppShell
      title={t(language, "Today Workout", "今日训练")}
      subtitle={t(
        language,
        "Execute the session: start, log sets clearly, finish, then submit readiness feedback.",
        "执行今日训练：开始、记录组数据、完成训练，再提交恢复反馈。",
      )}
    >
      <DevSessionCard onSessionChange={setUserId} />

      <div className="status-stack">
        {pageState === "loading" ? (
          <StatePanel
            kind="loading"
            title={t(language, "Loading workout", "正在加载训练")}
            description={stateDescription}
          />
        ) : null}

        {pageState === "no_plan" ? (
          <StatePanel
            kind="empty"
            title={t(language, "No active plan", "无激活计划")}
            description={stateDescription}
            actions={
              <>
                <Link href="/onboarding" className="inline-link">
                  {t(language, "Go to Onboarding", "前往入门设置")}
                </Link>
                <Link href="/dashboard" className="inline-link">
                  {t(language, "Open Dashboard", "打开仪表盘")}
                </Link>
              </>
            }
          />
        ) : null}

        {pageState === "rest_day" ? (
          <StatePanel
            kind="info"
            title={t(language, "Rest day", "休息日")}
            description={stateDescription}
            action={
              <Link href="/dashboard" className="inline-link">
                {t(language, "Open Dashboard", "打开仪表盘")}
              </Link>
            }
          />
        ) : null}

        {pageState === "error" ? (
          <StatePanel
            kind="error"
            title={t(language, "Workout unavailable", "训练数据不可用")}
            description={stateDescription}
            actions={
              <>
                <ActionButton variant="ghost" size="sm" onClick={loadTodayWorkout} disabled={busy}>
                  {t(language, "Retry", "重试")}
                </ActionButton>
                <Link href="/dashboard" className="inline-link">
                  {t(language, "Open Dashboard", "打开仪表盘")}
                </Link>
              </>
            }
          />
        ) : null}
      </div>

      {pageState === "ready" && todayWorkout ? (
        <div className="today-layout">
          <SectionCard
            title={t(language, "Execution Flow", "执行流程")}
            subtitle={t(
              language,
              "1) start session  2) log sets  3) finish workout  4) submit recovery.",
              "1）开始训练  2）记录组数据  3）完成训练  4）提交恢复打卡。",
            )}
          >
            <div className="today-flow">
              <span className={workoutStarted ? "flow-chip flow-chip-done" : "flow-chip flow-chip-active"}>
                {t(language, "1. Start", "1. 开始")}
              </span>
              <span className={workoutStarted ? "flow-chip flow-chip-active" : "flow-chip"}>
                {t(language, "2. Log Sets", "2. 记录组")}
              </span>
              <span
                className={
                  workoutStarted && setProgressPercent >= 80
                    ? "flow-chip flow-chip-active"
                    : "flow-chip"
                }
              >
                {t(language, "3. Finish", "3. 完成")}
              </span>
              <span className="flow-chip">{t(language, "4. Recovery", "4. 恢复")}</span>
            </div>
          </SectionCard>

          <SectionCard
            title={todayWorkout.title}
            subtitle={t(
              language,
              `${todayWorkout.scheduledDate} · ${todayWorkout.exercises.length} exercises`,
              `${todayWorkout.scheduledDate} · ${todayWorkout.exercises.length} 个动作`,
            )}
            actions={<Badge tone="good">{workoutStatusLabel(language, todayWorkout.status)}</Badge>}
          >
            <div className="today-summary-grid">
              <MetricCard
                label={t(language, "Session Progress", "训练进度")}
                value={`${setProgressPercent}%`}
                hint={t(
                  language,
                  `${completedSets}/${totalSets} sets marked complete`,
                  `已完成 ${completedSets}/${totalSets} 组`,
                )}
                tone={progressTone}
              />
              <MetricCard
                label={t(language, "Workout Log", "训练日志")}
                value={workoutStarted ? t(language, "IN PROGRESS", "进行中") : t(language, "NOT STARTED", "未开始")}
                hint={workoutLogId ?? t(language, "Start workout to create workout log id", "开始训练后会生成训练日志 ID")}
                tone={workoutStarted ? "good" : "warn"}
              />
              <MetricCard
                label={t(language, "Exercises", "动作数量")}
                value={String(todayWorkout.exercises.length)}
                hint={t(
                  language,
                  `${todayWorkout.exercises.reduce((sum, item) => sum + item.setsPlanned, 0)} planned sets`,
                  `计划总组数 ${todayWorkout.exercises.reduce((sum, item) => sum + item.setsPlanned, 0)} 组`,
                )}
                tone="quiet"
              />
            </div>

            <div className="today-cta">
              <div className="today-cta-meta">
                <p className="today-cta-title">
                  {workoutStarted
                    ? t(language, "Workout in progress", "训练进行中")
                    : t(language, "Ready to start today's session", "准备开始今日训练")}
                </p>
                <p className="muted">
                  {workoutStarted
                    ? t(language, "Log your sets, save once, then finish the workout.", "先记录组数据并保存，再完成训练。")
                    : t(
                        language,
                        "Click start first. Set logging unlocks after workout log is created.",
                        "请先点击开始训练，生成日志后才可记录组数据。",
                      )}
                </p>
                <p className="mono-line">
                  {t(language, "Workout day id: ", "训练日 ID：")}
                  <span>{todayWorkout.workoutDayId}</span>
                </p>
                <p className="mono-line">
                  {t(language, "Workout log id: ", "训练日志 ID：")}
                  <span>{workoutLogId ?? t(language, "Not started", "未开始")}</span>
                </p>
              </div>

              <div className="today-cta-actions">
                {!workoutStarted ? (
                  <ActionButton variant="primary" onClick={startWorkout} disabled={busy} block>
                    {t(language, "Start Workout", "开始训练")}
                  </ActionButton>
                ) : (
                  <>
                    <ActionButton variant="secondary" onClick={saveSetLogs} disabled={busy} block>
                      {t(language, "Save Set Logs", "保存组记录")}
                    </ActionButton>
                    <ActionButton variant="primary" onClick={finishWorkout} disabled={busy} block>
                      {t(language, "Finish Workout", "完成训练")}
                    </ActionButton>
                  </>
                )}
              </div>
            </div>
          </SectionCard>

          <SectionCard
            title={t(language, "Exercise Cards", "动作卡片")}
            subtitle={t(language, "Fill set rows directly. Keep rows unchecked if a set was skipped.", "直接填写每组数据。若某组未完成，请取消勾选。")}
          >
            <div className="exercise-grid">
              {todayWorkout.exercises.map((exercise) => {
                const rows = groupedRows.get(exercise.workoutExerciseId) ?? [];
                const exerciseCompleted = rows.length > 0 && rows.every((row) => row.completed);

                return (
                  <article key={exercise.workoutExerciseId} className="exercise-card">
                    <header className="exercise-header">
                      <div className="exercise-card-top">
                        <p className="exercise-title">
                          <span className="exercise-index">{exercise.orderIndex}</span>
                          <span>{exercise.name}</span>
                        </p>
                        <Badge tone={exerciseCompleted ? "good" : "warn"}>
                          {exerciseCompleted ? t(language, "READY", "已就绪") : t(language, "PENDING", "待完成")}
                        </Badge>
                      </div>

                      <div className="exercise-meta-row">
                        <span className="exercise-meta-chip">
                          {t(language, `Sets ${exercise.setsPlanned}`, `组数 ${exercise.setsPlanned}`)}
                        </span>
                        <span className="exercise-meta-chip">
                          {t(language, `Reps ${exercise.repsMin}-${exercise.repsMax}`, `次数 ${exercise.repsMin}-${exercise.repsMax}`)}
                        </span>
                        <span className="exercise-meta-chip">
                          RPE {exercise.targetRpeMin}-{exercise.targetRpeMax}
                        </span>
                        <span className="exercise-meta-chip">
                          {t(language, `Rest ${exercise.restSeconds}s`, `休息 ${exercise.restSeconds} 秒`)}
                        </span>
                      </div>

                      <div className="button-row">
                        <ActionButton
                          variant="ghost"
                          size="sm"
                          onClick={() => setExerciseCompletion(exercise.workoutExerciseId, true)}
                          disabled={busy}
                        >
                          {t(language, "Mark All Complete", "全部标记完成")}
                        </ActionButton>
                        <ActionButton
                          variant="ghost"
                          size="sm"
                          onClick={() => setExerciseCompletion(exercise.workoutExerciseId, false)}
                          disabled={busy}
                        >
                          {t(language, "Mark All Pending", "全部标记待完成")}
                        </ActionButton>
                      </div>
                    </header>

                    <div className="set-grid">
                      {rows.map((row) => (
                        <div
                          key={`${row.workoutExerciseId}-${row.setIndex}`}
                          className={row.completed ? "set-row set-row-complete" : "set-row set-row-pending"}
                        >
                          <div className="set-row-head">
                            <p className="set-pill">{t(language, `Set ${row.setIndex}`, `第 ${row.setIndex} 组`)}</p>
                            <p className="set-status">
                              {row.completed
                                ? t(language, "Included in completion", "计入完成率")
                                : t(language, "Excluded", "不计入")}
                            </p>
                          </div>

                          <div className="set-row-grid">
                            <label>
                              {t(language, "Reps", "次数")}
                              <input
                                type="number"
                                min={0}
                                max={40}
                                inputMode="numeric"
                                value={row.repsActual}
                                onChange={(event) =>
                                  updateSetRow(
                                    row.workoutExerciseId,
                                    row.setIndex,
                                    "repsActual",
                                    event.target.value,
                                  )
                                }
                              />
                            </label>
                            <label>
                              {t(language, "Weight kg", "重量 kg")}
                              <input
                                type="number"
                                min={0}
                                step="0.5"
                                inputMode="decimal"
                                value={row.weightKg}
                                onChange={(event) =>
                                  updateSetRow(
                                    row.workoutExerciseId,
                                    row.setIndex,
                                    "weightKg",
                                    event.target.value,
                                  )
                                }
                              />
                            </label>
                            <label>
                              RPE
                              <input
                                type="number"
                                min={1}
                                max={10}
                                step="0.5"
                                inputMode="decimal"
                                value={row.rpe}
                                onChange={(event) =>
                                  updateSetRow(row.workoutExerciseId, row.setIndex, "rpe", event.target.value)
                                }
                              />
                            </label>
                            <label className="checkbox-field">
                              <input
                                type="checkbox"
                                checked={row.completed}
                                onChange={(event) =>
                                  updateSetRow(row.workoutExerciseId, row.setIndex, "completed", event.target.checked)
                                }
                              />
                              {t(language, "Complete", "完成")}
                            </label>
                          </div>
                        </div>
                      ))}
                    </div>
                  </article>
                );
              })}
            </div>

            {workoutStarted ? (
              <div className="today-bottom-bar">
                <ActionButton variant="secondary" onClick={saveSetLogs} disabled={busy}>
                  {t(language, "Save Set Logs", "保存组记录")}
                </ActionButton>
                <ActionButton variant="primary" onClick={finishWorkout} disabled={busy}>
                  {t(language, "Finish Workout", "完成训练")}
                </ActionButton>
              </div>
            ) : null}
          </SectionCard>

          <SectionCard
            title={t(language, "Cannot Train Today?", "今天无法训练？")}
            subtitle={t(language, "Skip this workout day with a reason for audit trail.", "填写原因后可跳过今日训练，便于后续追踪。")}
          >
            <div className="field-grid">
              <label>
                {t(language, "Skip reason", "跳过原因")}
                <input value={skipReason} onChange={(event) => setSkipReason(event.target.value)} />
              </label>
            </div>
            <div className="button-row">
              <ActionButton variant="danger" onClick={skipWorkoutDay} disabled={busy}>
                {t(language, "Mark Workout as Skipped", "标记为已跳过")}
              </ActionButton>
            </div>
          </SectionCard>
        </div>
      ) : null}

      <SectionCard
        title={t(language, "Recovery Check-In", "恢复打卡")}
        subtitle={t(language, "Daily readiness input used by week-level adaptation logic.", "每日恢复输入，会用于周级自适应逻辑。")}
      >
        <div className="field-grid">
          <label>
            {t(language, "Sleep (1-5)", "睡眠 (1-5)")}
            <input
              type="number"
              min={1}
              max={5}
              value={sleepQuality}
              onChange={(event) => setSleepQuality(event.target.value)}
            />
          </label>
          <label>
            {t(language, "Soreness (1-5)", "酸痛 (1-5)")}
            <input
              type="number"
              min={1}
              max={5}
              value={soreness}
              onChange={(event) => setSoreness(event.target.value)}
            />
          </label>
          <label>
            {t(language, "Stress (1-5)", "压力 (1-5)")}
            <input
              type="number"
              min={1}
              max={5}
              value={stress}
              onChange={(event) => setStress(event.target.value)}
            />
          </label>
          <label>
            {t(language, "Energy (1-5)", "精力 (1-5)")}
            <input
              type="number"
              min={1}
              max={5}
              value={energy}
              onChange={(event) => setEnergy(event.target.value)}
            />
          </label>
          <label>
            {t(language, "Motivation (1-5)", "动力 (1-5)")}
            <input
              type="number"
              min={1}
              max={5}
              value={motivation}
              onChange={(event) => setMotivation(event.target.value)}
            />
          </label>
          <label className="checkbox-field">
            <input type="checkbox" checked={painFlag} onChange={(event) => setPainFlag(event.target.checked)} />
            {t(language, "Pain flag", "疼痛标记")}
          </label>
        </div>
        <label>
          {t(language, "Notes", "备注")}
          <textarea value={checkinNote} onChange={(event) => setCheckinNote(event.target.value)} />
        </label>
        <div className="button-row">
          <ActionButton variant="primary" onClick={submitRecoveryCheckIn} disabled={busy}>
            {t(language, "Submit Recovery Check-In", "提交恢复打卡")}
          </ActionButton>
        </div>

        {errorCode === "CONFLICT" ? (
          <StatePanel
            kind="empty"
            title={t(language, "Recovery already submitted", "今日恢复已提交")}
            description={t(
              language,
              "You already submitted a recovery check-in for today. Edit tomorrow's check-in on the next day.",
              "今天已经提交过恢复打卡，请在下一天再提交新的记录。",
            )}
          />
        ) : null}
      </SectionCard>

      <div className="status-stack">
        {message ? (
          <StatePanel kind="info" title={t(language, "Action completed", "操作已完成")} description={message} />
        ) : null}
        {errorMessage ? (
          <StatePanel
            kind={errorCode === "CONFLICT" ? "info" : "error"}
            title={
              errorCode === "CONFLICT"
                ? t(language, "Already submitted today", "今日已提交")
                : t(language, "Action failed", "操作失败")
            }
            description={errorMessage}
            actions={
              <ActionButton variant="ghost" size="sm" onClick={loadTodayWorkout} disabled={busy}>
                {t(language, "Refresh Today", "刷新今日训练")}
              </ActionButton>
            }
          />
        ) : null}
      </div>
    </AppShell>
  );
}
