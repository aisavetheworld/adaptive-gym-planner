"use client";

import type { ButtonHTMLAttributes, ReactNode } from "react";

function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

type SectionCardProps = {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
};

export function SectionCard({ title, subtitle, actions, children, className }: SectionCardProps) {
  return (
    <article className={cx("card section-card", className)}>
      <header className="section-header">
        <div>
          <h2>{title}</h2>
          {subtitle ? <p className="muted">{subtitle}</p> : null}
        </div>
        {actions ? <div className="section-actions">{actions}</div> : null}
      </header>
      <div className="section-body">{children}</div>
    </article>
  );
}

type MetricCardProps = {
  label: string;
  value: string;
  hint?: string;
  tone?: "default" | "good" | "warn" | "quiet";
  footer?: ReactNode;
  className?: string;
};

export function MetricCard({ label, value, hint, tone = "default", footer, className }: MetricCardProps) {
  return (
    <div className={cx("metric-card", `metric-${tone}`, className)}>
      <p className="metric-label">{label}</p>
      <p className="metric-value">{value}</p>
      {hint ? <p className="metric-hint">{hint}</p> : null}
      {footer ? <div className="metric-footer">{footer}</div> : null}
    </div>
  );
}

type StatePanelProps = {
  kind?: "loading" | "empty" | "error" | "info";
  title: string;
  description: string;
  action?: ReactNode;
  actions?: ReactNode;
  className?: string;
};

export function StatePanel({
  kind = "info",
  title,
  description,
  action,
  actions,
  className,
}: StatePanelProps) {
  const actionNode = actions ?? action;

  return (
    <div className={cx("state-panel", `state-${kind}`, className)}>
      <div>
        <p className="state-title">{title}</p>
        <p className="state-description">{description}</p>
      </div>
      {actionNode ? <div className="state-action">{actionNode}</div> : null}
    </div>
  );
}

type ActionButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "md" | "sm";
  block?: boolean;
};

export function ActionButton({
  variant = "primary",
  size = "md",
  block = false,
  className,
  type,
  ...props
}: ActionButtonProps) {
  return (
    <button
      type={type ?? "button"}
      className={cx("app-button", `app-button-${variant}`, `app-button-${size}`, block && "app-button-block", className)}
      {...props}
    />
  );
}

type BadgeProps = {
  tone?: "default" | "good" | "warn" | "quiet";
  children: ReactNode;
};

export function Badge({ tone = "default", children }: BadgeProps) {
  return <span className={cx("ui-badge", `ui-badge-${tone}`)}>{children}</span>;
}
