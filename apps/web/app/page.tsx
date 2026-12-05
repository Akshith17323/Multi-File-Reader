"use client";
import { useRouter } from "next/navigation";
import AppShell from "@/components/ui/AppShell";
import FormatShowcase from "@/components/ui/FormatShowcase";

export default function Home() {
  const router = useRouter();

  return (
    <AppShell className="flex items-center" contentClassName="flex flex-col items-center justify-between gap-10 lg:flex-row lg:gap-16">
      <div className="w-full max-w-xl flex-1 space-y-5">
        <h1 className="text-3xl font-medium leading-[1.08] tracking-[-0.02em] text-foreground sm:text-4xl lg:text-5xl">
          Read PDFs, EPUBs, and plain text side by side
        </h1>

        <p className="max-w-md text-base leading-relaxed text-foreground-muted">
          One quiet library for books, papers, and notes. Open multiple documents in tabs and pick up on the exact page you left.
        </p>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <button
            onClick={() => router.push("/auth/login")}
            className="mfr-button-primary min-h-11 px-5"
          >
            Log in
          </button>
          <button
            onClick={() => router.push("/auth/signup")}
            className="mfr-button-secondary min-h-11 px-5"
          >
            Create account
          </button>
        </div>
      </div>

      <div className="flex w-full justify-center lg:flex-1">
        <FormatShowcase className="w-full max-w-lg" />
      </div>
    </AppShell>
  );
}
