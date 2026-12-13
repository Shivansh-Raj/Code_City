#!/usr/bin/env python3 -I
"""Synthesises a calm ambient score (A minor, ~72 bpm, original, no samples, standard library only).
usage: python3 -I scripts/music.py <out.wav> [seconds=48.2]
Soft detuned pads, a sub bass, sparse pentatonic plucks and a small reverb; fades in and out."""
import math, random, struct, sys, wave
SR = 44100
out = sys.argv[1]; DUR = float(sys.argv[2]) if len(sys.argv) > 2 else 48.2
N = int(SR * DUR)
L = [0.0] * N; R = [0.0] * N
rnd = random.Random(7)
hz = lambda m: 440.0 * 2 ** ((m - 69) / 12)
BEAT = 60 / 72; BAR = BEAT * 4
# Am9 - Fmaj7 - Cadd9 - G6 (midi notes), one chord per bar... slowed: each chord lasts 2 bars
CH = [([45, 57, 60, 64, 71], 57), ([41, 53, 57, 60, 64], 60), ([48, 55, 60, 64, 67], 64), ([43, 55, 59, 62, 64], 62)]
PENT = [57, 60, 62, 64, 67, 69, 72, 74, 76]  # A minor pentatonic

def add(buf, start, samples, gain, pan=0.0):
    gl = gain * (1 - max(0, pan)); gr = gain * (1 + min(0, pan))
    i0 = int(start * SR)
    for k, v in enumerate(samples):
        i = i0 + k
        if i >= N: break
        L[i] += v * gl; R[i] += v * gr

def pad(freq, dur, att=1.6, rel=2.4):
    n = int((dur + rel) * SR); two = 2 * math.pi
    d1, d2 = freq * 1.0035, freq * 0.9965
    s = []
    for k in range(n):
        t = k / SR
        env = min(1.0, t / att) * (1.0 if t < dur else max(0.0, 1 - (t - dur) / rel))
        s.append(env * (math.sin(two * freq * t) * 0.5 + math.sin(two * d1 * t) * 0.25 + math.sin(two * d2 * t) * 0.25 + math.sin(two * freq * 2 * t) * 0.06))
    return s

def pluck(freq, dur=2.6):
    n = int(dur * SR); two = 2 * math.pi
    return [math.exp(-t / 0.55) * (math.sin(two * freq * t) + 0.3 * math.sin(two * freq * 2 * t) * math.exp(-t / 0.2)) * min(1.0, t / 0.004)
            for t in (k / SR for k in range(n))]

def bass(freq, dur):
    n = int((dur + 0.8) * SR); two = 2 * math.pi
    return [math.sin(two * freq * (k / SR)) * min(1.0, (k / SR) / 0.5) * (1.0 if k / SR < dur else max(0.0, 1 - (k / SR - dur) / 0.8)) for k in range(n)]

t = 0.0; ci = 0
while t < DUR:
    notes, top = CH[ci % 4]; span = BAR * 2
    for j, m in enumerate(notes[1:]):
        add(None, t, pad(hz(m), span), 0.050, pan=(j - 1.5) * 0.25)
    add(None, t, bass(hz(notes[0] - 12), span), 0.09)
    # sparse plucks: 8th-note grid, ~40% chance, from the pentatonic, echoed once at 3/4 beat, softer
    b = t + BEAT * 0.5
    while b < t + span - 0.3:
        if rnd.random() < 0.42:
            m = rnd.choice([n for n in PENT if abs(n - top) <= 9]); p = pluck(hz(m)); pan = rnd.uniform(-0.5, 0.5)
            add(None, b, p, 0.060, pan); add(None, b + BEAT * 0.75, p, 0.024, -pan)
        b += BEAT / 2
    t += span; ci += 1

# small stereo reverb: 4 combs + 2 allpasses per channel (different delays per channel for width)
def reverb(x, delays, fb=0.78, mix=0.38):
    y = [0.0] * N
    for d in delays:
        buf = [0.0] * d; idx = 0; lp = 0.0
        for i in range(N):
            v = buf[idx]; lp += (v - lp) * 0.35; buf[idx] = x[i] + lp * fb; y[i] += v; idx = idx + 1 if idx + 1 < d else 0
    for d in (225, 556):
        buf = [0.0] * d; idx = 0
        for i in range(N):
            v = buf[idx]; w = y[i] + v * -0.5; buf[idx] = w; y[i] = v + w * 0.5; idx = idx + 1 if idx + 1 < d else 0
    return [x[i] * (1 - mix) + y[i] * mix * 0.25 for i in range(N)]
L = reverb(L, (1557, 1617, 1491, 1422)); R = reverb(R, (1580, 1640, 1514, 1445))

peak = max(max(map(abs, L)), max(map(abs, R))) or 1.0
fi, fo = 2.0 * SR, 3.5 * SR
g = 0.55 / peak
with wave.open(out, "wb") as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR)
    frames = bytearray()
    for i in range(N):
        e = min(1.0, i / fi, (N - i) / fo)
        e = e * e * (3 - 2 * e)
        frames += struct.pack("<hh", int(max(-1, min(1, L[i] * g * e)) * 32767), int(max(-1, min(1, R[i] * g * e)) * 32767))
    w.writeframes(bytes(frames))
print(f"wrote {out}: {DUR:.1f}s")
