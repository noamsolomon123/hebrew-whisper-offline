# Voice-library check: enrol voices from "meeting 1", recognise them in "meeting 2".
#
#   python -X utf8 tests/test_audio_voices_eval.py [--thresh 0.5,0.55,...]
#
# Every TTS voice is split in two halves (different sentences). Meeting-1 dialogs (2 voices) are
# made from the first halves; the speaker cluster of voices 0..5 is enrolled into a fresh library
# (exactly what POST /api/speaker {learn:true} does). Meeting-2 dialogs are made from the second
# halves, pairing enrolled and never-enrolled voices (6..8). Per threshold:
#   right   - enrolled voice in meeting 2 got its own name
#   wrong   - a cluster got another person's name (the bad error)
#   missed  - enrolled voice left as "speaker N"
#   unknown-named - a never-enrolled voice got a name (also bad)

import argparse
import os
import sys
import tempfile

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "app"))
sys.path.insert(0, HERE)
import diarize  # noqa: E402
import voices  # noqa: E402
from diar_eval import build  # noqa: E402
from faster_whisper.audio import decode_audio  # noqa: E402

SR = 16000
VOICES = [
    r"C:\dev\Pompii Touring Guide\docs\tts-samples\01-voice-Kore.wav",
    r"C:\dev\Pompii Touring Guide\docs\tts-samples\03-voice-Sadaltager.wav",
    r"C:\dev\kaseta\service-video\voice\lively\1_adam.mp3",
    r"C:\dev\Pompii Touring Guide\docs\tts-samples\02-voice-Sulafat.wav",
    r"C:\dev\Pompii Touring Guide\docs\tts-samples\04-voice-Achird.wav",
    r"C:\dev\kaseta\service-video\voice\lively\5_gemini_aoede.mp3",
    r"C:\dev\kaseta\service-video\voice\lively\2_gemini_puck.mp3",
    r"C:\dev\kaseta\service-video\voice\lively\3_gemini_algieba.mp3",
    r"C:\dev\kaseta\service-video\voice\lively\4_gemini_fenrir.mp3",
]
ENROLLED = 6
LO, HI, NOISE = [float(x) for x in os.environ.get("HW_DEGRADE", "150,6000,0.005").split(",")]


def clusters_by_truth(audio, truth):
    """Diarize; -> {true voice: prints of the cluster that is mostly that voice}."""
    turns = diarize.diarize(audio)
    emb = diarize.last.get("emb") or {}
    cover = {}
    for a, z, k in turns:
        for ta, tz, t in truth:
            o = min(z, tz) - max(a, ta)
            if o > 0:
                cover.setdefault(k, {}).setdefault(t, 0.0)
                cover[k][t] += o
    out = {}
    for k, c in cover.items():
        t = max(c, key=c.get)
        if k in emb and (t not in out or len(emb[k]) > len(out[t])):
            out[t] = emb[k]
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--thresh", default="0.4,0.45,0.5,0.55,0.6,0.62,0.65,0.7,0.75")
    ap.add_argument("--degrade", action="store_true",
                    help="meeting 2 through another 'microphone': band-limited, more noise, quieter")
    args = ap.parse_args()
    srcs = [decode_audio(v, sampling_rate=SR) for v in VOICES if os.path.isfile(v)]
    n = len(srcs)
    h1 = [a[:len(a) // 2] for a in srcs]
    h2 = [a[len(a) // 2:] for a in srcs]
    lib = voices.Library(tempfile.mkdtemp(prefix="hw_voices_"))
    for i in range(min(ENROLLED, n)):
        j = (i + 1) % n
        audio, truth = build([h1[i], h1[j]], 100 + i)
        truth = [(a, z, (i, j)[k]) for a, z, k in truth]
        cl = clusters_by_truth(audio, truth)
        if i in cl:
            lib.add("v%d" % i, cl[i])
    print("enrolled:", [(v["name"], v["samples"]) for v in lib.list()])
    names = {v["name"]: int(v["name"][1:]) for v in lib.list()}
    meet2 = []   # [(true voice, prints)] per dialog
    for i in range(n):
        j = (i + 3) % n
        audio, truth = build([h2[i], h2[j]], 200 + i)
        if args.degrade:   # another mic: band-limited, -6 dB, noise
            f = np.fft.rfft(audio)
            hz = np.fft.rfftfreq(len(audio), 1 / SR)
            f[(hz < LO) | (hz > HI)] *= 0.05
            audio = (np.fft.irfft(f, len(audio)) * 0.5).astype(np.float32)
            audio += np.random.default_rng(i).normal(0, NOISE, len(audio)).astype(np.float32)
        truth = [(a, z, (i, j)[k]) for a, z, k in truth]
        meet2.append(list(clusters_by_truth(audio, truth).items()))
    # raw score table
    cents = lib.centroids()
    gen, imp, unk = [], [], []
    for d in meet2:
        for t, E in d:
            c = voices.centroid(E)
            for vid, (name, vc) in cents.items():
                s = float(c @ vc)
                if t < ENROLLED and names[name] == t:
                    gen.append(s)
                elif t < ENROLLED:
                    imp.append(s)
                else:
                    unk.append(s)
    print("genuine  scores: min %.3f mean %.3f  (n=%d)" % (min(gen), np.mean(gen), len(gen)))
    print("impostor scores: max %.3f mean %.3f  (n=%d)" % (max(imp), np.mean(imp), len(imp)))
    print("unknown  scores: max %.3f mean %.3f  (n=%d)" % (max(unk), np.mean(unk), len(unk)))
    for th in [float(x) for x in args.thresh.split(",")]:
        right = wrong = missed = unk_named = 0
        for d in meet2:
            got = lib.match({t: E for t, E in d}, th)
            for t, _ in d:
                m = got.get(t)
                if t < ENROLLED:
                    if m and names[m["name"]] == t:
                        right += 1
                    elif m:
                        wrong += 1
                    else:
                        missed += 1
                elif m:
                    unk_named += 1
        print("thresh %.2f  right %d  wrong %d  missed %d  unknown-named %d" % (
            th, right, wrong, missed, unk_named), flush=True)


if __name__ == "__main__":
    main()
