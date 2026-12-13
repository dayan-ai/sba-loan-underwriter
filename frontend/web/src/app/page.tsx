"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { useSession } from "@/lib/session";
import { useLoanJobFlow } from "@/hooks/useLoanJobFlow";
import { useFocusOnViewChange } from "@/hooks/useFocusOnViewChange";
import { UploadPanel } from "@/components/UploadPanel";
import { StatusPanel } from "@/components/StatusPanel";
import { StalledPanel } from "@/components/StalledPanel";
import { ResultPanel } from "@/components/ResultPanel";
import { TrialPanel } from "@/components/TrialPanel";
import { ErrorPanel } from "@/components/ErrorPanel";
import { FOCUS_RING } from "@/lib/ui";
import { DEMO_MODE } from "@/lib/demo/mode";
import { DemoCasePicker } from "@/components/demo/DemoCasePicker";
import { DemoCaseNote } from "@/components/demo/DemoCaseNote";

/*
 * The authenticated dashboard -- upload -> status -> result. There is
 * no server to redirect an unauthenticated visitor away from this route
 * (static export, no middleware) -- gating happens client-side, after
 * `status` resolves. No opaque background here: AbstractBackground (mounted
 * once in the root layout) shows through everywhere except the glass panels
 * themselves, which is why every surface below is semi-transparent rather
 * than a flat fill.
 */
export default function Home() {
  const router = useRouter();
  const { status, me, signOut } = useSession();
  const [signingOut, setSigningOut] = useState(false);
  const flow = useLoanJobFlow();
  const viewRef = useRef<HTMLDivElement>(null);
  // Move focus to the new view's heading whenever the view changes (audit SBA-M7).
  useFocusOnViewChange(flow.view.kind, viewRef);

  useEffect(() => {
    if (status === "unauthenticated") router.replace("/login");
  }, [status, router]);

  if (status !== "authenticated" || !me) {
    return (
      <main className="flex flex-1 items-center justify-center">
        <p role="status" className="text-sm text-slate-300">Loading…</p>
      </main>
    );
  }

  async function handleSignOut() {
    setSigningOut(true);
    await signOut();
    router.replace("/login");
  }

  return (
    <main className="flex flex-1 flex-col">
      <header className="flex items-center justify-between border-b border-white/10 bg-slate-950/70 px-6 py-4 backdrop-blur-md">
        <div>
          <p className="text-sm font-semibold text-slate-50">{me.organization.name ?? "SBA Loan Pipeline"}</p>
          <p className="text-xs text-slate-400">{me.email}</p>
        </div>
        <button
          type="button"
          onClick={handleSignOut}
          disabled={signingOut}
          className={`rounded-lg border border-white/10 px-3.5 py-1.5 text-sm text-slate-300 transition hover:bg-white/5 disabled:opacity-50 ${FOCUS_RING}`}
        >
          {DEMO_MODE ? (signingOut ? "Restarting…" : "Restart demo") : signingOut ? "Signing out…" : "Sign out"}
        </button>
      </header>

      <p className="border-b border-white/10 bg-slate-950/70 bg-linear-to-r from-amber-500/[0.08] to-amber-500/[0.08] px-6 py-2 text-center text-xs text-amber-200 backdrop-blur-md">
        Prototype · demonstrate with synthetic documents only. Produces AI-assisted DRAFTS that a qualified person must
        review; it does not make or recommend credit decisions.
      </p>

      {/*
       * Entrance-only transition, deliberately not AnimatePresence (see
       * 3D/motion pass): AnimatePresence's exit
       * detection for a single motion.div whose `key` changes from local
       * state is broken in this exact React 19.2.8 + framer-motion
       * (verified on both 13.4.1 and 12.43.0) + Next.js 16 static-export
       * combination -- proved with a minimal, isolated repro (two <p> tags,
       * no app code) that hung identically in a real production build, not
       * just dev. The old view unmounts instantly (plain React unmount, no
       * exit animation) while the new one fades/slides in via `key`-forced
       * remount + initial/animate -- this still satisfies "animate the
       * mounting of the upload dropzone and status cards" without depending
       * on machinery that is currently broken here.
       */}
      <div ref={viewRef} className="flex flex-1 items-start justify-center px-6 py-12">
        <motion.div
          key={flow.view.kind}
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3, ease: "easeOut" }}
          className="flex w-full justify-center"
        >
          {flow.view.kind === "upload" && DEMO_MODE && (
            <DemoCasePicker busy={flow.busy} error={flow.uploadError} onStart={flow.startDemoCase} />
          )}
          {flow.view.kind === "upload" && !DEMO_MODE && (
            <UploadPanel
              files={flow.files}
              busy={flow.busy}
              error={flow.uploadError}
              progress={flow.progress}
              onAddFiles={flow.addFiles}
              onRemoveFile={flow.removeFile}
              onSubmit={flow.submit}
            />
          )}
          {flow.view.kind === "status" && (
            <StatusPanel jobId={flow.view.jobId} status={flow.view.status} reconnecting={flow.view.reconnecting} />
          )}
          {flow.view.kind === "stalled" && (
            <StalledPanel
              jobId={flow.view.jobId}
              status={flow.view.status}
              reason={flow.view.reason}
              onKeepWaiting={flow.keepWaiting}
              onStartOver={flow.reset}
            />
          )}
          {flow.view.kind === "result" && (
            <div className="flex w-full flex-col items-center">
              {DEMO_MODE && <DemoCaseNote jobId={flow.view.job.job_id} />}
              <ResultPanel job={flow.view.job} onNewJob={flow.reset} />
            </div>
          )}
          {flow.view.kind === "trial" && !DEMO_MODE && <TrialPanel />}
          {flow.view.kind === "error" && <ErrorPanel message={flow.view.message} onRetry={flow.reset} />}
        </motion.div>
      </div>
    </main>
  );
}
