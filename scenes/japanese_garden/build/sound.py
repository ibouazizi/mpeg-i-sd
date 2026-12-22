"""All sounds of the garden, made from nothing: python sound.py <folder>. The song is "Sakura Sakura", a folk song of the Edo period."""
import os
import sys
import wave
import numpy as np

RATE = 24000


def save(folder, name, *channels, peak=0.7):
    x = np.stack(channels, 1)
    x = x / np.abs(x).max() * peak
    with wave.open(os.path.join(folder, name + '.wav'), 'wb') as f:
        f.setnchannels(x.shape[1]), f.setsampwidth(2), f.setframerate(RATE)
        f.writeframes((x * 32767).round().astype('<i2').tobytes())


def noise(n, shape, seed):
    """Noise that repeats without a seam. `shape` gives the strength for each frequency."""
    r = np.random.default_rng(seed)
    f = np.fft.rfftfreq(n, 1 / RATE)
    s = shape(np.maximum(f, 1)) * np.exp(2j * np.pi * r.random(len(f)))
    s[0] = 0
    x = np.fft.irfft(s, n)
    return x / x.std()


def put(out, at, x):
    i = (int(round(at * RATE)) + np.arange(len(x))) % len(out)
    np.add.at(out, i, x)


def pluck(freq, seconds, seed, bright=0.6, damp=0.996):
    """A string, plucked with a pick (Karplus and Strong)."""
    r = np.random.default_rng(seed)
    n = int(round(RATE / freq))
    s = r.uniform(-1, 1, n)
    for _ in range(int(3 * (1 - bright)) + 1):
        s = (s + np.roll(s, 1)) / 2
    k = max(1, int(n * 0.13))
    s = s - np.roll(s, k)  # the place of the pick
    s -= s.mean()
    rounds = int(seconds * freq) + 1
    out = np.empty((rounds, n))
    for i in range(rounds):
        out[i] = s
        s = damp * (0.5 * s + 0.25 * np.roll(s, 1) + 0.25 * np.roll(s, -1)) if i % 2 else damp * s
    x = out.reshape(-1)
    t = np.arange(int(seconds * RATE)) / RATE
    bend = 1 + 0.004 * np.exp(-t * 9)
    x = np.interp(np.cumsum(bend) * freq * n / RATE, np.arange(len(x)), x)
    x *= np.minimum(1, (seconds - t) / 0.2) * np.minimum(1, t / 0.001)
    return x / np.abs(x).max()


NOTE = {n: i for i, n in enumerate(('C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'))}


def hz(n):
    return 440 * 2 ** ((NOTE[n[:-1]] + 12 * (int(n[-1]) + 1) - 69) / 12)


SONG = """A4 1 A4 1 B4 2|A4 1 A4 1 B4 2|A4 1 B4 1 C5 1 B4 1|A4 1 B4 .5 A4 .5 F4 2|E4 1 C4 1 E4 1 F4 1|E4 1 E4 .5 C4 .5 B3 2|A4 1 B4 1 C5 1 B4 1|A4 1 B4 .5 A4 .5 F4 2
|E4 1 C4 1 E4 1 F4 1|E4 1 E4 .5 C4 .5 B3 2|A4 1 A4 1 B4 2|A4 1 A4 1 B4 2|E4 1 F4 1 B4 .5 A4 .5 F4 1|E4 4"""
BASS = 'A2 E3|A2 E3|A2 E3|D3 F3|A2 C3|E2 B2|A2 E3|D3 F3|A2 C3|E2 B2|A2 E3|A2 E3|D3 B2|E2 B2'


def flute(notes, seed):
    """Breathy bamboo flute with a slow vibrato. notes: (start, length, frequency)."""
    n = int((max(a + b for a, b, _ in notes) + 1) * RATE)
    out = np.zeros(n)
    r = np.random.default_rng(seed)
    for a, l, f in notes:
        m = int((l + 0.35) * RATE)
        t = np.arange(m) / RATE
        glide = f * (1 - 0.035 * np.exp(-t * 14)) * (1 + 0.007 * np.sin(2 * np.pi * 4.6 * t) * np.clip((t - 0.35) * 2, 0, 1))
        p = 2 * np.pi * np.cumsum(glide) / RATE
        e = np.clip(t / 0.09, 0, 1) * np.clip((l + 0.35 - t) / 0.35, 0, 1) ** 1.5 * (0.8 + 0.2 * np.sin(np.pi * np.clip(t / l, 0, 1)))
        b = np.convolve(r.normal(size=m), np.ones(5) / 5, 'same') * np.sin(p) * 0.5
        put(out, a, e * (np.sin(p) + 0.28 * np.sin(2 * p) + 0.09 * np.sin(3 * p) + b * 0.35))
    return out


def koto():
    beat = 0.78
    bars = SONG.replace('\n', '').split('|')
    lead = 2  # bars before the song
    out = np.zeros(int(round((len(bars) + lead) * 4 * beat * RATE)))
    s = 0

    def play(t, n, g, l=3.2):
        nonlocal s
        s += 1
        put(out, t, g * pluck(hz(n), l, s))
    for i, n in enumerate(('E3', 'A3', 'B3', 'C4', 'E4', 'F4', 'A4', 'B4')):  # a run up the strings
        play(i * 0.105, n, 0.32 + 0.03 * i)
    play(4 * beat, 'E4', 0.4), play(5 * beat, 'F4', 0.35), play(6 * beat, 'E4', 0.4), play(6 * beat, 'A2', 0.4)
    sung = []
    for b, bar in enumerate(bars):
        t = (b + lead) * 4 * beat
        w = bar.split()
        for n, l in zip(w[::2], w[1::2]):
            l = float(l)
            play(t, n, 0.62)
            if l >= 2:  # long notes are answered in the octave
                o = n[:-1] + str(int(n[-1]) - 1)
                play(t + beat, o, 0.26), play(t + 1.5 * beat, n, 0.22)
            if b >= 10:
                sung.append((t + 0.02, l * beat * 0.96, hz(n)))
            t += l * beat
        for k, n in enumerate(BASS.split('|')[b].split()):
            play((b + lead) * 4 * beat + 2 * k * beat, n, 0.42)
    f = flute(sung, 5)
    put(out, 0, f * 0.13)
    # the wooden body, and a little room
    for d, g in ((0.031, 0.22), (0.067, 0.16), (0.113, 0.11)):
        out = out + g * np.roll(out, int(d * RATE))
    return out


def water():
    n = 7 * RATE
    t = np.arange(n) / n
    x = noise(n, lambda f: np.exp(-((np.log2(f / 520)) / 1.5) ** 2) + 0.35 * np.exp(-((np.log2(f / 2600)) / 1.1) ** 2), 3)
    x *= 1 + 0.18 * np.sin(2 * np.pi * 2 * t) + 0.10 * np.sin(2 * np.pi * 5 * t + 1)
    r = np.random.default_rng(4)
    for _ in range(170):  # single drops
        l, f = r.uniform(0.03, 0.08), r.uniform(450, 1700)
        q = np.arange(int(l * RATE)) / RATE
        put(x, r.random() * 7, r.uniform(0.3, 1.1) * np.sin(2 * np.pi * f * (1 + 7 * q) * q) * np.sin(np.pi * q / l) ** 2)
    return x


def gong():
    t = np.arange(9 * RATE) / RATE
    x = 0
    for f, g, d in ((98, 1.0, 5.0), (98.7, 0.7, 5.2), (196.5, 0.55, 3.4), (241, 0.5, 2.6), (243, 0.35, 2.6), (352, 0.33, 1.7), (497, 0.24, 1.1), (668, 0.18, 0.7), (893, 0.12, 0.45), (1240, 0.08, 0.25)):
        x = x + g * np.sin(2 * np.pi * f * t + f) * np.exp(-t / d)
    x += 0.5 * np.random.default_rng(1).normal(size=len(t)) * np.exp(-t / 0.012)
    return x * np.minimum(1, t / 0.002) * np.minimum(1, (9 - t) / 1.5)


def drum(seconds, f0, f1, d, slap, seed=2):
    t = np.arange(int(seconds * RATE)) / RATE
    f = f1 + (f0 - f1) * np.exp(-t / 0.05)
    p = 2 * np.pi * np.cumsum(f) / RATE
    r = np.random.default_rng(seed).normal(size=len(t))
    r = np.convolve(r, np.ones(9) / 9, 'same')
    x = np.sin(p) * np.exp(-t / d) + 0.45 * np.sin(1.59 * p) * np.exp(-t / (d * 0.5)) + 0.25 * np.sin(2.14 * p) * np.exp(-t / (d * 0.35)) + slap * r * np.exp(-t / 0.02)
    return x * np.minimum(1, t / 0.001) * np.minimum(1, (seconds - t) / 0.1)


def wood(f, l=0.25, seed=0, d=0.028):
    t = np.arange(int(l * RATE)) / RATE
    r = np.random.default_rng(seed)
    return sum(g * np.sin(2 * np.pi * f * k * t + r.random()) * np.exp(-t / (d / k ** 0.6)) for k, g in ((1, 1), (2.42, 0.5), (4.1, 0.25))) + 0.4 * r.normal(size=len(t)) * np.exp(-t / 0.003)


def deer_scarer():
    """Eight seconds: water fills the bamboo, it tips, and falls back on its stone. In step with its animation."""
    n = 8 * RATE
    out = np.zeros(n)
    t = np.arange(n) / RATE
    fill = noise(n, lambda f: np.exp(-((np.log2(f / 900)) / 0.9) ** 2), 8) * np.interp(t, [0, 0.3, 4.6, 5.0, 8], [0.05, 0.05, 0.075, 0.03, 0.05])
    r = np.random.default_rng(9)
    out += fill
    for _ in range(60):
        a = r.uniform(0, 5)
        l = 0.05
        q = np.arange(int(l * RATE)) / RATE
        put(out, a, 0.10 * np.sin(2 * np.pi * (500 + 130 * a) * (1 + 5 * q) * q) * np.sin(np.pi * q / l) ** 2)
    pour = np.exp(-((t - 5.6) / 0.28) ** 2) * noise(n, lambda f: np.exp(-((np.log2(f / 1500)) / 1.2) ** 2), 10) * 0.16
    put(out, 0, pour)
    k = wood(410, 0.5, 1, 0.055)
    put(out, 6.53, k), put(out, 6.68, 0.25 * k)
    return out


def chimes():
    n = 12 * RATE
    out = np.zeros(n)
    r = np.random.default_rng(12)
    t = np.arange(int(2.6 * RATE)) / RATE
    for a in (0.4, 0.75, 2.9, 3.05, 5.6, 7.2, 7.45, 7.5, 10.1):
        f = r.choice((2093, 2349, 2637, 3136))
        put(out, a, r.uniform(0.4, 1) * (np.sin(2 * np.pi * f * t) + 0.4 * np.sin(2 * np.pi * 2.76 * f * t) * np.exp(-t / 0.2)) * np.exp(-t / 0.7) * np.minimum(1, t / 0.001))
    return out


def evening():
    """Surround sound in first-order ambisonics (W, Y, Z, X, N3D): wind and crickets."""
    sec = 12
    n = sec * RATE
    t = np.arange(n) / RATE
    ch = np.zeros((4, n))

    def place(x, azimuth, elevation=0.0):
        a, e = np.asarray(azimuth), elevation
        ch[0] += x
        ch[1] += np.sqrt(3) * x * np.sin(a) * np.cos(e)
        ch[2] += np.sqrt(3) * x * np.sin(e)
        ch[3] += np.sqrt(3) * x * np.cos(a) * np.cos(e)
    for i in range(3):
        w = noise(n, lambda f: np.exp(-((np.log2(f / 260)) / 1.3) ** 2), 20 + i) * (0.6 + 0.4 * np.sin(2 * np.pi * (i + 1) * t / sec + i * 2))
        place(0.10 * w, 2 * np.pi * (t / sec + i / 3))
    for i, (f, az, rate, on) in enumerate(((4150, 0.9, 19, 1.5), (3720, 2.6, 23, 2.0), (4480, -1.7, 21, 1.2), (3300, -0.5, 16, 3.0))):
        trill = np.clip(np.sin(2 * np.pi * rate * t), 0, 1) ** 1.5
        phrase = np.clip(3 * np.sin(2 * np.pi * t / on + i), 0, 1)
        place(0.045 * np.sin(2 * np.pi * f * t + 0.6 * np.sin(2 * np.pi * 40 * t)) * trill * phrase, az, 0.05)
    return ch


# ---------------------------------------------------------------- parts of the same piece for other places
# They have the key, the pace and the length of the koto and start together with it, so any mix of them fits.
BEAT, BARS = 0.78, 16
HIGH = """E5 3 F5 1|E5 4|- 2 E5 2|- 2 E5 1 C5 1|E5 4|A5 2 F5 2|E5 2 C5 2|B4 4|- 2 E5 2|A5 2 F5 2|E5 3 C5 1|B4 4|- 2 E5 2|E5 1 F5 1 E5 2|F5 2 B4 2|E5 4"""
CHORDS = 'A A A A A D A E A D A E A A B E'.split()
TONES = {'A': 'A2 E3 A3 C4 E4', 'D': 'D3 F3 A3 D4 F4', 'E': 'E2 B2 E3 B3 E4', 'B': 'D3 F3 B3 D4 F4'}


def piece():
    return np.zeros(int(round(BARS * 4 * BEAT * RATE)))


def pagoda_flute():
    """Long notes of a bamboo flute above the song."""
    notes = []
    for b, bar in enumerate(HIGH.split('|')):
        t = b * 4 * BEAT
        w = bar.split()
        for n, l in zip(w[::2], w[1::2]):
            if n != '-':
                notes.append((t + 0.03, float(l) * BEAT * 0.94, hz(n)))
            t += float(l) * BEAT
    out = piece()
    put(out, 0, flute(notes, 21))
    for d, g in ((0.19, 0.20), (0.41, 0.12)):
        out = out + g * np.roll(out, int(d * RATE))
    return out


def boat_strings():
    """Soft low strings in broken chords, for the boat."""
    out = piece()
    for b, c in enumerate(CHORDS):
        n = TONES[c].split()
        for k, (at, i, g) in enumerate(((0, 0, 0.9), (1, 2, 0.5), (1.5, 3, 0.45), (2, 1, 0.6), (2.5, 4, 0.5), (3, 3, 0.4), (3.5, 2, 0.35))):
            put(out, (b * 4 + at) * BEAT + 0.012 * (k % 3), g * pluck(hz(n[i]), 2.6, 300 + b * 7 + k, bright=0.1, damp=0.994))
    s = np.fft.rfft(out)
    f = np.fft.rfftfreq(len(out), 1 / RATE)
    return np.fft.irfft(s / (1 + (f / 1700) ** 2), len(out))


def bowls():
    """Singing bowls on the first beat of every second bar, and small bells between them."""
    out = piece()
    for b in range(0, BARS, 2):
        f = hz({'A': 'A3', 'D': 'D4', 'E': 'E3', 'B': 'B3'}[CHORDS[b]])
        t = np.arange(int(7 * RATE)) / RATE
        x = sum(g * np.sin(2 * np.pi * f * k * t) * np.exp(-t / d) * (1 + 0.25 * np.sin(2 * np.pi * v * t)) for k, g, d, v in ((1, 1, 3.2, 1.1), (1.004, 0.6, 3.2, 0.7), (2.71, 0.4, 1.8, 1.7), (5.15, 0.16, 0.9, 2.3)))
        put(out, b * 4 * BEAT, x * np.minimum(1, t / 0.02) * np.minimum(1, (7 - t) / 1.5))
        t = np.arange(int(2 * RATE)) / RATE
        for i, n in enumerate(('E6', 'A6', 'B6') if b % 4 else ('A6', 'E6')):
            put(out, ((b + 1) * 4 + 2 + i * 0.5) * BEAT, 0.16 * (np.sin(2 * np.pi * hz(n) * t) + 0.4 * np.sin(2 * np.pi * 2.76 * hz(n) * t) * np.exp(-t / 0.15)) * np.exp(-t / 0.6) * np.minimum(1, t / 0.001))
    return out


# ---------------------------------------------------------------- sounds of single places
def drops(out, count, low, high, seed, g=1.0, shortest=0.02, longest=0.07):
    r = np.random.default_rng(seed)
    for _ in range(count):
        l, f = r.uniform(shortest, longest), np.exp(r.uniform(np.log(low), np.log(high)))
        q = np.arange(int(l * RATE)) / RATE
        put(out, r.random() * len(out) / RATE, g * r.uniform(0.3, 1.0) * np.sin(2 * np.pi * f * (1 + 6 * q) * q) * np.sin(np.pi * q / l) ** 2)


def brook():
    """The stream below the bridge."""
    n = 9 * RATE
    t = np.arange(n) / n
    x = 0.5 * noise(n, lambda f: np.exp(-((np.log2(f / 420)) / 1.0) ** 2), 31) * (1 + 0.3 * np.sin(2 * np.pi * 3 * t) + 0.2 * np.sin(2 * np.pi * 7 * t + 2))
    drops(x, 420, 320, 1300, 32, 1.5)
    return x


def wheel():
    """One turn of the water wheel in twelve seconds: buckets that splash, and an axle that creaks."""
    n = 12 * RATE
    x = 0.12 * noise(n, lambda f: np.exp(-((np.log2(f / 700)) / 1.2) ** 2), 41)
    r = np.random.default_rng(42)
    for i in range(16):
        q = np.arange(int(0.6 * RATE)) / RATE
        put(x, i * 0.75 + r.uniform(0, 0.06), r.uniform(0.7, 1.1) * noise(len(q), lambda f: np.exp(-((np.log2(f / 1000)) / 1.2) ** 2), 50 + i) * np.minimum(1, q / 0.05) * np.exp(-q / 0.16))
    drops(x, 120, 500, 1800, 43, 0.6)
    for a, l, f in ((1.1, 0.8, 150), (4.2, 0.55, 185), (7.1, 0.9, 140), (10.3, 0.6, 175)):  # wood that sticks and slips
        q = np.arange(int(l * RATE)) / RATE
        p = np.cumsum(f * (1 + 0.35 * np.sin(np.pi * q / l) + 0.03 * np.sin(2 * np.pi * 9 * q))) / RATE
        s = sum(np.sin(2 * np.pi * k * p) / k * (1.6 if k in (3, 4, 7) else 0.7) for k in range(1, 13))
        put(x, a, 0.5 * s * np.sin(np.pi * q / l) ** 1.5)
    return x


def bamboo_grove():
    """Leaves in the wind, and stems that knock against each other."""
    n = 12 * RATE
    t = np.arange(n) / n
    wind = np.clip(0.45 + 0.35 * np.sin(2 * np.pi * t) + 0.2 * np.sin(2 * np.pi * 3 * t + 1), 0.08, 1)
    x = 0.32 * wind ** 1.5 * noise(n, lambda f: np.exp(-((np.log2(f / 4200)) / 0.9) ** 2), 61) * (1 + 0.5 * np.clip(noise(n, lambda f: (f < 14) * 1.0, 62), -1, 2))
    for a, f, g in ((2.2, 330, 0.8), (2.45, 392, 0.45), (3.9, 294, 0.7), (6.6, 440, 0.4), (10.8, 330, 0.5), (10.98, 262, 0.7)):
        put(x, a, 1.6 * g * wood(f, 0.45, int(f), 0.06))
    return x


def bell_crickets():
    """Suzumushi: crickets that sound like tiny bells."""
    n = 10 * RATE
    out = np.zeros(n)
    for f, start, seed in ((4050, 0.3, 1), (4380, 2.1, 2), (3820, 5.4, 3)):
        for i in range(5):
            l = 0.95
            q = np.arange(int(l * RATE)) / RATE
            put(out, start + i * 1.12, (0.5 + 0.1 * seed) * np.sin(2 * np.pi * f * q) * (0.35 + 0.65 * np.clip(np.sin(2 * np.pi * 27 * q), 0, 1)) * np.sin(np.pi * q / l) ** 1.3)
    return out


def warbler():
    """Uguisu, the Japanese bush warbler: one long note, then a turn."""
    out = np.zeros(14 * RATE)
    for a, k in ((1.2, 1.0), (4.6, 1.12), (9.4, 0.94)):
        q = np.arange(int(1.6 * RATE)) / RATE
        f = k * np.interp(q, [0, 0.9, 0.95, 1.02, 1.12, 1.22, 1.6], [1750, 1780, 2500, 3300, 2300, 2900, 2050])
        put(out, a, np.interp(q, [0, 0.25, 0.85, 0.92, 0.97, 1.25, 1.45, 1.6], [0, 0.55, 0.9, 0.05, 1, 0.9, 0.2, 0]) * np.sin(2 * np.pi * np.cumsum(f) / RATE))
    return out


def streamers():
    """Cloth that flaps high in the wind."""
    n = 8 * RATE
    t = np.arange(n) / n
    x = 0.10 * noise(n, lambda f: np.exp(-((np.log2(f / 350)) / 1.2) ** 2), 71) * (1 + 0.6 * np.sin(2 * np.pi * t))
    r = np.random.default_rng(72)
    for i in range(26):
        l = r.uniform(0.10, 0.22)
        q = np.arange(int(l * RATE)) / RATE
        c = r.uniform(260, 620)
        put(x, i * 8 / 26 + r.uniform(-0.08, 0.08), r.uniform(0.25, 1.0) * noise(len(q), lambda f: np.exp(-((np.log2(f / c)) / 0.9) ** 2), 80 + i) * np.sin(np.pi * np.sqrt(q / l)) ** 2)
    return x


def write(folder):
    os.makedirs(folder, exist_ok=True)
    save(folder, 'koto', koto(), peak=0.8)
    save(folder, 'waterfall', water(), peak=0.6)
    save(folder, 'temple_bell', gong(), peak=0.85)
    save(folder, 'taiko', drum(1.6, 125, 72, 0.32, 1.1), peak=0.9)
    save(folder, 'knock', wood(720, 0.3, 3), peak=0.7)
    save(folder, 'deer_scarer', deer_scarer(), peak=0.75)
    save(folder, 'wind_bells', chimes(), peak=0.5)
    save(folder, 'evening', *evening(), peak=0.6)
    save(folder, 'pagoda_flute', pagoda_flute(), peak=0.7)
    save(folder, 'boat_strings', boat_strings(), peak=0.8)
    save(folder, 'bowls', bowls(), peak=0.7)
    save(folder, 'brook', brook(), peak=0.6)
    save(folder, 'water_wheel', wheel(), peak=0.7)
    save(folder, 'bamboo_grove', bamboo_grove(), peak=0.7)
    save(folder, 'bell_crickets', bell_crickets(), peak=0.4)
    save(folder, 'warbler', warbler(), peak=0.5)
    save(folder, 'streamers', streamers(), peak=0.6)


if __name__ == '__main__':
    write(sys.argv[1])
