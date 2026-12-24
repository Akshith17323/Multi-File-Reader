"use client";
import React, { useState } from "react";
import { Eye, EyeClosed, Loader2, AlertCircle, CheckCircle2 } from "lucide-react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import AuthLayout, { GoogleAuthButton } from "@/components/ui/AuthLayout";
import InlineNotice from "@/components/ui/InlineNotice";
import { setAuthSession } from "@/utils/authSession";
import { apiClient } from "@/services/apiClient";

function Signuppage() {
    const router = useRouter();
    const [showPassword, setShowPassword] = useState<boolean>(false);
    const [showConfirmPassword, setShowConfirmPassword] = useState<boolean>(false);
    const [name, setName] = useState<string>("");
    const [email, setEmail] = useState<string>("");
    const [password, setPassword] = useState<string>("");
    const [confirmPassword, setConfirmPassword] = useState<string>("");
    const [isLoading, setIsLoading] = useState<boolean>(false);
    const [error, setError] = useState<string>("");

    const handleSignup = async (e: React.FormEvent) => {
        e.preventDefault();
        setError("");

        if (!name.trim() || !email.trim() || !password || !confirmPassword) {
            setError("Please fill in all fields");
            return;
        }

        if (password !== confirmPassword) {
            setError("Passwords do not match");
            return;
        }

        if (password.length < 6) {
            setError("Password must be at least 6 characters long");
            return;
        }

        setIsLoading(true);
        try {
            const data = await apiClient.signup({ name: name.trim(), email: email.trim().toLowerCase(), password });

            setAuthSession(data);

            router.push('/files');

            if (data) {
                setName("");
                setEmail("");
                setPassword("");
                setConfirmPassword("");
            }
        } catch (err: unknown) {
            const errorMessage = err instanceof Error ? err.message : "Something went wrong. Please try again.";
            setError(errorMessage);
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
            const errorMessage = err instanceof Error ? err.message : "Google Signup failed. Please try again.";
            setError(errorMessage);
        } finally {
            setIsLoading(false);
        }
    };

    const passwordsMatch = password && confirmPassword && password === confirmPassword;
    const passwordsDontMatch = confirmPassword && password !== confirmPassword;

    return (
        <AuthLayout title="Create account" description="Page 42 on one device, page 42 on the next. Create an account to sync bookmarks.">
            {/* Error Alert */}
            {error && (
                <InlineNotice tone="error" className="mb-4" onDismiss={() => setError("")}>{error}</InlineNotice>
            )}

            <form onSubmit={handleSignup} className="space-y-4">
                {/* Name Field */}
                <div>
                    <label htmlFor="name" className="block text-xs font-medium text-foreground mb-1">
                        Name
                    </label>
                    <input
                        type="text"
                        id="name"
                        autoComplete="name"
                        placeholder="Your name"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        disabled={isLoading}
                        className="mfr-input"
                    />
                </div>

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
                            autoComplete="new-password"
                            placeholder="Create password"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            disabled={isLoading}
                            className="mfr-input pr-9"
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

                {/* Confirm Password Field */}
                <div>
                    <label htmlFor="confirm-password" className="block text-xs font-medium text-foreground mb-1">
                        Confirm password
                    </label>
                    <div className="relative">
                        <input
                            type={showConfirmPassword ? "text" : "password"}
                            id="confirm-password"
                            autoComplete="new-password"
                            placeholder="Confirm password"
                            value={confirmPassword}
                            onChange={(e) => setConfirmPassword(e.target.value)}
                            disabled={isLoading}
                            className={`mfr-input pr-10 ${passwordsDontMatch || passwordsMatch
                                ? "border-foreground focus:border-foreground"
                                : ""
                                }`}
                        />
                        <button
                            type="button"
                            aria-label={showConfirmPassword ? "Hide confirmation password" : "Show confirmation password"}
                            onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                            disabled={isLoading}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-foreground-muted hover:text-foreground transition-colors disabled:opacity-50"
                        >
                            {showConfirmPassword ? <EyeClosed size={16} strokeWidth={1.5} /> : <Eye size={16} strokeWidth={1.5} />}
                        </button>
                    </div>
                    {/* Password Match Indicator */}
                    {passwordsMatch && (
                        <div className="mt-1 flex items-center gap-1.5 text-foreground text-xs font-medium">
                            <CheckCircle2 size={14} strokeWidth={1.5} />
                            <span>Passwords match</span>
                        </div>
                    )}
                    {passwordsDontMatch && (
                        <div className="mt-1 flex items-center gap-1.5 text-foreground text-xs font-medium">
                            <AlertCircle size={14} strokeWidth={1.5} />
                            <span>Passwords do not match</span>
                        </div>
                    )}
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
                            <span>Creating account…</span>
                        </>
                    ) : (
                        "Create account"
                    )}
                </button>
            </form>

            {/* Divider */}
            <div className="my-2.5 flex items-center gap-3">
                <div className="flex-1 h-px bg-border-subtle"></div>
                <span className="text-foreground-subtle text-xs font-medium">or</span>
                <div className="flex-1 h-px bg-border-subtle"></div>
            </div>

            {/* OAuth Buttons */}
            <div>
                <GoogleAuthButton
                    isLoading={isLoading}
                    label="Sign up with Google"
                    unavailableId="google-signup-unavailable"
                    unavailableText="Google sign-up is currently unavailable. Please create an account with your email."
                    onSuccess={handleGoogleSuccess}
                    onError={() => setError("Google sign-up failed. Please try again.")}
                />
            </div>

            {/* Login Link */}
            <div className="mt-3 text-center">
                <p className="text-foreground-muted text-xs">
                    Already have an account?{" "}
                    <Link
                        href="/auth/login"
                        className="text-primary hover:text-primary-hover font-medium transition-colors"
                    >
                        Log in
                    </Link>
                </p>
            </div>
        </AuthLayout>
    );
}

export default Signuppage;
