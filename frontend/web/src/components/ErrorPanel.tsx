import { useId } from "react";
import { FOCUS_RING, GLASS_CARD, VIEW_HEADING } from "@/lib/ui";

interface ErrorPanelProps {
  message: string;
  onRetry: () => void;
}

export function ErrorPanel({ message, onRetry }: ErrorPanelProps) {
  const headingId = useId();
  return (
    <section className="w-full max-w-md text-center" aria-labelledby={headingId}>
      <h2 id={headingId} tabIndex={-1} data-view-heading="" className={VIEW_HEADING}>
        Something went wrong
      </h2>
      <div className={GLASS_CARD}>
        <p role="alert" className="rounded-lg border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          {message}
        </p>
        <button
          type="button"
          onClick={onRetry}
          className={`mt-5 rounded-lg bg-gradient-to-r from-sky-700 to-indigo-600 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-indigo-500/25 transition hover:brightness-110 ${FOCUS_RING}`}
        >
          Try again
        </button>
      </div>
    </section>
  );
}
