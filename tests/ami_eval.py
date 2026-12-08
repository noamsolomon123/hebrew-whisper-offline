# Speaker separation on REAL far-field meeting audio (AMI corpus, one table microphone).
#
#   python -X utf8 tests/ami_eval.py [--data DIR] [--meetings ES2004a,IS1009a] [--crop 900]
#                                    [--method v2,v3] [--num] [--out res.json]
#
# Data (not in git): DIR (default C:\dev\hw2-models\ami-eval) holds <meeting>.Array1-01.wav
# (groups.inf.ed.ac.uk/ami/AMICorpusMirror/amicorpus/<m>/audio/) and <meeting>.rttm
# (github.com/pyannote/AMI-diarization-setup, only_words/rttms/test/).
# The first --crop seconds of each meeting are scored.
#
# Scores (10 ms frames, no collar, overlap scored, best one-to-one speaker mapping):
#   DER = miss + FA + confusion, as a share of reference speech (a frame with 2 talkers counts 2)
#   spk   - speakers in the reference / found (labels >= 0)
#   turn  - reference speaker changes between two solo runs (one talker only, >= 0.5 s, <= 3 s
#           apart): share where the system's single label (what the transcript shows) on the
#           last / first second of the two runs differs ("several" or silence counts as a miss)
#   same  - same check for two solo runs of the SAME person around a pause or someone's overlap:
#           share the system splits (false changes; lower is better)
#   ovl P/R - frames the system marks "several speakers" vs reference frames with >= 2 talkers
#   rtf   - diarization seconds per second of audio

import argparse
import itertools
import json
import os
import sys
import time

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "app"))
import diarize  # noqa: E402

SR = 16000
STEP = 0.01
DATA = os.environ.get("AMI_DATA", r"C:\dev\hw2-models\ami-eval")
MEETINGS = "ES2004a,IS1009a,TS3003a,EN2002a,IS1009b"


def load_ref(path, crop):
    turns = []
    for ln in open(path, encoding="utf-8"):
        p = ln.split()
        if len(p) < 8 or p[0] != "SPEAKER":
            continue
        a, d, s = float(p[3]), float(p[4]), p[7]
        if a < crop:
            turns.append((a, min(crop, a + d), s))
    return turns


def grid(turns, n, names=None):
    names = names or sorted({s for _, _, s in turns})
    G = np.zeros((n, len(names)), bool)
    for a, z, s in turns:
        if s in names:
            G[int(round(a / STEP)):int(round(z / STEP)), names.index(s)] = True
    return G, names


def best_map(C):
    """C[ref, hyp] overlap -> {hyp: ref} maximising the matched total (brute force, small)."""
    nr, nh = C.shape
    keep = list(np.argsort(-C.sum(0))[:9])   # the 9 biggest hyp speakers can be matched
    best, bm = -1, {}
    if nh and nr:
        if len(keep) >= nr:
            for hs in itertools.permutations(keep, nr):
                s = sum(C[r, h] for r, h in enumerate(hs))
                if s > best:
                    best, bm = s, {h: r for r, h in enumerate(hs)}
        else:
            for rs in itertools.permutations(range(nr), len(keep)):
                s = sum(C[r, h] for h, r in zip(keep, rs))
                if s > best:
                    best, bm = s, dict(zip(keep, rs))
    return bm


def der(R, H):
    nR, nH = R.sum(1), H.sum(1)
    C = R.T.astype(np.int64) @ H.astype(np.int64)
    mp = best_map(C)
    correct = sum(C[r, h] for h, r in mp.items())
    tot = nR.sum()
    miss = np.maximum(0, nR - nH).sum()
    fa = np.maximum(0, nH - nR).sum()
    conf = np.minimum(nR, nH).sum() - correct
    return dict(der=(miss + fa + conf) / tot, miss=miss / tot, fa=fa / tot, conf=conf / tot)


def merged(turns, gap=0.5):
    out = {}
    for a, z, s in sorted(turns):
        L = out.setdefault(s, [])
        if L and a - L[-1][1] < gap:
            L[-1][1] = max(L[-1][1], z)
        else:
            L.append([a, z])
    return sorted((a, z, s) for s, L in out.items() for a, z in L)


def turn_metric(R, ui):
    """Reference solo runs (exactly one talker, >= 0.5 s; consecutive runs of one person joined
    across < 0.5 s): each pair of neighbouring runs (<= 3 s apart) is a change (two people) or a
    pause (same person). ui[frame] = label shown (-1 none, -2 several).
    -> (changes found, changes, same split, same)."""
    one = R.sum(1) == 1
    lab = np.where(one, R.argmax(1), -1)
    runs = []
    for k in range(R.shape[1]):
        m = lab == k
        d = np.diff(np.concatenate([[0], m.astype(np.int8), [0]]))
        for a, z in zip(np.flatnonzero(d == 1), np.flatnonzero(d == -1)):
            runs.append([a, z, k])
    runs.sort()
    joined = []
    for a, z, k in runs:
        if joined and joined[-1][2] == k and a - joined[-1][1] < 50:
            joined[-1][1] = z
        else:
            joined.append([a, z, k])
    runs = [r for r in joined if r[1] - r[0] >= 50]

    def side(a, z):
        v = ui[a:z]
        v = v[v != -1]
        if len(v) < 0.3 * (z - a):
            return -1          # system heard nothing there
        u, c = np.unique(v, return_counts=True)
        return int(u[c.argmax()])

    hit = n = fs = ns = 0
    for (a1, z1, s1), (a2, z2, s2) in zip(runs, runs[1:]):
        if a2 - z1 > 300:
            continue
        x = side(max(a1, z1 - 100), z1)
        y = side(a2, min(z2, a2 + 100))
        good = x >= 0 and y >= 0 and x != y
        if s1 != s2:
            n += 1
            hit += good
        else:
            ns += 1
            fs += good
    return hit, n, fs, ns


def hyp_grids(method, audio, n, num):
    """-> (H multi-label grid, ui single label per frame, seconds, speakers found)."""
    t0 = time.time()
    turns, _, _ = diarize.run(audio, num=num, method=method)
    dt = time.time() - t0
    multi = diarize.last_multi if method != "v2" else turns
    labs = sorted({s for _, _, s in multi if s >= 0})
    H, _ = grid([(a, z, s) for a, z, s in multi if s >= 0], n, labs)
    ui = np.full(n, -1)
    for a, z, s in turns:
        ui[int(round(a / STEP)):int(round(z / STEP))] = s
    return H, ui, dt, len({s for _, _, s in turns if s >= 0})


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default=DATA)
    ap.add_argument("--meetings", default=MEETINGS)
    ap.add_argument("--crop", type=float, default=900)
    ap.add_argument("--method", default="v2,v3")
    ap.add_argument("--num", action="store_true", help="tell the system how many took part")
    ap.add_argument("--out", default="")
    args = ap.parse_args()
    from faster_whisper.audio import decode_audio
    res = []
    for m in args.meetings.split(","):
        wav = os.path.join(args.data, m + ".Array1-01.wav")
        if not os.path.isfile(wav):
            print("  %s: no audio, skipped" % m)
            continue
        audio = decode_audio(wav, sampling_rate=SR)[:int(args.crop * SR)]
        n = int(len(audio) / SR / STEP) + 1
        ref = load_ref(os.path.join(args.data, m + ".rttm"), len(audio) / SR)
        R, names = grid(ref, n)
        ovl_ref = R.sum(1) >= 2
        for meth in args.method.split(","):
            H, ui, dt, found = hyp_grids(meth, audio, n, R.shape[1] if args.num else None)
            d = der(R, H)
            hit, nc, fs, ns = turn_metric(R, ui)
            ov = ui == -2
            row = dict(meeting=m, method=meth, sec=len(audio) / SR, **{k: float(v) for k, v in d.items()},
                       ref_spk=int(R.shape[1]), hyp_spk=found, turn=hit / max(1, nc), turns=nc,
                       same=fs / max(1, ns), sames=ns,
                       ovl_p=float((ov & ovl_ref).sum() / max(1, ov.sum())),
                       ovl_r=float((ov & ovl_ref).sum() / max(1, ovl_ref.sum())),
                       ovl_share=float(ovl_ref.sum() / max(1, (R.sum(1) > 0).sum())),
                       rtf=dt / (len(audio) / SR), secs=dt)
            res.append(row)
            print("  %-8s %-3s DER %5.1f%% (miss %4.1f FA %4.1f conf %4.1f)  spk %d/%d  turn %3.0f%% of %d"
                  "  same-split %3.0f%% of %d  ovl P %3.0f%% R %3.0f%%  rtf %.3f" % (
                      m, meth, 100 * row["der"], 100 * row["miss"], 100 * row["fa"], 100 * row["conf"],
                      row["ref_spk"], found, 100 * row["turn"], nc, 100 * row["same"], ns,
                      100 * row["ovl_p"], 100 * row["ovl_r"], row["rtf"]), flush=True)
    for meth in args.method.split(","):
        rs = [r for r in res if r["method"] == meth]
        if rs:
            w = np.array([r["sec"] for r in rs])
            print("  MEAN     %-3s DER %5.1f%%  conf %4.1f  turn %3.0f%%  same-split %3.0f%%  rtf %.3f  |spk err| %.1f" % (
                meth, 100 * np.average([r["der"] for r in rs], weights=w),
                100 * np.average([r["conf"] for r in rs], weights=w),
                100 * np.mean([r["turn"] for r in rs]), 100 * np.mean([r["same"] for r in rs]),
                np.mean([r["rtf"] for r in rs]), np.mean([abs(r["hyp_spk"] - r["ref_spk"]) for r in rs])))
    if args.out:
        json.dump(res, open(args.out, "w"), indent=1)


if __name__ == "__main__":
    main()
