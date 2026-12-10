"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useStore } from "@/lib/store";
import { METER } from "@/lib/meters";
import { dateTime, usd } from "@/lib/format";
import type { ApiLog, LedgerRow } from "@/lib/types";
import { Badge, CopyId, Drawer, EmptyState, KV, MeterDot, PageHeader, Segmented, Td, Th, cx, inputCls } from "@/components/ui/ui";
import { CodeBlock, json } from "@/components/ui/code";
import { DevTabs } from "@/components/developers/dev-tabs";

type StatusFilter = "all" | "ok" | "402" | "err";

function StatusBadge({ status }: { status: number }) {
  if (status >= 200 && status < 300) return <Badge tone="ok">{status} OK</Badge>;
  if (status === 402) return <Badge tone="warn">402 Payment required</Badge>;
  return <Badge tone="bad">{status} Error</Badge>;
}

const SOURCE_FOR: Record<string, LedgerRow["source"][]> = {
  "/v1/ask": ["ask"],
  "/v1/retrieve": ["retrieve"],
  "/v1/answer": ["answer"],
  "/v1/clips": ["clip"],
};

export default function LogsPage() {
  const { state } = useStore();
  const [status, setStatus] = useState<StatusFilter>("all");
  const [endpoint, setEndpoint] = useState("all");
  const [open, setOpen] = useState<ApiLog | null>(null);

  const paths = useMemo(() => Array.from(new Set(state.logs.map((l) => l.path))).sort(), [state.logs]);
  const filtered = useMemo(
    () =>
      state.logs.filter((l) => {
        if (endpoint !== "all" && l.path !== endpoint) return false;
        if (status === "ok") return l.status < 300;
        if (status === "402") return l.status === 402;
        if (status === "err") return l.status >= 400 && l.status !== 402;
        return true;
      }),
    [state.logs, status, endpoint],
  );
  const shown = filtered.slice(0, 150);
  const counts = {
    all: state.logs.length,
    ok: state.logs.filter((l) => l.status < 300).length,
    p: state.logs.filter((l) => l.status === 402).length,
    err: state.logs.filter((l) => l.status >= 400 && l.status !== 402).length,
  };

  const related = useMemo(() => {
    if (!open) return [] as LedgerRow[];
    // The response names its ledger rows (usage.ledger_id) or, for sources, the queued videos.
    const ids = new Set<string>();
    const walk = (x: unknown) => {
      if (!x || typeof x !== "object") return;
      if (Array.isArray(x)) return x.forEach(walk);
      for (const [k, v] of Object.entries(x as Record<string, unknown>)) {
        if ((k === "ledger_id" || k === "ledger_ids") && v) (Array.isArray(v) ? v : [v]).forEach((id) => typeof id === "string" && ids.add(id));
        else if (k === "video_id" && typeof v === "string") {
          const vid = state.videos.find((x) => x.id === v);
          if (vid?.usageId) ids.add(vid.usageId);
        } else walk(v);
      }
    };
    walk(open.response);
    if (ids.size) return state.ledger.filter((r) => ids.has(r.id));
    if (open.path === "/v1/sources") return [];
    const sources = SOURCE_FOR[open.path];
    if (!sources) return [];
    const idem = open.idempotencyKey;
    return state.ledger.filter(
      (r) => sources.includes(r.source) && (r.id === idem || Math.abs(r.occurredAt - open.at) < 20_000 || (r.occurredAt >= open.at && r.occurredAt - open.at < open.durationMs + 5_000)),
    );
  }, [open, state.ledger, state.videos]);

  return (
    <>
      <PageHeader title="Developers" description="Every request to the API, newest first, with what each one cost." />
      <DevTabs />

      <div className="mb-4 flex items-center justify-between gap-4">
        <Segmented
          size="sm"
          value={status}
          onChange={setStatus}
          options={[
            { value: "all", label: "All", hint: counts.all },
            { value: "ok", label: "Succeeded", hint: counts.ok },
            { value: "402", label: "Needs credit", hint: counts.p },
            { value: "err", label: "Failed", hint: counts.err },
          ]}
        />
        <div className="flex items-center gap-2 text-[13px] text-ink-2">
          <span>Endpoint</span>
          <select value={endpoint} onChange={(e) => setEndpoint(e.target.value)} className={cx(inputCls, "h-8 w-[220px] font-mono text-[12.5px]")}>
            <option value="all">All endpoints</option>
            {paths.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </div>
      </div>

      {shown.length === 0 ? (
        <EmptyState title="No requests match" body="Try another status or endpoint. New requests show up here as they happen." />
      ) : (
        <table className="w-full">
          <thead>
            <tr>
              <Th className="w-[150px]">Time</Th>
              <Th>Request</Th>
              <Th>Status</Th>
              <Th align="right">Cost</Th>
              <Th align="right">Duration</Th>
              <Th>Key</Th>
              <Th>Idempotency key</Th>
            </tr>
          </thead>
          <tbody>
            {shown.map((l) => (
              <tr key={l.id} onClick={() => setOpen(l)} className="cursor-pointer hover:bg-wash/70">
                <Td className="text-ink-2 tnum">{dateTime(l.at, true)}</Td>
                <Td>
                  <span className="mr-2 font-mono text-[11.5px] font-medium text-ink-3">{l.method}</span>
                  <span className="font-mono text-[12.5px] text-ink">{l.path}</span>
                </Td>
                <Td>
                  <StatusBadge status={l.status} />
                </Td>
                <Td align="right" className={l.costMicro ? "text-ink" : "text-ink-3"}>
                  {l.costMicro ? usd(l.costMicro, { decimals: 3 }) : "–"}
                </Td>
                <Td align="right" className="text-ink-2">
                  {l.durationMs >= 1000 ? `${(l.durationMs / 1000).toFixed(1)} s` : `${l.durationMs} ms`}
                </Td>
                <Td className="text-ink-2">{l.keyName}</Td>
                <Td className="font-mono text-[12px] text-ink-3">{l.idempotencyKey ?? "–"}</Td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {filtered.length > shown.length && (
        <p className="mt-3 text-[12.5px] text-ink-3">
          Showing the latest {shown.length} of {filtered.length} requests.
        </p>
      )}

      <Drawer
        open={!!open}
        onClose={() => setOpen(null)}
        width={600}
        title={
          open && (
            <span className="font-mono text-[15px]">
              <span className="text-ink-3">{open.method}</span> {open.path}
            </span>
          )
        }
        subtitle={open && dateTime(open.at, true)}
      >
        {open && (
          <>
            <KV
              labelWidth={140}
              rows={[
                ["Status", <StatusBadge key="s" status={open.status} />],
                ["Request ID", <CopyId key="r" value={open.id} />],
                ["Cost", open.costMicro ? <span className="tnum">{usd(open.costMicro, { decimals: 3 })}</span> : <span className="text-ink-3">Not billed</span>],
                ["Duration", <span key="d" className="tnum">{open.durationMs.toLocaleString()} ms</span>],
                ["API key", open.keyName],
                ["Idempotency key", open.idempotencyKey ? <CopyId key="i" value={open.idempotencyKey} /> : <span className="text-ink-3">None</span>],
              ]}
            />
            {related.length > 0 && (
              <div className="mt-6">
                <h3 className="mb-1 text-[14px] font-semibold text-ink">Usage it wrote</h3>
                <ul>
                  {related.map((r) => (
                    <li key={r.id} className="flex items-center gap-3 border-b border-line py-2 text-[13px] last:border-b-0">
                      <MeterDot meter={r.meter} />
                      <span className="w-[86px] text-ink">{METER[r.meter].label}</span>
                      <Link href={`/billing/ledger?meter=${r.meter}&id=${r.id}`} className="min-w-0 flex-1 truncate font-mono text-[12px] text-accent hover:text-accent-ink">
                        {r.id}
                      </Link>
                      <span className="tnum text-ink">{usd(r.costMicro, { decimals: 3 })}</span>
                      <Badge tone={r.status === "sent" ? "ok" : r.status === "failed" ? "bad" : "warn"}>{r.status === "sent" ? "Sent" : r.status === "failed" ? "Failed" : "Pending"}</Badge>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {open.request && (
              <div className="mt-6">
                <h3 className="mb-2 text-[14px] font-semibold text-ink">Request body</h3>
                <CodeBlock code={json(open.request)} maxHeight={240} />
              </div>
            )}
            {open.response && (
              <div className="mt-5">
                <h3 className="mb-2 text-[14px] font-semibold text-ink">Response body</h3>
                <CodeBlock code={json(open.response)} maxHeight={320} />
              </div>
            )}
          </>
        )}
      </Drawer>
    </>
  );
}
