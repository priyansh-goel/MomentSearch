"use client";

import Link from "next/link";
import { useState } from "react";
import { Play, Search, X } from "lucide-react";
import { mediaUrl } from "@/lib/api";
import { usd, qty, time as clock } from "@/lib/format";
import { METER } from "@/lib/meters";
import type { LiveIncident, LiveMeter, LiveRule, LiveSession } from "@/lib/types";
import { Odometer } from "@/components/ui/odometer";
import { Badge, Button, CopyId, cx, inputCls, Modal, StatusDot, StripeTag } from "@/components/ui/ui";
import { ruleColor, SEVERITY_COLOR } from "./stage";

/* ---------------- small pieces ---------------- */

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cx("relative h-5 w-9 shrink-0 rounded-full transition-colors", checked ? "bg-accent" : "bg-line-2")}
    >
      <span className={cx("absolute left-0 top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform", checked ? "translate-x-[18px]" : "translate-x-0.5")} />
    </button>
  );
}

export function watched(s: number) {
  const t = Math.max(0, Math.floor(s));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = t % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

const sevTone = { high: "bad", medium: "warn", info: "info" } as const;
const sevWord = { high: "High", medium: "Medium", info: "Info" } as const;

/* ---------------- rules ---------------- */

export function RulesPanel({
  rules,
  onChange,
  drawing,
  onDrawZone,
}: {
  rules: LiveRule[];
  onChange: (id: string, patch: Partial<LiveRule>) => void;
  drawing?: boolean;
  onDrawZone?: () => void;
}) {
  return (
    <div className="divide-y divide-line">
      {rules.map((r) => (
        <div key={r.id} className="py-3 first:pt-0 last:pb-0">
          <div className="flex items-start gap-3">
            <span className="mt-[7px] h-2 w-2 shrink-0 rounded-full" style={{ background: ruleColor(r) }} aria-hidden />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="text-[13.5px] font-medium text-ink">{r.title}</span>
                {r.severity === "high" && <Badge tone="bad">High</Badge>}
              </div>
              <p className="mt-0.5 text-[12.5px] leading-[17px] text-ink-2">{r.about}</p>
              {r.enabled && r.kind === "zone" && (
                <div className="mt-2 flex items-center gap-2">
                  <Button size="sm" variant={drawing ? "primary" : "secondary"} onClick={onDrawZone}>
                    {drawing ? "Drag on the picture" : r.zone ? "Redraw area" : "Draw area"}
                  </Button>
                  {r.zone && !drawing && (
                    <Button size="sm" variant="ghost" onClick={() => onChange(r.id, { zone: null })}>
                      Clear
                    </Button>
                  )}
                </div>
              )}
              {r.enabled && r.kind === "count" && (
                <Stepper label="Most people allowed" value={r.max ?? 3} min={0} max={50} onChange={(v) => onChange(r.id, { max: v })} />
              )}
              {r.enabled && r.kind === "absence" && (
                <Stepper label="Alert after (seconds)" value={r.after_s ?? 10} min={3} max={600} step={5} onChange={(v) => onChange(r.id, { after_s: v })} />
              )}
              {r.enabled && r.kind === "custom" && <WatchWords words={r.prompts ?? []} onChange={(w) => onChange(r.id, { prompts: w })} />}
            </div>
            <Switch checked={r.enabled} onChange={(v) => onChange(r.id, { enabled: v })} label={r.title} />
          </div>
        </div>
      ))}
    </div>
  );
}

function Stepper({ label, value, min, max, step = 1, onChange }: { label: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void }) {
  const set = (v: number) => onChange(Math.max(min, Math.min(max, v)));
  return (
    <div className="mt-2 flex items-center gap-2">
      <span className="text-[12.5px] text-ink-2">{label}</span>
      <div className="ml-auto inline-flex items-center rounded-md shadow-btn">
        <button type="button" disabled={value <= min} onClick={() => set(value - step)} className="h-7 w-7 text-ink-2 hover:bg-wash disabled:opacity-40" aria-label="Less">
          −
        </button>
        <span className="w-9 text-center text-[13px] font-medium tnum text-ink">{value}</span>
        <button type="button" disabled={value >= max} onClick={() => set(value + step)} className="h-7 w-7 text-ink-2 hover:bg-wash disabled:opacity-40" aria-label="More">
          +
        </button>
      </div>
    </div>
  );
}

function WatchWords({ words, onChange }: { words: string[]; onChange: (w: string[]) => void }) {
  const [draft, setDraft] = useState("");
  const add = () => {
    const w = draft.trim().toLowerCase();
    if (!w || words.includes(w) || words.length >= 6) return setDraft("");
    onChange([...words, w]);
    setDraft("");
  };
  return (
    <div className="mt-2">
      {words.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {words.map((w) => (
            <span key={w} className="inline-flex h-6 items-center gap-1 rounded-md bg-accent-tint pl-2 pr-1 text-[12.5px] font-medium text-accent-ink">
              {w}
              <button type="button" aria-label={`Remove ${w}`} onClick={() => onChange(words.filter((x) => x !== w))} className="rounded p-0.5 hover:bg-white/60">
                <X size={12} />
              </button>
            </span>
          ))}
        </div>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
        className="flex gap-2"
      >
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={words.length >= 6 ? "Six words at most" : "hard hat, safety vest…"}
          disabled={words.length >= 6}
          className={cx(inputCls, "h-8 text-[13px]")}
        />
        <Button size="sm" type="submit" disabled={!draft.trim()}>
          Add
        </Button>
      </form>
    </div>
  );
}

/* ---------------- the meter: per-minute billing, live ---------------- */

export function MeterPanel({ meter, session }: { meter: LiveMeter | null; session: LiveSession | null }) {
  const live = session?.status === "live";
  const price = meter?.price_per_minute_micro ?? session?.price_per_minute_micro ?? METER.live_minutes.priceMicro;
  const activeS = meter?.active_s ?? session?.active_s ?? 0;
  const billedMin = meter?.billed_minutes ?? session?.billed_minutes ?? 0;
  const costMicro = live ? (meter?.accrued_micro ?? 0) : (session?.cost_micro ?? 0);
  const rows = meter?.rows ?? 0;
  const sent = meter?.rows_sent ?? 0;
  // How far into the current minute: the next usage row lands when this fills.
  const intoMinute = live ? (activeS % 60) / 60 : 0;
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <span className="text-[12.5px] text-ink-3">Watched</span>
        <span className="text-[12.5px] text-ink-3">{usd(price)} per minute</span>
      </div>
      <Odometer value={watched(activeS)} className="mt-0.5 text-[34px] font-semibold tracking-[-0.02em] text-ink" />
      {live && (
        <div className="mt-2">
          <div className="h-1 overflow-hidden rounded-full bg-wash-2">
            <div className="h-full rounded-full transition-[width] duration-1000 ease-linear" style={{ width: `${intoMinute * 100}%`, background: METER.live_minutes.color }} />
          </div>
          <div className="mt-1 text-[12px] text-ink-3">
            {meter?.camera_connected ? `Next usage row in ${Math.max(1, Math.ceil(60 - (activeS % 60)))} s` : "Paused: no camera, no charge"}
          </div>
        </div>
      )}
      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-[13px]">
        <div>
          <dt className="text-[12px] text-ink-3">Billed</dt>
          <dd className="mt-0.5 font-medium text-ink tnum">{qty(billedMin, billedMin % 1 ? 1 : 0)} min</dd>
        </div>
        <div>
          <dt className="text-[12px] text-ink-3">{live ? "So far" : "Cost"}</dt>
          <dd className="mt-0.5 font-medium text-ink tnum">{usd(costMicro, { decimals: 3 })}</dd>
        </div>
        {meter && (
          <div>
            <dt className="text-[12px] text-ink-3">{meter.has_card ? "Credit, then card" : "Credit left"}</dt>
            <dd className="mt-0.5 font-medium text-ink tnum">{usd(meter.credit_left_micro, { decimals: 3 })}</dd>
          </div>
        )}
        {meter && (
          <div>
            <dt className="text-[12px] text-ink-3">Sent to Stripe</dt>
            <dd className="mt-0.5 flex items-center gap-1.5 font-medium text-ink tnum">
              <StatusDot tone={rows === sent ? "ok" : "warn"} pulse={rows !== sent} />
              {sent} of {rows} {rows === 1 ? "row" : "rows"}
            </dd>
          </div>
        )}
      </dl>
      <div className="mt-4 flex items-center gap-3">
        <StripeTag
          tip={
            <>
              Each full minute with a camera connected becomes one usage row on the <span className="font-mono text-[11.5px] text-ink">live_minutes</span> meter and one
              Stripe meter event. Stopping rounds the last part-minute up to 0.1.
            </>
          }
        >
          Meters
        </StripeTag>
        <Link href="/billing/ledger?meter=live_minutes" className="text-[12.5px] font-medium text-accent hover:underline">
          See the ledger
        </Link>
      </div>
    </div>
  );
}

/* ---------------- alerts timeline ---------------- */

/** A phrase Ask can search across every camera's clips, for "find moments like this". */
const SEARCH_FOR: Record<string, string> = {
  phone: "someone holding a phone",
  zone: "a person walking into an area",
  crowd: "a group of people",
  unattended: "an empty room",
  drink: "a bottle or a cup",
  bag: "a backpack or a bag",
  blade: "a knife or scissors",
};

function clipWord(inc: LiveIncident) {
  if (!inc.video_id) return inc.ended_at ? null : "Recording";
  if (inc.clip_status === "ready") return "Searchable";
  if (inc.clip_status === "failed") return "Clip saved";
  return "Saving to Library";
}

export function IncidentList({ incidents, now, empty }: { incidents: LiveIncident[]; now: number; empty?: string }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const open = incidents.find((i) => i.id === openId) ?? null; // stays live as the clip saves and indexes
  if (!incidents.length) {
    return <p className="text-[13px] text-ink-2">{empty ?? "No alerts yet. When a rule fires, a snapshot lands here."}</p>;
  }
  return (
    <>
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {incidents.map((inc) => {
          const ongoing = !inc.ended_at;
          const lasted = Math.max(1, Math.round((inc.ended_at ?? now / 1000) - inc.started_at));
          const clip = clipWord(inc);
          return (
            <li key={inc.id}>
              <button
                type="button"
                onClick={() => setOpenId(inc.id)}
                className={cx("pop-in flex w-full items-center gap-3 rounded-lg p-2 text-left transition-colors hover:bg-wash", ongoing && "bg-bad-bg/60")}
              >
                <span className="relative aspect-video w-[112px] shrink-0 overflow-hidden rounded-md bg-[#0b0d14]">
                  {inc.snapshot_url && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={mediaUrl(inc.snapshot_url)} alt="" className="h-full w-full object-cover" />
                  )}
                  {inc.clip_url && (
                    <span className="absolute inset-0 flex items-center justify-center">
                      <span className="flex h-7 w-7 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-sm">
                        <Play size={12} className="ml-0.5" fill="currentColor" />
                      </span>
                    </span>
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: SEVERITY_COLOR[inc.severity] }} aria-hidden />
                    <span className="truncate text-[13.5px] font-medium text-ink">{inc.title}</span>
                    {ongoing && <StatusDot tone="bad" pulse />}
                  </span>
                  <span className="block truncate text-[12.5px] text-ink-2">{inc.detail}</span>
                  <span className="block truncate text-[12px] text-ink-3 tnum">
                    {inc.camera && <span className="font-medium text-ink-2">{inc.camera}, </span>}
                    {clock(inc.started_at * 1000, true)}, {ongoing ? "ongoing" : `${lasted} s`}
                    {clip && <span className={cx(clip === "Searchable" ? "text-ok" : "text-ink-3")}>, {clip.toLowerCase()}</span>}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <Modal open={!!open} onClose={() => setOpenId(null)} title={open?.title ?? ""} description={open ? [open.camera, open.detail].filter(Boolean).join(": ") : undefined} width={760}>
        {open && <AlertDetail inc={open} />}
      </Modal>
    </>
  );
}

function AlertDetail({ inc }: { inc: LiveIncident }) {
  const clip = clipWord(inc);
  const search = SEARCH_FOR[inc.rule] ?? inc.detail;
  return (
    <div>
      {inc.clip_url ? (
        <video
          key={inc.clip_url}
          src={mediaUrl(inc.clip_url)}
          poster={mediaUrl(inc.snapshot_url)}
          controls
          autoPlay
          muted
          playsInline
          loop
          className="aspect-video w-full rounded-lg bg-[#0b0d14] object-contain"
        />
      ) : (
        <div className="relative">
          {inc.snapshot_url && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={mediaUrl(inc.snapshot_url)} alt={`${inc.title} snapshot`} className="w-full rounded-lg" />
          )}
          {!inc.ended_at && (
            <span className="absolute left-3 top-3 flex items-center gap-2 rounded-md bg-black/60 px-2.5 py-1.5 text-[12.5px] font-medium text-white">
              <span className="pulse-dot h-2 w-2 rounded-full bg-[#e5484d]" />
              Recording the clip
            </span>
          )}
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-2">
        <Badge tone={sevTone[inc.severity]}>{sevWord[inc.severity]}</Badge>
        <span>Started {clock(inc.started_at * 1000, true)}</span>
        {inc.ended_at && <span>Cleared after {Math.max(1, Math.round(inc.ended_at - inc.started_at))} s</span>}
        <span>Peak confidence {Math.round(inc.peak_conf * 100)}%</span>
        <CopyId value={inc.id} className="ml-auto" />
      </div>
      {inc.video_id && (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-lg bg-wash px-3.5 py-3">
          <span className="min-w-0 flex-1 text-[13px] text-ink-2">
            {clip === "Searchable" ? "Saved to your Library and searchable in Ask, with the rest of your footage." : "Saved to your Library. It's searchable in Ask once indexing finishes, in a few seconds."}
          </span>
          <Button size="sm" variant="secondary" href={`/library/${inc.video_id}`}>
            Open in Library
          </Button>
          <Button size="sm" variant="primary" icon={<Search size={13} />} href={`/ask?mode=clips&q=${encodeURIComponent(search)}`}>
            Find moments like this
          </Button>
        </div>
      )}
    </div>
  );
}
