# Who spoke when ("speaker 1 / speaker 2"), offline, CPU only.
#
#   speech (faster-whisper's Silero VAD) -> windows of ~WIN s -> a voice print per window
#   (3D-Speaker CAM++, ONNX, via sherpa-onnx) -> average-linkage clustering on cosine similarity
#   -> tiny clusters folded into the nearest real speaker -> lone flips smoothed away.
# Then every Whisper segment gets the speaker that covers most of it.
#
# Measured on a made-up dialog of Hebrew voices with known turns (tests/diar_eval.py).
# Needs: pip sherpa-onnx, and <install>\model-diar\speaker.onnx. Missing either -> no labels,
# the transcript is still made.

import os
import threading

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
MODEL = os.environ.get("HW_DIAR_MODEL") or os.path.join(ROOT, "model-diar", "speaker.onnx")
SR = 16000
WIN = 1.5            # seconds per voice print
THRESH = float(os.environ.get("HW_DIAR_THRESH", "0.65"))   # cosine distance that splits two speakers
MIN_SHARE = 0.04     # a "speaker" with less of the talk than this (and < MIN_SEC) is noise
MIN_SEC = 6.0
MAX_WINS = 2500
# Library-guided: a window this close to a saved person (and clearly closer than to anyone else
# saved) starts out as that person; clustering then grows those groups instead of guessing.
GUIDE_T = float(os.environ.get("HW_GUIDE_T", "0.55"))
GUIDE_MARGIN = 0.12
KEEP_KNOWN_SEC = 2.0   # a saved person who said only a sentence still keeps their own label
_lock = threading.Lock()   # one diarization at a time (shared extractor + `last`)

# v3 (overlap-aware): pyannote segmentation-3.0 (ONNX) on sliding 10 s chunks says, per 17 ms
# frame, which of up to 3 local voices talk (alone or two at once). One voice print per (chunk,
# local voice) from the frames where that voice talks ALONE; prints are clustered as above; each
# chunk's voices then get distinct global speakers; frames are rebuilt from all chunks covering
# them with the per-frame number of talkers. >= 2 talkers -> SEVERAL ("כמה דוברים").
SEG_MODEL = os.environ.get("HW_SEG_MODEL") or os.path.join(ROOT, "model-diar", "segmentation.onnx")
METHOD = os.environ.get("HW_DIAR_METHOD", "v3")
SEVERAL = -2
SEG_WIN = 160000                 # 10 s chunks (the model's training size)
SEG_HOP = 270                    # samples per output frame
SEG_STEP = float(os.environ.get("HW_SEG_STEP", "2.5"))     # seconds between chunk starts
THRESH3 = float(os.environ.get("HW_DIAR_THRESH3", "0.6"))  # cosine distance for chunk prints
MIN_CLEAN = 0.6                  # s of solo talk a local voice needs for a print
MAX_PRINTS = 3000                # long recordings get a bigger chunk step
_seg = []
last_multi = []   # the last run(): [(start, end, speaker)] with overlaps as 2 entries (tests)

_ex = []
last = {}   # the last diarize(): {"emb": {speaker: (n, dim) voice prints}} for the voice library


def seg_available():
    if not os.path.isfile(SEG_MODEL):
        return False
    try:
        import onnxruntime  # noqa: F401  (comes with faster-whisper)
        return True
    except ImportError:
        return False


def available():
    if not os.path.isfile(MODEL):
        return False
    try:
        import sherpa_onnx  # noqa: F401
        return True
    except ImportError:
        return False


def _extractor():
    if not _ex:
        import sherpa_onnx
        cfg = sherpa_onnx.SpeakerEmbeddingExtractorConfig(
            model=MODEL, num_threads=max(2, min(8, (os.cpu_count() or 4) - 1)))
        _ex.append(sherpa_onnx.SpeakerEmbeddingExtractor(cfg))
    return _ex[0]


def _windows(audio):
    from faster_whisper.vad import VadOptions, get_speech_timestamps
    regs = get_speech_timestamps(audio, VadOptions(min_silence_duration_ms=160))
    # clustering is quadratic per step: a long recording gets longer windows (<= MAX_WINS of them)
    speech = sum(r["end"] - r["start"] for r in regs) / SR
    win = max(WIN, speech / MAX_WINS)
    out = []
    for r in regs:
        a, z = r["start"], r["end"]
        if z - a < 0.4 * SR:
            continue
        n = max(1, int(round((z - a) / SR / win)))
        step = (z - a) / n
        out += [(int(a + k * step), int(a + (k + 1) * step)) for k in range(n)]
    return out


def _embed(audio, wins, progress=None):
    ex = _extractor()
    E = np.zeros((len(wins), ex.dim), np.float32)
    for i, (a, z) in enumerate(wins):
        s = ex.create_stream()
        s.accept_waveform(SR, audio[a:z])
        s.input_finished()
        v = np.asarray(ex.compute(s), np.float32)
        E[i] = v / (np.linalg.norm(v) + 1e-9)
        if progress and i % 50 == 0:
            progress(100.0 * i / len(wins))
    return E


def _cluster(E, thresh, num=None, pin=None, dur=None):
    """Average linkage on cosine similarity (Lance-Williams update), stops at 1 - thresh.
    num (how many took part): merge on to the last point where `num` clusters still hold real
    talk (>= MIN_SEC / MIN_SHARE); stray bits are folded later. pin[i] = saved person of window i
    or -1: pinned windows start as one group per person, and two people merge only last."""
    n = len(E)
    M = E @ E.T
    dur = np.ones(n) if dur is None else np.asarray(dur, float)
    pin = np.full(n, -1) if pin is None else np.asarray(pin)
    people = sorted(set(int(p) for p in pin if p >= 0))
    lab0 = np.array([people.index(p) if p >= 0 else len(people) + i for i, p in enumerate(pin)])
    _, lab0 = np.unique(lab0, return_inverse=True)   # 0..m-1, people first
    m = int(lab0.max()) + 1
    A = np.zeros((n, m), np.float32)
    A[np.arange(n), lab0] = 1
    size = A.sum(0).astype(float)
    S = (A.T @ M @ A) / np.outer(size, size)
    np.fill_diagonal(S, -np.inf)
    P = len(people)
    if P > 1:
        blk = S[:P, :P]
        blk[~np.eye(P, dtype=bool)] = -9.0   # different saved people: last resort only
    talk = np.bincount(lab0, weights=dur, minlength=m)
    bigmin = min(MIN_SEC, MIN_SHARE * dur.sum()) if num else 0
    big = int((talk >= bigmin).sum()) if num else 0
    merges, best, most = [], 0, (-1, 0)   # num: merges[:best] is the answer
    stop = 1.0 - thresh
    for _ in range(m - 1):
        k = int(np.argmax(S))
        i, j = divmod(k, m)
        if not num and S[i, j] < stop:
            break
        if S[i, j] == -np.inf:
            break
        merged = (size[i] * S[i] + size[j] * S[j]) / (size[i] + size[j])
        S[i], S[:, i] = merged, merged
        S[i, i] = -np.inf
        S[j], S[:, j] = -np.inf, -np.inf
        size[i] += size[j]
        if num:
            was = int(talk[i] >= bigmin) + int(talk[j] >= bigmin)
            talk[i] += talk[j]
            big += int(talk[i] >= bigmin) - was
        merges.append((i, j))
        if num and big >= num:
            best = len(merges)
        if num and big >= most[0]:
            most = (big, len(merges))   # fewer real voices than `num`: the most found
    lab = np.arange(m)
    if num and not best:
        best = most[1]
    for i, j in (merges[:best] if num else merges):
        lab[lab == j] = i
    return lab[lab0]


def _fold_small(E, lab, dur, num=None, keep=()):
    """Clusters with too little talk (a cough, a laugh, a door) join the nearest real speaker.
    With `num`: the num biggest stay. `keep`: clusters of saved people (stay if >= KEEP_KNOWN_SEC)."""
    total = dur.sum()
    talk = {c: dur[lab == c].sum() for c in set(lab)}
    if num:
        big = sorted(talk, key=talk.get, reverse=True)[:num]
    else:
        big = [c for c, t in talk.items() if t >= MIN_SEC or t >= MIN_SHARE * total]
    big += [c for c in keep if c in talk and c not in big and talk[c] >= KEEP_KNOWN_SEC and not num]
    if not big:
        big = [max(talk, key=talk.get)]
    C = {c: E[lab == c].mean(0) for c in big}
    for c in big:
        C[c] /= np.linalg.norm(C[c]) + 1e-9
    out = lab.copy()
    for i, c in enumerate(lab):
        if c not in C:
            out[i] = max(C, key=lambda b: float(E[i] @ C[b]))
    return out


def _smooth(lab, wins):
    """A single window that differs from both neighbours inside one stretch of speech is noise."""
    out = lab.copy()
    for i in range(1, len(lab) - 1):
        joined = wins[i][0] - wins[i - 1][1] < 0.3 * SR and wins[i + 1][0] - wins[i][1] < 0.3 * SR
        if joined and lab[i - 1] == lab[i + 1] != lab[i]:
            out[i] = lab[i - 1]
    return out


def _pins(E, known):
    """known [(voice id, unit centroid)] (a person may have several: one per recording condition)
    -> (people [voice id], per window the index of the person it surely is, or -1)."""
    known = [(v, c) for v, c in (known or []) if np.shape(c) == (E.shape[1],)]
    if not known:
        return [], None
    people = sorted({v for v, _ in known})
    C = np.stack([c for _, c in known]).astype(np.float32)
    col = np.array([people.index(v) for v, _ in known])
    S0 = E @ C.T
    S = np.full((len(E), len(people)), -1.0, np.float32)
    for p in range(len(people)):
        S[:, p] = S0[:, col == p].max(1)
    best = S.argmax(1)
    top = S[np.arange(len(E)), best]
    second = np.sort(S, 1)[:, -2] if len(people) > 1 else np.full(len(E), -1.0)
    return people, np.where((top >= GUIDE_T) & (top - second >= GUIDE_MARGIN), best, -1)


def _segmenter():
    if not _seg:
        import onnxruntime as ort
        so = ort.SessionOptions()
        so.intra_op_num_threads = max(2, min(8, (os.cpu_count() or 4) - 1))
        so.log_severity_level = 3
        _seg.append(ort.InferenceSession(SEG_MODEL, so, providers=["CPUExecutionProvider"]))
    return _seg[0]


# segmentation-3.0 "powerset" classes -> who talks: nobody, 1, 2, 3, 1+2, 1+3, 2+3
_PS = np.array([[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1], [1, 1, 0], [1, 0, 1], [0, 1, 1]], bool)


def _segment(audio, step, progress=None):
    """-> (chunk starts in samples, (chunks, frames, 3) bool: local voice talks in that frame)."""
    n = len(audio)
    stride = max(1, int(step * SR) // SEG_HOP) * SEG_HOP     # chunk starts on the frame grid
    starts = list(range(0, max(0, n - SEG_WIN) + stride, stride))
    pad = np.zeros(starts[-1] + SEG_WIN, np.float32)
    pad[:n] = audio
    sess = _segmenter()
    name = sess.get_inputs()[0].name
    out = []
    for b in range(0, len(starts), 32):
        x = np.stack([pad[s:s + SEG_WIN] for s in starts[b:b + 32]])[:, None, :]
        out.append(_PS[sess.run(None, {name: x})[0].argmax(-1)])
        if progress:
            progress(15.0 * (b + 32) / len(starts))
    return starts, np.concatenate(out), pad


def _runs(m):
    d = np.diff(np.concatenate([[0], m.astype(np.int8), [0]]))
    return list(zip(np.flatnonzero(d == 1), np.flatnonzero(d == -1)))


def _local_prints(pad, starts, act, progress=None):
    """One voice print per (chunk, local voice) from the frames it talks alone.
    -> (E (n, dim), owner [(chunk, local)], seconds of solo talk per print)."""
    ex = _extractor()
    solo = act.sum(-1) == 1
    jobs = []
    for c, s0 in enumerate(starts):
        for l in range(act.shape[2]):
            m = act[c, :, l] & solo[c]
            if m.sum() * SEG_HOP / SR >= MIN_CLEAN:
                jobs.append((c, l, m))
    E = np.zeros((len(jobs), ex.dim), np.float32)
    dur = np.zeros(len(jobs))
    for i, (c, l, m) in enumerate(jobs):
        s0 = starts[c]
        x = np.concatenate([pad[s0 + a * SEG_HOP:s0 + b * SEG_HOP] for a, b in _runs(m)])
        st = ex.create_stream()
        st.accept_waveform(SR, x)
        st.input_finished()
        v = np.asarray(ex.compute(st), np.float32)
        E[i] = v / (np.linalg.norm(v) + 1e-9)
        dur[i] = len(x) / SR
        if progress and i % 50 == 0:
            progress(15.0 + 80.0 * i / len(jobs))
    return E, [(c, l) for c, l, _ in jobs], dur


def _distinct(E, idx, lab, cents):
    """Two voices of one chunk are two people: if they got the same cluster, the pairing with
    the best total similarity to distinct clusters wins."""
    import itertools
    ks = list(cents)
    if len(idx) < 2 or len({lab[i] for i in idx}) == len(idx) or len(ks) < len(idx):
        return
    S = {(i, k): float(E[i] @ cents[k]) for i in idx for k in ks}
    best = max(itertools.permutations(ks, len(idx)), key=lambda p: sum(S[i, k] for i, k in zip(idx, p)))
    for i, k in zip(idx, best):
        lab[i] = k


def _run_v3(audio, progress=None, thresh=None, num=None, known=None):
    thresh = THRESH3 if thresh is None else thresh
    dur_s = len(audio) / SR
    step = max(SEG_STEP, dur_s / (MAX_PRINTS / 2.0))
    with _lock:
        starts, act, pad = _segment(audio, step, progress)
        E, owner, dur = _local_prints(pad, starts, act, progress)
    del last_multi[:]
    if len(E) == 0:
        return [], {}, {}
    # chunks overlap: each second of talk is in SEG_WIN / step chunks, so count it once
    dur = dur * min(1.0, float(starts[1] - starts[0]) / SEG_WIN if len(starts) > 1 else 1.0)
    people, pin = _pins(E, known)
    if len(E) > 1:
        lab = _cluster(E, thresh, num, pin, dur)
    else:
        lab = np.zeros(1, int)
    who = {}
    if pin is not None:
        for c in set(lab):
            p = pin[(lab == c) & (pin >= 0)]
            if len(p):
                who[int(c)] = int(np.bincount(p).argmax())
    lab = _fold_small(E, lab, dur, num, keep=list(who))
    cents = {}
    for c in set(lab):
        v = E[lab == c].mean(0)
        cents[int(c)] = v / (np.linalg.norm(v) + 1e-9)
    by_chunk = {}
    for i, (c, l) in enumerate(owner):
        by_chunk.setdefault(c, []).append(i)
    for idx in by_chunk.values():
        _distinct(E, idx, lab, cents)
    # frames: every chunk votes for its voices' global speakers and for how many talk
    ks = sorted(cents)
    col = {k: j for j, k in enumerate(ks)}
    F = act.shape[1]
    G = starts[-1] // SEG_HOP + F
    score = np.zeros((G, len(ks)), np.float32)
    cnt = np.zeros(G, np.float32)
    cov = np.zeros(G, np.float32)
    for c, s0 in enumerate(starts):
        o = s0 // SEG_HOP
        cov[o:o + F] += 1
        cnt[o:o + F] += act[c].sum(-1)
    for i, (c, l) in enumerate(owner):
        o = starts[c] // SEG_HOP
        score[o:o + F, col[int(lab[i])]] += act[c, :, l]
    cov = np.maximum(cov, 1)
    score /= cov[:, None]
    n_at = np.minimum(np.rint(cnt / cov).astype(int), min(2, len(ks)))
    G = min(G, int(np.ceil(len(audio) / SEG_HOP)))
    top = np.argsort(-score, 1)
    multi = np.zeros((G, len(ks)), bool)
    for r in (0, 1):
        f = np.flatnonzero(n_at[:G] > r)
        k = top[f, r]
        ok = score[f, k] > 0
        multi[f[ok], k[ok]] = True
    ui = np.full(G, -1)
    one = n_at[:G] == 1
    ui[one] = top[:G][one, 0]
    ui[n_at[:G] >= 2] = SEVERAL
    t0 = (991 - SEG_HOP) / 2.0 / SR      # frame f is heard around f * hop + half the field

    def sec(f):
        return round(min(dur_s, f * SEG_HOP / SR + t0), 3)

    order = {}
    turns = []
    for a, z in _runs(ui != -1):
        seg = ui[a:z]
        cut = np.flatnonzero(np.diff(seg)) + 1
        for p, q in zip(np.concatenate([[0], cut]), np.concatenate([cut, [len(seg)]])):
            k = int(seg[p])
            if k >= 0:
                k = order.setdefault(ks[k], len(order))
            turns.append((sec(a + p), sec(a + q), k))
    for j, k in enumerate(ks):
        if k not in order and multi[:, j].any():
            order[k] = len(order)
    last_multi[:] = sorted((sec(a), sec(b), order[ks[j]]) for j in range(len(ks))
                           for a, b in _runs(multi[:, j]))
    emb = {order[k]: E[lab == k] for k in ks if k in order}
    known_of = {order[c]: people[p] for c, p in who.items() if c in order}
    if progress:
        progress(100.0)
    return turns, emb, known_of


def run(audio, progress=None, thresh=None, num=None, known=None, method=None):
    """-> (turns [(start_sec, end_sec, speaker)], {speaker: prints}, {speaker: voice id}).
    num = how many took part (None = find out); known = saved people [(voice id, centroid)].
    Speaker SEVERAL (-2) = people talking at once. method "v3" (overlap-aware, needs the
    segmentation model) or "v2" (windows only); default v3 when its model is there."""
    method = method or METHOD
    if method != "v2" and seg_available():
        try:
            return _run_v3(audio, progress, thresh, num, known)
        except Exception as e:   # never lose the speakers to the new path: the old one below
            print("  speakers v3 failed (%s), using v2" % (str(e).splitlines() or [repr(e)])[0][:200])
    del last_multi[:]
    with _lock:
        wins = _windows(audio)
        if len(wins) < 2:
            emb = {0: _embed(audio, wins)} if wins else {}
            return [(a / SR, z / SR, 0) for a, z in wins], emb, {}
        E = _embed(audio, wins, progress)
    people, pin = _pins(E, known)
    dur = np.array([(z - a) / SR for a, z in wins])
    lab = _cluster(E, THRESH if thresh is None else thresh, num, pin, dur)
    who = {}   # cluster -> saved person, from the pinned windows inside it (majority)
    if pin is not None:
        for c in set(lab):
            p = pin[(lab == c) & (pin >= 0)]
            if len(p):
                who[int(c)] = int(np.bincount(p).argmax())
    lab = _smooth(_fold_small(E, lab, dur, num, keep=list(who)), wins)
    order = {}
    for c in lab:
        order.setdefault(int(c), len(order))
    emb = {order[c]: E[lab == c] for c in order}
    known_of = {order[c]: people[p] for c, p in who.items() if c in order}
    turns = [(a / SR, z / SR, order[int(c)]) for (a, z), c in zip(wins, lab)]
    last_multi[:] = turns
    return turns, emb, known_of


def diarize(audio, progress=None, thresh=None, num=None, known=None):
    """-> [(start_sec, end_sec, speaker)], speakers numbered 0, 1, ... in order of first word."""
    turns, emb, known_of = run(audio, progress, thresh, num, known)
    last.clear()
    last.update(emb=emb, known=known_of)
    return turns


def embed_ranges(audio, ranges, cap=200):
    """Voice prints of the speech inside [(start_sec, end_sec), ...] of `audio` (enrolment:
    a passage the user picked, a sample file, or one speaker's segments). -> (n, dim), maybe n=0."""
    wins = []
    for a, z in ranges:
        a, z = max(0, int(a * SR)), min(len(audio), int(z * SR))
        if z - a < int(0.4 * SR):
            continue
        for wa, wz in _windows(audio[a:z]):
            wins.append((a + wa, a + wz))
    if len(wins) > cap:
        wins = [wins[int(i)] for i in np.linspace(0, len(wins) - 1, cap)]
    if not wins:
        return np.zeros((0, _extractor().dim), np.float32)
    return _embed(audio, wins)


def assign(segs, turns):
    """Speaker of each (start, end, text) segment: the one heard most inside it; a segment with
    no voice print in it takes the nearest one. None when there is only one speaker."""
    real = {s for _, _, s in turns if s >= 0}
    if len(real) < 2:
        return None   # one voice (+ maybe "several" bits, which then can only be that voice)
    out = []
    for seg in segs:
        a, z = seg[0], seg[1]
        cover = {}
        for ta, tz, s in turns:
            o = min(z, tz) - max(a, ta)
            if o > 0:
                cover[s] = cover.get(s, 0) + o
        if cover:
            out.append(max(cover, key=cover.get))
        else:
            mid = (a + z) / 2
            out.append(min(turns, key=lambda t: abs((t[0] + t[1]) / 2 - mid))[2])
    return out


SPLIT_SEC = 1.0   # a speaker change inside a Whisper segment splits it if both sides last this long


def split_at_turns(segs, words, turns):
    """Whisper segments that hold a clear change of speaker (by the word times) are cut in two
    (or more) at the word where the speaker changes. Only segments whose words line up one to one
    with the text are touched. -> new [(start, end, text)]."""
    if not words or len({s for _, _, s in turns if s >= 0}) < 2:
        return list(segs)
    T = sorted(turns)
    starts = np.array([t[0] for t in T])

    def who(a, z):
        cover = {}
        i = max(0, int(np.searchsorted(starts, a)) - 50)
        for ta, tz, s in T[i:]:
            if ta >= z:
                break
            o = min(z, tz) - max(a, ta)
            if o > 0:
                cover[s] = cover.get(s, 0) + o
        return max(cover, key=cover.get) if cover else None

    W = sorted(words, key=lambda w: w[0])
    wst = np.array([w[0] for w in W])
    out = []
    for seg in segs:
        a, z, text = seg[0], seg[1], seg[2]
        toks = str(text).split()
        i0, i1 = int(np.searchsorted(wst, a - 0.25)), int(np.searchsorted(wst, z + 0.05))
        mine = W[i0:i1]
        if len(mine) != len(toks) or len(toks) < 4:
            out.append(tuple(seg[:3]))
            continue
        lab = [who(w[0], w[1]) for w in mine]
        for k in range(len(lab)):              # words with no label take the one before
            if lab[k] is None:
                lab[k] = lab[k - 1] if k else next((x for x in lab if x is not None), None)
        runs = []                              # [first word, last word, label]
        for k, s in enumerate(lab):
            if runs and runs[-1][2] == s:
                runs[-1][1] = k
            else:
                runs.append([k, k, s])
        changed = True
        while changed and len(runs) > 1:       # short runs join the longer neighbour
            changed = False
            for r, (p, q, s) in enumerate(runs):
                if mine[q][1] - mine[p][0] >= SPLIT_SEC and q - p >= 1:
                    continue
                nb = [x for x in (r - 1, r + 1) if 0 <= x < len(runs)]
                t = max(nb, key=lambda x: mine[runs[x][1]][1] - mine[runs[x][0]][0])
                runs[t][0], runs[t][1] = min(runs[t][0], p), max(runs[t][1], q)
                del runs[r]
                merged = []
                for x in runs:
                    if merged and merged[-1][2] == x[2]:
                        merged[-1][1] = x[1]
                    else:
                        merged.append(x)
                runs, changed = merged, True
                break
        if len(runs) < 2:
            out.append(tuple(seg[:3]))
            continue
        for r, (p, q, s) in enumerate(runs):
            out.append((a if r == 0 else float(mine[p][0]), z if r == len(runs) - 1 else float(mine[q][1]),
                        " ".join(toks[p:q + 1])))
    return out


def count(spk):
    return (len({s for s in spk if s >= 0}) or 1) if spk else 1
