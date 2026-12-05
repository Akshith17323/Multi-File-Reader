import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import AppShell from "./AppShell";
import Brand from "./Brand";
import FormatShowcase from "./FormatShowcase";
import ThemeToggle from "../ThemeToggle";

export default function AuthLayout({
  children,
  title,
  description,
}: {
  children: ReactNode;
  title: string;
  description: string;
}) {
  return (
    <AppShell standalone className="mfr-auth-page" contentClassName="mfr-auth-content flex flex-col">
      <div className="flex items-center justify-between gap-4">
        <Brand />
        <ThemeToggle />
      </div>
      <div className="grid flex-1 items-center gap-10 py-10 lg:grid-cols-2 lg:gap-20 lg:py-12">
        <div className="hidden max-w-xl space-y-5 lg:block">
          <h2 className="text-3xl font-medium leading-[1.12] tracking-[-0.02em] text-foreground xl:text-4xl">
            Every document in one quiet reading desk
          </h2>
          <p className="max-w-md text-sm leading-relaxed text-foreground-muted">
            Keep your books and papers together. Read across formats, open multiple tabs, and pick up where you left off.
          </p>
          <FormatShowcase className="max-w-lg" />
        </div>
        <div className="mx-auto w-full max-w-md">
          <Link href="/" className="mb-5 inline-flex items-center gap-1.5 rounded-lg text-xs font-medium text-foreground-muted transition-colors hover:text-foreground">
            <ArrowLeft size={14} strokeWidth={1.5} />Back to home
          </Link>
          <section className="mfr-panel rounded-2xl p-6 sm:p-8">
            <header className="mb-6 space-y-1.5">
              <h1 className="text-2xl font-medium tracking-[-0.02em] text-foreground">{title}</h1>
              <p className="text-sm leading-relaxed text-foreground-muted">{description}</p>
            </header>
            {children}
          </section>
        </div>
      </div>
    </AppShell>
  );
}
