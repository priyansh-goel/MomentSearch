"""Synthesizes the demo's music bed and sound effects (no samples, no licensing questions).

    python audio/make_audio.py <total_seconds> <groove_start_s> <outro_start_s>

Writes public/audio/music.wav and public/audio/sfx_*.wav at 48 kHz.
"""

from __future__ import annotations

import sys
import wave
from pathlib import Path

import numpy as np
from scipy.signal import butter, fftconvolve, sosfilt

SR = 48_000
OUT = Path(__file__).resolve().parents[1] / "public" / "audio"
OUT.mkdir(parents=True, exist_ok=True)
rng = np.random.default_rng(7)


def write(name: str, x: np.ndarray) -> None:
    if x.ndim == 1:
        x = np.stack([x, x], axis=1)
    peak = np.max(np.abs(x)) or 1.0
    x = x / max(peak, 1.0) * 0.98 if peak > 0.98 else x
    pcm = (np.clip(x, -1, 1) * 32767).astype("<i2")
    with wave.open(str(OUT / name), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())
    print(f"wrote {OUT / name} ({len(x) / SR:.2f}s)")


def midi(n: float) -> float:
    return 440.0 * 2 ** ((n - 69) / 12)


def lp(x: np.ndarray, hz: float, order: int = 2) -> np.ndarray:
    return sosfilt(butter(order, hz, "low", fs=SR, output="sos"), x, axis=0)


def hp(x: np.ndarray, hz: float, order: int = 2) -> np.ndarray:
    return sosfilt(butter(order, hz, "high", fs=SR, output="sos"), x, axis=0)


def bp(x: np.ndarray, lo: float, hi: float) -> np.ndarray:
    return sosfilt(butter(2, [lo, hi], "band", fs=SR, output="sos"), x, axis=0)


def reverb(x: np.ndarray, secs: float = 2.4, mix: float = 0.25) -> np.ndarray:
    n = int(secs * SR)
    t = np.arange(n) / SR
    env = np.exp(-t * 3.2 / secs * 2.3)
    irs = []
    for _ in range(2):
        ir = rng.standard_normal(n) * env
        ir = lp(ir, 5200)
        ir[: int(0.012 * SR)] = 0
        irs.append(ir / np.sqrt(np.sum(ir**2)))
    wet = np.stack([fftconvolve(x[:, 0], irs[0])[: len(x)], fftconvolve(x[:, 1], irs[1])[: len(x)]], axis=1)
    return x * (1 - mix) + wet * mix * 1.6


# ---------------------------------------------------------------- music

def music(total: float, groove: float, outro: float) -> np.ndarray:
    n = int(total * SR)
    t = np.arange(n) / SR
    bpm = 100
    beat = 60 / bpm
    bar = beat * 4
    # D major: Dmaj9, Bm9, Gmaj9, A6sus — two bars each
    chords = [
        [50, 57, 61, 64, 66, 69],  # D A C# E F# A
        [47, 54, 57, 61, 62, 66],  # B F# A C# D F#
        [43, 50, 54, 57, 59, 62],  # G D F# A B D
        [45, 52, 57, 59, 62, 64],  # A E A B D E
    ]
    pad = np.zeros((n, 2))
    bass = np.zeros(n)
    arp = np.zeros((n, 2))
    span = bar * 2
    k = 0
    start = 0.0
    while start < total:
        ch = chords[k % len(chords)]
        s0 = int(start * SR)
        s1 = min(n, int((start + span + 1.2) * SR))
        tt = np.arange(s1 - s0) / SR
        env = np.minimum(1, tt / 0.9) * np.clip((span + 1.2 - tt) / 1.2, 0, 1)
        for j, note in enumerate(ch[1:]):
            f = midi(note)
            for d, pan in ((-7, 0.3), (0, 0.5), (7, 0.7)):
                ff = f * 2 ** (d / 1200)
                ph = rng.uniform(0, 2 * np.pi)
                v = (np.sin(2 * np.pi * ff * tt + ph) + 0.18 * np.sin(4 * np.pi * ff * tt + ph)) * env * 0.035
                pad[s0:s1, 0] += v * (1 - pan)
                pad[s0:s1, 1] += v * pan
        # bass: root, soft, sustained with 8th-note pulse
        fb = midi(ch[0] - 12)
        puls = 0.6 + 0.4 * np.exp(-((tt % (beat / 2)) / 0.12))
        bass[s0:s1] += np.sin(2 * np.pi * fb * tt) * env * puls * 0.16
        # arp: 8th notes over chord tones, up and down
        tones = ch[1:] + [ch[3] + 12]
        order = tones + tones[-2:0:-1]
        steps = int(span / (beat / 2))
        for i in range(steps):
            at = start + i * beat / 2
            if at >= total:
                break
            note = order[i % len(order)] + 12
            a0 = int(at * SR)
            m = int(0.45 * SR)
            a1 = min(n, a0 + m)
            tn = np.arange(a1 - a0) / SR
            f = midi(note)
            e = np.exp(-tn * 9) * np.minimum(1, tn / 0.004)
            v = (np.sin(2 * np.pi * f * tn) + 0.3 * np.sin(4 * np.pi * f * tn) * np.exp(-tn * 20)) * e * 0.05
            pan = 0.3 if i % 2 else 0.7
            arp[a0:a1, 0] += v * (1 - pan)
            arp[a0:a1, 1] += v * pan
        start += span
        k += 1

    # drums from the groove point to the outro
    kick = np.zeros(n)
    hat = np.zeros(n)
    duck = np.ones(n)
    kn = int(0.32 * SR)
    tk = np.arange(kn) / SR
    fk = 45 + 80 * np.exp(-tk * 30)
    kshape = np.sin(2 * np.pi * np.cumsum(fk) / SR) * np.exp(-tk * 11) * 0.55
    hn = int(0.06 * SR)
    hshape = hp(rng.standard_normal(hn), 7000) * np.exp(-np.arange(hn) / SR * 70) * 0.05
    b = groove
    i = 0
    while b < outro - 0.01:
        a0 = int(b * SR)
        a1 = min(n, a0 + kn)
        kick[a0:a1] += kshape[: a1 - a0]
        d = 1 - 0.45 * np.exp(-np.arange(min(int(beat * SR), n - a0)) / SR * 7)
        duck[a0 : a0 + len(d)] = np.minimum(duck[a0 : a0 + len(d)], d)
        h0 = int((b + beat / 2) * SR)
        if h0 + hn < n and b > groove + bar * 2:
            hat[h0 : h0 + hn] += hshape * (1.0 if i % 2 else 0.7)
        b += beat
        i += 1

    # sections: intro pad is darker and quieter; the groove opens the filter; the outro rings out
    intro_mask = np.clip((t - (groove - 2.5)) / 2.5, 0, 1)
    outro_mask = 1 - np.clip((t - outro) / 2.0, 0, 1)
    dark = lp(pad, 900)
    pad_mix = dark * (1 - intro_mask)[:, None] + pad * intro_mask[:, None]
    arp_gain = (intro_mask * outro_mask)[:, None] * 0.9 + 0.1 * (1 - intro_mask)[:, None]
    # riser into the title
    r0, r1 = max(0, groove - 2.2), groove
    rn = int((r1 - r0) * SR)
    riser = np.zeros(n)
    if rn > 0:
        noise = rng.standard_normal(rn)
        sweep = np.linspace(0, 1, rn)
        riser_seg = np.zeros(rn)
        chunk = 2400
        for c in range(0, rn, chunk):
            lo = 300 + 5000 * sweep[c] ** 2
            riser_seg[c : c + chunk] = bp(noise[c : c + chunk], lo, min(lo * 2.2, 20000))
        riser[int(r0 * SR) : int(r0 * SR) + rn] = riser_seg * sweep**2 * 0.12
    # soft impact at the groove start
    imp = np.zeros(n)
    i0 = int(groove * SR)
    im = int(1.6 * SR)
    ti = np.arange(im) / SR
    imp_seg = np.sin(2 * np.pi * (40 + 60 * np.exp(-ti * 8)) * ti) * np.exp(-ti * 3) * 0.5 + lp(rng.standard_normal(im), 1200) * np.exp(-ti * 5) * 0.08
    imp[i0 : i0 + min(im, n - i0)] = imp_seg[: min(im, n - i0)]

    mix = pad_mix * duck[:, None] + arp * arp_gain * duck[:, None]
    mix += np.stack([bass, bass], 1) * duck[:, None] * (0.35 + 0.65 * intro_mask)[:, None] * outro_mask[:, None]
    mix += np.stack([kick, kick], 1) + np.stack([hat * 0.8, hat], 1)
    mix += np.stack([riser, riser], 1) + np.stack([imp, imp], 1)
    mix = reverb(mix, 2.6, 0.22)
    # master fades
    fade = np.minimum(1, t / 1.5) * np.clip((total - t) / 3.0, 0, 1)
    mix *= fade[:, None]
    mix /= np.max(np.abs(mix)) + 1e-9
    return mix * 0.8


# ---------------------------------------------------------------- effects

def sfx() -> None:
    # click: short, soft, high
    m = int(0.05 * SR)
    tt = np.arange(m) / SR
    click = bp(rng.standard_normal(m), 1800, 6000) * np.exp(-tt * 160) * 0.5 + np.sin(2 * np.pi * 2100 * tt) * np.exp(-tt * 200) * 0.25
    write("sfx_click.wav", click * 0.8)
    # key: even softer, for typing
    m = int(0.035 * SR)
    tt = np.arange(m) / SR
    key = bp(rng.standard_normal(m), 2500, 8000) * np.exp(-tt * 220) * 0.28
    write("sfx_type.wav", key)
    # pop: rising blip for callouts
    m = int(0.12 * SR)
    tt = np.arange(m) / SR
    f = 520 + 520 * tt / tt[-1]
    pop = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-tt * 34) * np.minimum(1, tt / 0.003) * 0.35
    write("sfx_pop.wav", pop)

    def bell(freqs: list[float], at: list[float], dur: float, decay: float, gain: float) -> np.ndarray:
        m = int(dur * SR)
        out = np.zeros(m)
        for f0, a in zip(freqs, at):
            a0 = int(a * SR)
            tt = np.arange(m - a0) / SR
            for ratio, g in ((1, 1), (2.76, 0.25), (5.4, 0.08)):
                out[a0:] += np.sin(2 * np.pi * f0 * ratio * tt) * np.exp(-tt * decay * ratio**0.5) * g * np.minimum(1, tt / 0.002)
        return out * gain

    chime = bell([midi(88), midi(83)], [0, 0.14], 1.6, 3.2, 0.22)
    write("sfx_chime.wav", reverb(np.stack([chime, chime], 1), 1.6, 0.3))
    success = bell([midi(79), midi(83), midi(86), midi(91)], [0, 0.09, 0.18, 0.27], 1.8, 3.0, 0.16)
    write("sfx_success.wav", reverb(np.stack([success, success], 1), 1.8, 0.3))
    # whoosh: band-passed noise sweep
    m = int(0.7 * SR)
    noise = rng.standard_normal(m)
    out = np.zeros(m)
    chunk = 1200
    for c in range(0, m, chunk):
        p = c / m
        lo = 250 + 2600 * p
        out[c : c + chunk] = bp(noise[c : c + chunk], lo, lo * 2.5)
    env = np.sin(np.pi * np.arange(m) / m) ** 2
    write("sfx_whoosh.wav", out * env * 0.16)


if __name__ == "__main__":
    total = float(sys.argv[1]) if len(sys.argv) > 1 else 180
    groove = float(sys.argv[2]) if len(sys.argv) > 2 else 8.6
    outro = float(sys.argv[3]) if len(sys.argv) > 3 else total - 6
    sfx()
    write("music.wav", music(total, groove, outro))
