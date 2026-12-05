import { FileText, BookOpen, Layers, BookmarkCheck } from "lucide-react";
import type { ReactNode } from "react";

export function FormatCard({
  icon,
  label,
  detail,
  color = "text-foreground",
}: {
  icon: ReactNode;
  label: string;
  detail: string;
  color?: string;
}) {
  return (
    <div className="flex min-w-0 items-center gap-3 rounded-xl border border-border-subtle bg-surface-hover/65 p-3 transition-colors hover:bg-surface-hover">
      <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border-subtle bg-background ${color}`}>
        {icon}
      </div>
      <div className="min-w-0">
        <p className="text-sm font-semibold text-foreground">{label}</p>
        <p className="truncate text-xs text-foreground-muted">{detail}</p>
      </div>
    </div>
  );
}

export default function FormatShowcase({ className = "" }: { className?: string }) {
  return (
    <section aria-label="Reader preview" className={`mfr-panel overflow-hidden rounded-2xl ${className}`}>
      {/* Multi-tab strip */}
      <div className="flex items-center gap-1 border-b border-border-subtle bg-surface-hover px-3 pt-2.5">
        <div className="relative flex items-center gap-2 rounded-t-lg border border-b-0 border-border-subtle bg-surface px-3 py-2 text-xs font-medium text-foreground">
          <FileText size={14} strokeWidth={1.5} className="text-primary" aria-hidden="true" />
          <span className="truncate">Field Notes.pdf</span>
          <span className="absolute inset-x-0 top-0 h-[2px] rounded-t bg-primary" />
        </div>
        <div className="flex items-center gap-2 px-3 py-2 text-xs text-foreground-muted">
          <BookOpen size={14} strokeWidth={1.5} aria-hidden="true" />
          <span className="truncate">Meditations.epub</span>
        </div>
        <div className="hidden items-center gap-2 px-3 py-2 text-xs text-foreground-muted sm:flex">
          <Layers size={14} strokeWidth={1.5} aria-hidden="true" />
          <span className="truncate">reading-list.txt</span>
        </div>
      </div>

      {/* Document body */}
      <div className="space-y-4 p-5 sm:p-6">
        <div className="flex items-center justify-between gap-3 text-xs text-foreground-muted">
          <span className="font-medium text-foreground">Chapter 4 · Margin &amp; Memory</span>
          <span className="font-mono tabular-nums text-foreground-subtle">p. 42 / 128</span>
        </div>

        <div className="space-y-2 border-l-2 border-primary/40 pl-3.5 text-sm leading-relaxed text-foreground-muted">
          <p className="text-foreground">
            Keep reference manuals, long-form books, and plain-text notes open in one workspace without losing your place.
          </p>
          <p className="text-xs text-foreground-subtle">
            Bookmarks and tab layout restore automatically when you return.
          </p>
        </div>

        {/* Reading progress */}
        <div className="space-y-1.5 pt-1">
          <div className="flex items-center justify-between text-xs">
            <span className="inline-flex items-center gap-1.5 text-foreground-muted">
              <BookmarkCheck size={14} strokeWidth={1.5} className="text-primary" aria-hidden="true" />
              Saved at 33%
            </span>
            <span className="font-mono text-foreground-subtle">PDF · EPUB · TXT</span>
          </div>
          <div className="h-1 w-full overflow-hidden rounded-full bg-surface-hover">
            <div className="h-full w-1/3 rounded-full bg-primary" />
          </div>
        </div>
      </div>
    </section>
  );
}
