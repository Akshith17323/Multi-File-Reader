"use client";
import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { useGoogleLogin } from "@react-oauth/google";
import AppShell from "./AppShell";
import Brand from "./Brand";
import FormatShowcase from "./FormatShowcase";
import InlineNotice from "./InlineNotice";
import ThemeToggle from "../ThemeToggle";

function GoogleIcon({ className = "w-5 h-5" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <path fill="currentColor" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
      <path fill="currentColor" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
      <path fill="currentColor" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z" />
      <path fill="currentColor" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" />
    </svg>
  );
}

function ActiveGoogleAuthButton({
  isLoading,
  label,
  onSuccess,
  onError,
}: {
  isLoading: boolean;
  label: string;
  onSuccess: (credentialResponse: { access_token?: string; credential?: string }) => void;
  onError: () => void;
}) {
  const googleLogin = useGoogleLogin({ onSuccess, onError });
  return (
    <div className="flex justify-center">
      <button type="button" onClick={() => googleLogin()} disabled={isLoading} className="mfr-button-secondary w-full" aria-label={label}>
        <GoogleIcon className="h-4 w-4" />
        <span>Continue with Google</span>
      </button>
    </div>
  );
}

export function GoogleAuthButton({
  isLoading,
  label,
  unavailableId,
  unavailableText,
  onSuccess,
  onError,
}: {
  isLoading: boolean;
  label: string;
  unavailableId: string;
  unavailableText: string;
  onSuccess: (credentialResponse: { access_token?: string; credential?: string }) => void;
  onError: () => void;
}) {
  if (!process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID) {
    return (
      <div className="space-y-3">
        <button type="button" disabled aria-describedby={unavailableId} className="mfr-button-secondary w-full" aria-label={label}>
          <GoogleIcon className="h-4 w-4" />
          <span>Continue with Google</span>
        </button>
        <InlineNotice id={unavailableId} tone="warning">{unavailableText}</InlineNotice>
      </div>
    );
  }
  return <ActiveGoogleAuthButton isLoading={isLoading} label={label} onSuccess={onSuccess} onError={onError} />;
}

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
            The PDF and the EPUB can sit together
          </h2>
          <p className="max-w-md text-sm leading-relaxed text-foreground-muted">
            The notes can come too. Each file gets a tab, and the reader saves the spot when it’s time to go.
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
