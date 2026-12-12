"use client";

import { useRef, useState, type DragEvent } from "react";
import { motion } from "framer-motion";
import { fmtBytes } from "@/lib/upload";
import { GLASS_CARD } from "@/lib/ui";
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

export function UploadPanel({ files, busy, error, progress, onAddFiles, onRemoveFile, onSubmit }: UploadPanelProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    onAddFiles(e.dataTransfer.files);
  }

  const totalBytes = files.reduce((sum, f) => sum + f.size, 0);

  return (
    <section className="w-full max-w-lg">
      <h2 className="mb-4 text-lg font-semibold text-slate-50">Upload borrower documents</h2>

      <div className={GLASS_CARD}>
        <div
          onClick={() => !busy && fileInputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            if (!busy) setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          className={[
            "flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-12 text-center transition",
            busy ? "cursor-not-allowed opacity-50" : "hover:border-sky-400/50 hover:bg-white/[0.03]",
            dragging ? "border-sky-400/60 bg-sky-400/5" : "border-white/15",
          ].join(" ")}
        >
          <p className="text-sm text-slate-300">Drag files here, or click to choose</p>
          <p className="mt-1 text-xs text-slate-500">PDF only</p>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="application/pdf"
            hidden
            onChange={(e) => {
              if (e.target.files) onAddFiles(e.target.files);
              e.target.value = "";
            }}
          />
        </div>

        {files.length > 0 && (
          <ul className="mt-4 space-y-1.5">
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
                  {f.name} — {Math.round(f.size / 1024)} KB
                </span>
                {!busy && (
                  <button
                    type="button"
                    aria-label={`Remove ${f.name}`}
                    onClick={() => onRemoveFile(i)}
                    className="ml-3 shrink-0 text-xs text-slate-500 transition hover:text-red-400"
                  >
                    Remove
                  </button>
                )}
              </motion.li>
            ))}
          </ul>
        )}

        {files.length > 0 && (
          <p className="mt-2 text-xs text-slate-500">
            {files.length} {files.length === 1 ? "file" : "files"}, {fmtBytes(totalBytes)} in total
          </p>
        )}

        <button
          type="button"
          onClick={onSubmit}
          disabled={files.length === 0 || busy}
          className="mt-5 w-full rounded-lg bg-gradient-to-r from-sky-400 to-indigo-500 px-4 py-2.5 text-sm font-medium text-white shadow-lg shadow-indigo-500/25 transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none"
        >
          Process
        </button>

        {progress && (
          <div className="mt-4">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
              <motion.div
                className="h-full rounded-full bg-sky-400"
                animate={{ width: `${Math.min(100, progress.percent)}%` }}
                transition={{ duration: 0.2 }}
              />
            </div>
            <p className="mt-1.5 text-xs text-slate-500">{progress.text}</p>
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
