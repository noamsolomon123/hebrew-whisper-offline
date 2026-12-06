# Editor helpers: waveform peaks, cuts (removed time ranges, non-destructive), export of the
# kept audio (wav always; mp3 when PyAV has an mp3 encoder).

import hashlib
import json
import os
import wave

import numpy as np

SR = 16000
MIN_CUT = 0.01


def merge_cuts(cuts, duration=None):
    """[[s, e], ...] -> sorted, clamped to [0, duration], overlapping/touching ranges merged."""
    rs = []
    for c in cuts or []:
        try:
            s, e = float(c[0]), float(c[1])
        except (TypeError, ValueError, IndexError):
            continue
        if not (np.isfinite(s) and np.isfinite(e)):
            continue
        s, e = min(s, e), max(s, e)
        s = max(0.0, s)
        if duration is not None:
            e = min(float(duration), e)
        if e - s >= MIN_CUT:
            rs.append([s, e])
    rs.sort()
    out = []
    for s, e in rs:
        if out and s <= out[-1][1] + MIN_CUT:
            out[-1][1] = max(out[-1][1], e)
        else:
            out.append([s, e])
    return [[round(s, 3), round(e, 3)] for s, e in out]


def kept(cuts, duration):
    """The ranges that stay, complement of the cuts inside [0, duration]."""
    out, t = [], 0.0
    for s, e in merge_cuts(cuts, duration):
        if s > t:
            out.append([t, s])
        t = max(t, e)
    if duration > t:
        out.append([t, float(duration)])
    return out


def is_cut(a, z, cuts):
    """A segment [a, z] counts as cut when more than half of it is inside the cuts."""
    if not cuts or z <= a:
        return any(s <= a <= e for s, e in cuts or [])
    o = sum(max(0.0, min(z, e) - max(a, s)) for s, e in cuts)
    return o > 0.5 * (z - a)


def keep_segments(segs, spk, cuts):
    """(segments, spk) without the cut segments (for text exports and the AI)."""
    if not cuts:
        return segs, spk
    idx = [i for i, s in enumerate(segs) if not is_cut(s[0], s[1], cuts)]
    return [segs[i] for i in idx], ([spk[i] for i in idx] if spk and len(spk) == len(segs) else spk)


def decode(path, sr=SR):
    from faster_whisper.audio import decode_audio
    return decode_audio(path, sampling_rate=sr)


def peaks(path, n=2000, cache_dir=None):
    """-> {"duration", "peaks": [[min, max], ...]} (n buckets, -1..1), cached as json."""
    n = max(10, min(int(n), 20000))
    st = os.stat(path)
    key = hashlib.sha1(("%s|%d|%d|%d" % (os.path.abspath(path), st.st_size, int(st.st_mtime), n))
                       .encode("utf-8")).hexdigest()[:16]
    cp = None
    if cache_dir:
        stem = os.path.splitext(os.path.basename(path))[0][:60]
        cp = os.path.join(cache_dir, "%s.%s.peaks.json" % (stem, key))
        try:
            with open(cp, encoding="utf-8") as f:
                return json.load(f)
        except (OSError, ValueError):
            pass
    a = decode(path)
    dur = len(a) / float(SR)
    if len(a) == 0:
        pk = [[0.0, 0.0]] * n
    else:
        edges = np.linspace(0, len(a), n + 1).astype(np.int64)
        pk = []
        for i in range(n):
            x = a[edges[i]:max(edges[i + 1], edges[i] + 1)]
            pk.append([round(float(x.min()), 4), round(float(x.max()), 4)])
    d = {"duration": round(dur, 3), "peaks": pk}
    if cp:
        os.makedirs(cache_dir, exist_ok=True)
        with open(cp + ".tmp", "w", encoding="utf-8") as f:
            json.dump(d, f)
        os.replace(cp + ".tmp", cp)
    return d


def _decode_native(path):
    """-> (int16 array (n, ch), sample rate) at the file's own rate, mono or stereo."""
    import av
    with av.open(path) as c:
        st = next(s for s in c.streams if s.type == "audio")
        rate = st.codec_context.sample_rate or 44100
        ch = min(2, st.codec_context.channels or 1)
        rs = av.AudioResampler(format="s16", layout="stereo" if ch == 2 else "mono", rate=rate)
        parts = []
        for fr in c.decode(st):
            for o in rs.resample(fr):
                parts.append(o.to_ndarray().reshape(-1, ch))
        for o in rs.resample(None):
            parts.append(o.to_ndarray().reshape(-1, ch))
    data = np.concatenate(parts) if parts else np.zeros((0, ch), np.int16)
    return data.astype(np.int16), rate


def has_mp3():
    try:
        import av
        av.codec.Codec("libmp3lame", "w")
        return True
    except Exception:
        return False


def export(path, cuts, out_path, fmt="wav", clean=False):
    """Writes the kept parts of `path` to out_path (.wav / .mp3). -> (out_path, fmt, seconds).
    mp3 without an encoder falls back to wav (the returned fmt says which). clean: noise cleaning."""
    data, rate = _decode_native(path)
    if clean:
        import denoise
        data = denoise.clean_pcm(data, rate)
    dur = len(data) / float(rate)
    parts = [data[int(round(s * rate)):int(round(e * rate))] for s, e in kept(cuts, dur)]
    out = np.concatenate(parts) if parts else np.zeros((0, data.shape[1]), np.int16)
    if fmt == "mp3" and not has_mp3():
        fmt = "wav"
    out_path = os.path.splitext(out_path)[0] + "." + fmt
    tmp = out_path + ".part"
    if fmt == "wav":
        with wave.open(tmp, "wb") as w:
            w.setnchannels(out.shape[1])
            w.setsampwidth(2)
            w.setframerate(rate)
            w.writeframes(out.tobytes())
    else:
        _write_mp3(out, rate, tmp)
    os.replace(tmp, out_path)
    return out_path, fmt, len(out) / float(rate)


def _write_mp3(pcm, rate, path):
    import av
    ch = pcm.shape[1]
    layout = "stereo" if ch == 2 else "mono"
    with av.open(path, "w", format="mp3") as c:
        st = c.add_stream("libmp3lame", rate=rate)
        st.layout = layout
        st.bit_rate = 192000
        step = 1152 * 8
        for i in range(0, len(pcm), step):
            chunk = np.ascontiguousarray(pcm[i:i + step].reshape(1, -1))   # s16 packed
            fr = av.AudioFrame.from_ndarray(chunk, format="s16", layout=layout)
            fr.sample_rate = rate
            for p in st.encode(fr):
                c.mux(p)
        for p in st.encode(None):
            c.mux(p)
