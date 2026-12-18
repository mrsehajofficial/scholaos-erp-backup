/** Human-readable elapsed time: seconds/minutes/hours under a day, days (+hours) beyond. */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;

  if (days >= 1) {
    const d = `${days} ${days === 1 ? "day" : "days"}`;
    return hours > 0 ? `${d} ${hours} ${hours === 1 ? "hr" : "hrs"}` : d;
  }
  if (hours >= 1) {
    return minutes > 0
      ? `${hours} ${hours === 1 ? "hr" : "hrs"} ${minutes} min`
      : `${hours} ${hours === 1 ? "hr" : "hrs"}`;
  }
  if (minutes >= 1) {
    return seconds > 0 ? `${minutes} min ${seconds} sec` : `${minutes} min`;
  }
  return `${seconds} sec`;
}

export const ONE_DAY_MS = 86_400_000;

function localDateKey(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

/**
 * Time a complaint has been (or was) open. Same-day complaints are measured from the exact
 * moment they were registered; back-dated ones from the start of their complaint date.
 */
export function complaintElapsedMs(
  c: { complaint_date: string; created_at?: string | null; closed_at?: string | null },
  now: number,
): number {
  const created = c.created_at ? new Date(c.created_at) : null;
  const validCreated = created && !Number.isNaN(created.getTime()) ? created : null;
  const dateStart = new Date(`${c.complaint_date}T00:00:00`);
  const start =
    validCreated && c.complaint_date >= localDateKey(validCreated) ? validCreated : dateStart;
  const closed = c.closed_at ? new Date(c.closed_at) : null;
  const end = closed && !Number.isNaN(closed.getTime()) ? closed.getTime() : now;
  return end - start.getTime();
}
