"use client";

import { useId, useState } from "react";
import { DEMO_CASES, type DemoCase } from "@/lib/demo/cases";
import { FOCUS_RING, GLASS_CARD, VIEW_HEADING } from "@/lib/ui";

interface DemoCasePickerProps {
  busy: boolean;
  error: string | null;
  onStart: (caseId: string) => void;
}

function caseSummary(c: DemoCase): string {
  const p = c.job.review_packet;
  if (!p) return "";
  const r = p.review_requirements;
  return [
    `${p.uncertainty.level} uncertainty`,
    `${r.required_acknowledgements.length} acknowledgements`,
    r.blockers.length ? `${r.blockers.length} blocker${r.blockers.length === 1 ? "" : "s"}` : "no blockers",
  ].join(" · ");
}

/*
 * The public demo's replacement for UploadPanel: there is no file input at
 * all, so a visitor cannot submit borrower documents. Each option replays a
 * precomputed synthetic case (lib/demo/cases.ts).
 */
export function DemoCasePicker({ busy, error, onStart }: DemoCasePickerProps) {
  const headingId = useId();
  const [selected, setSelected] = useState<string>(DEMO_CASES[0]?.id ?? "");

  return (
    <section className="w-full max-w-2xl" aria-labelledby={headingId}>
      <h2 id={headingId} tabIndex={-1} data-view-heading="" className={VIEW_HEADING}>
        Choose a synthetic case
      </h2>

      <div className={GLASS_CARD}>
        <p className="mb-4 text-xs text-slate-400">
          Uploading documents is disabled in this public demo. Each case replays a draft precomputed from synthetic
          data; the review packet was built by the project&rsquo;s real review layer.
        </p>
        <fieldset disabled={busy}>
          <legend className="sr-only">Synthetic cases</legend>
          <ul className="space-y-2">
            {DEMO_CASES.map((c) => (
              <li key={c.id}>
                <label
                  className={[
                    "flex cursor-pointer items-start gap-3 rounded-xl border px-4 py-3 transition",
                    selected === c.id ? "border-sky-400/60 bg-sky-400/[0.06]" : "border-white/10 hover:bg-white/[0.03]",
                  ].join(" ")}
                >
                  <input
                    type="radio"
                    name="demo-case"
                    value={c.id}
                    checked={selected === c.id}
                    onChange={() => setSelected(c.id)}
                    className="mt-1"
                  />
                  <span className="flex flex-col gap-1">
                    <span className="text-sm font-medium text-slate-100">{c.title}</span>
                    <span className="text-xs text-slate-300">{c.demonstrates}</span>
                    <span className="text-xs text-slate-400">
                      {c.category} · {caseSummary(c)}
                    </span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>

        <button
          type="button"
          onClick={() => onStart(selected)}
          disabled={!selected || busy}
          className={`mt-5 w-full rounded-lg bg-gradient-to-r from-sky-700 to-indigo-600 px-4 py-2.5 text-sm font-medium text-white shadow-lg shadow-indigo-500/25 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none ${FOCUS_RING}`}
        >
          Process (simulated)
        </button>

        {error && (
          <p role="alert" className="mt-4 rounded-lg border border-red-500/20 bg-red-500/10 px-3 py-2 text-sm text-red-300">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}
