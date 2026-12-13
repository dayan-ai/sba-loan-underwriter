import { demoCaseForJob } from "@/lib/demo/adapter";

/** Above a demo result: which synthetic case this is, where it came from, and what to look for. */
export function DemoCaseNote({ jobId }: { jobId: string }) {
  const demoCase = demoCaseForJob(jobId);
  if (!demoCase) return null;
  return (
    <div role="note" className="mb-6 w-full max-w-2xl rounded-xl border border-fuchsia-300/30 bg-fuchsia-950/60 px-4 py-3 text-xs text-fuchsia-100">
      <p className="font-semibold">Synthetic case: {demoCase.title}</p>
      <p className="mt-1">{demoCase.demonstrates}</p>
      <p className="mt-1 text-fuchsia-200/80">
        {demoCase.model_behaviour}. Source: <code>{demoCase.source}</code>. No AI model was called.
      </p>
    </div>
  );
}
