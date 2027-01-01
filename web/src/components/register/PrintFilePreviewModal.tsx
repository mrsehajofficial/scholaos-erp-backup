"use client";

import { Download, ExternalLink, X } from "lucide-react";
import React from "react";

export interface PreviewFileTarget {
  filename: string;
  mimeType?: string;
  viewUrl: string;
  downloadUrl: string;
}

export function PrintFilePreviewModal({
  file,
  onClose,
}: {
  file: PreviewFileTarget | null;
  onClose: () => void;
}) {
  if (!file) return null;

  const lowerName = file.filename.toLowerCase();
  const mime = (file.mimeType || "").toLowerCase();
  const isPdf = mime.includes("pdf") || lowerName.endsWith(".pdf");
  const isImage =
    mime.startsWith("image/") ||
    lowerName.endsWith(".jpg") ||
    lowerName.endsWith(".jpeg") ||
    lowerName.endsWith(".png") ||
    lowerName.endsWith(".webp");

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3 backdrop-blur-[1px] sm:p-6 print:hidden"
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${file.filename}`}
      onClick={onClose}
    >
      <div
        className="flex h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2.5">
          <div className="min-w-0">
            <h3 className="truncate text-sm font-extrabold text-slate-900">{file.filename}</h3>
            <p className="text-[11px] text-slate-500">
              Preview before accepting or rejecting — no local download needed
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <a
              href={file.viewUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>Open Tab</span>
            </a>
            <a
              href={file.downloadUrl}
              className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Download</span>
            </a>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close preview"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-600 hover:bg-rose-50 hover:text-rose-600"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex flex-1 items-center justify-center overflow-auto bg-slate-100 p-2 sm:p-4">
          {isPdf ? (
            <iframe
              src={file.viewUrl}
              title={file.filename}
              className="h-full w-full rounded-lg border border-slate-200 bg-white"
            />
          ) : isImage ? (
            <img
              src={file.viewUrl}
              alt={file.filename}
              className="max-h-full max-w-full rounded-lg border border-slate-200 bg-white object-contain shadow-sm"
            />
          ) : (
            <div className="max-w-md space-y-3 rounded-xl border border-slate-200 bg-white p-6 text-center shadow-sm">
              <p className="text-sm font-bold text-slate-900">{file.filename}</p>
              <p className="text-xs text-slate-600">
                Word documents (<code>.doc</code> / <code>.docx</code>) cannot be rendered inline by
                the browser. Click below to open or download it.
              </p>
              <a
                href={file.downloadUrl}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-bold text-white hover:bg-blue-700"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download File</span>
              </a>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
