"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { getStoredSession } from "@/src/client/session";
import { t } from "@/src/i18n/labels";
import { useUiLanguage } from "@/src/i18n/ui-language";

type AppShellProps = {
  title: string;
  subtitle: string;
  children: React.ReactNode;
};

export function AppShell({ title, subtitle, children }: AppShellProps) {
  const [sessionLine, setSessionLine] = useState("No local dev session");
  const pathname = usePathname();
  const { language, setLanguage, ready } = useUiLanguage();
  const isZh = language === "zh";

  useEffect(() => {
    const session = getStoredSession();
    if (!session) {
      setSessionLine(t(language, "No local dev session", "暂无本地开发会话"));
      return;
    }

    setSessionLine(`${session.email} · ${session.userId}`);
  }, [language]);

  return (
    <main className="page-shell">
      <header className="hero">
        <div className="hero-topline">
          <p className="eyebrow">{isZh ? "自适应健身计划器" : "Adaptive Gym Planner"}</p>
          <div className="hero-topline-right">
            <label className="language-select">
              <span>{isZh ? "语言" : "Language"}</span>
              <select
                value={language}
                onChange={(event) => setLanguage(event.target.value === "zh" ? "zh" : "en")}
                disabled={!ready}
              >
                <option value="en">English</option>
                <option value="zh">中文</option>
              </select>
            </label>
            <span className="hero-tag">{isZh ? "演示版" : "MVP Demo"}</span>
          </div>
        </div>
        <h1>{title}</h1>
        <p className="subtitle">{subtitle}</p>
        <p className="session-line">
          {isZh ? "当前会话: " : "Session: "}
          {sessionLine}
        </p>
      </header>

      <nav className="nav-row">
        {[
          { href: "/", label: isZh ? "首页" : "Home" },
          { href: "/onboarding", label: isZh ? "入门设置" : "Onboarding" },
          { href: "/dashboard", label: isZh ? "仪表盘" : "Dashboard" },
          { href: "/today", label: isZh ? "今日训练" : "Today" },
        ].map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className={pathname === item.href ? "nav-link nav-link-active" : "nav-link"}
          >
            {item.label}
          </Link>
        ))}
      </nav>

      <section className="content-grid">{children}</section>
    </main>
  );
}
