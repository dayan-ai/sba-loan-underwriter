"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { useSession } from "@/lib/session";
import { FOCUS_RING, GLASS_CARD } from "@/lib/ui";

/*
 * The public demo's replacement for the sign-in form (login/page.tsx): there
 * are no accounts and no passwords, only a clearly labelled "Enter demo".
 */
export function DemoEntry() {
  const router = useRouter();
  const { status, signIn } = useSession();
  const [entering, setEntering] = useState(false);

  useEffect(() => {
    if (status === "authenticated") router.replace("/");
  }, [status, router]);

  async function enter() {
    setEntering(true);
    try {
      await signIn("", "");
    } finally {
      setEntering(false);
    }
  }

  return (
    <main className="relative flex flex-1 items-center justify-center px-6 py-16">
      <motion.div
        initial={{ opacity: 0, y: 16, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.5, ease: "easeOut" }}
        className="relative w-full max-w-md"
      >
        <div className="mb-8 text-center">
          <div className="mb-4 inline-flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-sky-700 to-indigo-600 text-lg font-semibold text-white shadow-lg shadow-indigo-500/20">
            SB
          </div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-50">SBA Loan Underwriter — public demo</h1>
          <p className="mt-1 text-sm text-slate-300">AI-assisted credit-memo drafting with human review</p>
        </div>

        <div className={GLASS_CARD}>
          <ul className="list-disc space-y-2 pl-5 text-sm text-slate-300">
            <li>Every loan file here is synthetic. You cannot upload documents.</li>
            <li>
              No AI model is called: each case replays an output that was precomputed from synthetic data by the
              project&rsquo;s real review layer.
            </li>
            <li>No account or password. Reviews you record stay in this browser tab&rsquo;s memory and vanish on reload.</li>
            <li>A drafting aid for a qualified human underwriter, not a lending decision system.</li>
          </ul>
          <button
            type="button"
            onClick={enter}
            disabled={entering}
            className={`mt-6 w-full rounded-lg bg-gradient-to-r from-sky-700 to-indigo-600 px-4 py-2.5 text-sm font-medium text-white shadow-lg shadow-indigo-500/25 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS_RING}`}
          >
            {entering ? "Entering…" : "Enter demo"}
          </button>
        </div>
      </motion.div>
    </main>
  );
}
