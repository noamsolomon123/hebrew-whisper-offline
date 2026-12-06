# Speaker-separation bake-off: other embedding models (A) and sherpa-onnx's full
# OfflineSpeakerDiarization with pyannote segmentation (B), against the app's pipeline.
#
#   python -X utf8 tests/diar_compare.py                    # everything (~30-60 min on CPU)
#   python -X utf8 tests/diar_compare.py --quick            # 3 dialogs per mode, smoke test
#   python -X utf8 tests/diar_compare.py --only-a --no-library --models campplus,eres2netv2
#   options: --models / --seg-emb (names below or name=path), --emb-thresh, --seg-thresh,
#            --voice-thresh, --modes clean,hard, --no-library, --only-a, --only-b, --out x.json
#
# Models are read from C:\dev\hw2-models (env HW2_MODELS); nothing under app/ is changed:
# diarize.MODEL is swapped at run time and the app's own windows/cluster/fold/smooth are reused.
#
# Dialogs: the 7 CASES of diar_eval.py, twice:
#   clean - diar_eval.build() as is (TTS voices, light noise)
#   hard  - same voices + per-speaker level (-12..0 dB), 30% very short turns (0.5-1.2 s),
#           20% overlaps (0.5-1.5 s, both voices at once), per-speaker room reverb (synthetic
#           RT60 0.35-0.7 s), phone (300-3400 Hz) or laptop (120-7000 Hz) band-pass,
#           pink+babble-ish noise at 10-15 dB SNR.
# Scores:
#   frames - share of all true speech (50 ms frames) given a right speaker after the best
#            one-to-one label match; frames with no label take the nearest label (as assign()
#            does for transcript segments); in an overlap either true voice counts as right.
#   count  - dialogs whose number of found speakers is wrong.
#   library- test_audio_voices_eval.py's task (enrol 6 voices from clean meeting 1, find them in
#            meeting 2) with meeting 2 clean and hard: right / wrong / missed / unknown-named.
#   cpu    - seconds of CPU wall time per minute of audio (8 threads like the app).

import argparse
import itertools
import json
import os
import random
import sys
import tempfile
import time

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "app"))
sys.path.insert(0, HERE)
import diarize  # noqa: E402
import voices  # noqa: E402
from diar_eval import CASES, VOICES, build  # noqa: E402
from faster_whisper.audio import decode_audio  # noqa: E402

SR = 16000
ROOT = os.environ.get("HW2_MODELS", r"C:\dev\hw2-models")
EMB = {
    "campplus": "3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx",   # = app today
    "eres2netv2": "3dspeaker_speech_eres2netv2_sv_zh-cn_16k-common.onnx",
    "wespeaker-r34": "wespeaker_en_voxceleb_resnet34_LM.onnx",
    "wespeaker-campp": "wespeaker_en_voxceleb_CAM++_LM.onnx",
    "wespeaker-r293": "wespeaker_en_voxceleb_resnet293_LM.onnx",
    "titanet-s": "nemo_en_titanet_small.onnx",
}
SEG = {
    "pyannote3": r"seg\sherpa-onnx-pyannote-segmentation-3-0\model.onnx",
    "reverb1": r"seg\sherpa-onnx-reverb-diarization-v1\model.onnx",   # non-production licence
}
LIB_VOICES = [   # = test_audio_voices_eval.VOICES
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
THREADS = max(2, min(8, (os.cpu_count() or 4) - 1))


def path_of(spec, table):
    name, _, p = spec.partition("=")
    return name, (p or os.path.join(ROOT, "emb" if table is EMB else "", table[name]))


# ---------------------------------------------------------------- hard dialogs
def _bandpass(x, lo, hi):
    f = np.fft.rfft(x)
    hz = np.fft.rfftfreq(len(x), 1 / SR)
    g = 1 / np.sqrt(1 + (lo / np.maximum(hz, 1)) ** 4) / np.sqrt(1 + (hz / hi) ** 8)   # ~2nd/4th order
    return np.fft.irfft(f * g, len(x)).astype(np.float32)


def _room_ir(rnd, rt60):
    n = int(rt60 * SR)
    t = np.arange(n) / SR
    tail = rnd.standard_normal(n) * np.exp(-6.9 * t / rt60)
    tail[: int(0.003 * SR)] = 0
    ir = tail * 0.25
    ir[0] = 1.0
    ir[int(rnd.uniform(0.002, 0.008) * SR)] += 0.5    # one early reflection
    return (ir / np.sqrt((ir ** 2).sum())).astype(np.float32)


def _conv(x, h):
    n = len(x) + len(h) - 1
    m = 1 << (n - 1).bit_length()
    return np.fft.irfft(np.fft.rfft(x, m) * np.fft.rfft(h, m), m)[:n].astype(np.float32)


def _pink(rnd, n):
    f = np.fft.rfft(rnd.standard_normal(n))
    hz = np.fft.rfftfreq(n, 1 / SR)
    f /= np.sqrt(np.maximum(hz, 20))
    x = np.fft.irfft(f, n)
    return (x / (x.std() + 1e-9)).astype(np.float32)


def build_hard(srcs, seed):
    """-> audio, truth [(start, end, speaker)] (turns may overlap)."""
    rnd = random.Random(seed)
    nrg = np.random.default_rng(seed)
    n = len(srcs)
    gain = [10 ** (rnd.uniform(-12, 0) / 20) for _ in range(n)]
    irs = [_room_ir(nrg, rnd.uniform(0.35, 0.7)) for _ in range(n)]
    pos = [0] * n
    placed, truth, t, last, prev_end = [], [], 0.0, -1, 0.0
    for _ in range(max(14, 14 * n)):
        k = rnd.choice([i for i in range(n) if i != last] or [0])
        last = k
        r = rnd.random()
        sec = rnd.uniform(0.5, 1.2) if r < 0.3 else rnd.choice([rnd.uniform(1.2, 2.5), rnd.uniform(2.5, 7.0)])
        L = int(sec * SR)
        a = srcs[k]
        if pos[k] + L > len(a):
            pos[k] = 0
        chunk = a[pos[k]:pos[k] + L] * gain[k] * 10 ** (rnd.uniform(-2, 2) / 20)
        pos[k] += L
        if truth and n > 1 and rnd.random() < 0.2:          # talk over the previous turn
            prev_len = truth[-1][1] - truth[-1][0]
            start = max(truth[-1][0] + 0.2, prev_end - min(rnd.uniform(0.5, 1.5), prev_len - 0.2))
        else:
            start = prev_end + rnd.uniform(0.1, 0.6)
        placed.append((int(start * SR), k, chunk))
        truth.append((start, start + len(chunk) / SR, k))
        prev_end = max(prev_end, start + len(chunk) / SR)
    total = int((prev_end + 1.0) * SR) + max(len(h) for h in irs)
    audio = np.zeros(total, np.float32)
    for s, k, chunk in placed:
        w = _conv(chunk.astype(np.float32), irs[k])
        audio[s:s + len(w)] += w
    lo, hi = (300, 3400) if seed % 2 else (120, 7000)
    audio = _bandpass(audio, lo, hi)
    mask = np.zeros(total, bool)
    for a, z, _ in truth:
        mask[int(a * SR):int(z * SR)] = True
    p_speech = float((audio[mask] ** 2).mean())
    snr = rnd.uniform(10, 15)
    noise = _pink(nrg, total) + 0.5 * _bandpass(_pink(nrg, total), 300, 3000) * (
        1 + 0.5 * np.sin(np.arange(total) / SR * 2 * np.pi * 3.1)).astype(np.float32)
    noise = _bandpass(noise, lo, hi)
    noise *= np.sqrt(p_speech / 10 ** (snr / 10) / (noise ** 2).mean())
    audio += noise
    audio *= 0.5 / max(1e-6, float(np.abs(audio).max()))
    return audio.astype(np.float32), truth


# ---------------------------------------------------------------- scoring
STEP = 0.05


def _frames_sets(intervals, nf):
    out = [set() for _ in range(nf)]
    for a, z, k in intervals:
        for i in range(max(0, int(a / STEP)), min(nf, int(z / STEP))):
            out[i].add(k)
    return out


def score(truth, turns, dur):
    """-> share of true-speech frames with a right speaker (best 1:1 label match)."""
    nf = int(dur / STEP) + 2
    T = _frames_sets(truth, nf)
    H = _frames_sets(turns, nf)
    have = np.array([i for i in range(nf) if H[i]])
    if not len(have):
        return 0.0
    idx = [i for i in range(nf) if T[i]]
    for i in idx:                                     # unlabelled speech -> nearest label
        if not H[i]:
            H[i] = H[int(have[np.argmin(np.abs(have - i))])]
    hs = sorted({h for i in idx for h in H[i]})
    ts = sorted({t for i in idx for t in T[i]})
    Hm = np.array([[h in H[i] for h in hs] for i in idx], bool)
    Tm = np.array([[t in T[i] for t in ts] for i in idx], bool)
    if len(hs) > 12:                                  # tiny extra clusters cannot win a match
        keep = np.argsort(-Hm.sum(0))[:12]
        hs, Hm = [hs[k] for k in keep], Hm[:, keep]
    C = Hm.T.astype(np.int64) @ Tm.astype(np.int64)
    r = min(len(hs), len(ts))
    cand = []
    for tsel in itertools.combinations(range(len(ts)), r):
        for hsel in itertools.permutations(range(len(hs)), r):
            cand.append((int(C[list(hsel), list(tsel)].sum()), hsel, tsel))
    cand.sort(key=lambda c: -c[0])
    best = 0
    for ub, hsel, tsel in cand[:30]:                  # matrix score is an upper bound (overlaps)
        if ub <= best:
            break
        best = max(best, int((Hm[:, list(hsel)] & Tm[:, list(tsel)]).any(1).sum()))
    return best / len(idx)


# ---------------------------------------------------------------- option A
def use_model(path):
    diarize.MODEL = path
    diarize._ex.clear()


def a_embed(audio):
    t0 = time.time()
    wins = diarize._windows(audio)
    E = diarize._embed(audio, wins)
    return wins, E, time.time() - t0


def a_turns(wins, E, th):
    if len(wins) < 2:
        return [(a / SR, z / SR, 0) for a, z in wins]
    lab = diarize._cluster(E, th)
    dur = np.array([(z - a) / SR for a, z in wins])
    lab = diarize._smooth(diarize._fold_small(E, lab, dur), wins)
    return [(a / SR, z / SR, int(c)) for (a, z), c in zip(wins, lab)]


# ---------------------------------------------------------------- option B
def b_make(seg_path, emb_path, th):
    import sherpa_onnx as so
    cfg = so.OfflineSpeakerDiarizationConfig(
        segmentation=so.OfflineSpeakerSegmentationModelConfig(
            pyannote=so.OfflineSpeakerSegmentationPyannoteModelConfig(model=seg_path),
            num_threads=THREADS),
        embedding=so.SpeakerEmbeddingExtractorConfig(model=emb_path, num_threads=THREADS),
        clustering=so.FastClusteringConfig(num_clusters=-1, threshold=th),
        min_duration_on=0.3, min_duration_off=0.5)
    if not cfg.validate():
        raise RuntimeError("bad diarization config")
    return so.OfflineSpeakerDiarization(cfg)


def b_turns(sd, audio):
    t0 = time.time()
    res = sd.process(audio).sort_by_start_time()
    return [(s.start, s.end, s.speaker) for s in res], time.time() - t0


# ---------------------------------------------------------------- library task
def library(model_path, clus_th, voice_ths, hard):
    from test_audio_voices_eval import clusters_by_truth
    use_model(model_path)
    old = diarize.THRESH
    diarize.THRESH = clus_th
    try:
        srcs = [decode_audio(v, sampling_rate=SR) for v in LIB_VOICES if os.path.isfile(v)]
        n = len(srcs)
        h1 = [a[:len(a) // 2] for a in srcs]
        h2 = [a[len(a) // 2:] for a in srcs]
        lib = voices.Library(tempfile.mkdtemp(prefix="hw_cmp_voices_"))
        for i in range(min(ENROLLED, n)):
            j = (i + 1) % n
            audio, truth = build([h1[i], h1[j]], 100 + i)
            truth = [(a, z, (i, j)[k]) for a, z, k in truth]
            cl = clusters_by_truth(audio, truth)
            if i in cl:
                lib.add("v%d" % i, cl[i])
        names = {v["name"]: int(v["name"][1:]) for v in lib.list()}
        out = {}
        for mode in (["clean", "hard"] if hard else ["clean"]):
            meet2 = []
            for i in range(n):
                j = (i + 3) % n
                pair = [h2[i], h2[j]]
                audio, truth = (build_hard if mode == "hard" else build)(pair, 200 + i)
                truth = [(a, z, (i, j)[k]) for a, z, k in truth]
                meet2.append(list(clusters_by_truth(audio, truth).items()))
            rows = []
            for th in voice_ths:
                c = dict(right=0, wrong=0, missed=0, unknown_named=0, voice_thresh=th)
                for d in meet2:
                    got = lib.match({t: E for t, E in d}, th)
                    for t, _ in d:
                        m = got.get(t)
                        if t < ENROLLED:
                            if m and names[m["name"]] == t:
                                c["right"] += 1
                            elif m:
                                c["wrong"] += 1
                            else:
                                c["missed"] += 1
                        elif m:
                            c["unknown_named"] += 1
                rows.append(c)
            out[mode] = rows
        return out
    finally:
        diarize.THRESH = old


def pick_voice_thresh(lib):
    """One voice threshold for clean+hard: fewest bad names (wrong + unknown-named), then most right."""
    ths = [r["voice_thresh"] for r in lib["clean"]]

    def key(i):
        rows = [lib[m][i] for m in lib]
        return (sum(r["wrong"] + r["unknown_named"] for r in rows), -sum(r["right"] for r in rows))
    i = min(range(len(ths)), key=key)
    return {m: lib[m][i] for m in lib}


# ---------------------------------------------------------------- main
def fl(s):
    return [float(x) for x in s.split(",")]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--models", default="campplus,eres2netv2,wespeaker-r34,wespeaker-campp,titanet-s,wespeaker-r293")
    ap.add_argument("--emb-thresh", default="0.4,0.45,0.5,0.55,0.6,0.65,0.7,0.75,0.8,0.85")
    ap.add_argument("--seg", default="pyannote3")
    ap.add_argument("--seg-emb", default="campplus")
    ap.add_argument("--seg-thresh", default="0.5,0.6,0.7,0.8,0.9")
    ap.add_argument("--voice-thresh", default="0.3,0.35,0.4,0.45,0.5,0.55,0.6,0.65,0.7,0.75,0.8")
    ap.add_argument("--modes", default="clean,hard")
    ap.add_argument("--quick", action="store_true")
    ap.add_argument("--no-library", action="store_true")
    ap.add_argument("--only-a", action="store_true")
    ap.add_argument("--only-b", action="store_true")
    ap.add_argument("--out", default="")
    args = ap.parse_args()

    srcs = [decode_audio(v, sampling_rate=SR) for v in VOICES]
    modes = args.modes.split(",")
    cases = CASES[:1] + CASES[2:3] + CASES[5:6] if args.quick else CASES
    dialogs = {}
    for mode in modes:
        fn = build_hard if mode == "hard" else build
        dialogs[mode] = [(name, len(idx)) + fn([srcs[i] for i in idx], seed)
                         for name, idx, seed in cases]
        mins = sum(len(d[2]) for d in dialogs[mode]) / SR / 60
        print("%s: %d dialogs, %.1f min" % (mode, len(dialogs[mode]), mins), flush=True)
    results = {}

    def summarize(label, per_th, secs, mins, size):
        """per_th: {th: {mode: [(frames, found, true)]}} -> pick best th on mean frames over modes."""
        def mean_fr(th):
            return np.mean([np.mean([f for f, _, _ in per_th[th][m]]) for m in modes])
        best = max(per_th, key=lambda th: (round(mean_fr(th), 3), -sum(
            fo != tr for m in modes for _, fo, tr in per_th[th][m])))
        near = sorted(th for th in per_th if mean_fr(th) >= mean_fr(best) - 0.02)
        row = {"option": label, "best_thresh": best, "within_2pts": [near[0], near[-1]],
               "cpu_s_per_min": secs / mins, "model_mb": size}
        for m in modes:
            r = per_th[best][m]
            row[m + "_frames"] = 100 * np.mean([f for f, _, _ in r])
            row[m + "_count_err"] = sum(fo != tr for _, fo, tr in r)
            row[m + "_found"] = ["%d/%d" % (fo, tr) for _, fo, tr in r]
        sweep = {th: {m: round(100 * np.mean([f for f, _, _ in per_th[th][m]]), 1) for m in modes}
                 for th in sorted(per_th)}
        row["sweep"] = sweep
        print("== %s: best thresh %.2f (within 2 pts: %.2f-%.2f), %.1f CPU s / audio min, %.0f MB" % (
            label, best, near[0], near[-1], row["cpu_s_per_min"], size), flush=True)
        for m in modes:
            print("   %-5s frames %5.1f%%  count errors %d  found %s" % (
                m, row[m + "_frames"], row[m + "_count_err"], " ".join(row[m + "_found"])), flush=True)
        print("   sweep " + "  ".join("%.2f:%s" % (th, "/".join("%.1f" % v[m] for m in modes))
                                      for th, v in sweep.items()), flush=True)
        results[label] = row
        return row

    ths = fl(args.emb_thresh)
    if not args.only_b:
        for spec in args.models.split(","):
            name, p = path_of(spec, EMB)
            if not os.path.isfile(p):
                print("skip %s (no %s)" % (name, p))
                continue
            use_model(p)
            per_th = {th: {m: [] for m in modes} for th in ths}
            secs = mins = 0.0
            for m in modes:
                for cname, ntrue, audio, truth in dialogs[m]:
                    wins, E, dt = a_embed(audio)
                    secs += dt
                    mins += len(audio) / SR / 60
                    for th in ths:
                        turns = a_turns(wins, E, th)
                        per_th[th][m].append((score(truth, turns, len(audio) / SR),
                                              len({s for _, _, s in turns}), ntrue))
            row = summarize("A:" + name, per_th, secs, mins, os.path.getsize(p) / 1e6)
            if not args.no_library:
                lib = library(p, row["best_thresh"], fl(args.voice_thresh), "hard" in modes)
                best = pick_voice_thresh(lib)
                row["library"] = best
                row["library_all"] = lib
                for m, r in best.items():
                    print("   library %-5s @voice %.2f: right %d wrong %d missed %d unknown-named %d" % (
                        m, r["voice_thresh"], r["right"], r["wrong"], r["missed"], r["unknown_named"]),
                        flush=True)

    if not args.only_a:
        for seg in args.seg.split(","):
            sname, sp = seg.partition("=")[0], (seg.partition("=")[2] or os.path.join(ROOT, SEG[seg]))
            for spec in args.seg_emb.split(","):
                ename, ep = path_of(spec, EMB)
                per_th = {}
                secs = mins = 0.0
                for th in fl(args.seg_thresh):
                    sd = b_make(sp, ep, th)
                    per_th[th] = {m: [] for m in modes}
                    for m in modes:
                        for cname, ntrue, audio, truth in dialogs[m]:
                            turns, dt = b_turns(sd, audio)
                            secs += dt
                            mins += len(audio) / SR / 60
                            per_th[th][m].append((score(truth, turns, len(audio) / SR),
                                                  len({s for _, _, s in turns}), ntrue))
                size = (os.path.getsize(sp) + os.path.getsize(ep)) / 1e6
                summarize("B:%s+%s" % (sname, ename), per_th, secs, mins, size)

    if args.out:
        with open(args.out, "w", encoding="utf-8") as f:
            json.dump(results, f, indent=1, default=float)
        print("wrote", args.out)


if __name__ == "__main__":
    main()
