# Speaker-detection check on made-up dialogs with known turns.
#
#   python -X utf8 tests/diar_eval.py [--thresh 0.4,0.5,0.6] [--voices a.wav,b.mp3,...] [--whisper]
#
# Cuts recordings of single, different voices into turns (1-7 s, short gaps, light noise) and
# glues them into dialogs of 1-4 speakers; then scores app/diarize.py:
#   frames  - share of speech time given to the right speaker (best label matching)
#   found   - speakers found vs. speakers in the dialog
#   --whisper also transcribes and scores per Whisper segment (what the transcript shows), before
#             and after cutting segments at changes of speaker (split_at_turns).
# Voices default to Hebrew TTS samples on the dev PC; pass your own with --voices.

import argparse
import itertools
import os
import random
import sys
import time

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "app"))
import diarize  # noqa: E402
from faster_whisper.audio import decode_audio  # noqa: E402

SR = 16000
VOICES = [
    r"C:\dev\Pompii Touring Guide\docs\tts-samples\01-voice-Kore.wav",
    r"C:\dev\Pompii Touring Guide\docs\tts-samples\03-voice-Sadaltager.wav",
    r"C:\dev\kaseta\service-video\voice\lively\1_adam.mp3",
    r"C:\dev\Pompii Touring Guide\docs\tts-samples\02-voice-Sulafat.wav",
    r"C:\dev\Pompii Touring Guide\docs\tts-samples\04-voice-Achird.wav",
    r"C:\dev\kaseta\service-video\voice\lively\5_gemini_aoede.mp3",
]
CASES = [  # (name, voice indexes, seed)
    ("1 voice", [0], 1), ("2: woman+man", [0, 1], 2), ("2: man+man", [1, 2], 3),
    ("2: woman+woman", [0, 3], 4), ("3 voices", [0, 1, 2], 5), ("4 voices", [0, 1, 2, 3], 6),
    ("4 voices b", [4, 5, 2, 3], 7),
]


def build(srcs, seed):
    rnd = random.Random(seed)
    n = len(srcs)
    pos = [0] * n
    parts, truth, t, last = [], [], 0.0, -1
    for _ in range(max(12, 12 * n)):
        k = rnd.choice([i for i in range(n) if i != last] or [0])
        last = k
        L = int(rnd.choice([rnd.uniform(1.0, 2.5), rnd.uniform(2.5, 7.0), rnd.uniform(2.5, 7.0)]) * SR)
        a = srcs[k]
        if pos[k] + L > len(a):
            pos[k] = 0
        chunk = a[pos[k]:pos[k] + L] * rnd.uniform(0.5, 1.0)
        pos[k] += L
        parts.append(chunk)
        truth.append((t, t + len(chunk) / SR, k))
        t += len(chunk) / SR
        g = np.zeros(int(rnd.uniform(0.15, 0.6) * SR), np.float32)
        parts.append(g)
        t += len(g) / SR
    audio = np.concatenate(parts).astype(np.float32)
    audio += np.random.default_rng(seed).normal(0, 0.003, len(audio)).astype(np.float32)
    return audio, truth


def best_map(hyp_labels, true_labels, pairs):
    hs = sorted(set(hyp_labels))
    ts = sorted(set(true_labels))
    best, bm = -1, {}
    for perm in itertools.permutations(ts + [-9] * max(0, len(hs) - len(ts)), len(hs)):
        m = dict(zip(hs, perm))
        s = sum(w for h, tr, w in pairs if m[h] == tr)
        if s > best:
            best, bm = s, m
    return bm


def frames(truth, turns, dur, step=0.05):
    T = np.full(int(dur / step) + 2, -1)
    H = np.full_like(T, -1)
    for a, z, k in truth:
        T[int(a / step):int(z / step)] = k
    for a, z, k in turns:
        H[int(a / step):int(z / step)] = k
    m = (T >= 0) & (H >= 0)
    pairs = list(zip(H[m], T[m], [1] * int(m.sum())))
    if not pairs:
        return 0.0
    mp = best_map(list(H[m]), list(T[m]), pairs)
    return float(np.mean([mp[h] == t for h, t, _ in pairs]))


def per_segment(truth, segs, spk):
    def who(a, z):
        c = {}
        for ta, tz, k in truth:
            o = min(z, tz) - max(a, ta)
            if o > 0:
                c[k] = c.get(k, 0) + o
        return max(c, key=c.get) if c else -1
    rows = [(s, who(a, z), z - a) for (a, z, _), s in zip(segs, spk)]
    mp = best_map([r[0] for r in rows], [r[1] for r in rows], rows)
    return sum(w for h, t, w in rows if mp[h] == t) / max(1e-9, sum(w for _, _, w in rows))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--thresh", default="", help="default: the method's own")
    ap.add_argument("--method", default="", help="v3 (overlap-aware) or v2; default: what the app uses")
    ap.add_argument("--voices", default="")
    ap.add_argument("--whisper", action="store_true")
    args = ap.parse_args()
    voices = args.voices.split(",") if args.voices else VOICES
    srcs = [decode_audio(v, sampling_rate=SR) for v in voices]
    if args.whisper:
        import transcribe
    for th in [float(x) for x in args.thresh.split(",")] if args.thresh else [None]:
        tot = []
        print("threshold %s, method %s" % (th, args.method or diarize.METHOD))
        for name, idx, seed in CASES:
            if max(idx) >= len(srcs):
                continue
            audio, truth = build([srcs[i] for i in idx], seed)
            t0 = time.time()
            turns, _, _ = diarize.run(audio, thresh=th, method=args.method or None)
            dt = time.time() - t0
            found = len({s for _, _, s in turns})
            acc = frames(truth, turns, len(audio) / SR)
            line = "  %-16s %3.0fs  speakers %d found %d  frames %5.1f%%  (%.1fs)" % (
                name, len(audio) / SR, len(idx), found, 100 * acc, dt)
            if args.whisper:
                import tempfile, wave
                p = os.path.join(tempfile.gettempdir(), "diar_eval.wav")
                with wave.open(p, "wb") as w:
                    w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
                    w.writeframes((np.clip(audio, -1, 1) * 32767).astype(np.int16).tobytes())
                segs, _ = transcribe.transcribe(p, words=True)
                spk = diarize.assign(segs, turns) or [0] * len(segs)
                line += "  segments %5.1f%%" % (100 * per_segment(truth, segs, spk))
                cut = diarize.split_at_turns(segs, transcribe.state.get("words"), turns)
                spk = diarize.assign(cut, turns) or [0] * len(cut)
                line += "  split %5.1f%% (%+d)" % (100 * per_segment(truth, cut, spk), len(cut) - len(segs))
            print(line, flush=True)
            tot.append((acc, found == len(idx)))
        print("  -> mean frames %.1f%%, right count %d/%d" % (
            100 * np.mean([a for a, _ in tot]), sum(c for _, c in tot), len(tot)), flush=True)


if __name__ == "__main__":
    main()
