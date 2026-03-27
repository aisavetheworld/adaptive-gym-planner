"use client";

import { AppShell } from "@/src/components/app-shell";
import { DevSessionCard } from "@/src/components/dev-session-card";
import { SectionCard } from "@/src/components/ui-kit";
import { t } from "@/src/i18n/labels";
import { useUiLanguage } from "@/src/i18n/ui-language";

export default function HomePage() {
  const { language } = useUiLanguage();

  return (
    <AppShell
      title={t(language, "Structured Training Planner", "结构化训练计划器")}
      subtitle={t(
        language,
        "MVP shell for onboarding, plan generation, daily execution, logging, and week-level adaptation.",
        "MVP 演示包含：入门设置、计划生成、每日执行、训练记录与周级自适应。",
      )}
    >
      <DevSessionCard />

      <SectionCard
        title={t(language, "Demo Flow", "演示流程")}
        subtitle={t(language, "Recommended walkthrough sequence for portfolio demos.", "作品集演示建议顺序。")}
      >
        <ol className="ordered-list">
          <li>{t(language, "Create/load a dev session user.", "创建或加载开发会话用户。")}</li>
          <li>{t(language, "Open Onboarding and submit profile constraints.", "进入入门设置并提交训练约束。")}</li>
          <li>{t(language, "Generate a plan and activate the draft.", "生成训练计划并激活草案。")}</li>
          <li>{t(language, "Use Today to start workout and log planned sets.", "在“今日训练”开始训练并记录组数据。")}</li>
          <li>{t(language, "Submit a recovery check-in.", "提交恢复状态打卡。")}</li>
          <li>{t(language, "Return to Dashboard and run week adaptation.", "返回仪表盘执行周级自适应。")}</li>
        </ol>
      </SectionCard>
    </AppShell>
  );
}
