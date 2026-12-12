import { useId } from "react";
import { GLASS_CARD, VIEW_HEADING } from "@/lib/ui";

export function TrialPanel() {
  const headingId = useId();
  return (
    <section className="w-full max-w-md text-center" aria-labelledby={headingId}>
      <h2 id={headingId} tabIndex={-1} data-view-heading="" className={VIEW_HEADING}>
        Daily limit reached
      </h2>
      <div className={GLASS_CARD}>
        <p className="rounded-lg border border-amber-500/20 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
          Your organization&rsquo;s daily processing limit has been reached. Try again tomorrow, or ask your
          administrator to raise the limit.
        </p>
      </div>
    </section>
  );
}
