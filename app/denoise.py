# Noise cleaning with the ffmpeg filters inside PyAV (the audio reader already ships them, so no new library).
# Used before transcription (setting "ניקוי רעשים", 16 kHz mono float) and for the cleaned audio export
# (int16 at the file's own rate). Chain: highpass (rumble, hum, handling noise) -> afftdn (steady
# background noise: fans, air conditioning, hiss, room tone; it tracks the noise floor by itself).
import numpy as np

CHAIN = [("highpass", "f=80"), ("afftdn", "nr=12:nf=-35:tn=1")]
BLOCK = 1 << 15   # samples per frame pushed into the graph


_delays = {}


def _delay(rate):
    """The chain's latency in samples at this rate (afftdn works in windows: ~27 ms). Measured once
    with a click in quiet noise, so the cleaned audio lines up with the original to the sample."""
    if rate not in _delays:
        x = np.random.default_rng(0).normal(0, 0.01, (rate * 2, 1)).astype(np.float32)
        x[rate:rate + 200, 0] += np.hanning(200).astype(np.float32) * 0.9
        y = _filter(x, rate, "flt", "mono")[:, 0]
        _delays[rate] = max(0, int(np.argmax(np.abs(y))) - rate - 100)
    return _delays[rate]


def _run(pcm, rate, fmt, layout):
    """pcm: (n, ch) array in the frame format `fmt` (packed). -> same shape and dtype, filtered and
    shifted back by the filter latency (word times and cuts depend on exact alignment)."""
    n, ch = pcm.shape
    if n == 0:
        return pcm
    d = _delay(rate)
    padded = np.concatenate([pcm, np.zeros((d, ch), pcm.dtype)])
    res = _filter(padded, rate, fmt, layout)[d:d + n]
    if len(res) < n:
        res = np.concatenate([res, np.zeros((n - len(res), ch), pcm.dtype)])
    return res.astype(pcm.dtype)


def _filter(pcm, rate, fmt, layout):
    import av
    import av.filter
    n, ch = pcm.shape
    g = av.filter.Graph()
    src = g.add_abuffer(format=fmt, sample_rate=rate, layout=layout)
    last = src
    for name, args in CHAIN:
        f = g.add(name, args)
        last.link_to(f)
        last = f
    sink = g.add("abuffersink")
    last.link_to(sink)
    g.configure()
    out = []

    def drain():
        while True:
            try:
                fr = sink.pull()
            except (av.error.BlockingIOError, av.error.EOFError):
                return
            out.append(fr.to_ndarray().reshape(-1, ch))

    pts = 0
    for i in range(0, n, BLOCK):
        chunk = np.ascontiguousarray(pcm[i:i + BLOCK].reshape(1, -1))
        fr = av.AudioFrame.from_ndarray(chunk, format=fmt, layout=layout)
        fr.sample_rate = rate
        fr.pts = pts
        pts += chunk.shape[1] // ch
        src.push(fr)
        drain()
    src.push(None)
    drain()
    return np.concatenate(out) if out else np.zeros((0, ch), pcm.dtype)


def clean(audio, rate=16000):
    """16 kHz mono float32 (what Whisper reads) -> cleaned, same length."""
    a = np.asarray(audio, np.float32).reshape(-1, 1)
    return _run(a, rate, "flt", "mono").reshape(-1)


def clean_pcm(pcm, rate):
    """int16 (n, 1 or 2) at the file's own rate (the audio export) -> cleaned, same shape."""
    layout = "stereo" if pcm.shape[1] == 2 else "mono"
    f = np.ascontiguousarray(pcm, np.float32) / 32768.0   # the filters work in float (s16 in = silence out)
    out = _run(f, rate, "flt", layout)
    return np.clip(np.round(out * 32768.0), -32768, 32767).astype(np.int16)
