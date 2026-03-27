"use client";

import { useEffect, useState } from "react";
import { apiRequest } from "@/src/client/api";
import { clearSession, getStoredSession, storeSession } from "@/src/client/session";
import { useUiLanguage } from "@/src/i18n/ui-language";
import { ActionButton, SectionCard } from "@/src/components/ui-kit";

type DevSessionResponse = {
  userId: string;
  email: string;
  name: string | null;
  timezone: string;
  isNew: boolean;
};

type DevSessionCardProps = {
  onSessionChange?: (userId: string | null) => void;
};

export function DevSessionCard({ onSessionChange }: DevSessionCardProps) {
  const { language } = useUiLanguage();
  const isZh = language === "zh";
  const [email, setEmail] = useState("demo@example.com");
  const [name, setName] = useState("Demo User");
  const [timezone, setTimezone] = useState("UTC");
  const [userId, setUserId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const stored = getStoredSession();
    if (!stored) {
      return;
    }

    setEmail(stored.email);
    setUserId(stored.userId);
    onSessionChange?.(stored.userId);
  }, [onSessionChange]);

  async function createOrReuseSession() {
    setBusy(true);
    setMessage(null);

    const result = await apiRequest<DevSessionResponse>("/api/dev/session", {
      method: "POST",
      body: {
        email,
        name,
        timezone,
      },
    });

    setBusy(false);

    if (result.error || !result.data) {
      setMessage(result.error?.message ?? "Failed to create session");
      return;
    }

    storeSession({
      userId: result.data.userId,
      email: result.data.email,
    });
    setUserId(result.data.userId);
    setMessage(
      result.data.isNew
        ? isZh
          ? "已创建开发用户会话。"
          : "Created dev user session."
        : isZh
          ? "已加载现有开发用户。"
          : "Loaded existing dev user.",
    );
    onSessionChange?.(result.data.userId);
  }

  function resetSession() {
    clearSession();
    setUserId(null);
    setMessage(isZh ? "本地会话已清除。" : "Local session cleared.");
    onSessionChange?.(null);
  }

  return (
    <SectionCard
      title={isZh ? "开发会话" : "Dev Session"}
      subtitle={
        isZh
          ? "创建或加载本地开发用户，并在浏览器中保存当前 user id。"
          : "Create or load a local development user and store the active user id in browser session."
      }
    >
      <p className="muted">
        {isZh
          ? "用于无需完整登录的 MVP 测试流程。请求会从本地存储读取 "
          : "This powers MVP testing flows without full auth. Requests use "}
        <code>x-user-id</code>
        {isZh ? "。" : " from local storage."}
      </p>

      <div className="field-grid">
        <label>
          {isZh ? "邮箱" : "Email"}
          <input value={email} onChange={(event) => setEmail(event.target.value)} />
        </label>
        <label>
          {isZh ? "姓名" : "Name"}
          <input value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <label>
          {isZh ? "时区" : "Timezone"}
          <input value={timezone} onChange={(event) => setTimezone(event.target.value)} />
        </label>
      </div>

      <div className="button-row">
        <ActionButton type="button" variant="primary" onClick={createOrReuseSession} disabled={busy}>
          {busy ? (isZh ? "处理中..." : "Working...") : isZh ? "创建 / 加载会话" : "Create / Load Session"}
        </ActionButton>
        <ActionButton type="button" variant="ghost" onClick={resetSession}>
          {isZh ? "清除会话" : "Clear Session"}
        </ActionButton>
      </div>

      <p className="mono-line">
        {isZh ? "当前用户: " : "Active user: "}
        <span>{userId ?? (isZh ? "无" : "None")}</span>
      </p>
      {message ? <p className="status-line">{message}</p> : null}
    </SectionCard>
  );
}
