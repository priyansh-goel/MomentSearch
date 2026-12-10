"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch, ensureSession, type InsufficientCreditError, wsUrl } from "@/lib/api";
import type { LiveFrame, LiveIncident, LiveMeter, LiveRule, LiveSession } from "@/lib/types";

/* ---------------- viewer: frames, boxes, alerts, and the meter over one WebSocket ---------------- */

export type LiveView = {
  session: LiveSession | null;
  frame: LiveFrame | null;
  meter: LiveMeter | null;
  incidents: LiveIncident[];
  cameraConnected: boolean;
  cutoff: InsufficientCreditError | null;
  /** the alert that just opened, for the banner flash and the chime */
  lastAlert: { incident: LiveIncident; at: number } | null;
  setRules: (rules: LiveRule[]) => void;
};

export function useLiveView(sessionId: string | null, onAlert?: (inc: LiveIncident) => void): LiveView {
  const [session, setSession] = useState<LiveSession | null>(null);
  const [frame, setFrame] = useState<LiveFrame | null>(null);
  const [meter, setMeter] = useState<LiveMeter | null>(null);
  const [incidents, setIncidents] = useState<LiveIncident[]>([]);
  const [cameraConnected, setCameraConnected] = useState(false);
  const [cutoff, setCutoff] = useState<InsufficientCreditError | null>(null);
  const [lastAlert, setLastAlert] = useState<LiveView["lastAlert"]>(null);
  const onAlertRef = useRef(onAlert);
  onAlertRef.current = onAlert;

  const reload = useCallback(async () => {
    if (!sessionId) return;
    const s = await apiFetch<LiveSession>(`/v1/live/sessions/${sessionId}`);
    setSession(s);
    setIncidents(s.incidents ?? []);
    setCameraConnected(!!s.camera_connected);
  }, [sessionId]);

  useEffect(() => {
    setSession(null);
    setFrame(null);
    setMeter(null);
    setIncidents([]);
    setCutoff(null);
    setLastAlert(null);
    if (!sessionId) return;
    let ws: WebSocket | null = null;
    let closed = false;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let ended = false;

    void reload().catch(() => undefined);

    const open = async () => {
      const { token } = await ensureSession();
      if (closed) return;
      ws = new WebSocket(wsUrl(`/v1/live/sessions/${sessionId}/view?key=${encodeURIComponent(token)}`));
      ws.onmessage = (ev) => {
        let m: Record<string, unknown>;
        try {
          m = JSON.parse(ev.data);
        } catch {
          return;
        }
        switch (m.type) {
          case "hello":
            setSession((cur) => ({ ...(cur ?? {}), ...(m.session as LiveSession) }));
            setMeter(m.meter as LiveMeter);
            setCameraConnected(!!(m.session as LiveSession).camera_connected);
            break;
          case "frame":
            setFrame(m as unknown as LiveFrame);
            setCameraConnected(true);
            break;
          case "meter":
            setMeter(m as unknown as LiveMeter);
            setCameraConnected(!!m.camera_connected);
            break;
          case "alert": {
            const inc = m.incident as LiveIncident;
            setIncidents((cur) => [inc, ...cur.filter((x) => x.id !== inc.id)]);
            setLastAlert({ incident: inc, at: Date.now() });
            onAlertRef.current?.(inc);
            break;
          }
          case "alert_end": {
            const inc = m.incident as LiveIncident;
            setIncidents((cur) => cur.map((x) => (x.id === inc.id ? { ...x, ...inc } : x)));
            break;
          }
          case "clip": {
            const ids = new Set(m.incidents as string[]);
            setIncidents((cur) => cur.map((x) => (ids.has(x.id) ? { ...x, video_id: m.video_id as string, clip_url: m.clip_url as string, clip_status: "queued" } : x)));
            break;
          }
          case "camera":
            setCameraConnected(!!m.connected);
            break;
          case "rules":
            setSession((cur) => (cur ? { ...cur, rules: m.rules as LiveRule[], name: (m.name as string) ?? cur.name } : cur));
            break;
          case "cutoff":
            setCutoff({ type: "insufficient_credit", ...(m.error as object) } as InsufficientCreditError);
            break;
          case "stopped":
            ended = true;
            setSession((cur) => ({ ...(cur ?? {}), ...(m.session as LiveSession) }));
            setCameraConnected(false);
            void reload().catch(() => undefined);
            break;
        }
      };
      ws.onclose = () => {
        if (!closed && !ended) retry = setTimeout(() => void open().catch(() => undefined), 1500);
      };
    };
    void open().catch(() => undefined);
    const ping = setInterval(() => ws?.readyState === 1 && ws.send("ping"), 15_000);
    return () => {
      closed = true;
      clearInterval(ping);
      if (retry) clearTimeout(retry);
      ws?.close();
    };
  }, [sessionId, reload]);

  const setRules = useCallback((rules: LiveRule[]) => setSession((cur) => (cur ? { ...cur, rules } : cur)), []);

  return { session, frame, meter, incidents, cameraConnected, cutoff, lastAlert, setRules };
}

/* ---------------- the alert chime ---------------- */

let audio: AudioContext | null = null;
let out: AudioNode | null = null; // a limiter, so a pile of chimes gets loud without distorting
let nextAt = 0; // audio-clock time the next chime may start

/** Call from a click so the browser lets the page play sound later. */
export function unlockAudio() {
  try {
    audio = audio ?? new AudioContext();
    void audio.resume();
  } catch {
    /* no audio: alerts stay visual */
  }
}

/**
 * Every catch is heard. Chimes that land together play one after another, 0.18 s apart, so five
 * cameras alerting at once sound like five catches, not one smear. More than 2 s of backlog is dropped.
 */
export function chime(severity: "high" | "medium" | "info") {
  if (!audio || audio.state !== "running") return;
  if (!out) {
    const limiter = audio.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.ratio.value = 12;
    limiter.connect(audio.destination);
    out = limiter;
  }
  const now = audio.currentTime;
  const t0 = Math.max(now, nextAt);
  if (t0 - now > 2) return;
  nextAt = t0 + 0.18;
  const notes = severity === "high" ? [988, 740, 988] : severity === "medium" ? [784, 659] : [659];
  notes.forEach((f, i) => {
    const o = audio!.createOscillator();
    const g = audio!.createGain();
    o.type = "triangle";
    o.frequency.value = f;
    const t = t0 + i * 0.12;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.35, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.13);
    o.connect(g).connect(out!);
    o.start(t);
    o.stop(t + 0.14);
  });
}
