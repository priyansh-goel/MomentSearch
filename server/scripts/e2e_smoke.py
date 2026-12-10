"""End-to-end check against the running stack (API on :8000, worker, Qdrant, Stripe sandbox).

    uv run python scripts/e2e_smoke.py [--preset fresh] [--url https://www.youtube.com/watch?v=...]

Walks the product the way the demo does: session -> add a video -> wait for ready ->
ask (stream) -> clips only -> export a clip twice (second is free) -> meter events reach
Stripe -> reconcile shows in sync. Prints PASS/FAIL per step.
"""

from __future__ import annotations

import argparse
import json
import sys
import time

import httpx

API = "http://localhost:8000"
results: list[tuple[str, bool, str]] = []


def step(name: str, ok: bool, detail: str = "") -> bool:
    results.append((name, ok, detail))
    print(f"{'PASS' if ok else 'FAIL'}  {name}  {detail}")
    return ok


def sse(client: httpx.Client, path: str, body: dict, headers: dict) -> list[tuple[str, dict]]:
    out = []
    with client.stream("POST", f"{API}{path}", json=body, headers=headers, timeout=120) as r:
        if r.status_code != 200:
            return [("http_error", {"status": r.status_code, "body": r.read().decode()[:300]})]
        event = None
        for line in r.iter_lines():
            if line.startswith("event: "):
                event = line[7:]
            elif line.startswith("data: ") and event:
                out.append((event, json.loads(line[6:])))
                event = None
    return out


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--preset", default="fresh")
    ap.add_argument("--account")
    ap.add_argument("--url", default="https://www.youtube.com/watch?v=ngPkbaZliaU")
    ap.add_argument("--question", default="what is the bezelless concept phone")
    args = ap.parse_args()
    c = httpx.Client(timeout=60)

    h = c.get(f"{API}/health").json()
    step("health", h.get("ok") and h.get("qdrant") is not False, json.dumps(h))

    body = {"account_id": args.account} if args.account else {"preset": args.preset}
    s = c.post(f"{API}/v1/console/session", json=body)
    if not step("console session", s.status_code == 200, s.text[:200]):
        return 1
    hdr = {"Authorization": f"Bearer {s.json()['token']}"}
    account_id = s.json()["account_id"]

    st = c.get(f"{API}/v1/console/state", headers=hdr).json()
    step("state snapshot", "account" in st, f"credit ${st['credit']['balanceMicro'] / 1e6:.3f}, {len(st['videos'])} videos")

    pv = c.post(f"{API}/v1/sources/preview", json={"url": args.url}, headers=hdr)
    step("source preview", pv.status_code == 200, pv.text[:160])

    add = c.post(f"{API}/v1/sources", json={"url": args.url}, headers={**hdr, "Idempotency-Key": f"e2e-{int(time.time())}"})
    if not step("add source", add.status_code == 200, add.text[:200]):
        return 1
    queued = add.json()["queued"] or add.json()["already_indexed"]
    video_id = queued[0]["video_id"]
    t0 = time.time()
    status = ""
    while time.time() - t0 < 900:
        v = c.get(f"{API}/v1/videos/{video_id}", headers=hdr).json()
        if v["status"] != status:
            status = v["status"]
            print(f"      {int(time.time() - t0):>4}s  {status} {v.get('progress')}")
        if status in ("ready", "failed"):
            break
        time.sleep(2)
    if not step("indexed", status == "ready", f"{v.get('segments')} segments in {int(time.time() - t0)}s, error={v.get('error')}"):
        return 1

    ev = sse(c, "/v1/ask", {"question": args.question}, hdr)
    kinds = [e for e, _ in ev]
    done = next((d for e, d in ev if e == "answer.done"), None)
    retr = next((d for e, d in ev if e == "retrieval"), None)
    step("ask stream", retr is not None and done is not None,
         f"events={kinds[:3]}..{kinds[-1:]} moments={len(retr['moments']) if retr else 0} "
         f"ttft={done.get('first_token_ms') if done else None}ms")
    if done:
        print("      answer:", done["text"][:300].replace("\n", " "))

    ev = sse(c, "/v1/ask", {"question": "someone talking to the camera", "mode": "clips"}, hdr)
    step("clips only", any(e == "retrieval" for e, _ in ev) and any(e == "done" for e, _ in ev), str([e for e, _ in ev]))

    if retr and retr["moments"]:
        m = retr["moments"][0]
        r1 = c.post(f"{API}/v1/clips", json={"video": m["video_id"], "start_s": m["start_s"], "end_s": m["end_s"]}, headers=hdr)
        r2 = c.post(f"{API}/v1/clips", json={"video": m["video_id"], "start_s": m["start_s"], "end_s": m["end_s"]}, headers=hdr)
        ok = r1.status_code == 200 and r2.status_code == 200 and r2.json()["reused"] and r1.json()["ledger_id"] == r2.json()["ledger_id"]
        step("clip export + free repeat", ok, f"{r1.json().get('url')} reused={r2.json().get('reused')}")
        f = c.get(f"{API}{r1.json()['url']}")
        step("clip file served", f.status_code == 200 and len(f.content) > 10_000, f"{len(f.content)} bytes")
        t = c.get(f"{API}{m['thumbnail_url']}")
        step("thumbnail served", t.status_code == 200 and t.headers.get("content-type") == "image/jpeg", m["thumbnail_url"])
        rng = c.get(f"{API}/media/{m['video_id']}.mp4", headers={"Range": "bytes=0-1023"})
        step("video range request", rng.status_code == 206, f"status {rng.status_code}")

    t0 = time.time()
    while time.time() - t0 < 120:
        st = c.get(f"{API}/v1/console/state", headers=hdr).json()
        unsent = [r for r in st["ledger"] if r["status"] != "sent"]
        if not unsent:
            break
        time.sleep(2)
    step("meter events sent to Stripe", not unsent, f"{len(st['ledger'])} rows, {len(unsent)} unsent")

    t0 = time.time()
    while time.time() - t0 < 180:
        st = c.get(f"{API}/v1/console/state", headers=hdr).json()
        if st["sync"]["inSync"] and st["sync"]["checkedAt"]:
            break
        time.sleep(5)
    step("Stripe in sync", st["sync"]["inSync"], json.dumps(st["sync"]["perMeterPending"]))
    step("invoice preview", bool(st.get("preview")) and not st["preview"].get("error"), json.dumps(st.get("preview"))[:200])

    failed = [r for r in results if not r[1]]
    print(f"\n{len(results) - len(failed)}/{len(results)} passed  (account {account_id})")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
