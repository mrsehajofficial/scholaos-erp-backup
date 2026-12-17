/** Indian-style money formatting helpers (lakh / crore grouping). */

export function formatInr(value: number | string, fractionDigits = 0): string {
  const n = typeof value === "string" ? Number(value) : value;
  if (!Number.isFinite(n)) return "₹0";
  return `₹${n.toLocaleString("en-IN", {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  })}`;
}

/** Compact words, e.g. 21603500 -> "2.16 Crore", 723535 -> "7.24 Lakh". */
export function formatInrWords(value: number | string): string {
  const n = typeof value === "string" ? Number(value) : value;
  if (!Number.isFinite(n)) return "";
  const abs = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  if (abs >= 1e7) return `${sign}₹${(abs / 1e7).toFixed(2)} Crore`;
  if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(2)} Lakh`;
  if (abs >= 1e3) return `${sign}₹${(abs / 1e3).toFixed(1)} Thousand`;
  return "";
}
