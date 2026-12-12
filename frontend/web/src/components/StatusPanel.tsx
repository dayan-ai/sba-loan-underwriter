import { motion } from "framer-motion";
import type { JobStatus } from "@/lib/api";
import { GLASS_CARD } from "@/lib/ui";

const STEPS: { key: JobStatus; label: string }[] = [
  { key: "uploaded", label: "Uploaded" },
  { key: "extracting", label: "Extracting" },
  { key: "drafting", label: "Drafting" },
  { key: "done", label: "Done" },
];
const STEP_ORDER = STEPS.map((s) => s.key);

interface StatusPanelProps {
  jobId: string;
  status: JobStatus;
}

export function StatusPanel({ jobId, status }: StatusPanelProps) {
  const currentIdx = STEP_ORDER.indexOf(status);

  return (
    <section className="w-full max-w-lg text-center">
      <h2 className="mb-4 text-lg font-semibold text-slate-50">Processing</h2>

      <div className={GLASS_CARD}>
        <p className="font-mono text-xs text-slate-500">
          Job <span className="text-slate-400">{jobId}</span>
        </p>

        <div className="mt-4 flex items-center justify-center gap-2">
          <motion.span
            key={status}
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2 }}
            className="rounded-full bg-white/10 px-3 py-1 text-xs font-medium text-slate-200"
          >
            {status}
          </motion.span>
        </div>

        <div className="mt-6 grid grid-cols-4 gap-2">
          {STEPS.map((step, idx) => {
            const complete = idx < currentIdx;
            const active = idx === currentIdx;
            return (
              <motion.div
                key={step.key}
                animate={{
                  scale: active ? 1.05 : 1,
                }}
                transition={{ duration: 0.25 }}
                className={[
                  "rounded-lg px-2 py-2 text-xs font-medium transition-colors duration-300",
                  complete && "bg-emerald-500/80 text-white",
                  active && "bg-sky-400 text-white shadow-lg shadow-sky-400/30",
                  !complete && !active && "bg-white/5 text-slate-500",
                ]
                  .filter(Boolean)
                  .join(" ")}
              >
                {step.label}
              </motion.div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
