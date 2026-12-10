"use client";

import { useEffect, useMemo, useState } from "react";
import { Maximize2, QrCode, Smartphone, X } from "lucide-react";
import { apiFetch, apiFetchText } from "@/lib/api";
import { plural } from "@/lib/format";
import { METER } from "@/lib/meters";
import type { LiveJoin, LiveSession } from "@/lib/types";
import { Button, CopyId, cx, useEscape } from "@/components/ui/ui";
import { Stage, SEVERITY_COLOR } from "./stage";
import type { LiveView } from "./use-live";

const sevRank = { high: 0, medium: 1, info: 2 } as const;

/* ---------------- one camera on the wall ---------------- */

export function FeedTile({
  feed,
  view,
  big,
  drawing,
  onZone,
  onSelect,
  now,
}: {
  feed: LiveSession;
  view: LiveView | null;
  big?: boolean;
  drawing?: boolean;
  onZone?: (z: [number, number, number, number]) => void;
  onSelect?: () => void;
  now: number;
}) {
  const session = view?.session ?? feed;
  const frame = view?.frame ?? null;
  const connected = !!view?.cameraConnected;
  const seen = !!frame || (view?.meter?.active_s ?? session.active_s ?? 0) > 0; // has this feed ever had a phone?
  const active = useMemo(() => [...(frame?.active ?? [])].sort((a, b) => sevRank[a.severity] - sevRank[b.severity]), [frame]);
  const top = connected ? active[0] : undefined; // a phone that went away shows its own overlay instead
  const fresh = view?.lastAlert && now - view.lastAlert.at < 2500 ? view.lastAlert.incident : null;

  const body = (
    <Stage
      frame={frame}
      rules={session.rules ?? []}
      drawing={big && drawing}
      onZone={onZone}
      alerting={!!top && top.severity === "high"}
      compact={!big}
    >
      <div
        className={cx(
          "absolute left-2 top-2 flex items-center gap-2 rounded-md bg-black/55 font-medium text-white backdrop-blur-sm",
          big ? "px-2.5 py-1.5 text-[12.5px]" : "px-2 py-1 text-[12px]",
        )}
      >
        {connected ? <span className="pulse-dot h-2 w-2 rounded-full bg-[#e5484d]" /> : <span className="h-2 w-2 rounded-full bg-white/50" />}
        <span>{session.name}</span>
        {big && connected && frame && (
          <span className="tnum text-white/60">
            {frame.fps} fps, {Math.round(frame.det_ms)} ms
          </span>
        )}
      </div>
      {connected && frame && (
        <div className={cx("absolute right-2 top-2 flex items-center gap-1.5 font-medium", big ? "text-[12.5px]" : "text-[11.5px]")}>
          {big && <span className="rounded-md bg-black/55 px-2 py-1.5 text-white backdrop-blur-sm tnum">{plural(frame.people, "person", "people")}</span>}
          <span className={cx("rounded-md backdrop-blur-sm tnum", big ? "px-2 py-1.5" : "px-1.5 py-1", frame.phones ? "bg-[#e5484d] text-white" : "bg-black/55 text-white")}>
            {plural(frame.phones, "phone")}
          </span>
        </div>
      )}

      {top &&
        (big ? (
          <div
            key={top.id}
            className={cx("alert-banner absolute inset-x-3 bottom-3 flex items-center gap-3 rounded-lg px-4 py-3 text-white shadow-lg", fresh?.id === top.id && "alert-banner-in")}
            style={{ background: SEVERITY_COLOR[top.severity] }}
            role="alert"
          >
            <span className="pulse-dot h-2.5 w-2.5 shrink-0 rounded-full bg-white" />
            <span className="min-w-0 flex-1">
              <span className="block text-[16px] font-semibold leading-5">{top.title}</span>
              <span className="block truncate text-[13px] text-white/85">{top.detail}</span>
            </span>
            {active.length > 1 && <span className="shrink-0 text-[12.5px] font-medium text-white/85">+{active.length - 1} more</span>}
          </div>
        ) : (
          <div
            key={top.id}
            className={cx("absolute inset-x-2 bottom-2 flex items-center gap-2 truncate rounded-md px-2.5 py-1.5 text-[12.5px] font-semibold text-white", fresh?.id === top.id && "alert-banner-in")}
            style={{ background: SEVERITY_COLOR[top.severity] }}
          >
            <span className="pulse-dot h-2 w-2 shrink-0 rounded-full bg-white" />
            <span className="truncate">{top.title}</span>
          </div>
        ))}

      {!frame && !(seen && !connected) && (
        <div className="absolute inset-0 flex flex-col items-center justify-center px-6 text-center">
          <Smartphone size={big ? 28 : 20} className="text-white/50" />
          <div className={cx("mt-2 font-semibold text-white", big ? "text-[15px]" : "text-[13px]")}>{connected ? "Starting…" : "Waiting for the phone"}</div>
          {big && <p className="mt-1 text-[13px] text-white/60">Billing starts with the first frame.</p>}
        </div>
      )}
      {seen && !connected && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/55 px-6 text-center">
          <div className={cx("font-semibold text-white", big ? "text-[15px]" : "text-[13px]")}>Phone away</div>
          {big && (
            <p className="mt-1 max-w-[440px] text-[13px] text-white/70">
              The feed stays here. Scan the add-a-camera code again on that phone to pick it back up. No charge while it&apos;s away.
            </p>
          )}
        </div>
      )}
      {big && drawing && (
        <div className="pointer-events-none absolute inset-x-0 top-14 flex justify-center">
          <span className="rounded-md bg-black/70 px-3 py-1.5 text-[13px] font-medium text-white">Drag a box over the area people shouldn&apos;t enter</span>
        </div>
      )}
    </Stage>
  );

  if (!onSelect) return body;
  return (
    <button type="button" onClick={onSelect} aria-label={`Show ${session.name}`} className="block w-full rounded-xl text-left outline-offset-2 transition-opacity hover:opacity-90">
      {body}
    </button>
  );
}

/* ---------------- the add-a-camera code ---------------- */

export function useJoin(feedCount: number) {
  const [join, setJoin] = useState<LiveJoin | null>(null);
  const [svg, setSvg] = useState<string | null>(null);
  useEffect(() => {
    let stop = false;
    const load = () =>
      apiFetch<LiveJoin>("/v1/live/join")
        .then((j) => !stop && setJoin(j))
        .catch(() => undefined);
    void load();
    const t = setInterval(load, 10_000); // the https link can come up while the page is open
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [feedCount]);
  const url = join?.url;
  useEffect(() => {
    if (!url) return;
    let stop = false;
    apiFetchText("/v1/live/join/qr.svg")
      .then((t) => !stop && setSvg(t))
      .catch(() => undefined);
    return () => {
      stop = true;
    };
  }, [url]);
  return { join, svg };
}

function Qr({ svg, className }: { svg: string | null; className?: string }) {
  return (
    <div
      className={cx("overflow-hidden rounded-lg bg-white [&_svg]:h-full [&_svg]:w-full", className)}
      dangerouslySetInnerHTML={svg ? { __html: svg } : undefined}
      role="img"
      aria-label="QR code to add a phone as a camera"
    />
  );
}

function NotReady() {
  return (
    <p className="mt-2 rounded-md bg-warn-bg px-2.5 py-1.5 text-[12.5px] leading-[17px] text-warn">
      Phones need the https link for the camera. Run <span className="font-mono text-[12px]">server/scripts/tailscale_up.sh</span> on this Mac.
    </p>
  );
}

/** Shown in place of the wall when no camera is live yet: the code is the hero, so a room can scan it. */
export function JoinHero({ join, svg, max, onEnlarge }: { join: LiveJoin | null; svg: string | null; max: number; onEnlarge: () => void }) {
  return (
    <div className="flex flex-col items-center gap-8 rounded-xl bg-[#0b0d14] px-8 py-10 text-white sm:flex-row sm:justify-center">
      <Qr svg={svg} className="h-[240px] w-[240px] shrink-0 p-2" />
      <div className="max-w-[420px]">
        <div className="text-[22px] font-semibold leading-7 tracking-[-0.01em]">Scan to add a camera</div>
        <p className="mt-2 text-[14px] leading-[21px] text-white/70">
          Any phone works. Point it at what you want watched and it shows up here with live boxes and alerts. Up to {max} cameras, each billed by the watched
          minute.
        </p>
        <p className="mt-2 text-[13px] text-white/50">{METER.live_minutes.priceLabel} per camera</p>
        {join && !join.phone_ready && <NotReady />}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button variant="secondary" size="sm" icon={<Maximize2 size={13} />} onClick={onEnlarge}>
            Show to the room
          </Button>
          {join && <CopyId value={join.url} display="Copy link" mono={false} className="text-[13px] font-medium text-white/80" />}
        </div>
      </div>
    </div>
  );
}

/** The last tile on the wall: the code while there's room for another camera, a quiet note once it's full. */
export function AddCameraTile({ join, svg, count, max, onEnlarge }: { join: LiveJoin | null; svg: string | null; count: number; max: number; onEnlarge: () => void }) {
  const full = count >= max;
  return (
    <button
      type="button"
      onClick={onEnlarge}
      className="flex aspect-video w-full items-center gap-4 rounded-xl border border-dashed border-line-2 bg-white px-4 text-left transition-colors hover:bg-wash"
    >
      <Qr svg={svg} className={cx("aspect-square h-[72%] shrink-0 shadow-btn", full && "opacity-25")} />
      <span className="min-w-0">
        <span className="flex items-center gap-1.5 text-[14px] font-semibold text-ink">
          {!full && <QrCode size={15} className="text-ink-3" />}
          {full ? "All cameras in use" : "Add a camera"}
        </span>
        <span className="mt-1 block text-[12.5px] leading-[17px] text-ink-2">
          {full ? `${max} of ${max} live. Remove one to add another.` : `Scan with any phone. ${count} of ${max} in use.`}
        </span>
        {join && !join.phone_ready && <span className="mt-1 block text-[12px] text-warn">Needs the https link</span>}
        {!full && <span className="mt-1.5 block text-[12.5px] font-medium text-accent">Show to the room</span>}
      </span>
    </button>
  );
}

/** The code filling the screen, so a room can scan it off a projector. The count fills in as phones join. */
export function RoomQr({
  open,
  onClose,
  join,
  svg,
  feeds,
  max,
}: {
  open: boolean;
  onClose: () => void;
  join: LiveJoin | null;
  svg: string | null;
  feeds: LiveSession[];
  max: number;
}) {
  useEscape(open, onClose);
  if (!open) return null;
  const full = feeds.length >= max;
  return (
    <div className="fade-in fixed inset-0 z-[70] flex flex-col bg-[#0b0d14] text-white" role="dialog" aria-modal="true" aria-label="Add a camera">
      <div className="flex justify-end p-4">
        <Button variant="ghost" icon={<X size={15} />} onClick={onClose} className="!text-white/80 hover:!bg-white/10">
          Close
        </Button>
      </div>
      <div className="flex flex-1 flex-col items-center justify-center gap-10 px-8 pb-16 lg:flex-row lg:gap-16">
        <Qr svg={svg} className={cx("aspect-square w-[min(68vh,46vw,620px)] shrink-0 p-3", full && "opacity-25")} />
        <div className="max-w-[440px]">
          <div className="text-[clamp(28px,3.4vw,44px)] font-semibold leading-[1.1] tracking-[-0.02em]">
            {full ? "Every camera is taken" : "Scan to join as a camera"}
          </div>
          <p className="mt-4 text-[clamp(15px,1.3vw,19px)] leading-[1.45] text-white/70">
            {full
              ? "Remove a camera on the Live page to free a spot."
              : "Your phone becomes a live camera on this screen. Point it at the room. When it spots something a rule watches for, it lights up here and on your phone."}
          </p>
          <div className="mt-8 flex items-center gap-2" aria-label={`${feeds.length} of ${max} cameras live`}>
            {Array.from({ length: max }, (_, i) => (
              <span key={i} className={cx("h-2.5 w-9 rounded-full transition-colors", i < feeds.length ? "bg-[#30c48d]" : "bg-white/15")} />
            ))}
            <span className="ml-2 text-[15px] font-medium text-white/80 tnum">
              {feeds.length} of {max} live
            </span>
          </div>
          {feeds.length > 0 && <p className="mt-3 text-[14px] text-white/50">{feeds.map((f) => f.name).join(", ")}</p>}
          {join && !join.phone_ready && <NotReady />}
        </div>
      </div>
    </div>
  );
}
