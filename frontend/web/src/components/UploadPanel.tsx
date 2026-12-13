"use client";

import { useId, useState, type DragEvent } from "react";
import { motion } from "framer-motion";
import { fmtBytes } from "@/lib/upload";
import { FOCUS_RING, GLASS_CARD, VIEW_HEADING } from "@/lib/ui";
import type { UploadProgress } from "@/hooks/useLoanJobFlow";

interface UploadPanelProps {
  files: File[];
  busy: boolean;
  error: string | null;
  progress: UploadProgress | null;
  onAddFiles: (files: FileList | File[]) => void;
  onRemoveFile: (index: number) => void;
  onSubmit: () => void;
}

/*
 * File selection (audit SBA-M7): the file input is visually hidden with
 * `sr-only` (still focusable and in the accessibility tree -- never `hidden`
 * or display:none), and the whole dropzone is its <label>. So a click
 * anywhere opens the picker, Tab reaches the input, Enter/Space open the
 * picker natively, and screen readers announce it with the label's text.
 * The label shows the focus ring via `peer-focus-visible`. Drag-and-drop is
 * handled on the same label.
 */
export function UploadPanel({ files, busy, error, progress, onAddFiles, onRemoveFile, onSubmit }: UploadPanelProps) {
  const inputId = useId();
  const headingId = useId();
  const [dragging, setDragging] = useState(false);

  function handleDrop(e: DragEvent<HTMLLabelElement>) {
    e.preventDefault();
    setDragging(false);
    if (!busy) onAddFiles(e.dataTransfer.files);
  }

  const totalBytes = files.reduce((sum, f) => sum + f.size, 0);
  const percent = progress ? Math.max(0, Math.min(100, Math.round(progress.percent))) : 0;

  return (
    <section className="w-full max-w-lg" aria-labelledby={headingId}>
      <h2 id={headingId} tabIndex={-1} data-view-heading="" className={VIEW_HEADING}>
        Upload borrower documents
      </h2>

      <div className={GLASS_CARD}>
        <input
          id={inputId}
          type="file"
          multiple
          accept="application/pdf,.pdf"
          disabled={busy}
          className="peer sr-only"
          onChange={(e) => {
            if (e.target.files) onAddFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <label
          htmlFor={inputId}
          onDragOver={(e) => {
            e.preventDefault();
            if (!busy) setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          className={[
            "flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-12 text-center transition",
            "peer-focus-visible:border-sky-400/70 peer-focus-visible:ring-2 peer-focus-visible:ring-sky-400 peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-slate-950",
            busy ? "cursor-not-allowed opacity-50" : "hover:border-sky-400/50 hover:bg-white/[0.03]",
            dragging ? "border-sky-400/60 bg-sky-400/5" : "border-white/15",
          ].join(" ")}
        >
          <span className="text-sm text-slate-200">
            Drag PDF files here, or <span className="font-medium text-sky-300 underline underline-offset-4">choose files</span>
          </span>
          <span className="mt-1 text-xs text-slate-400">PDF only · you can add several</span>
        </label>

        {files.length > 0 && (
          <ul className="mt-4 space-y-1.5" aria-label="Selected files">
            {/* Entrance-only (no AnimatePresence, no exit) -- a removed item
                just disappears; see PageTransition.tsx's notes for why. */}
            {files.map((f, i) => (
              <motion.li
                key={`${f.name}-${f.size}-${i}`}
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.15 }}
                className="flex items-center justify-between rounded-lg bg-white/[0.04] px-3 py-2 text-sm"
              >
                <span className="truncate text-slate-300">
                  {f.name} — {fmtBytes(f.size)}
                </span>
                {!busy && (
                  <button
                    type="button"
                    aria-label={`Remove ${f.name}`}
                    onClick={() => onRemoveFile(i)}
                    className={`ml-3 shrink-0 rounded text-xs text-slate-400 transition hover:text-red-400 ${FOCUS_RING}`}
                  >
                    Remove
                  </button>
                )}
              </motion.li>
            ))}
          </ul>
        )}

        {/* Always rendered so screen readers announce changes to the selection. */}
        <p aria-live="polite" className="mt-2 text-xs text-slate-400">
          {files.length > 0
            ? `${files.length} ${files.length === 1 ? "file" : "files"} selected, ${fmtBytes(totalBytes)} in total`
            : ""}
        </p>

        <button
          type="button"
          onClick={onSubmit}
          disabled={files.length === 0 || busy}
          className={`mt-5 w-full rounded-lg bg-gradient-to-r from-sky-700 to-indigo-600 px-4 py-2.5 text-sm font-medium text-white shadow-lg shadow-indigo-500/25 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none ${FOCUS_RING}`}
        >
          Process
        </button>

        {progress && (
          <div className="mt-4">
            <div
              role="progressbar"
              aria-label="Upload progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
              aria-valuetext={`${percent}% — ${progress.text}`}
              className="h-1.5 w-full overflow-hidden rounded-full bg-white/10"
            >
              <motion.div
                className="h-full rounded-full bg-sky-400"
                animate={{ width: `${percent}%` }}
                transition={{ duration: 0.2 }}
              />
            </div>
            <p className="mt-1.5 text-xs text-slate-400">{progress.text}</p>
          </div>
        )}

        {error && (
          <motion.p
            role="alert"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.18 }}
            className="mt-4 rounded-lg border border-red-500/20 bg-red-500/10 px-3 py-2 text-sm text-red-300"
          >
            {error}
          </motion.p>
        )}
      </div>
    </section>
  );
}
