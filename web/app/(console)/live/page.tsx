"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Bell, BellOff, Download, Film, QrCode, X } from "lucide-react";
import { ApiError, apiFetch, mediaUrl, type InsufficientCreditError } from "@/lib/api";
import { toastError } from "@/lib/store";
import { dateTime, plural, qty, usd } from "@/lib/format";
import type { LiveIncident, LiveRule, LiveSession } from "@/lib/types";
import { Badge, Button, Drawer, KV, PageHeader, StatusDot, Td, Th, cx } from "@/components/ui/ui";
import { toast } from "@/components/ui/toast";
import { InsufficientCredit } from "@/components/billing/insufficient-credit";
import { IncidentList, MeterPanel, RulesPanel, watched } from "@/components/live/panels";
import { AddCameraTile, FeedTile, JoinHero, RoomQr, useJoin } from "@/components/live/feed";
import { chime, unlockAudio, useLiveView, type LiveView } from "@/components/live/use-live";
import { SEVERITY_COLOR } from "@/components/live/stage";

const MAX = 5; // matches the server cap (live.MAX_FEEDS): the presenter plus a few audience phones
type Logged = LiveIncident & { session_id: string; camera: string };

export default function LivePage() {
  const [sessions, setSessions] = useState<LiveSession[]>([]);
  const [log, setLog] = useState<Logged[]>([]);
  const [slots, setSlots] = useState<(string | null)[]>(() => Array(MAX).fill(null));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [cutoff, setCutoff] = useState<InsufficientCreditError | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [muted, setMuted] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [addingSample, setAddingSample] = useState(false);
  const [openPast, setOpenPast] = useState<LiveSession | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [flash, setFlash] = useState<{ n: number; color: string } | null>(null);
  const lastFlash = useRef(0);
  const mutedRef = useRef(muted);
  mutedRef.current = muted;

  // Feeds and the alert log come from the API every 2 s; frames, boxes, and alerts stream per feed.
  const refresh = useCallback(async () => {
    const [s, l] = await Promise.all([
      apiFetch<{ data: LiveSession[] }>("/v1/live/sessions?limit=20"),
      apiFetch<{ data: Logged[] }>("/v1/live/incidents?limit=100"),
    ]);
    setSessions(s.data);
    setLog(l.data);
  }, []);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  useEffect(() => {
    const tick = () => void refresh().catch(() => undefined);
    tick();
    const t = setInterval(tick, 2000);
    const clock = setInterval(() => setNow(Date.now()), 1000);
    return () => {
      clearInterval(t);
      clearInterval(clock);
    };
  }, [refresh]);

  // Browsers only play sound after a click on the page.
  useEffect(() => {
    const u = () => unlockAudio();
    window.addEventListener("pointerdown", u);
    window.addEventListener("keydown", u);
    return () => {
      window.removeEventListener("pointerdown", u);
      window.removeEventListener("keydown", u);
    };
  }, []);

  const feeds = useMemo(
    () => sessions.filter((s) => s.status === "live").sort((a, b) => a.started_at - b.started_at).slice(0, MAX),
    [sessions],
  );
  const past = useMemo(() => sessions.filter((s) => s.status !== "live"), [sessions]);

  // Each feed keeps its slot (and so its open WebSocket) while others come and go.
  useEffect(() => {
    setSlots((cur) => {
      const ids = feeds.map((f) => f.id);
      const next = cur.map((id) => (id && ids.includes(id) ? id : null));
      for (const id of ids) {
        if (next.includes(id)) continue;
        const free = next.indexOf(null);
        if (free >= 0) next[free] = id;
      }
      return next.every((v, i) => v === cur[i]) ? cur : next;
    });
  }, [feeds]);

  // Every catch is heard and seen: its own chime, and a flash around the edge of the screen. Flashes stay
  // at least 400 ms apart, under the 3-a-second line where flashing can trigger seizures.
  const onAlert = useCallback((inc: LiveIncident) => {
    if (!mutedRef.current) chime(inc.severity);
    const t = performance.now();
    if (t - lastFlash.current >= 400) {
      lastFlash.current = t;
      setFlash((f) => ({ n: (f?.n ?? 0) + 1, color: SEVERITY_COLOR[inc.severity] }));
    }
    void refreshRef.current().catch(() => undefined);
  }, []);
  // One stream per slot; hooks can't run in a loop, so the MAX slots are spelled out.
  const v0 = useLiveView(slots[0], onAlert);
  const v1 = useLiveView(slots[1], onAlert);
  const v2 = useLiveView(slots[2], onAlert);
  const v3 = useLiveView(slots[3], onAlert);
  const v4 = useLiveView(slots[4], onAlert);
  const views = [v0, v1, v2, v3, v4];
  const viewOf = (id: string): LiveView | null => {
    const i = slots.indexOf(id);
    return i >= 0 ? views[i] : null;
  };

  useEffect(() => {
    const c = v0.cutoff ?? v1.cutoff ?? v2.cutoff ?? v3.cutoff ?? v4.cutoff;
    if (c) setCutoff(c);
  }, [v0.cutoff, v1.cutoff, v2.cutoff, v3.cutoff, v4.cutoff]);

  const sel = feeds.find((f) => f.id === selectedId) ?? feeds[0] ?? null;
  const selView = sel ? viewOf(sel.id) : null;
  const selSession = selView?.session ?? sel;
  const others = feeds.filter((f) => f.id !== sel?.id);

  useEffect(() => setDrawing(false), [sel?.id]);

  const { join, svg } = useJoin(feeds.length);

  // The alert log: saved alerts from the API, plus anything a feed just streamed in.
  const alerts = useMemo(() => {
    const by = new Map<string, Logged>(log.map((i) => [i.id, i]));
    views.forEach((v, k) => {
      const sid = slots[k];
      if (!sid || !v.session) return;
      for (const i of v.incidents) by.set(i.id, { ...by.get(i.id), ...i, session_id: sid, camera: v.session.name });
    });
    return [...by.values()].sort((a, b) => b.started_at - a.started_at);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [log, slots, v0.incidents, v1.incidents, v2.incidents, v3.incidents, v4.incidents, v0.session?.name, v1.session?.name, v2.session?.name, v3.session?.name, v4.session?.name]);

  const changeRule = async (id: string, patch: Partial<LiveRule>) => {
    if (!sel || !selView) return;
    if (id === "zone" && "zone" in patch) setDrawing(false);
    const rules = selSession?.rules ?? [];
    selView.setRules(rules.map((r) => (r.id === id ? { ...r, ...patch } : r)));
    try {
      const s = await apiFetch<LiveSession>(`/v1/live/sessions/${sel.id}`, { method: "PATCH", body: { rules: { [id]: patch } } });
      if (s.rules) selView.setRules(s.rules);
    } catch (e) {
      toastError(e, "Couldn't change that rule");
    }
  };

  // A camera that plays a recorded clip, for when fewer people scan the code than hoped. One per click.
  const addSample = async () => {
    setAddingSample(true);
    try {
      await apiFetch<LiveSession>("/v1/live/sample", { method: "POST", body: {} });
      await refresh();
    } catch (e) {
      if (e instanceof ApiError && e.insufficient) setCutoff(e.insufficient);
      else toastError(e, "Couldn't add a sample feed");
    } finally {
      setAddingSample(false);
    }
  };

  const remove = async (f: LiveSession) => {
    setRemoving(f.id);
    try {
      const s = await apiFetch<LiveSession>(`/v1/live/sessions/${f.id}/stop`, { method: "POST", body: {} });
      toast({ tone: "success", title: `${s.name} removed`, description: `Watched ${watched(s.active_s)}, billed ${s.billed_minutes} min. Its alerts stay in the log.` });
      await refresh();
    } catch (e) {
      toastError(e, "Couldn't remove the camera");
    } finally {
      setRemoving(null);
    }
  };

  return (
    <div>
      <PageHeader
        title="Live"
        description="Phones become cameras that watch for phone use and the other rules you turn on. Every alert is saved as a clip you can search from Ask."
        actions={
          <>
            <Button variant="ghost" icon={muted ? <BellOff size={15} /> : <Bell size={15} />} onClick={() => setMuted((m) => !m)}>
              {muted ? "Sound off" : "Sound on"}
            </Button>
            {!!join?.samples && (
              <Button
                variant="ghost"
                data-tour="live-add-sample"
                icon={<Film size={15} />}
                loading={addingSample}
                disabled={feeds.length >= MAX}
                title={feeds.length >= MAX ? `All ${MAX} cameras are in use` : "Add a camera that plays a recorded clip"}
                onClick={() => void addSample()}
              >
                Add sample feed
              </Button>
            )}
            {feeds.length > 0 && (
              <Button variant="secondary" icon={<QrCode size={15} />} onClick={() => setShowQr(true)}>
                Add a camera
              </Button>
            )}
          </>
        }
      />

      {cutoff && <InsufficientCredit what="The next minute of live monitoring" returnTo="/live" error={cutoff} className="mb-4" />}

      {/* the wall */}
      {/* The selected camera big (2x2), the rest around it: two beside it, then a row of three. Six cells for 5 cameras plus the code. */}
      {feeds.length === 0 ? (
        <JoinHero join={join} svg={svg} max={MAX} onEnlarge={() => setShowQr(true)} />
      ) : (
        <div className="grid grid-cols-2 items-start gap-3 md:grid-cols-3" data-tour="live-wall">
          {sel && (
            <div className="col-span-2 md:row-span-2">
              <FeedTile
                big
                feed={sel}
                view={selView}
                drawing={drawing}
                onZone={(z) => void changeRule("zone", { zone: z, enabled: true })}
                now={now}
              />
            </div>
          )}
          {others.map((f) => (
            <FeedTile key={f.id} feed={f} view={viewOf(f.id)} onSelect={() => setSelectedId(f.id)} now={now} />
          ))}
          <AddCameraTile join={join} svg={svg} count={feeds.length} max={MAX} onEnlarge={() => setShowQr(true)} />
        </div>
      )}

      <div className={cx("mt-8 grid grid-cols-1 gap-8", sel && "lg:grid-cols-[minmax(0,1fr)_340px]")}>
        <div className="min-w-0 space-y-10">
          {feeds.length > 0 && (
            <FeedList feeds={feeds} viewOf={viewOf} alerts={alerts} selectedId={sel?.id ?? null} onSelect={setSelectedId} onRemove={(f) => void remove(f)} removing={removing} />
          )}
          <AlertLog alerts={alerts} feeds={feeds} now={now} />
          <PastSessions sessions={past} onOpen={setOpenPast} />
        </div>

        {sel && selSession && (
          <aside className="min-w-0 space-y-7">
            <section data-tour="live-meter">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className="truncate text-[15px] font-semibold text-ink">{selSession.name}</h2>
                <Button size="sm" variant="ghost" data-tour="live-remove" icon={<X size={13} />} loading={removing === sel.id} onClick={() => void remove(sel)}>
                  Remove
                </Button>
              </div>
              <MeterPanel meter={selView?.meter ?? null} session={selSession} />
            </section>
            <section>
              <div className="mb-3 flex items-baseline justify-between">
                <h2 className="text-[15px] font-semibold text-ink">Alert rules</h2>
                <span className="text-[12.5px] text-ink-3">{(selSession.rules ?? []).filter((r) => r.enabled).length} on, this camera</span>
              </div>
              <RulesPanel rules={selSession.rules ?? []} onChange={(id, p) => void changeRule(id, p)} drawing={drawing} onDrawZone={() => setDrawing((d) => !d)} />
              <p className="mt-3 text-[12.5px] leading-[17px] text-ink-3">A new camera starts with Camera 1&apos;s rules, apart from the restricted area.</p>
            </section>
          </aside>
        )}
      </div>

      {flash && (
        <div
          key={flash.n}
          aria-hidden
          className="catch-flash pointer-events-none fixed inset-0 z-[75]"
          style={{ boxShadow: `inset 0 0 0 6px ${flash.color}, inset 0 0 160px 40px ${flash.color}66` }}
        />
      )}
      <RoomQr open={showQr} onClose={() => setShowQr(false)} join={join} svg={svg} feeds={feeds} max={MAX} />
      <PastDrawer session={openPast} onClose={() => setOpenPast(null)} />
    </div>
  );
}

/* ---------------- the live feeds, as a list ---------------- */

function FeedList({
  feeds,
  viewOf,
  alerts,
  selectedId,
  onSelect,
  onRemove,
  removing,
}: {
  feeds: LiveSession[];
  viewOf: (id: string) => LiveView | null;
  alerts: Logged[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onRemove: (f: LiveSession) => void;
  removing: string | null;
}) {
  return (
    <section>
      <div className="mb-3 flex items-baseline justify-between">
        <h2 className="text-[15px] font-semibold text-ink">Cameras</h2>
        <span className="text-[12.5px] text-ink-3">{feeds.length} of {MAX} live</span>
      </div>
      <table className="w-full border-collapse text-[13px]">
        <thead>
          <tr>
            <Th>Camera</Th>
            <Th>Phone</Th>
            <Th align="right">Watched</Th>
            <Th align="right">Billed</Th>
            <Th align="right">Alerts</Th>
            <Th align="right">
              <span className="sr-only">Actions</span>
            </Th>
          </tr>
        </thead>
        <tbody>
          {feeds.map((f) => {
            const v = viewOf(f.id);
            const s = v?.session ?? f;
            const mine = alerts.filter((a) => a.session_id === f.id);
            const open = mine.filter((a) => !a.ended_at).length;
            const connected = !!v?.cameraConnected;
            return (
              <tr key={f.id} onClick={() => onSelect(f.id)} className={cx("cursor-pointer hover:bg-wash", selectedId === f.id && "bg-wash")}>
                <Td>
                  <span className="font-medium text-ink">{s.name}</span>
                  {selectedId === f.id && <span className="ml-2 text-[12px] text-ink-3">Showing</span>}
                </Td>
                <Td>
                  {connected ? (
                    <Badge tone="ok" icon={<StatusDot tone="ok" pulse />}>
                      Streaming
                    </Badge>
                  ) : v?.frame || (v?.meter?.active_s ?? s.active_s) > 0 ? (
                    <Badge tone="warn">Away</Badge>
                  ) : (
                    <Badge>Waiting</Badge>
                  )}
                </Td>
                <Td align="right">{watched(v?.meter?.active_s ?? s.active_s)}</Td>
                <Td align="right">{qty(v?.meter?.billed_minutes ?? s.billed_minutes, 1)} min</Td>
                <Td align="right">
                  <span className="inline-flex items-center gap-1.5">
                    {open > 0 && <StatusDot tone="bad" pulse />}
                    {mine.length}
                  </span>
                </Td>
                <Td align="right">
                  <Button
                    size="sm"
                    variant="ghost"
                    data-tour="live-remove"
                    loading={removing === f.id}
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemove(f);
                    }}
                  >
                    Remove
                  </Button>
                </Td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

/* ---------------- every alert, saved with its snapshot ---------------- */

function AlertLog({ alerts, feeds, now }: { alerts: Logged[]; feeds: LiveSession[]; now: number }) {
  const [filter, setFilter] = useState<string>("all");
  const [limit, setLimit] = useState(12);
  useEffect(() => setLimit(12), [filter]);
  const liveIds = new Set(feeds.map((f) => f.id));
  const hasEarlier = alerts.some((a) => !liveIds.has(a.session_id));
  useEffect(() => {
    if (filter !== "all" && filter !== "earlier" && !liveIds.has(filter)) setFilter("all");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feeds]);
  const shown = alerts.filter((a) => (filter === "all" ? true : filter === "earlier" ? !liveIds.has(a.session_id) : a.session_id === filter));
  const chips: { id: string; label: string; n: number }[] = [
    { id: "all", label: "All", n: alerts.length },
    ...feeds.map((f) => ({ id: f.id, label: f.name, n: alerts.filter((a) => a.session_id === f.id).length })),
    ...(hasEarlier ? [{ id: "earlier", label: "Earlier cameras", n: alerts.filter((a) => !liveIds.has(a.session_id)).length }] : []),
  ];

  const download = () => {
    const head = ["started", "camera", "alert", "detail", "severity", "lasted_s", "peak_confidence", "snapshot"];
    const rows = shown.map((a) => [
      new Date(a.started_at * 1000).toISOString(),
      a.camera,
      a.title,
      a.detail,
      a.severity,
      a.ended_at ? Math.max(1, Math.round(a.ended_at - a.started_at)) : "ongoing",
      Math.round(a.peak_conf * 100) + "%",
      mediaUrl(a.snapshot_url) ?? "",
    ]);
    const csv = [head, ...rows].map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `live-alerts-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <section data-tour="live-alerts">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h2 className="text-[15px] font-semibold text-ink">Alert log</h2>
        <Link href="/library" className="mr-auto text-[12.5px] font-medium text-accent hover:underline">
          Clips in Library
        </Link>
        <div className="flex flex-wrap items-center gap-1.5">
          {chips.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setFilter(c.id)}
              className={cx(
                "inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12.5px] font-medium transition-colors",
                filter === c.id ? "bg-ink text-white" : "bg-wash-2 text-ink-2 hover:text-ink",
              )}
            >
              {c.label}
              <span className={cx("tnum", filter === c.id ? "text-white/60" : "text-ink-3")}>{c.n}</span>
            </button>
          ))}
          <Button size="sm" variant="ghost" icon={<Download size={13} />} onClick={download} disabled={!shown.length}>
            CSV
          </Button>
        </div>
      </div>
      <IncidentList
        incidents={shown.slice(0, limit)}
        now={now}
        empty="No alerts yet. Every alert lands here with a clip of what happened, its camera, and how long it lasted."
      />
      {shown.length > limit && (
        <div className="mt-3 flex items-center gap-3">
          <Button size="sm" variant="secondary" onClick={() => setLimit((l) => l + 24)}>
            Show more
          </Button>
          <span className="text-[12.5px] text-ink-3">
            {limit} of {shown.length}
          </span>
        </div>
      )}
    </section>
  );
}

/* ---------------- cameras that were removed ---------------- */

function PastSessions({ sessions, onOpen }: { sessions: LiveSession[]; onOpen: (s: LiveSession) => void }) {
  if (!sessions.length) return null;
  return (
    <section>
      <h2 className="mb-3 text-[15px] font-semibold text-ink">Earlier cameras</h2>
      <table className="w-full border-collapse text-[13px]">
        <thead>
          <tr>
            <Th>Camera</Th>
            <Th>Started</Th>
            <Th align="right">Watched</Th>
            <Th align="right">Alerts</Th>
            <Th>Status</Th>
          </tr>
        </thead>
        <tbody>
          {sessions.map((s) => (
            <tr key={s.id} onClick={() => onOpen(s)} className="cursor-pointer hover:bg-wash">
              <Td>
                <span className="font-medium text-ink">{s.name}</span>
              </Td>
              <Td>{dateTime(s.started_at * 1000)}</Td>
              <Td align="right">
                <span className="tnum">{watched(s.active_s)}</span>
              </Td>
              <Td align="right">
                <span className="tnum">{s.incident_count ?? 0}</span>
              </Td>
              <Td>{s.status === "cut_off" ? <Badge tone="warn">Out of credit</Badge> : <Badge>Removed</Badge>}</Td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function PastDrawer({ session, onClose }: { session: LiveSession | null; onClose: () => void }) {
  const [full, setFull] = useState<LiveSession | null>(null);
  useEffect(() => {
    setFull(null);
    if (!session) return;
    apiFetch<LiveSession>(`/v1/live/sessions/${session.id}`)
      .then(setFull)
      .catch(() => undefined);
  }, [session]);
  const s = full ?? session;
  return (
    <Drawer open={!!session} onClose={onClose} title={s?.name ?? ""} subtitle={s ? dateTime(s.started_at * 1000) : undefined} width={640}>
      {s && (
        <>
          <KV
            rows={[
              ["Watched", watched(s.active_s)],
              ["Billed", `${s.billed_minutes} min at ${usd(s.price_per_minute_micro)} per minute`],
              ["Cost", usd(s.cost_micro, { decimals: 3 })],
              ["Camera", s.source === "phone" ? "Phone" : "Video stream"],
              ["Ended", s.ended_at ? `${dateTime(s.ended_at * 1000)}${s.stop_reason && s.stop_reason !== "stopped" ? ` (${reasonWord(s.stop_reason)})` : ""}` : "Still live"],
              ["Session", <span key="id" className="font-mono text-[12.5px]">{s.id}</span>],
            ]}
          />
          <h3 className="mb-3 mt-6 text-[14px] font-semibold text-ink">Alerts</h3>
          {full ? <IncidentList incidents={(full.incidents ?? []).map((i) => ({ ...i, camera: undefined }))} now={Date.now()} /> : <p className="text-[13px] text-ink-3">Loading…</p>}
          <p className="mt-4 text-[12.5px] text-ink-3">{plural((full?.incidents ?? []).length, "alert")} saved with snapshots.</p>
        </>
      )}
    </Drawer>
  );
}

function reasonWord(r: string) {
  return r === "cut_off" ? "out of credit" : r === "restart" ? "server restarted" : r === "unwatched" ? "nobody watching" : r;
}
