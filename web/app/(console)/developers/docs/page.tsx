"use client";

import { useEffect, useRef, useState } from "react";
import { METER } from "@/lib/meters";
import { usd } from "@/lib/format";
import { Badge, MeterDot, PageHeader, cx } from "@/components/ui/ui";
import { CodeBlock } from "@/components/ui/code";
import { DevTabs } from "@/components/developers/dev-tabs";
import { ENDPOINTS, type Endpoint } from "@/components/developers/endpoints";
import { TryIt, type LiveResponse } from "@/components/developers/try-it";

const GROUPS: Endpoint["group"][] = ["Core", "Library", "Billing", "Guides"];

function MethodTag({ method }: { method: "GET" | "POST" }) {
  return (
    <span className={cx("inline-flex h-[18px] items-center rounded px-1 font-mono text-[10.5px] font-medium", method === "GET" ? "bg-[#e6f0fd] text-[#1d5fb3]" : "bg-ok-bg text-ok")}>
      {method}
    </span>
  );
}

export default function DocsPage() {
  const [id, setId] = useState("ask");
  const [live, setLive] = useState<LiveResponse | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const h = window.location.hash.slice(1);
    if (h && ENDPOINTS.some((e) => e.id === h)) setId(h);
  }, []);

  useEffect(() => {
    if (live?.streaming && scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [live]);

  const ep = ENDPOINTS.find((e) => e.id === id) ?? ENDPOINTS[0];

  const select = (next: string) => {
    setId(next);
    setLive(null);
    try {
      history.replaceState(null, "", `#${next}`);
    } catch {
      /* ignore */
    }
  };

  return (
    <>
      <PageHeader title="Developers" description="REST and JSON, bearer keys, and a price on every billable response." />
      <DevTabs />

      <div className="grid grid-cols-[156px_minmax(0,1fr)_minmax(340px,0.92fr)] gap-8">
        {/* Left nav */}
        <nav className="sticky top-[132px] self-start text-[13.5px]">
          {GROUPS.map((g) => (
            <div key={g} className="mb-4">
              <div className="mb-1 px-2 text-[12px] font-medium text-ink-3">{g}</div>
              {ENDPOINTS.filter((e) => e.group === g).map((e) => (
                <button
                  key={e.id}
                  onClick={() => select(e.id)}
                  className={cx(
                    "flex h-7 w-full items-center justify-between gap-2 rounded-md px-2 text-left font-medium",
                    e.id === id ? "bg-accent-tint text-accent-ink" : "text-ink-2 hover:bg-wash hover:text-ink",
                  )}
                >
                  <span className="truncate">{e.title}</span>
                  {e.run && <span className={cx("h-1.5 w-1.5 shrink-0 rounded-full", e.id === id ? "bg-accent" : "bg-line-2")} title="Runnable here" />}
                </button>
              ))}
            </div>
          ))}
        </nav>

        {/* Center */}
        <article key={ep.id} className="min-w-0">
          <h2 className="text-[22px] font-semibold leading-7 tracking-[-0.01em] text-ink">{ep.title}</h2>
          {ep.method && ep.path && (
            <div className="mt-2 flex items-center gap-2">
              <MethodTag method={ep.method} />
              <code className="font-mono text-[13px] text-ink">{ep.path}</code>
            </div>
          )}
          {ep.meters && (
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-ink-2">
              <span>Bills</span>
              {ep.meters.map((m) => (
                <span key={m} className="inline-flex items-center gap-1.5">
                  <MeterDot meter={m} />
                  <span className="text-ink">{METER[m].label}</span>
                  <span className="tnum">{m === "video_minutes_indexed" ? `${usd(METER[m].priceMicro)} per minute` : usd(METER[m].priceMicro)}</span>
                </span>
              ))}
            </div>
          )}
          <div className="mt-4 space-y-3 text-[14px] leading-[22px] text-ink-2">
            {ep.intro.map((p, i) => (
              <p key={i}>{p}</p>
            ))}
          </div>

          {ep.params && (
            <div className="mt-7">
              <h3 className="mb-1 text-[14px] font-semibold text-ink">Parameters</h3>
              <ul>
                {ep.params.map((p) => (
                  <li key={p.name} className="border-b border-line py-3 last:border-b-0">
                    <div className="flex items-center gap-2">
                      <code className="font-mono text-[13px] font-medium text-ink">{p.name}</code>
                      <span className="text-[12.5px] text-ink-3">{p.type}</span>
                      {p.required && <Badge tone="warn">Required</Badge>}
                    </div>
                    <p className="mt-1 text-[13.5px] leading-5 text-ink-2">{p.desc}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {ep.table && (
            <div className="mt-6">
              <table className="w-full text-[13px]">
                <thead>
                  <tr>
                    {ep.table.head.map((h) => (
                      <th key={h} className="h-9 border-b border-line pr-4 text-left text-[12px] font-medium text-ink-2">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {ep.table.rows.map((r) => (
                    <tr key={r[0] + r[1]}>
                      {r.map((c, i) => (
                        <td key={i} className={cx("border-b border-line py-2.5 pr-4 align-top", i < 2 ? "whitespace-nowrap font-mono text-[12.5px] text-ink" : "text-ink-2", r[0] === "402" && i === 0 && "text-warn")}>
                          {c}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {ep.returns && (
            <div className="mt-7">
              <h3 className="mb-1 text-[14px] font-semibold text-ink">Returns</h3>
              <p className="text-[13.5px] leading-5 text-ink-2">{ep.returns}</p>
            </div>
          )}

          {ep.run && (
            <div className="mt-8">
              <TryIt key={ep.id} ep={ep} onLive={setLive} />
            </div>
          )}
        </article>

        {/* Right, sticky code */}
        <aside className="sticky top-[132px] flex max-h-[calc(100vh-150px)] min-w-0 flex-col gap-4 self-start">
          {ep.code && (
            <CodeBlock
              key={`req-${ep.id}`}
              tabs={[
                { label: "curl", code: ep.code.curl, lang: "shell" },
                { label: "Python", code: ep.code.python, lang: "python" },
                { label: "Node", code: ep.code.node, lang: "node" },
              ]}
              code=""
              className="shrink-0"
              maxHeight={230}
            />
          )}
          {(live || ep.response) && (
            <div className="flex min-h-0 flex-col overflow-hidden rounded-lg bg-[#121733]">
              <div className="flex h-9 shrink-0 items-center justify-between border-b border-white/[0.07] px-3 text-[12px] font-medium">
                <span className="text-white/60">{live ? "Live response" : ep.response?.title}</span>
                {live && (
                  <span className="flex items-center gap-2">
                    {live.streaming && <span className="pulse-dot h-1.5 w-1.5 rounded-full bg-flash" />}
                    <span
                      className={cx(
                        "rounded px-1.5 py-px font-mono text-[11px]",
                        live.status === 200 ? "bg-[#1f3d2e] text-[#7ee0b8]" : live.status === 402 ? "bg-[#3d301a] text-flash" : "bg-[#3d1f24] text-[#ff9aa0]",
                      )}
                    >
                      {live.status}
                    </span>
                    <span className="font-mono text-[11px] text-white/45 tnum">{live.ms} ms</span>
                  </span>
                )}
              </div>
              <div ref={scrollRef} className="thin-scroll min-h-0 flex-1 overflow-auto">
                {live && live.code === "" ? (
                  <div className="px-4 py-3 font-mono text-[12.5px] text-white/45">Waiting for the first event…</div>
                ) : (
                  <CodeBlock className="!rounded-none [&_pre]:whitespace-pre-wrap [&_pre]:[overflow-wrap:anywhere]" lang={live ? live.lang : ep.response!.lang} code={live ? live.code : ep.response!.code} />
                )}
              </div>
            </div>
          )}
        </aside>
      </div>
    </>
  );
}
