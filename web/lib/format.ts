/** Money is kept in micro-dollars (1e-6 USD) to avoid float drift. */

export function usd(micro: number, opts: { decimals?: number; sign?: boolean } = {}) {
  const dollars = micro / 1_000_000;
  let decimals = opts.decimals;
  if (decimals === undefined) {
    // auto: show 3 decimals for sub-cent precision, otherwise 2
    const cents = Math.round(dollars * 100);
    const exactToCent = Math.abs(dollars * 100 - cents) < 1e-9;
    decimals = exactToCent ? 2 : 3;
  }
  const abs = Math.abs(dollars);
  const s = abs.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  const neg = dollars < 0 ? "−" : opts.sign && dollars > 0 ? "+" : "";
  return `${neg}$${s}`;
}

/** Invoice-style: always cents */
export function usdCents(micro: number) {
  return usd(micro, { decimals: 2 });
}

/** Round micro-dollars to whole cents (how Stripe rounds invoice lines). */
export function roundToCents(micro: number) {
  return Math.round(micro / 10_000) * 10_000;
}

export function qty(n: number, decimals = 0) {
  return n.toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function duration(seconds: number) {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
  return `${m}:${String(sec).padStart(2, "0")}`;
}

export function hoursMinutes(seconds: number) {
  if (seconds > 0 && seconds < 60) return `${Math.round(seconds)}s`; // camera clips are seconds long, not "0m"
  const totalMin = Math.round(seconds / 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${m}m`;
  return `${h}h ${String(m).padStart(2, "0")}m`;
}

export function bytes(n: number) {
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)} GB`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)} MB`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(0)} KB`;
  return `${n} B`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function dateShort(ms: number) {
  const d = new Date(ms);
  return `${MONTHS[d.getMonth()]} ${d.getDate()}`;
}

export function dateLong(ms: number) {
  const d = new Date(ms);
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}

export function time(ms: number, withSeconds = false) {
  const d = new Date(ms);
  let h = d.getHours();
  const ampm = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return withSeconds ? `${h}:${mm}:${ss} ${ampm}` : `${h}:${mm} ${ampm}`;
}

export function dateTime(ms: number, withSeconds = false) {
  return `${dateShort(ms)}, ${time(ms, withSeconds)}`;
}

export function ago(ms: number, now = Date.now()) {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 5) return "just now";
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  return `${d}d ago`;
}

export function unixSeconds(ms: number) {
  return Math.floor(ms / 1000);
}

export function plural(n: number, one: string, many = `${one}s`) {
  return `${qty(n)} ${n === 1 ? one : many}`;
}
