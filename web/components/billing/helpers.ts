import { METERS } from "@/lib/meters";
import { roundToCents } from "@/lib/format";
import type { InvoiceLine } from "@/lib/types";
import type { MeterTotals } from "@/lib/store";

/** Same math Stripe uses on the invoice: each line rounded to cents, then credit applied. */
export function previewFromTotals(totals: MeterTotals, creditAvailableMicro: number) {
  const lines: InvoiceLine[] = METERS.map((m) => ({
    meter: m.key,
    qty: totals[m.key].value,
    unitMicro: m.priceMicro,
    amountMicro: roundToCents(totals[m.key].value * m.priceMicro),
  }));
  const subtotalMicro = lines.reduce((a, l) => a + l.amountMicro, 0);
  const creditsAppliedMicro = Math.min(subtotalMicro, Math.max(0, creditAvailableMicro));
  return { lines, subtotalMicro, creditsAppliedMicro, amountDueMicro: subtotalMicro - creditsAppliedMicro };
}

/** Only allow in-app return paths (no open redirects). */
export function safeReturn(raw: string | null | undefined, fallback = "/billing") {
  if (!raw) return fallback;
  if (!raw.startsWith("/") || raw.startsWith("//")) return fallback;
  return raw;
}

export function withParam(path: string, key: string, value: string) {
  const [p, hash] = path.split("#");
  const sep = p.includes("?") ? "&" : "?";
  return `${p}${sep}${key}=${encodeURIComponent(value)}${hash ? `#${hash}` : ""}`;
}

export function monthName(ms: number) {
  return new Date(ms).toLocaleString("en-US", { month: "long", year: "numeric" });
}

export function periodLabel(start: number, end: number) {
  const s = new Date(start);
  const e = new Date(end - 1);
  const m = (d: Date) => d.toLocaleString("en-US", { month: "short" });
  return `${m(s)} ${s.getDate()} – ${m(e)} ${e.getDate()}, ${e.getFullYear()}`;
}
