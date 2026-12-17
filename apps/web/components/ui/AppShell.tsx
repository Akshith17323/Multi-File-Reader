import type { ReactNode } from "react";

export default function AppShell({
  children,
  className = "",
  contentClassName = "",
  standalone = false,
}: {
  children: ReactNode;
  className?: string;
  contentClassName?: string;
  standalone?: boolean;
}) {
  return (
    <main className={`mfr-page ${standalone ? "mfr-page-standalone" : ""} ${className}`}>
      <div className={`mfr-page-content ${contentClassName}`}>{children}</div>
    </main>
  );
}

export function PageHeader({
  eyebrow,
  title,
  accent,
  description,
  action,
  className = "",
}: {
  eyebrow?: string;
  title: string;
  accent?: string;
  description: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <header className={`flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between ${className}`}>
      <div className="min-w-0 space-y-1.5">
        {eyebrow && (
          <p className="font-mono text-xs text-foreground-subtle">{eyebrow}</p>
        )}
        <h1 className="mfr-page-title">
          {title}{accent ? ` ${accent}` : ""}
        </h1>
        <p className="max-w-lg text-sm leading-relaxed text-foreground-muted">{description}</p>
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </header>
  );
}
