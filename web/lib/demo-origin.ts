/** The console's and API's absolute URLs for the request being served, so the guide prints links that work
 * wherever it was opened: locally (API on its own port) or on the public link (API under /api). */
export function demoOrigins(h: Headers): { base: string; api: string } {
  // The guide uses this authority in links and copyable shell commands.
  const host = [h.get("x-forwarded-host"), h.get("host")]
    .map((value) => value?.split(",")[0].trim())
    .find((value) => value && /^(?:[a-z0-9.-]+|\[[a-f0-9:]+\])(?::\d{1,5})?$/i.test(value)) || "localhost:3100";
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
  const forwarded = h.get("x-forwarded-proto")?.split(",")[0].trim();
  const proto = forwarded === "http" || forwarded === "https" ? forwarded : local ? "http" : "https";
  const base = `${proto}://${host}`;
  const api = local ? (process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000").replace(/\/+$/, "") : `${base}/api`;
  return { base, api };
}
