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

_ex = []
last = {}   # the last diarize(): {"emb": {speaker: (n, dim) voice prints}} for the voice library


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


def run(audio, progress=None, thresh=None, num=None, known=None):
    """-> (turns [(start_sec, end_sec, speaker)], {speaker: prints}, {speaker: voice id}).
    num = how many took part (None = find out); known = saved people [(voice id, centroid)]."""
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
    return [(a / SR, z / SR, order[int(c)]) for (a, z), c in zip(wins, lab)], emb, known_of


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
    if len({s for _, _, s in turns}) < 2:
        return None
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


def count(spk):
    return len(set(spk)) if spk else 1
