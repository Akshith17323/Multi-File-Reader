"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, BookOpen, Download, FileText, FolderOpen, Layers, Lock, Monitor } from "lucide-react";
import AppShell from "@/components/ui/AppShell";
import FormatShowcase from "@/components/ui/FormatShowcase";
import { DESKTOP_RELEASES_URL } from "@/config/serviceStatus";
import { useEnvironment } from "@/hooks/useEnvironment";
import { openBrowserFiles } from "@/services/browserFiles";
import { createReaderUrl } from "@/utils/readerSession";

const FEATURES = [
  { icon: Layers, title: "Every document in one window", detail: "PDF, EPUB, and plain text open in tabs, side by side." },
  { icon: BookOpen, title: "Picks up where you stopped", detail: "Page, chapter, and scroll position are restored on return." },
  { icon: Lock, title: "Your files stay yours", detail: "Nothing is uploaded. Browser files stay on this device." },
];

export default function Home() {
  const router = useRouter();
  const { isElectron } = useEnvironment();
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState("");

  const openInBrowser = async () => {
    if (opening) return;
    setOpening(true); setError("");
    try {
      const result = await openBrowserFiles();
      if (result.urls.length) {
        router.push(createReaderUrl(result.urls));
        return;
      }
      if (result.skipped) setError("Only PDF, EPUB, TXT, and Markdown files can be opened.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open that file.");
    } finally {
      setOpening(false);
    }
  };

  return (
    <AppShell className="flex flex-col justify-center" contentClassName="space-y-16">
      <div className="flex flex-col items-center justify-between gap-10 lg:flex-row lg:gap-16">
        <div className="w-full max-w-xl flex-1 space-y-5">
          <p className="font-mono text-xs uppercase tracking-wider text-foreground-subtle">MultiReader</p>

          <h1 className="text-3xl font-medium leading-[1.08] tracking-[-0.02em] text-foreground sm:text-4xl lg:text-5xl">
            Read PDFs, EPUBs, and plain text side by side
          </h1>

          <p className="max-w-md text-base leading-relaxed text-foreground-muted">
            One quiet library for books, papers, and notes. Open several documents in tabs and pick up on the exact page you left.
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            {isElectron ? (
              <button onClick={() => router.push("/files")} className="mfr-button-primary min-h-11 px-5">
                Open your library
                <ArrowRight size={16} aria-hidden="true" />
              </button>
            ) : (
              <button onClick={openInBrowser} disabled={opening} className="mfr-button-primary min-h-11 px-5">
                <FolderOpen size={16} aria-hidden="true" />
                {opening ? "Opening…" : "Open a file in your browser"}
              </button>
            )}
            {!isElectron && (
              <a href={DESKTOP_RELEASES_URL} target="_blank" rel="noopener noreferrer" className="mfr-button-secondary min-h-11 px-5">
                <Download size={16} aria-hidden="true" />
                Get the desktop app
              </a>
            )}
          </div>

          {error && <p role="alert" className="text-sm text-foreground-muted">{error}</p>}

          <p className="text-xs text-foreground-muted">
            No account needed to read. Sign in only if you want your bookmarks on another device.
          </p>
        </div>

        <div className="flex w-full justify-center lg:flex-1">
          <FormatShowcase className="w-full max-w-lg" />
        </div>
      </div>

      <section aria-label="What MultiReader does">
        <ul className="grid gap-3 sm:grid-cols-3">
          {FEATURES.map(({ icon: Icon, title, detail }) => (
            <li key={title} className="mfr-panel flex gap-3 rounded-xl p-4">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border-subtle bg-background text-primary">
                <Icon size={16} strokeWidth={1.5} aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-foreground">{title}</p>
                <p className="mt-0.5 text-xs leading-relaxed text-foreground-muted">{detail}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section aria-label="Download" className="mfr-panel rounded-2xl p-6 sm:p-8">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1.5">
            <h2 className="text-xl font-medium tracking-tight text-foreground sm:text-2xl">Take your library offline</h2>
            <p className="max-w-md text-sm leading-relaxed text-foreground-muted">
              The desktop app opens files straight from your computer, works without a connection, and keeps your place between launches.
            </p>
          </div>
          <div className="flex shrink-0 flex-col items-start gap-1.5">
            <a href={DESKTOP_RELEASES_URL} target="_blank" rel="noopener noreferrer" className="mfr-button-primary min-h-11 px-5">
              <Monitor size={16} aria-hidden="true" />
              Download for macOS
            </a>
            <span className="text-xs text-foreground-muted">Windows and Linux builds are coming later.</span>
          </div>
        </div>
      </section>

      <section aria-label="Formats" className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-foreground-subtle">
        <span className="inline-flex items-center gap-1.5"><FileText size={13} aria-hidden="true" />PDF</span>
        <span className="inline-flex items-center gap-1.5"><BookOpen size={13} aria-hidden="true" />EPUB</span>
        <span className="inline-flex items-center gap-1.5"><Layers size={13} aria-hidden="true" />TXT and Markdown</span>
        <span className="ml-auto inline-flex items-center gap-1.5"><Lock size={13} aria-hidden="true" />Files never leave your device</span>
      </section>
    </AppShell>
  );
}
