"""Live camera monitoring: a camera streams frames, YOLO finds what matters, alerts fire, and every
watched minute is billed through Stripe on the `live_minutes` meter.

How a session runs (all inside the API process, on its event loop):

- An account has up to MAX_FEEDS cameras ("feeds") at once. Each is a phone that scanned the account's
  add-a-camera code (/cam/join) or a stream from scripts/live_feed.py. A feed stays until someone removes it:
  a phone that goes away leaves its feed waiting (unbilled), and scanning again picks the same feed back up.
- A publisher sends JPEG frames over a WebSocket.
  The newest frame wins; nothing queues up, so a slow detector never builds lag.
- The processor runs the detector on the newest frame (~8 a second), checks the alert rules, opens and
  closes incidents (each with a snapshot), and pushes the frame plus boxes to every viewer.
- Every alert is recorded: a few seconds before it until it clears becomes a clip in the Library
  (live_clips.py), indexed so Ask can search it and billed like any other video.
- The meter ticks once a second. Time counts only while frames are arriving. Each full minute becomes
  one usage row (and so one Stripe meter event); the last part-minute is rounded up to 0.1 at stop.
  Before each new minute the credit is checked: with no card and no credit left, the feed is cut off
  and viewers get the same 402 body (with a Checkout link) as every other billable call.
"""

from __future__ import annotations

import asyncio
import base64
import copy
import json
import logging
import math
import secrets
import threading
import time
from collections import deque
from dataclasses import dataclass, field
from typing import Any

from . import db, live_clips
from .config import settings
from .ids import new_id
from .meters import usd

log = logging.getLogger(__name__)

METER_KEY = "live_minutes"
IDLE_S = 3.0             # no frame for this long: the camera is gone and billing pauses
MAX_FEEDS = 5            # cameras one account can have live at once (the presenter plus a few audience phones)
CLOSE_AFTER_S = 2.0      # a rule must be clear this long before its incident closes
OBJECT_CONF = 0.35       # minimum confidence for the object rules (phones use settings.live_phone_conf)

# The alert rules. Each session gets its own copy, so toggles and zones are per camera.
DEFAULT_RULES: list[dict[str, Any]] = [
    {"id": "phone", "title": "Phone use", "severity": "high", "kind": "object", "classes": ["cell phone"],
     "enabled": True, "about": "Any phone in view, and whether someone is holding it."},
    {"id": "zone", "title": "Person in restricted area", "severity": "high", "kind": "zone", "classes": ["person"],
     "enabled": True, "zone": None, "about": "Draw a box on the picture. Anyone stepping into it raises an alert."},
    {"id": "crowd", "title": "Too many people", "severity": "medium", "kind": "count", "classes": ["person"],
     "enabled": False, "max": 3, "about": "More people in view than the limit."},
    {"id": "unattended", "title": "Left unattended", "severity": "medium", "kind": "absence", "classes": ["person"],
     "enabled": False, "after_s": 10, "about": "Nobody in view for a while, like an empty desk or counter."},
    {"id": "drink", "title": "Drink in view", "severity": "medium", "kind": "object",
     "classes": ["bottle", "cup", "wine glass"], "min_conf": 0.45, "enabled": True, "about": "Bottles, cups, and glasses."},
    {"id": "bag", "title": "Bag in view", "severity": "info", "kind": "object",
     "classes": ["backpack", "handbag", "suitcase"], "min_conf": 0.45, "enabled": True, "about": "Backpacks, handbags, and suitcases."},
    {"id": "blade", "title": "Blade in view", "severity": "high", "kind": "object", "classes": ["knife", "scissors"],
     "min_conf": 0.6, "enabled": True, "about": "Knives and scissors."},
    {"id": "custom", "title": "Watch list", "severity": "medium", "kind": "custom", "prompts": [],
     "enabled": True, "about": "Type anything to watch for, like 'hard hat' or 'safety vest'."},
]
RULE_IDS = tuple(r["id"] for r in DEFAULT_RULES)


def default_rules() -> list[dict[str, Any]]:
    return copy.deepcopy(DEFAULT_RULES)


def merge_rules(base: list[dict[str, Any]], patch: dict[str, dict[str, Any]] | None) -> list[dict[str, Any]]:
    """Apply {rule_id: {enabled?, zone?, max?, after_s?, prompts?}} with light validation."""
    out = copy.deepcopy(base)
    for r in out:
        p = (patch or {}).get(r["id"]) or {}
        if "enabled" in p:
            r["enabled"] = bool(p["enabled"])
        if r["kind"] == "zone" and "zone" in p:
            z = p["zone"]
            if z is None:
                r["zone"] = None
            elif isinstance(z, (list, tuple)) and len(z) == 4:
                x1, y1, x2, y2 = (min(1.0, max(0.0, float(v))) for v in z)
                if abs(x2 - x1) > 0.02 and abs(y2 - y1) > 0.02:
                    r["zone"] = [min(x1, x2), min(y1, y2), max(x1, x2), max(y1, y2)]
        if r["kind"] == "count" and "max" in p:
            r["max"] = max(0, min(50, int(p["max"])))
        if r["kind"] == "absence" and "after_s" in p:
            r["after_s"] = max(3, min(600, int(p["after_s"])))
        if r["kind"] == "custom" and "prompts" in p:
            words = [str(w).strip().lower()[:40] for w in (p["prompts"] or []) if str(w).strip()]
            r["prompts"] = list(dict.fromkeys(words))[:6]
    return out


# ---------------------------------------------------------------- geometry


def _center(b: list[float]) -> tuple[float, float]:
    return (b[0] + b[2]) / 2, (b[1] + b[3]) / 2


def _inside(pt: tuple[float, float], b: list[float], pad: float = 0.0) -> bool:
    w, h = b[2] - b[0], b[3] - b[1]
    return b[0] - pad * w <= pt[0] <= b[2] + pad * w and b[1] - pad * h <= pt[1] <= b[3] + pad * h


def _overlap_share(a: list[float], zone: list[float]) -> float:
    """Share of box `a` that lies inside `zone`."""
    ix = max(0.0, min(a[2], zone[2]) - max(a[0], zone[0]))
    iy = max(0.0, min(a[3], zone[3]) - max(a[1], zone[1]))
    area = max(1e-6, (a[2] - a[0]) * (a[3] - a[1]))
    return ix * iy / area


# ---------------------------------------------------------------- rule evaluation


@dataclass
class RuleState:
    hits: deque = field(default_factory=lambda: deque(maxlen=4))
    last_true: float = 0.0
    incident: dict[str, Any] | None = None
    last_snap: float = 0.0
    absent_since: float | None = None


def evaluate(rules: list[dict[str, Any]], dets: list[dict[str, Any]], now: float,
             states: dict[str, RuleState]) -> dict[str, dict[str, Any]]:
    """Which rules are true on this frame: {rule_id: {conf, dets: [...], detail}}. Tags matching dets with `rule`."""
    people = [d for d in dets if d["label"] == "person" and d["conf"] >= OBJECT_CONF]
    out: dict[str, dict[str, Any]] = {}
    for r in rules:
        if not r["enabled"]:
            continue
        kind = r["kind"]
        if kind == "object":
            # Each object rule has its own floor: a false "blade" alert costs more trust than a missed bag.
            floor = settings.live_phone_conf if r["id"] == "phone" else float(r.get("min_conf", OBJECT_CONF))
            hit = [d for d in dets if d["label"] in r["classes"] and not d.get("custom") and d["conf"] >= floor]
            if hit:
                detail = ""
                if r["id"] == "phone":
                    in_hand = sum(1 for d in hit if any(_inside(_center(d["box"]), p["box"], 0.1) for p in people))
                    n = len(hit)
                    detail = (f"{n} phones in view" if n > 1 else "1 phone in view") + (", in someone's hand" if in_hand else "")
                else:
                    names = sorted({d["label"] for d in hit})
                    detail = ", ".join(names)
                out[r["id"]] = {"conf": max(d["conf"] for d in hit), "dets": hit, "detail": detail}
        elif kind == "zone" and r.get("zone"):
            hit = [p for p in people if _overlap_share(p["box"], r["zone"]) >= 0.3]
            if hit:
                out[r["id"]] = {"conf": max(d["conf"] for d in hit), "dets": hit,
                                "detail": f"{len(hit)} {'person' if len(hit) == 1 else 'people'} inside"}
        elif kind == "count":
            if len(people) > int(r.get("max", 3)):
                out[r["id"]] = {"conf": min(d["conf"] for d in people), "dets": people,
                                "detail": f"{len(people)} people, limit {r.get('max', 3)}"}
        elif kind == "absence":
            st = states.setdefault(r["id"], RuleState())
            if people:
                st.absent_since = None
            else:
                st.absent_since = st.absent_since or now
                gone = now - st.absent_since
                if gone >= float(r.get("after_s", 10)):
                    out[r["id"]] = {"conf": 1.0, "dets": [], "detail": f"Nobody in view for {int(gone)} s"}
        elif kind == "custom" and r.get("prompts"):
            hit = [d for d in dets if d.get("custom") and d["label"] in r["prompts"]]
            if hit:
                out[r["id"]] = {"conf": max(d["conf"] for d in hit), "dets": hit,
                                "detail": ", ".join(sorted({d["label"] for d in hit}))}
    for rid, m in out.items():
        for d in m["dets"]:
            d.setdefault("rule", rid)
    return out


# ---------------------------------------------------------------- the session


def _snapshot(jpeg: bytes, dets: list[dict[str, Any]], title: str, path) -> None:
    """Save the frame with the matching boxes drawn, for the incident list."""
    import cv2

    from .engine import detect

    img = detect.decode(jpeg)
    if img is None:
        return
    h, w = img.shape[:2]
    for d in dets:
        x1, y1, x2, y2 = (int(d["box"][0] * w), int(d["box"][1] * h), int(d["box"][2] * w), int(d["box"][3] * h))
        cv2.rectangle(img, (x1, y1), (x2, y2), (60, 60, 235), 3)
        label = f"{d['label']} {d['conf']:.0%}"
        cv2.putText(img, label, (x1 + 4, max(18, y1 - 6)), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (60, 60, 235), 2, cv2.LINE_AA)
    cv2.rectangle(img, (0, 0), (w, 30), (20, 20, 20), -1)
    cv2.putText(img, title, (10, 21), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (255, 255, 255), 1, cv2.LINE_AA)
    path.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(path), img, [cv2.IMWRITE_JPEG_QUALITY, 85])


class Session:
    def __init__(self, row: dict[str, Any], publish_token: str):
        self.id: str = row["id"]
        self.account_id: str = row["account_id"]
        self.name: str = row["name"]
        self.source: str = row["source"]
        self.started_at: float = row["started_at"]
        self.rules: list[dict[str, Any]] = merge_rules(default_rules(), json.loads(row.get("rules_json") or "{}"))
        self.publish_token = publish_token
        self.viewers: set = set()
        self.publishers: set = set()
        self.latest: bytes | None = None
        self.latest_at = 0.0
        self.recent: deque[tuple[float, bytes]] = deque()  # the last few seconds, for a clip's pre-roll
        self.rec: dict[str, Any] | None = None             # the alert clip being recorded, if any
        self.frame_event = asyncio.Event()
        self.seq = 0
        self.frames = 0
        self.active_s = float(row.get("active_s") or 0)
        self.billed_s = float(row.get("billed_s") or 0)
        self.minute_rows = int(self.billed_s // 60)
        self.status = "live"
        self.stop_reason: str | None = None
        self.cutoff: dict[str, Any] | None = None
        self.states: dict[str, RuleState] = {}
        self.last_dets: list[dict[str, Any]] = []
        self.last_custom: list[dict[str, Any]] = []
        self.det_ms = 0.0
        self.fps = 0.0
        self.tasks: list[asyncio.Task] = []
        self.bill_lock = threading.Lock()  # the 1 s tick and a stop must never both bill the same seconds

    # ---------------- public shape

    def public(self) -> dict[str, Any]:
        price = _price_micro()
        return {
            "id": self.id, "object": "live_session", "name": self.name, "source": self.source, "status": self.status,
            "stop_reason": self.stop_reason, "started_at": self.started_at, "active_s": round(self.active_s, 1),
            "billed_minutes": round(self.billed_s / 60, 2), "price_per_minute_micro": price,
            "cost_micro": round(self.billed_s / 60 * price, 3), "rules": self.rules,
            "camera_connected": self.camera_connected(),
        }

    def camera_connected(self) -> bool:
        return time.time() - self.latest_at < IDLE_S

    # ---------------- frames in

    def push_frame(self, jpeg: bytes) -> None:
        if self.status != "live" or not jpeg or len(jpeg) > 4_000_000:
            return
        now = time.time()
        self.latest = jpeg
        self.latest_at = now
        self.recent.append((now, jpeg))
        while self.recent and now - self.recent[0][0] > live_clips.KEEP_S:
            self.recent.popleft()
        rec = self.rec
        if rec is not None and not rec["full"]:
            rec["frames"].append((now, jpeg))
            if now - rec["frames"][0][0] >= live_clips.MAX_S:
                rec["full"] = True
        self.frame_event.set()

    # ---------------- broadcast

    async def _send(self, sockets: set, msg: dict[str, Any]) -> None:
        dead = []
        text = json.dumps(msg, separators=(",", ":"))
        for ws in list(sockets):
            try:
                await asyncio.wait_for(ws.send_text(text), timeout=2.0)
            except Exception:  # noqa: BLE001 - a gone or stuck socket just drops out
                dead.append(ws)
        for ws in dead:
            sockets.discard(ws)

    async def broadcast(self, msg: dict[str, Any], *, to_publishers: bool = False) -> None:
        await self._send(self.viewers, msg)
        if to_publishers:
            await self._send(self.publishers, msg)

    # ---------------- processing

    async def process_loop(self) -> None:
        from .engine import detect

        await asyncio.to_thread(detect.load)
        min_gap = 1.0 / max(1.0, settings.live_fps)
        last = 0.0
        times: deque = deque(maxlen=20)
        while self.status == "live":
            try:
                await asyncio.wait_for(self.frame_event.wait(), timeout=1.0)
            except asyncio.TimeoutError:
                continue
            self.frame_event.clear()
            wait = min_gap - (time.time() - last)
            if wait > 0:
                await asyncio.sleep(wait)
            jpeg = self.latest
            if jpeg is None:
                continue
            last = time.time()
            try:
                await self._process(jpeg, detect)
            except Exception:  # noqa: BLE001 - one bad frame never stops the feed
                log.exception("live frame failed on %s", self.id)
            times.append(time.time())
            if len(times) > 1:
                self.fps = (len(times) - 1) / max(1e-6, times[-1] - times[0])

    async def _process(self, jpeg: bytes, detect) -> None:
        img = await asyncio.to_thread(detect.decode, jpeg)
        if img is None:
            return
        self.seq += 1
        self.frames += 1
        custom = next((r for r in self.rules if r["kind"] == "custom" and r["enabled"] and r.get("prompts")), None)
        # The open-vocabulary model is ~6x slower, so watch words run on every other frame.
        prompts = tuple(custom["prompts"]) if custom and self.seq % 2 == 0 else ()
        res = await asyncio.to_thread(detect.detect, img, conf=0.25, prompts=prompts)
        self.det_ms = res["ms"]
        dets = [d for d in res["dets"] if not d.get("custom")]
        if prompts:
            self.last_custom = [d for d in res["dets"] if d.get("custom")]
        elif not custom:
            self.last_custom = []
        dets += [dict(d) for d in self.last_custom]
        now = time.time()
        matched = evaluate(self.rules, dets, now, self.states)
        await self._update_incidents(matched, now, jpeg)
        people = sum(1 for d in dets if d["label"] == "person" and d["conf"] >= OBJECT_CONF)
        phones = sum(1 for d in dets if d["label"] == "cell phone" and d["conf"] >= settings.live_phone_conf)
        self.last_dets = dets
        await self.broadcast({
            "type": "frame", "seq": self.seq, "img": base64.b64encode(jpeg).decode(), "w": res["w"], "h": res["h"],
            "dets": dets, "people": people, "phones": phones, "det_ms": self.det_ms, "fps": round(self.fps, 1),
            "active": [{"rule": rid, "id": s.incident["id"], "title": s.incident["title"], "detail": s.incident["detail"],
                        "severity": s.incident["severity"]}
                       for rid, s in self.states.items() if s.incident],
        })

    async def _update_incidents(self, matched: dict[str, dict[str, Any]], now: float, jpeg: bytes) -> None:
        by_id = {r["id"]: r for r in self.rules}
        for r in self.rules:
            st = self.states.setdefault(r["id"], RuleState())
            m = matched.get(r["id"]) if r["enabled"] else None
            if r["kind"] != "absence":
                st.hits.append(bool(m))
            if m:
                st.last_true = now
            opening = m and st.incident is None and (r["kind"] == "absence" or sum(st.hits) >= 2)
            if opening:
                inc = {"id": new_id("inc"), "session_id": self.id, "rule": r["id"], "title": r["title"],
                       "detail": m["detail"], "severity": r["severity"], "started_at": now, "ended_at": None,
                       "peak_conf": round(m["conf"], 3), "snapshot": None}
                st.incident = inc
                st.last_snap = now
                inc["snapshot"] = f"{inc['id']}.jpg"
                await asyncio.to_thread(self._open_incident, inc, jpeg, m["dets"])
                self._rec_open(inc, now)
                await self.broadcast({"type": "alert", "incident": self._incident_public(inc)}, to_publishers=True)
                log.info("live %s: %s (%s)", self.id, inc["title"], inc["detail"])
            elif m and st.incident is not None:
                inc = st.incident
                inc["detail"] = m["detail"]
                if m["conf"] > inc["peak_conf"] + 0.05 and now - st.last_snap > 1.0:
                    inc["peak_conf"] = round(m["conf"], 3)
                    st.last_snap = now
                    await asyncio.to_thread(self._snap_and_save, inc, jpeg, m["dets"])
            elif st.incident is not None and (not r["enabled"] or now - st.last_true >= CLOSE_AFTER_S):
                inc = st.incident
                st.incident = None
                inc["ended_at"] = now
                await asyncio.to_thread(self._close_incident, inc)
                self._rec_closed(now)
                await self.broadcast({"type": "alert_end", "incident": self._incident_public(inc)})
        # rules switched off mid-incident are closed above; drop states for unknown rules
        for rid in [k for k in self.states if k not in by_id]:
            self.states.pop(rid, None)

    def _incident_public(self, inc: dict[str, Any]) -> dict[str, Any]:
        return incident_public(inc)

    def _open_incident(self, inc: dict[str, Any], jpeg: bytes, dets: list[dict[str, Any]]) -> None:
        try:
            _snapshot(jpeg, dets, inc["title"], settings.live_dir / self.id / inc["snapshot"])
        except Exception:  # noqa: BLE001
            log.exception("snapshot failed")
            inc["snapshot"] = None
        with db.tx() as c:
            c.execute(
                "INSERT INTO live_incidents(id, session_id, account_id, rule, title, detail, severity, started_at, peak_conf, snapshot)"
                " VALUES(?,?,?,?,?,?,?,?,?,?)",
                (inc["id"], self.id, self.account_id, inc["rule"], inc["title"], inc["detail"], inc["severity"],
                 inc["started_at"], inc["peak_conf"], inc["snapshot"]),
            )
            if self.status != "live":  # the camera was removed while this alert was being saved
                c.execute("UPDATE live_incidents SET ended_at=? WHERE id=?", (time.time(), inc["id"]))

    def _snap_and_save(self, inc: dict[str, Any], jpeg: bytes, dets: list[dict[str, Any]]) -> None:
        try:
            _snapshot(jpeg, dets, inc["title"], settings.live_dir / self.id / f"{inc['id']}.jpg")
        except Exception:  # noqa: BLE001
            log.debug("snapshot refresh failed", exc_info=True)
        with db.tx() as c:
            c.execute("UPDATE live_incidents SET peak_conf=?, detail=? WHERE id=?", (inc["peak_conf"], inc["detail"], inc["id"]))

    def _close_incident(self, inc: dict[str, Any]) -> None:
        with db.tx() as c:
            c.execute("UPDATE live_incidents SET ended_at=?, detail=?, peak_conf=? WHERE id=?",
                      (inc["ended_at"], inc["detail"], inc["peak_conf"], inc["id"]))

    # ---------------- the meter

    async def meter_loop(self) -> None:
        last = time.time()
        while self.status == "live":
            await asyncio.sleep(1.0)
            now = time.time()
            if self.camera_connected():
                self.active_s += now - last
            last = now
            try:
                await asyncio.to_thread(self._bill_full_minutes)
            except Exception:  # noqa: BLE001
                log.exception("live billing tick failed on %s", self.id)
            if not self.camera_connected():
                await self._close_open_incidents(now)  # no frames means no evidence: don't leave alerts "ongoing"
            self._rec_tick(now)
            if self.cutoff:
                await self.broadcast({"type": "cutoff", "error": self.cutoff["error"]}, to_publishers=True)
                await self.stop("cut_off")
                return
            await self.broadcast({"type": "meter", **await asyncio.to_thread(self.meter_snapshot)})

    async def _close_open_incidents(self, now: float) -> None:
        for st in self.states.values():
            if st.incident is None:
                continue
            inc = st.incident
            st.incident = None
            st.hits.clear()
            inc["ended_at"] = max(st.last_true, inc["started_at"])
            await asyncio.to_thread(self._close_incident, inc)
            await self.broadcast({"type": "alert_end", "incident": self._incident_public(inc)})
        self._rec_closed(now)

    # ---------------- alert clips

    def _rec_open(self, inc: dict[str, Any], now: float) -> None:
        """Start a clip with the last few seconds, or add this alert to the clip already recording."""
        if self.rec is not None and not self.rec["full"]:
            self.rec["incidents"].append(inc)
            self.rec["until"] = None
            return
        if self.rec is not None:
            self._rec_finish()
        pre = [f for f in self.recent if f[0] >= now - live_clips.PRE_S]
        self.rec = {"incidents": [inc], "frames": pre, "until": None, "full": False}

    def _rec_closed(self, now: float) -> None:
        if self.rec is not None and all(i.get("ended_at") for i in self.rec["incidents"]):
            self.rec["until"] = now + live_clips.POST_S

    def _rec_tick(self, now: float) -> None:
        rec = self.rec
        if rec is not None and (rec["full"] or (rec["until"] is not None and now >= rec["until"])):
            self._rec_finish()

    def _rec_finish(self) -> None:
        rec, self.rec = self.rec, None
        if rec and len(rec["frames"]) >= 4:
            asyncio.get_running_loop().create_task(self._save_clip(rec), name=f"live-clip-{self.id}")

    async def _save_clip(self, rec: dict[str, Any]) -> None:
        try:
            vid = await asyncio.to_thread(live_clips.save, self.account_id, self.id, self.name, rec["incidents"], rec["frames"])
        except Exception:  # noqa: BLE001
            log.exception("live %s: couldn't save the alert clip", self.id)
            return
        if not vid:
            return
        for inc in rec["incidents"]:
            inc["video_id"] = vid
        await self.broadcast({"type": "clip", "video_id": vid, "clip_url": f"/media/{vid}.mp4",
                              "incidents": [i["id"] for i in rec["incidents"]]})

    def meter_snapshot(self) -> dict[str, Any]:
        from .billing import ledger

        price = _price_micro()
        bal = ledger.balance(self.account_id)
        rows = db.one("SELECT COUNT(*) n, COALESCE(SUM(status='sent'),0) sent FROM usage_events WHERE source_type='live' AND source_id=?",
                      (self.id,))
        return {
            "active_s": round(self.active_s, 1), "billed_minutes": round(self.billed_s / 60, 2),
            "accrued_micro": round(self.active_s / 60 * price, 3), "billed_micro": round(self.billed_s / 60 * price, 3),
            "price_per_minute_micro": price, "credit_left_micro": round(bal["balance_micro"], 3), "has_card": bal["has_card"],
            "rows": int(rows["n"] or 0), "rows_sent": int(rows["sent"] or 0),
            "camera_connected": self.camera_connected(), "fps": round(self.fps, 1), "det_ms": self.det_ms,
        }

    def _bill_full_minutes(self) -> None:
        """Turn each finished minute into a usage row, then make sure the next minute is covered."""
        with self.bill_lock:
            if self.status == "live":
                self._bill_full_minutes_locked()

    def _bill_full_minutes_locked(self) -> None:
        from .billing import ledger

        while self.active_s - self.billed_s >= 60.0:
            k = self.minute_rows + 1
            with db.tx() as c:
                ledger.record_usage(c, self.account_id, METER_KEY, 1.0, source_type="live", source_id=self.id,
                                    note=f"{self.name or 'Camera'}: minute {k}", usage_id=f"use_live_{self.id}_{k}")
                c.execute("UPDATE live_sessions SET billed_s=?, active_s=?, frames=? WHERE id=?",
                          (k * 60.0, self.active_s, self.frames, self.id))
            self.minute_rows = k
            self.billed_s = k * 60.0
            try:
                ledger.require_affordable(self.account_id, _price_micro(), what="The next minute of live monitoring")
            except ledger.InsufficientCredit as e:
                from .api.routes import insufficient_body

                self.cutoff = insufficient_body(e, self.account_id, "/live")
                return
        with db.tx() as c:
            c.execute("UPDATE live_sessions SET active_s=?, frames=? WHERE id=?", (self.active_s, self.frames, self.id))

    def _bill_rest(self) -> None:
        """At stop: the part-minute left over, rounded up to 0.1 minute like indexing."""
        with self.bill_lock:
            self._bill_rest_locked()

    def _bill_rest_locked(self) -> None:
        from .billing import ledger

        rest = self.active_s - self.billed_s
        with db.tx() as c:
            if rest >= 0.5:
                minutes = max(0.1, math.ceil(rest / 60 * 10 - 1e-9) / 10)
                ledger.record_usage(c, self.account_id, METER_KEY, minutes, source_type="live", source_id=self.id,
                                    note=f"{self.name or 'Camera'}: last {minutes:g} min", usage_id=f"use_live_{self.id}_end")
                self.billed_s += minutes * 60
            c.execute("UPDATE live_sessions SET status=?, stop_reason=?, ended_at=?, active_s=?, billed_s=?, frames=? WHERE id=?",
                      (self.status, self.stop_reason, time.time(), self.active_s, self.billed_s, self.frames, self.id))
            c.execute("UPDATE live_incidents SET ended_at=? WHERE session_id=? AND ended_at IS NULL", (time.time(), self.id))

    # ---------------- lifecycle

    def start(self) -> None:
        loop = asyncio.get_running_loop()
        self.tasks = [loop.create_task(self.process_loop(), name=f"live-process-{self.id}"),
                      loop.create_task(self.meter_loop(), name=f"live-meter-{self.id}")]

    async def stop(self, reason: str = "stopped") -> dict[str, Any]:
        if self.status != "live":
            return self.public()
        self.status = "cut_off" if reason == "cut_off" else "stopped"
        self.stop_reason = reason
        self.frame_event.set()
        for st in self.states.values():
            st.incident = None
        self._rec_finish()  # a clip still recording is saved with what it has
        await asyncio.to_thread(self._bill_rest)
        summary = self.public()
        await self.broadcast({"type": "stopped", "session": summary}, to_publishers=True)
        for ws in list(self.publishers) + list(self.viewers):
            try:
                await ws.close(code=1000)
            except Exception:  # noqa: BLE001
                pass
        _sessions.pop(self.id, None)
        log.info("live %s %s after %.0fs (billed %.1f min)", self.id, self.status, self.active_s, self.billed_s / 60)
        return summary

    def update_rules(self, patch: dict[str, dict[str, Any]]) -> list[dict[str, Any]]:
        self.rules = merge_rules(self.rules, patch)
        with db.tx() as c:
            c.execute("UPDATE live_sessions SET rules_json=? WHERE id=?", (json.dumps(_rules_patch(self.rules)), self.id))
        return self.rules


# ---------------------------------------------------------------- registry and helpers

_sessions: dict[str, Session] = {}


def _price_micro() -> float:
    from .billing import prices

    return float(prices.unit_price_micro(METER_KEY))


def _rules_patch(rules: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    keep = ("enabled", "zone", "max", "after_s", "prompts")
    return {r["id"]: {k: r[k] for k in keep if k in r} for r in rules}


def get(session_id: str) -> Session | None:
    return _sessions.get(session_id)


def live_for(account_id: str) -> list[Session]:
    return [s for s in _sessions.values() if s.account_id == account_id]


class FeedsFull(Exception):
    def __init__(self, n: int):
        super().__init__(f"All {n} cameras are in use. Remove one to add another.")


def _next_name(account_id: str) -> str:
    taken = {s.name for s in live_for(account_id)}
    return next((f"Camera {i}" for i in range(1, MAX_FEEDS + 2) if f"Camera {i}" not in taken), "Camera")


def _starting_rules(account_id: str) -> list[dict[str, Any]]:
    """A new camera copies the account's first live camera's rules (not its zone: that belongs to one view)."""
    feeds = sorted(live_for(account_id), key=lambda s: s.started_at)
    if not feeds:
        return default_rules()
    base = copy.deepcopy(feeds[0].rules)
    for r in base:
        if r["kind"] == "zone":
            r["zone"] = None
    return base


def create(account_id: str, *, name: str | None = None, source: str = "phone", rules: dict | None = None) -> Session:
    """Called on the event loop after the credit check. No await between the count and the insert,
    so two phones scanning at once can't both take the last slot."""
    if len(live_for(account_id)) >= MAX_FEEDS:
        raise FeedsFull(MAX_FEEDS)
    name = (name or "").strip()[:60] or _next_name(account_id)
    row = {"id": new_id("live"), "account_id": account_id, "name": name,
           "source": source if source in ("browser", "phone") else "phone", "started_at": time.time(),
           "rules_json": json.dumps(_rules_patch(merge_rules(_starting_rules(account_id), rules)))}
    with db.tx() as c:
        c.execute("INSERT INTO live_sessions(id, account_id, name, source, status, rules_json, started_at) VALUES(?,?,?,?, 'live', ?, ?)",
                  (row["id"], account_id, row["name"], row["source"], row["rules_json"], row["started_at"]))
    s = Session(row, publish_token=secrets.token_urlsafe(18))
    _sessions[s.id] = s
    s.start()
    log.info("live %s started for %s (%s)", s.id, account_id, s.source)
    return s


def recover_on_startup() -> int:
    """Sessions left 'live' by a restart: bill what was watched and close them."""
    from .billing import ledger

    rows = db.all_("SELECT * FROM live_sessions WHERE status='live'")
    for r in rows:
        rest = float(r["active_s"] or 0) - float(r["billed_s"] or 0)
        with db.tx() as c:
            if rest >= 0.5:
                minutes = max(0.1, math.ceil(rest / 60 * 10 - 1e-9) / 10)
                ledger.record_usage(c, r["account_id"], METER_KEY, minutes, source_type="live", source_id=r["id"],
                                    note=f"{r['name'] or 'Camera'}: last {minutes:g} min", usage_id=f"use_live_{r['id']}_end")
            c.execute("UPDATE live_sessions SET status='stopped', stop_reason='restart', ended_at=COALESCE(ended_at, ?) WHERE id=?",
                      (time.time(), r["id"]))
            c.execute("UPDATE live_incidents SET ended_at=? WHERE session_id=? AND ended_at IS NULL", (time.time(), r["id"]))
    return len(rows)


def incident_public(inc: dict[str, Any]) -> dict[str, Any]:
    snap = inc.get("snapshot")
    return {
        "id": inc["id"], "rule": inc["rule"], "title": inc["title"], "detail": inc.get("detail") or "",
        "severity": inc.get("severity") or "medium", "started_at": inc["started_at"], "ended_at": inc.get("ended_at"),
        "peak_conf": inc.get("peak_conf") or 0,
        "snapshot_url": f"/live/{inc['session_id']}/{snap}" if snap else None,
        "video_id": inc.get("video_id"),
        "clip_url": f"/media/{inc['video_id']}.mp4" if inc.get("video_id") else None,
    }


def session_row_public(r: dict[str, Any], *, incidents: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    price = _price_micro()
    live = _sessions.get(r["id"])
    if live:
        out = live.public()
    else:
        cost = db.scalar("SELECT SUM(cost_micro) FROM usage_events WHERE source_type='live' AND source_id=?", (r["id"],), 0.0)
        out = {
            "id": r["id"], "object": "live_session", "name": r["name"], "source": r["source"], "status": r["status"],
            "stop_reason": r["stop_reason"], "started_at": r["started_at"], "ended_at": r["ended_at"],
            "active_s": round(float(r["active_s"] or 0), 1), "billed_minutes": round(float(r["billed_s"] or 0) / 60, 2),
            "price_per_minute_micro": price, "cost_micro": round(float(cost), 3),
            "rules": merge_rules(default_rules(), json.loads(r["rules_json"] or "{}")), "camera_connected": False,
        }
    out["incident_count"] = db.scalar("SELECT COUNT(*) FROM live_incidents WHERE session_id=?", (r["id"],), 0)
    if incidents is not None:
        out["incidents"] = incidents
    out["cost_usd"] = usd(out.get("cost_micro") or 0)
    return out
