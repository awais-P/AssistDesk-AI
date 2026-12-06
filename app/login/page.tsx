"use client";

import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import "../landing.css";
import { AuthShell, authInput } from "../../src/components/landing/auth-shell";

function EyeIcon({ className = "w-5 h-5" }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.75}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178z" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
    </svg>
  );
}

function EyeOffIcon({ className = "w-5 h-5" }: { className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.75}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M3.98 8.223A10.477 10.477 0 001.934 12C3.226 16.338 7.244 19.5 12 19.5c.993 0 1.953-.138 2.863-.395M6.228 6.228A10.45 10.45 0 0112 4.5c4.756 0 8.773 3.162 10.065 7.498a10.523 10.523 0 01-4.293 5.774M6.228 6.228L3 3m3.228 3.228l3.65 3.65m7.894 7.894L21 21m-3.228-3.228l-3.65-3.65m0 0a3 3 0 10-4.243-4.243m4.242 4.242L9.88 9.88" />
    </svg>
  );
}

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [emailTouched, setEmailTouched] = useState(false);
  const [passwordTouched, setPasswordTouched] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const emailInlineError =
    emailTouched && !email.trim()
      ? "Enter your email address or username."
      : emailTouched && email.includes("@") && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())
        ? "That email address looks incomplete."
        : "";
  const passwordInlineError =
    passwordTouched && !password ? "Enter your password." : "";
  const [error, setError] = useState("");
  const [successMessage, setSuccessMessage] = useState("");
  const [unverified, setUnverified] = useState(false);
  const [resending, setResending] = useState(false);
  const [resendStatus, setResendStatus] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownSeconds((current) => (current <= 1 ? 0 : current - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownSeconds]);

  function formatCooldown(seconds: number) {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${String(secs).padStart(2, "0")}`;
  }

  async function handleResendVerification() {
    if (resending || !email) return;
    setResending(true);
    setResendStatus("");
    try {
      const response = await fetch("/api/auth/resend-verification", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const data = (await response.json().catch(() => ({}))) as { message?: string; error?: string };
      if (response.ok) {
        setResendStatus(data.message || "Confirmation email sent! Check your inbox.");
      } else {
        setResendStatus(data.error || "Failed to resend confirmation email.");
      }
    } catch {
      setResendStatus("Failed to send request. Check your connection.");
    } finally {
      setResending(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (isLoading || cooldownSeconds > 0) {
      return;
    }

    if (!email.trim() || !password) {
      setError("Enter your email (or username) and password to continue.");
      return;
    }

    setError("");
    setSuccessMessage("");
    setUnverified(false);
    setResendStatus("");
    setIsLoading(true);

    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        credentials: "include",
        body: JSON.stringify({ email, password }),
      });

      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        redirectTo?: string;
        unverified?: boolean;
        email?: string;
        retryAfterSeconds?: number;
      };

      if (!response.ok) {
        if (response.status === 403 && data.unverified) {
          setUnverified(true);
          setError(
            data.error ?? "Your email is not verified. Please check your inbox for the confirmation email before logging in.",
          );
        } else if (response.status === 401) {
          setError(
            "That email/username and password don't match. Check for typos and try again.",
          );
        } else if (response.status === 429) {
          const headerRetry = Number(response.headers.get("Retry-After"));
          const waitSeconds =
            typeof data.retryAfterSeconds === "number" && data.retryAfterSeconds > 0
              ? Math.ceil(data.retryAfterSeconds)
              : Number.isFinite(headerRetry) && headerRetry > 0
                ? Math.ceil(headerRetry)
                : 600;
          setCooldownSeconds(waitSeconds);
          setError(
            data.error ??
              "Too many sign-in attempts. Please wait 10 minutes before trying again.",
          );
        } else {
          setError(data.error ?? "Login failed. Please try again in a moment.");
        }

        setIsLoading(false);
        return;
      }

      window.location.assign(data.redirectTo ?? "/dashboard");
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
      setIsLoading(false);
    }
  }

  return (
    <AuthShell
      current="login"
      kicker="welcome back"
      lead="Your assistant kept"
      words={["answering.", "booking.", "tracking orders.", "capturing leads."]}
      points={[
        { title: "Pick up where the AI left off", text: "Escalations, tickets and live chats are waiting in one inbox." },
        { title: "See what happened overnight", text: "Analytics show every reply, action and lead since you last looked." },
        { title: "Every channel in one place", text: "Website, voice, WhatsApp, Slack and email share one history." },
      ]}
    >
        <p className="lp-kicker">account login</p>
        <h1 className="lp-display mt-4 text-[2.6rem] text-white sm:text-5xl">Log in to AssistDesk</h1>
        <p className="mt-4 text-sm leading-7 text-slate-400">
          Sign in with your email or username to open your support workspace.
        </p>
        <div className="mt-8">
        <form className="space-y-5" onSubmit={handleSubmit} noValidate>
          <div>
            <label
              htmlFor="email"
              className="mb-2 block text-sm font-medium text-slate-300"
            >
              Username or Email
            </label>
            <input
              id="email"
              type="text"
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                if (error) setError("");
              }}
              onBlur={() => setEmailTouched(true)}
              placeholder="you@company.com"
              autoComplete="username"
              disabled={isLoading}
              aria-invalid={Boolean(emailInlineError) || undefined}
              className={`${authInput} ${
                emailInlineError ? "border-red-500/60" : "border-white/10"
              }`}
            />
            {emailInlineError ? (
              <p className="mt-1.5 text-xs text-red-300">{emailInlineError}</p>
            ) : null}
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <label
                htmlFor="password"
                className="block text-sm font-medium text-slate-300"
              >
                Password
              </label>
              <Link
                href="/forgot-password"
                className="text-xs font-medium text-slate-400 transition hover:text-white"
              >
                Forgot password?
              </Link>
            </div>
            <div className="relative">
              <input
                id="password"
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                  if (error) setError("");
                }}
                onBlur={() => setPasswordTouched(true)}
                placeholder="Your password"
                autoComplete="current-password"
                disabled={isLoading}
                aria-invalid={Boolean(passwordInlineError) || undefined}
                className={`${authInput} pr-11 ${
                  passwordInlineError ? "border-red-500/60" : "border-white/10"
                }`}
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                tabIndex={-1}
                className="absolute right-3 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 hover:text-white transition"
              >
                {showPassword ? <EyeOffIcon /> : <EyeIcon />}
              </button>
            </div>
            {passwordInlineError ? (
              <p className="mt-1.5 text-xs text-red-300">{passwordInlineError}</p>
            ) : null}
          </div>

          {successMessage ? (
            <p
              role="status"
              className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200"
            >
              {successMessage}
            </p>
          ) : null}

          {error ? (
            <div
              role="alert"
              className="rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200"
            >
              <p>{error}</p>
              {unverified ? (
                <div className="mt-2">
                  <button
                    type="button"
                    onClick={handleResendVerification}
                    disabled={resending}
                    className="font-medium underline hover:text-white disabled:opacity-50"
                  >
                    {resending ? "Sending..." : "Resend confirmation email"}
                  </button>
                  {resendStatus ? (
                    <p className="mt-1 text-xs text-amber-200">{resendStatus}</p>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}

          <button
            type="submit"
            disabled={isLoading || cooldownSeconds > 0}
            className="lp-btn lp-btn-primary w-full !py-3.5 !text-base disabled:pointer-events-none disabled:!bg-neutral-400"
          >
            {cooldownSeconds > 0
              ? `Wait ${formatCooldown(cooldownSeconds)}`
              : isLoading
                ? "Logging In..."
                : "Log In"}
          </button>
        </form>
        </div>

        <p className="mt-8 border-t border-white/10 pt-6 text-sm text-slate-400">
          Don&apos;t have an account?{" "}
          <Link href="/signup" className="lp-link font-semibold text-white">
            Create one
          </Link>
        </p>
    </AuthShell>
  );
}
