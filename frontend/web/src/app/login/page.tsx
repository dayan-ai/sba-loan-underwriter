"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { ApiError } from "@/lib/api";
import { useSession } from "@/lib/session";
import { GLASS_CARD } from "@/lib/ui";
import { DEMO_MODE } from "@/lib/demo/mode";
import { DemoEntry } from "@/components/demo/DemoEntry";

/** The public demo build has no accounts: it shows "Enter demo" instead of a password form. */
export default function LoginPage() {
  return DEMO_MODE ? <DemoEntry /> : <PasswordLogin />;
}

function PasswordLogin() {
  const router = useRouter();
  const { status, signIn } = useSession();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const passwordRef = useRef<HTMLInputElement>(null);

  // Already signed in (a valid session cookie survived a reload, or signIn()
  // just succeeded) -- skip the login screen.
  useEffect(() => {
    if (status === "authenticated") router.replace("/");
  }, [status, router]);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await signIn(email.trim(), password);
      setPassword("");
      // useEffect above handles the redirect once `status` flips.
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Sign-in failed.");
      setPassword("");
      passwordRef.current?.focus();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="relative flex min-h-screen flex-1 items-center justify-center px-6 py-16">
      <motion.div
        initial={{ opacity: 0, y: 16, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.5, ease: "easeOut" }}
        className="relative w-full max-w-sm"
      >
        <div className="mb-8 text-center">
          <div className="mb-4 inline-flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-sky-700 to-indigo-600 text-lg font-semibold text-white shadow-lg shadow-indigo-500/20">
            SB
          </div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-50">
            SBA Loan Underwriter
          </h1>
          <p className="mt-1 text-sm text-slate-300">Sign in to your organization&rsquo;s workspace</p>
        </div>

        <form onSubmit={handleSubmit} className={GLASS_CARD}>
          <div className="space-y-4">
            <div>
              <label htmlFor="email" className="mb-1.5 block text-sm font-medium text-slate-300">
                Email
              </label>
              <input
                id="email"
                name="email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={submitting}
                className="w-full rounded-lg border border-white/10 bg-slate-900/60 px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-400 outline-none transition focus:border-sky-400/60 focus:ring-2 focus:ring-sky-400/20 disabled:opacity-50"
                placeholder="you@yourbank.com"
              />
            </div>

            <div>
              <label htmlFor="password" className="mb-1.5 block text-sm font-medium text-slate-300">
                Password
              </label>
              <input
                ref={passwordRef}
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={submitting}
                className="w-full rounded-lg border border-white/10 bg-slate-900/60 px-3.5 py-2.5 text-sm text-slate-100 outline-none transition focus:border-sky-400/60 focus:ring-2 focus:ring-sky-400/20 disabled:opacity-50"
                placeholder="••••••••"
              />
            </div>
          </div>

          {/* Entrance-only (no AnimatePresence) -- see PageTransition.tsx's notes;
              disappears instantly when cleared instead of animating out. */}
          {error && (
            <motion.p
              key={error}
              role="alert"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.18 }}
              className="mt-4 rounded-lg border border-red-500/20 bg-red-500/10 px-3 py-2 text-sm text-red-300"
            >
              {error}
            </motion.p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="mt-6 flex w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-sky-700 to-indigo-600 px-4 py-2.5 text-sm font-medium text-white shadow-lg shadow-indigo-500/25 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950"
          >
            {submitting ? "Signing in…" : "Sign in"}
          </button>
        </form>

        <p className="mt-6 text-center text-xs text-slate-300">
          Accounts are created by your organization&rsquo;s administrator.
        </p>
      </motion.div>
    </main>
  );
}
