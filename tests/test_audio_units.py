# Unit tests for the audio part (voices, vocab, editor). No pytest needed:
#   python -X utf8 tests/test_audio_units.py

import os
import shutil
import sys
import tempfile
import traceback
import wave

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "app"))
import editor  # noqa: E402
import vocab  # noqa: E402
import voices  # noqa: E402

TMP = tempfile.mkdtemp(prefix="hw_audio_units_")


# ---------------------------------------------------------------- vocab

def test_apply_whole_word_and_prefixes():
    fx = [{"from": "רפאיל", "to": "רפאל", "count": 1}]
    assert vocab.apply("רפאיל אמר", fx) == "רפאל אמר"
    assert vocab.apply("ורפאיל ולרפאיל", fx) == "ורפאל ולרפאל"
    assert vocab.apply("רפאילי", fx) == "רפאילי"          # not inside another word
    assert vocab.apply("(רפאיל), רפאיל.", fx) == "(רפאל), רפאל."


def test_apply_short_word_no_prefix():
    fx = [{"from": "שה", "to": "שי", "count": 1}]
    assert vocab.apply("משה ושה שה", fx) == "משה ושה שי"


def test_apply_phrase_first():
    fx = [{"from": "כיפת", "to": "X", "count": 1}, {"from": "כיפת ברזל", "to": "כיפת-ברזל", "count": 1}]
    assert vocab.apply("בכיפת ברזל", fx) == "בכיפת-ברזל"


def test_diff_and_learn():
    pairs = vocab.diff("אבי כהן מרפאיל אמר שלום, להתראות", "אבי כהן מרפאל אמר שלום להתראות")
    assert pairs == [("מרפאיל", "מרפאל")], pairs
    d = vocab.learn({"terms": [], "fixes": []}, pairs)
    d = vocab.learn(d, pairs)
    assert d["fixes"] == [{"from": "מרפאיל", "to": "מרפאל", "count": 2}]
    assert vocab.diff("a b c", "a c") == []                 # a deleted word teaches nothing


def test_save_load_hotwords():
    p = os.path.join(TMP, "_vocab.json")
    d = vocab.save(p, {"terms": [" רפאל ", "כיפת ברזל", "רפאל", ""], "fixes": [{"from": "x", "to": "x"}]})
    assert d == {"terms": ["רפאל", "כיפת ברזל"], "fixes": []}
    assert vocab.load(p) == d
    assert vocab.hotwords(d) == "רפאל, כיפת ברזל"
    assert vocab.hotwords({"terms": []}) is None


def test_retime_words():
    words = [[0, 1, "שלום"], [1, 2, "רפאיל"], [2, 3, "אמר"], [5, 6, "אחר"]]
    out = vocab.retime_words(words, 0, 3, "שלום רפאל אמר היום")
    assert [w[2] for w in out] == ["שלום", "רפאל", "אמר", "היום", "אחר"], out
    assert out[1][:2] == [1, 2] and out[0][:2] == [0, 1] and out[-1] == [5, 6, "אחר"]


# ---------------------------------------------------------------- editor

def test_merge_cuts():
    m = editor.merge_cuts([[5, 7], [1, 2], [6, 9], ["x", 1], [3, 3], [-1, 0.5], [9.005, 10], [11, 20]], 15)
    assert m == [[0.0, 0.5], [1.0, 2.0], [5.0, 10.0], [11.0, 15.0]], m
    assert editor.merge_cuts([[4, 2]]) == [[2.0, 4.0]]
    assert editor.kept([[1, 2], [5, 10]], 10) == [[0.0, 1.0], [2.0, 5.0]]


def test_is_cut_keep_segments():
    cuts = [[10, 20]]
    assert editor.is_cut(11, 19, cuts) and not editor.is_cut(0, 12, cuts) and editor.is_cut(9, 18, cuts)
    segs = [[0, 5, "a"], [11, 15, "b"], [21, 25, "c"]]
    s, k = editor.keep_segments(segs, [0, 1, 0], cuts)
    assert [x[2] for x in s] == ["a", "c"] and k == [0, 0]


def _tone(path, sec, rate=44100, ch=2):
    t = np.arange(int(sec * rate)) / rate
    x = (0.3 * np.sin(2 * np.pi * 440 * t) * 32767).astype(np.int16)
    with wave.open(path, "wb") as w:
        w.setnchannels(ch)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(np.repeat(x[:, None], ch, 1).tobytes())


def test_export_and_peaks():
    src = os.path.join(TMP, "tone.wav")
    _tone(src, 10.0)
    out, fmt, sec = editor.export(src, [[1, 2.5], [8, 12]], os.path.join(TMP, "cut.wav"), "wav")
    with wave.open(out) as w:
        got = w.getnframes() / w.getframerate()
        assert w.getnchannels() == 2 and w.getframerate() == 44100
    assert abs(got - 6.5) < 0.05 and abs(sec - 6.5) < 0.05, got
    out3, fmt3, sec3 = editor.export(src, [[1, 2.5]], os.path.join(TMP, "cut.mp3"), "mp3")
    assert fmt3 == ("mp3" if editor.has_mp3() else "wav") and os.path.getsize(out3) > 1000
    d3 = len(editor.decode(out3)) / 16000
    assert abs(d3 - 8.5) < 0.1, d3     # mp3 adds encoder padding, a few ms
    pk = editor.peaks(src, 100, os.path.join(TMP, "_peaks"))
    assert len(pk["peaks"]) == 100 and abs(pk["duration"] - 10) < 0.05
    assert all(-1 <= a <= b <= 1 for a, b in pk["peaks"]) and max(b for _, b in pk["peaks"]) > 0.25
    assert len(os.listdir(os.path.join(TMP, "_peaks"))) == 1
    assert editor.peaks(src, 100, os.path.join(TMP, "_peaks")) == pk    # from the cache


def test_text_with_names():
    import transcribe
    segs = [[0, 1, "שלום"], [1, 2, "היי"], [2, 3, "מה נשמע"]]
    names = {"0": {"name": "דנה", "voice": "x", "score": 0.9}}
    assert transcribe.plain_text(segs, [0, 1, 1], names) == "דנה: שלום\n\nדובר 2: היי מה נשמע"
    assert transcribe.labeled(segs, [0, 1, 1], names)[0][2] == "דנה: שלום"
    assert transcribe.plain_text(segs, [0, 1, 1]).startswith("דובר 1: שלום")


def test_several_speakers_label():
    import diarize
    import transcribe
    segs = [[0, 1, "שלום"], [1, 2, "היי"], [2, 3, "מה נשמע"]]
    assert transcribe.plain_text(segs, [0, -2, 1]) == "דובר 1: שלום\n\nכמה דוברים: היי\n\nדובר 2: מה נשמע"
    assert transcribe.labeled(segs, [0, -2, 1])[1][2] == "(כמה דוברים): היי"
    turns = [(0, 1, 0), (1, 2, diarize.SEVERAL), (2, 3, 1)]
    assert diarize.assign([(0, 1, ""), (1.1, 1.9, ""), (2, 3, "")], turns) == [0, -2, 1]
    assert diarize.assign([(0, 3, "")], [(0, 1, 0), (1, 3, -2)]) is None   # one voice + overlap
    assert diarize.count([0, -2, 1, 1]) == 2


def test_split_at_turns():
    import diarize
    turns = [(0, 2.0, 0), (2.0, 4.0, 1), (4.0, 4.3, 0), (4.3, 6.0, 1)]
    words = [(0.1 + 0.5 * i, 0.5 + 0.5 * i, "w%d" % i, 0.9) for i in range(12)]
    segs = [(0.1, 6.0, " ".join("w%d" % i for i in range(12)))]
    out = diarize.split_at_turns(segs, words, turns)
    assert [s[2] for s in out] == ["w0 w1 w2 w3", "w4 w5 w6 w7 w8 w9 w10 w11"], out   # 0.3 s blip ignored
    assert out[0][0] == 0.1 and out[-1][1] == 6.0
    assert diarize.assign(out, turns) == [0, 1]
    assert diarize.split_at_turns([(0.1, 6.0, "a b")], words, turns) == [(0.1, 6.0, "a b")]   # words do not line up


# ---------------------------------------------------------------- voices

def _cloud(center, n, rng, spread=0.35):
    return center + spread * rng.normal(size=(n, len(center))) / np.sqrt(len(center))


def test_voices_add_cap_match():
    rng = np.random.default_rng(0)
    A, B, C = (voices._unit(rng.normal(size=192)) for _ in range(3))
    lib = voices.Library(os.path.join(TMP, "_voices"))
    va = lib.add("דני", _cloud(A, 30, rng))
    lib.add("רותי", _cloud(B, 30, rng))
    for _ in range(voices.MAX_SAMPLES // voices.PER_ADD + 2):
        lib.add(" דני ", _cloud(A, 100, rng))       # same person (spaces ignored), past the cap
    v = lib.by_name("דני")
    assert v["id"] == va["id"] and v["samples"] == voices.MAX_SAMPLES, v
    assert len(lib.list()) == 2
    m = lib.match({0: _cloud(B, 20, rng), 1: _cloud(A, 20, rng), 2: _cloud(C, 20, rng)})
    assert m[0]["name"] == "רותי" and m[1]["name"] == "דני" and 2 not in m, m
    m2 = lib.match({0: _cloud(A, 20, rng), 1: _cloud(A, 20, rng)})
    assert len(m2) == 1   # one voice -> at most one speaker
    lib.rename(va["id"], "דניאל")
    assert lib.by_name("דניאל")["id"] == va["id"]
    lib.rename(va["id"], "רותי")                    # merged into the existing voice
    assert len(lib.list()) == 1 and lib.by_name("רותי")["samples"] > 30
    lib.delete(lib.by_name("רותי")["id"])
    assert lib.list() == [] and lib.match({0: _cloud(A, 5, rng)}) == {}


def main():
    tests = [(k, f) for k, f in globals().items() if k.startswith("test_") and callable(f)]
    bad = 0
    for k, f in tests:
        try:
            f()
            print("ok   ", k)
        except Exception:
            bad += 1
            print("FAIL ", k)
            traceback.print_exc()
    shutil.rmtree(TMP, ignore_errors=True)
    print("%d/%d passed" % (len(tests) - bad, len(tests)))
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
