import { useMemo, useState } from "react";
import {
  ApiError,
  submitReview,
  type EvidenceItem,
  type ReviewFlag,
  type ReviewOutcome,
  type ReviewPacket,
  type ReviewState,
} from "@/lib/api";
import { fmtEvidenceValue } from "@/lib/format";
import { integrityDisplay, isUnchangedSinceSave, reviewFormKey, type IntegrityTone } from "@/lib/review";
import { FOCUS_RING, GLASS_CARD } from "@/lib/ui";
import { DEMO_MODE } from "@/lib/demo/mode";

interface ReviewPanelProps {
  jobId: string;
  packet: ReviewPacket;
  initialReview: ReviewState | null;
  /** "browser": parsed from PDF text in this browser, no AI involved. Defaults to the AI-assisted pipeline. */
  draftSource?: "ai" | "browser";
}

const OUTCOME_LABEL: Record<ReviewOutcome, string> = {
  draft_accepted: "Accept draft for the loan file",
  changes_requested: "Request changes to the draft",
  draft_rejected: "Reject the draft",
};

const PROVENANCE_STYLE: Record<string, string> = {
  extracted: "bg-sky-400/15 text-sky-200",
  parsed: "bg-sky-400/15 text-sky-200",
  edited: "bg-amber-400/15 text-amber-200",
  computed: "bg-emerald-400/15 text-emerald-200",
  configured: "bg-violet-400/15 text-violet-200",
  missing: "bg-rose-400/15 text-rose-200",
};
const PROVENANCE_FALLBACK = "bg-white/10 text-slate-200";

const INTEGRITY_STYLE: Record<IntegrityTone, string> = {
  danger: "font-semibold text-rose-300",
  ok: "text-emerald-300",
  caution: "font-medium text-amber-300",
  neutral: "text-slate-300",
};

const UNCERTAINTY_STYLE = { low: "text-emerald-300", medium: "text-amber-300", high: "text-rose-300" } as const;

function IntegrityNote({ integrity }: { integrity: EvidenceItem["integrity"] }) {
  const display = integrityDisplay(integrity);
  if (!display) return null;
  return <span className={`ml-1 ${INTEGRITY_STYLE[display.tone]}`}>· {display.text}</span>;
}

function EvidenceTable({ evidence }: { evidence: EvidenceItem[] }) {
  return (
    <div className="max-h-96 overflow-auto rounded-xl border border-white/10">
      <table className="w-full text-left text-xs">
        <caption className="sr-only">Evidence ledger: where each figure came from</caption>
        <thead className="sticky top-0 bg-slate-900/95 text-slate-300">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">Figure</th>
            <th scope="col" className="px-3 py-2 font-medium">Value</th>
            <th scope="col" className="px-3 py-2 font-medium">Provenance</th>
            <th scope="col" className="px-3 py-2 font-medium">How / check</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-white/5 text-slate-200">
          {evidence.map((e) => (
            <tr key={e.id} className={e.needs_review ? "bg-amber-400/[0.04]" : undefined}>
              <td className="px-3 py-2">
                {e.needs_review && (
                  <>
                    <span aria-hidden="true" className="mr-1 text-amber-300">⚠</span>
                    <span className="sr-only">Needs review: </span>
                  </>
                )}
                {e.label}
              </td>
              <td className="px-3 py-2 font-mono">{fmtEvidenceValue(e.value, e.unit)}</td>
              <td className="px-3 py-2">
                <span className={`rounded px-1.5 py-0.5 ${PROVENANCE_STYLE[e.provenance] ?? PROVENANCE_FALLBACK}`}>
                  {e.provenance}
                </span>
              </td>
              <td className="px-3 py-2 text-slate-400">
                {e.formula ?? (e.threshold_status ? `threshold: ${e.threshold_status}` : "")}
                <IntegrityNote integrity={e.integrity} />
                {e.edited && (
                  <div className="mt-1 text-amber-200">
                    Edited from {typeof e.original_value === "number" ? fmtEvidenceValue(e.original_value, e.unit) : e.original_value ?? "missing"}
                  </div>
                )}
                {e.source_references?.map((source, index) => (
                  <details key={`${source.document}-${source.page}-${index}`} className="mt-1 text-sky-200">
                    <summary className="cursor-pointer">Source · {source.document}, page {source.page}</summary>
                    <blockquote className="mt-1 border-l border-sky-300/30 pl-2 text-slate-300">{source.excerpt}</blockquote>
                  </details>
                ))}
                {e.needs_review && <div className="mt-0.5 text-amber-200">{e.review_reasons.join("; ")}</div>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface FlagRowProps {
  flag: ReviewFlag;
  checked: boolean;
  onToggle: () => void;
  disabled: boolean;
}

function FlagRow({ flag, checked, onToggle, disabled }: FlagRowProps) {
  const tone = flag.severity === "blocker" ? "border-rose-400/40" : flag.severity === "warning" ? "border-amber-400/30" : "border-white/10";
  const severity = <span className="font-semibold uppercase text-slate-300">{flag.severity}</span>;
  return (
    <li className={`rounded-lg border ${tone} bg-black/20 px-3 py-2 text-xs text-slate-300`}>
      {flag.requires_acknowledgement ? (
        <label className="flex cursor-pointer items-start gap-2">
          <input type="checkbox" className="mt-0.5" checked={checked} onChange={onToggle} disabled={disabled} />
          <span>
            {severity} · {flag.message}
          </span>
        </label>
      ) : (
        <span>
          {severity} · {flag.message}
        </span>
      )}
    </li>
  );
}

export function ReviewPanel({ jobId, packet, initialReview, draftSource = "ai" }: ReviewPanelProps) {
  const required = packet.review_requirements.required_acknowledgements;
  const [acks, setAcks] = useState<Set<string>>(() => new Set(initialReview && !initialReview.stale ? initialReview.acknowledged_flags : []));
  const [outcome, setOutcome] = useState<ReviewOutcome>(packet.review_requirements.can_accept_draft ? "draft_accepted" : "changes_requested");
  const [notes, setNotes] = useState("");
  const [attestation, setAttestation] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [saved, setSaved] = useState<ReviewState | null>(initialReview);
  // Key of the form as last recorded in this session (audit SBA-L7).
  const [savedFormKey, setSavedFormKey] = useState<string | null>(null);

  const missing = useMemo(() => required.filter((id) => !acks.has(id)), [required, acks]);
  const toggle = (id: string) =>
    setAcks((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const formState = { outcome, notes, attestation, acknowledgedFlags: acks };
  // Reviews are append-only: an unchanged re-submit would only add a duplicate row.
  const alreadyRecorded = isUnchangedSinceSave(formState, savedFormKey);

  const canSubmit =
    !submitting &&
    !alreadyRecorded &&
    (outcome === "draft_accepted"
      ? packet.review_requirements.can_accept_draft && missing.length === 0 && attestation
      : notes.trim().length >= 10);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    const submittedKey = reviewFormKey(formState);
    setSubmitting(true);
    setErrors([]);
    try {
      const res = await submitReview(jobId, {
        outcome,
        acknowledged_flags: [...acks],
        notes,
        attestation,
        packet_fingerprint: packet.fingerprint,
      });
      setSaved(res.review);
      setSavedFormKey(submittedKey);
    } catch (err) {
      setErrors([err instanceof ApiError ? err.message : "The review could not be saved."]);
    } finally {
      setSubmitting(false);
    }
  }

  const bySeverity = (s: ReviewFlag["severity"]) => packet.flags.filter((f) => f.severity === s);

  return (
    <section className="mt-8 w-full max-w-4xl" aria-labelledby="review-heading">
      <h2 id="review-heading" className="mb-4 text-lg font-semibold text-slate-50">Human review</h2>
      <div className={GLASS_CARD}>
        <p role="note" className="rounded-lg border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-sm text-amber-100">
          {packet.notice}
        </p>

        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <div>
            <p className="text-xs uppercase tracking-wide text-slate-400">Review priority</p>
            <p className={`mt-1 text-sm font-semibold ${UNCERTAINTY_STYLE[packet.uncertainty.level]}`}>
              {packet.uncertainty.level.toUpperCase()} uncertainty
            </p>
            <ul className="mt-1 list-disc pl-5 text-xs text-slate-300">
              {packet.uncertainty.reasons.map((r) => <li key={r}>{r}</li>)}
            </ul>
            <p className="mt-1 text-xs text-slate-400">{packet.uncertainty.note}</p>
          </div>
          <div>
            <p className="text-xs uppercase tracking-wide text-slate-400">Threshold observations</p>
            <ul className="mt-1 space-y-1 text-xs text-slate-300">
              {packet.threshold_observations.map((o) => <li key={o.metric}>{o.observation}</li>)}
            </ul>
          </div>
        </div>

        <p className="mt-6 mb-2 text-xs uppercase tracking-wide text-slate-400">Evidence ledger</p>
        <EvidenceTable evidence={packet.evidence} />
        <p className="mt-1 text-xs text-slate-400">
          Sources: {packet.source_documents.join(", ") || "—"} · page-level excerpts appear under each extracted figure.
        </p>

        <form onSubmit={onSubmit} className="mt-6 space-y-5">
          {(["blocker", "warning", "info"] as const).map((sev) =>
            bySeverity(sev).length ? (
              <fieldset key={sev}>
                <legend className="mb-2 text-xs uppercase tracking-wide text-slate-400">
                  {sev === "blocker" ? "Blockers (the draft cannot be accepted)" : sev === "warning" ? `Acknowledge each (${required.length - missing.length}/${required.length})` : "Information"}
                </legend>
                <ul className="space-y-1.5">
                  {bySeverity(sev).map((f) => (
                    <FlagRow key={f.id} flag={f} checked={acks.has(f.id)} onToggle={() => toggle(f.id)} disabled={submitting} />
                  ))}
                </ul>
              </fieldset>
            ) : null,
          )}

          <fieldset>
            <legend className="mb-2 text-xs uppercase tracking-wide text-slate-400">Your review of this draft</legend>
            <div className="space-y-1.5 text-sm text-slate-200">
              {packet.review_requirements.allowed_outcomes.map((o) => (
                <label key={o} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="outcome"
                    value={o}
                    checked={outcome === o}
                    onChange={() => setOutcome(o)}
                    disabled={submitting || (o === "draft_accepted" && !packet.review_requirements.can_accept_draft)}
                  />
                  {OUTCOME_LABEL[o]}
                </label>
              ))}
            </div>
            <label className="mt-3 block text-xs text-slate-300" htmlFor="review-notes">
              Notes {outcome === "draft_accepted" ? "(optional)" : "(required: what needs to change)"}
            </label>
            <textarea
              id="review-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={4000}
              rows={3}
              className="mt-1 w-full rounded-lg border border-white/10 bg-black/30 p-2 text-sm text-slate-100"
            />
            {outcome === "draft_accepted" && (
              <label className="mt-2 flex items-start gap-2 text-xs text-slate-300">
                <input type="checkbox" className="mt-0.5" checked={attestation} onChange={(e) => setAttestation(e.target.checked)} />
                I checked the flagged items against the source documents. I understand this is {draftSource === "browser" ? "a draft parsed from document text in this browser" : "an AI-assisted draft"}, not a credit
                decision, and that the credit decision is made separately under our institution&apos;s policy.
              </label>
            )}
          </fieldset>

          <div aria-live="polite">
            {errors.map((e) => <p key={e} className="text-sm text-rose-300">{e}</p>)}
            {saved && (
              <p className="text-sm text-emerald-300">
                {DEMO_MODE ? "Recorded (this browser only)" : "Recorded"}: {OUTCOME_LABEL[saved.outcome]}
                {saved.reviewed_at ? ` · ${new Date(saved.reviewed_at).toLocaleString()}` : ""}
                {saved.reviewed_by_you ? " · by you" : ""}
                {saved.stale ? " · this review was made on an earlier version of the draft" : ""}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={!canSubmit}
              aria-describedby={alreadyRecorded ? "review-recorded-hint" : undefined}
              className={`rounded-lg bg-amber-400/90 px-4 py-2 text-sm font-medium text-slate-950 transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS_RING}`}
            >
              {submitting ? "Saving…" : alreadyRecorded ? "Review recorded ✓" : DEMO_MODE ? "Record review locally" : "Record review"}
            </button>
            {alreadyRecorded && (
              <p id="review-recorded-hint" className="text-xs text-slate-300">
                Saved. Change the outcome, notes, attestation or acknowledgements to record a new review.
              </p>
            )}
          </div>
          {DEMO_MODE && (
            <p role="note" className="text-xs text-fuchsia-200">
              In this public demo a recorded review is kept only in this browser&rsquo;s memory. It is never sent
              anywhere and is cleared when you reload or restart the demo.
            </p>
          )}
        </form>
      </div>
    </section>
  );
}
