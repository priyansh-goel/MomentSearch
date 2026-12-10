"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import type { LiveFrame, LiveRule, LiveSeverity } from "@/lib/types";
import { cx } from "@/components/ui/ui";

export const SEVERITY_COLOR: Record<LiveSeverity, string> = { high: "#e5484d", medium: "#f0a020", info: "#4c9aff" };

export function ruleColor(rule: LiveRule | undefined) {
  if (!rule) return "rgba(255,255,255,0.7)";
  if (rule.kind === "custom") return "#8b7dff";
  return SEVERITY_COLOR[rule.severity];
}

type Box = [number, number, number, number];

/**
 * The camera picture with what the detector saw drawn on top. Frames arrive from the API already
 * analyzed, so the boxes always line up with the picture. In draw mode a drag sets the restricted zone.
 */
export function Stage({
  frame,
  rules,
  drawing,
  onZone,
  alerting,
  compact,
  children,
}: {
  frame: LiveFrame | null;
  rules: LiveRule[];
  drawing?: boolean;
  onZone?: (box: Box) => void;
  /** a high-severity alert is open: the stage gets a pulsing red ring */
  alerting?: boolean;
  /** a small tile: smaller labels */
  compact?: boolean;
  children?: ReactNode;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const img = useRef<HTMLImageElement | null>(null);
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  // Where the picture sits inside the canvas, in canvas pixels. Tiles stay 16:9; an upright phone is letterboxed.
  const fit = useRef({ x: 0, y: 0, w: 1, h: 1, W: 1, H: 1 });
  const zoneRule = rules.find((r) => r.kind === "zone");
  const zone = zoneRule?.zone ?? null;
  const zoneHot = !!frame?.active.some((a) => a.rule === "zone");

  // Draw each frame once its JPEG decodes. Older frames that decode late are dropped.
  useEffect(() => {
    if (!frame) return;
    const el = new Image();
    const seq = frame.seq;
    el.onload = () => {
      if (img.current && Number(img.current.dataset.seq) > seq) return;
      el.dataset.seq = String(seq);
      img.current = el;
      draw();
    };
    el.src = `data:image/jpeg;base64,${frame.img}`;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frame]);

  useEffect(() => {
    draw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zone, drag, rules, zoneHot, compact]);

  function draw() {
    const c = canvas.current;
    if (!c) return;
    const rect = c.getBoundingClientRect();
    const dpr = (window.devicePixelRatio || 1) * (compact ? 0.8 : 1); // label and line scale
    const px = window.devicePixelRatio || 1;
    const W = Math.max(1, Math.round(rect.width * px));
    const H = Math.max(1, Math.round(rect.height * px));
    if (c.width !== W || c.height !== H) {
      c.width = W;
      c.height = H;
    }
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, W, H);
    let fx = 0, fy = 0, fw = W, fh = H;
    const im = img.current;
    if (im && im.naturalWidth && im.naturalHeight) {
      const ia = im.naturalWidth / im.naturalHeight;
      if (ia < W / H) {
        fh = H;
        fw = H * ia;
        fx = (W - fw) / 2;
      } else {
        fw = W;
        fh = W / ia;
        fy = (H - fh) / 2;
      }
      ctx.drawImage(im, fx, fy, fw, fh);
    }
    fit.current = { x: fx, y: fy, w: fw, h: fh, W, H };
    const X = (v: number) => fx + v * fw;
    const Y = (v: number) => fy + v * fh;

    // Restricted zone
    const z = drag ? norm(drag) : zone;
    if (z) {
      const [x1, y1, x2, y2] = [X(z[0]), Y(z[1]), X(z[2]), Y(z[3])];
      ctx.save();
      ctx.fillStyle = zoneHot ? "rgba(229,72,77,0.28)" : "rgba(229,72,77,0.12)";
      ctx.fillRect(x1, y1, x2 - x1, y2 - y1);
      ctx.setLineDash([8 * dpr, 6 * dpr]);
      ctx.lineWidth = 2 * dpr;
      ctx.strokeStyle = "#e5484d";
      ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
      ctx.setLineDash([]);
      label(ctx, "Restricted area", x1 + 6 * dpr, y1 + 6 * dpr, "#e5484d", dpr, true);
      ctx.restore();
    }

    // Detections
    const byId = Object.fromEntries(rules.map((r) => [r.id, r]));
    for (const d of frame?.dets ?? []) {
      const r = d.rule ? byId[d.rule] : undefined;
      const tagged = !!r;
      if (!tagged && d.conf < 0.35) continue;
      const color = ruleColor(r);
      const [x1, y1, x2, y2] = [X(d.box[0]), Y(d.box[1]), X(d.box[2]), Y(d.box[3])];
      ctx.save();
      ctx.lineWidth = (tagged ? 3 : 1.5) * dpr;
      ctx.strokeStyle = color;
      if (tagged) {
        ctx.shadowColor = color;
        ctx.shadowBlur = 12 * dpr;
      }
      roundRect(ctx, x1, y1, x2 - x1, y2 - y1, 6 * dpr);
      ctx.stroke();
      ctx.restore();
      const text = `${d.label === "cell phone" ? "phone" : d.label} ${Math.round(d.conf * 100)}%`;
      // Above the box, unless that would sit under the status chips along the top edge: then just inside it.
      const ly = y1 - 22 * dpr < (compact ? 34 : 46) * dpr ? y1 + 4 * dpr : y1 - 22 * dpr;
      label(ctx, text, x1 + (ly > y1 ? 4 * dpr : 0), ly, tagged ? color : "rgba(20,22,30,0.75)", dpr, tagged);
    }
  }

  // Redraw on resize so the canvas stays sharp.
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const ro = new ResizeObserver(() => draw());
    ro.observe(c);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Pointer position as a fraction of the picture (not the canvas), so a zone lines up with what the detector sees.
  const point = (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    const f = fit.current;
    const cx = ((e.clientX - r.left) / r.width) * f.W;
    const cy = ((e.clientY - r.top) / r.height) * f.H;
    return { x: clamp((cx - f.x) / f.w), y: clamp((cy - f.y) / f.h) };
  };

  return (
    <div
      className={cx("relative overflow-hidden rounded-xl bg-[#0b0d14]", alerting && "alert-ring")}
      style={{ aspectRatio: "16 / 9" }}
    >
      <canvas
        ref={canvas}
        className={cx("absolute inset-0 h-full w-full", drawing && "cursor-crosshair")}
        onPointerDown={(e) => {
          if (!drawing) return;
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          const p = point(e);
          setDrag({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
        }}
        onPointerMove={(e) => {
          if (!drawing || !drag) return;
          const p = point(e);
          setDrag((d) => (d ? { ...d, x1: p.x, y1: p.y } : d));
        }}
        onPointerUp={() => {
          if (!drawing || !drag) return;
          const z = norm(drag);
          setDrag(null);
          if (z[2] - z[0] > 0.03 && z[3] - z[1] > 0.03) onZone?.(z);
        }}
      />
      {children}
    </div>
  );
}

function clamp(v: number) {
  return Math.max(0, Math.min(1, v));
}

function norm(d: { x0: number; y0: number; x1: number; y1: number }): Box {
  return [Math.min(d.x0, d.x1), Math.min(d.y0, d.y1), Math.max(d.x0, d.x1), Math.max(d.y0, d.y1)];
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
}

function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, bg: string, dpr: number, strong: boolean) {
  ctx.save();
  ctx.font = `${strong ? 600 : 500} ${12 * dpr}px "Instrument Sans", system-ui, sans-serif`;
  const w = ctx.measureText(text).width + 12 * dpr;
  const h = 20 * dpr;
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 5 * dpr);
  ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x + 6 * dpr, y + h / 2 + 0.5 * dpr);
  ctx.restore();
}
