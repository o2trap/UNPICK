"""Generate a royalty-free synthetic test song (drums + bass + chords + lead) at 44.1 kHz.

Writes <out>_mix.wav, <out>_drums.wav, <out>_nodrums.wav, <out>_bass.wav and <out>_nobass.wav so
separation quality can be measured objectively (SDR of the output against the true stem-free mix).
Usage: python make_fixture.py <out_prefix> [seconds]
"""
import sys
import numpy as np
import soundfile as sf

SR = 44100


def env(n, a, d):
    t = np.arange(n) / SR
    return np.minimum(t / a, 1.0) * np.exp(-t / d)


def main():
    out = sys.argv[1]
    secs = float(sys.argv[2]) if len(sys.argv) > 2 else 20.0
    rng = np.random.default_rng(1234)
    n = int(secs * SR)
    bpm = 110
    beat = 60 / bpm
    drums = np.zeros((2, n))
    music = np.zeros((2, n))
    basses = np.zeros((2, n))

    def add(buf, start, sig, pan=0.0):
        s = int(start * SR)
        e = min(n, s + sig.shape[-1])
        if s >= n:
            return
        l, r = np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)
        buf[0, s:e] += l * sig[: e - s]
        buf[1, s:e] += r * sig[: e - s]

    kl = int(0.35 * SR)
    t = np.arange(kl) / SR
    kick = np.sin(2 * np.pi * (45 * t + 90 * 0.04 * (1 - np.exp(-t / 0.04)))) * env(kl, 0.001, 0.12)
    sl = int(0.25 * SR)
    snare = (rng.standard_normal(sl) * 0.6 + np.sin(2 * np.pi * 190 * np.arange(sl) / SR)) * env(sl, 0.001, 0.07)
    hl = int(0.06 * SR)
    hat = np.diff(rng.standard_normal(hl + 1)) * env(hl, 0.0005, 0.015)

    b = 0
    while b * beat < secs:
        tb = b * beat
        if b % 4 in (0, 2) or (b % 8 == 7):
            add(drums, tb, 0.9 * kick)
        if b % 4 in (1, 3):
            add(drums, tb, 0.5 * snare, 0.1)
        for k in range(2):
            add(drums, tb + k * beat / 2, 0.25 * hat, 0.4)
        b += 1

    roots = [55.0, 43.65, 49.0, 41.2]  # A1 F1 G1 E1
    chords = [[220, 261.6, 329.6], [174.6, 220, 261.6], [196, 246.9, 293.7], [164.8, 207.7, 246.9]]
    bar = 4 * beat
    i = 0
    while i * bar < secs:
        ln = int(bar * SR)
        tt = np.arange(ln) / SR
        r = roots[i % 4]
        saw = 2 * ((r * tt) % 1.0) - 1
        bass = np.convolve(saw, np.ones(8) / 8, mode="same") * 0.35 * np.minimum(tt / 0.01, 1)
        add(basses, i * bar, bass)
        pad = sum(np.sin(2 * np.pi * f * tt + np.sin(2 * np.pi * 0.3 * tt)) for f in chords[i % 4])
        add(music, i * bar, 0.08 * pad * np.minimum(tt / 0.4, 1), -0.3)
        for q in range(8):
            f = chords[i % 4][q % 3] * 2
            nl = int(beat / 2 * SR)
            tq = np.arange(nl) / SR
            vib = 1 + 0.01 * np.sin(2 * np.pi * 5.5 * tq)
            lead = (np.sin(2 * np.pi * f * vib * tq) + 0.3 * np.sin(4 * np.pi * f * vib * tq)) * env(nl, 0.02, 0.3)
            add(music, i * bar + q * beat / 2, 0.12 * lead, 0.35)
        i += 1

    mix = drums + basses + music
    peak = np.abs(mix).max() / 0.89
    stems = (("mix", mix), ("drums", drums), ("nodrums", basses + music), ("bass", basses), ("nobass", drums + music))
    for name, sig in stems:
        sf.write(f"{out}_{name}.wav", (sig / peak).T.astype(np.float32), SR, subtype="PCM_16")
    print("wrote", out, secs, "s")


if __name__ == "__main__":
    main()
