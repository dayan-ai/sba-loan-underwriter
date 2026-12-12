import { GLASS_CARD } from "@/lib/ui";

interface ErrorPanelProps {
  message: string;
  onRetry: () => void;
}

export function ErrorPanel({ message, onRetry }: ErrorPanelProps) {
  return (
    <section className="w-full max-w-md text-center">
      <h2 className="mb-4 text-lg font-semibold text-slate-50">Something went wrong</h2>
      <div className={GLASS_CARD}>
        <p className="rounded-lg border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-300">{message}</p>
        <button
          type="button"
          onClick={onRetry}
          className="mt-5 rounded-lg bg-gradient-to-r from-sky-400 to-indigo-500 px-4 py-2 text-sm font-medium text-white shadow-lg shadow-indigo-500/25 transition hover:brightness-110"
        >
          Try again
        </button>
      </div>
    </section>
  );
}
