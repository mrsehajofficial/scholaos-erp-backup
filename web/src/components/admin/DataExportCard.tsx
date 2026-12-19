"use client";

import { Download } from "lucide-react";
import React, { useState } from "react";
import { Alert, Button, Card } from "@/components/ui/primitives";
import { downloadSchoolExport } from "@/lib/billing-api";

export function DataExportCard() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function run() {
    setBusy(true);
    setError(null);
    setDone(false);
    try {
      await downloadSchoolExport();
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Export failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="space-y-3">
      <div>
        <h3 className="text-sm font-extrabold text-slate-900">Download Your School Data</h3>
        <p className="mt-0.5 text-xs text-slate-500">
          Your data always belongs to your school. Download students, staff, fee invoices and
          payments as Excel-ready files at any time — even if your subscription ends.
        </p>
      </div>
      {error ? <Alert title="Export">{error}</Alert> : null}
      {done ? (
        <Alert title="Export" tone="success">
          Download started. Keep the ZIP file somewhere safe.
        </Alert>
      ) : null}
      <Button variant="secondary" disabled={busy} onClick={() => void run()}>
        <Download className="h-3.5 w-3.5" />
        <span>{busy ? "Preparing..." : "Download All Data (ZIP)"}</span>
      </Button>
    </Card>
  );
}
