"use client";
import React, { useState } from "react";
import { Eye, EyeClosed, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import AuthLayout, { GoogleAuthButton } from "@/components/ui/AuthLayout";
import InlineNotice from "@/components/ui/InlineNotice";
import { setAuthSession } from "@/utils/authSession";
import { apiClient } from "@/services/apiClient";

function Loginpage() {
  const [email, setEmail] = useState<string>("");
  const [password, setPassword] = useState<string>("");
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string>("");
  const router = useRouter();

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");

    if (!email || !password) {
      setError("All fields are required");
      return;
    }

    setIsLoading(true);
    try {
      const data = await apiClient.login({ email: email.trim().toLowerCase(), password });

      setAuthSession(data);

      router.push("/files");

      if (data) {
        setEmail("");
        setPassword("");
      }
    } catch (err: unknown) {
      const error = err as Error;
      setError(error.message || "Something went wrong. Please try again.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleGoogleSuccess = async (credentialResponse: any) => {
    setIsLoading(true);
    setError("");
    try {
      const data = await apiClient.googleLogin(credentialResponse.access_token || credentialResponse.credential);

      setAuthSession(data);

      router.push("/files");
    } catch (err: unknown) {
      const error = err as Error;
      setError(error.message || "Google Login failed. Please try again.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <AuthLayout title="Sign in" description="The bookmarks can come along. Sign in to sync them across devices.">
      {/* Error Alert */}
      {error && (
        <InlineNotice tone="error" className="mb-4" onDismiss={() => setError("")}>{error}</InlineNotice>
      )}

      <form onSubmit={handleLogin} className="space-y-4">
        {/* Email Field */}
        <div>
          <label htmlFor="email" className="block text-xs font-medium text-foreground mb-1">
            Email
          </label>
          <input
            type="email"
            id="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={isLoading}
            className="mfr-input"
          />
        </div>

        {/* Password Field */}
        <div>
          <label htmlFor="password" className="block text-xs font-medium text-foreground mb-1">
            Password
          </label>
          <div className="relative">
            <input
              type={showPassword ? "text" : "password"}
              id="password"
              autoComplete="current-password"
              placeholder="Enter your password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={isLoading}
              className="mfr-input pr-10"
            />
            <button
              type="button"
              aria-label={showPassword ? "Hide password" : "Show password"}
              onClick={() => setShowPassword(!showPassword)}
              disabled={isLoading}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-foreground-muted hover:text-foreground transition-colors disabled:opacity-50"
            >
              {showPassword ? <EyeClosed size={16} strokeWidth={1.5} /> : <Eye size={16} strokeWidth={1.5} />}
            </button>
          </div>
        </div>

        {/* Submit Button */}
        <button
          type="submit"
          disabled={isLoading}
          className="mfr-button-primary w-full"
        >
          {isLoading ? (
            <>
              <Loader2 className="animate-spin" size={16} strokeWidth={1.5} />
              <span>Signing in…</span>
            </>
          ) : (
            "Log in"
          )}
        </button>
      </form>

      {/* Divider */}
      <div className="my-3.5 flex items-center gap-3">
        <div className="flex-1 h-px bg-border-subtle"></div>
        <span className="text-foreground-subtle text-xs font-medium">or</span>
        <div className="flex-1 h-px bg-border-subtle"></div>
      </div>

      {/* OAuth Buttons */}
      <div>
        <GoogleAuthButton
          isLoading={isLoading}
          label="Sign in with Google"
          unavailableId="google-login-unavailable"
          unavailableText="Google sign-in is currently unavailable. Please sign in with your email."
          onSuccess={handleGoogleSuccess}
          onError={() => setError("Google sign-in failed. Please try again.")}
        />
      </div>

      {/* Sign Up Link */}
      <div className="mt-4 text-center">
        <p className="text-foreground-muted text-xs">
          Don&apos;t have an account?{" "}
          <Link
            href="/auth/signup"
            className="text-primary hover:text-primary-hover font-medium transition-colors"
          >
            Create account
          </Link>
        </p>
      </div>
    </AuthLayout>
  );
}

export default Loginpage;
