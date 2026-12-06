# End-to-end check of the audio part through HTTP, on a private server.
#
#   python -X utf8 tests/test_audio_e2e.py
#
# Env needed: HW_MODEL_DIR (Whisper model), HW_DIAR_MODEL (speaker.onnx). Starts app/server.py on
# HW_PORT (default 8801) with a fresh HW_OUT, and stops it at the end (by PID).

import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.parse
import urllib.request
import wave

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
APP = os.path.join(HERE, "..", "app")
sys.path.insert(0, APP)
sys.path.insert(0, HERE)
from diar_eval import build  # noqa: E402
from faster_whisper.audio import decode_audio  # noqa: E402

PORT = int(os.environ.get("HW_PORT", "8801"))
BASE = "http://127.0.0.1:%d" % PORT
SR = 16000
A = r"C:\dev\Pompii Touring Guide\docs\tts-samples\01-voice-Kore.wav"
B = r"C:\dev\Pompii Touring Guide\docs\tts-samples\03-voice-Sadaltager.wav"
C = r"C:\dev\kaseta\service-video\voice\lively\1_adam.mp3"
SAMPLE = os.path.join(HERE, "sample-he.mp3")
results = []


def check(name, ok, info=""):
    ok = bool(ok)
    results.append(ok)
    print("%s  %s  %s" % ("PASS" if ok else "FAIL", name, info), flush=True)


def req(method, path, body=None, raw=None, ctype="application/json"):
    data = raw if raw is not None else (json.dumps(body).encode("utf-8") if body is not None else None)
    r = urllib.request.Request(BASE + path, data=data, method=method,
                               headers={"X-HW": "1", "Content-Type": ctype})
    try:
        with urllib.request.urlopen(r, timeout=600) as f:
            out = f.read()
            ct = f.headers.get("Content-Type", "")
            return f.status, (json.loads(out) if "json" in ct else (out, dict(f.headers)))
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}")


def wav(path, audio):
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes((np.clip(audio, -1, 1) * 32767).astype(np.int16).tobytes())


def wait_done(jid, limit=900):
    t0 = time.time()
    while time.time() - t0 < limit:
        _, j = req("GET", "/api/job?id=" + jid)
        if j.get("state") in ("done", "error"):
            return j
        time.sleep(1)
    raise TimeoutError(jid)


def who(seg, truth):
    c = {}
    for a, z, k in truth:
        o = min(seg[1], z) - max(seg[0], a)
        if o > 0:
            c[k] = c.get(k, 0) + o
    return max(c, key=c.get) if c else None


def spk_of(job, truth, voice):
    """The speaker number whose segments are mostly `voice` (by talk time)."""
    t = {}
    for seg, k in zip(job["segments"], job["spk"] or [0] * len(job["segments"])):
        if who(seg, truth) == voice:
            t[k] = t.get(k, 0) + seg[1] - seg[0]
    return max(t, key=t.get) if t else None


def upload(path, name):
    with open(path, "rb") as f:
        st, d = req("POST", "/api/upload?name=" + urllib.parse.quote(name), raw=f.read(),
                    ctype="application/octet-stream")
    assert st == 200, d
    return d["id"]


def main():
    out = tempfile.mkdtemp(prefix="hw2_out_audio_")
    tmp = tempfile.mkdtemp(prefix="hw2_e2e_")
    env = dict(os.environ, HW_OUT=out, HW_PORT=str(PORT), HW_NO_BROWSER="1")
    log = open(os.path.join(tmp, "server.log"), "w", encoding="utf-8")
    proc = subprocess.Popen([sys.executable, "-X", "utf8", os.path.join(APP, "server.py")],
                            cwd=os.path.join(HERE, ".."), env=env, stdout=log, stderr=subprocess.STDOUT)
    print("server pid", proc.pid, "out", out)
    try:
        run(tmp, out)
    finally:
        proc.terminate()
        try:
            proc.wait(10)
        except subprocess.TimeoutExpired:
            proc.kill()
        log.close()
        with open(os.path.join(tmp, "server.log"), encoding="utf-8") as f:
            text = f.read()
        print("---- server log (hooks) ----")
        for line in text.splitlines():
            if any(k in line for k in ("hotwords", "voices recognised", "vocab:", "FAILED", "speakers:")):
                print("  " + line[:300])
    print("%d/%d checks passed" % (sum(results), len(results)))
    return 0 if all(results) else 1


def run(tmp, out):
    for _ in range(300):
        try:
            st, s = req("GET", "/api/status")
            if s["model"]["model"] in ("ready", "error"):
                break
        except OSError:
            pass
        time.sleep(1)
    check("model ready", s["model"]["model"] == "ready", str(s["model"]))
    srcs = [decode_audio(p, sampling_rate=SR) for p in (A, B, C)]
    h1 = [a[:len(a) // 2] for a in srcs]
    h2 = [a[len(a) // 2:] for a in srcs]

    # vocabulary first: its terms must reach Whisper as hotwords
    st, v = req("POST", "/api/vocab", {"terms": ["רפאל", "כיפת ברזל", "רפאל"], "fixes": []})
    check("vocab saved", st == 200 and v["terms"] == ["רפאל", "כיפת ברזל"], str(v))

    # meeting 1: voices A + B
    a1, t1 = build([h1[0], h1[1]], 11)
    p1 = os.path.join(tmp, "meeting1.wav")
    wav(p1, a1)
    j1 = wait_done(upload(p1, "meeting1.wav"))
    n1 = len(set(j1["spk"] or []))
    check("meeting 1 transcribed, 2 speakers", j1["state"] == "done" and n1 == 2,
          "state %s speakers %d, segments %d, words %s" % (j1["state"], n1, len(j1["segments"]),
                                                            len(j1["words"] or [])))
    check("words filled (words=True hook)", bool(j1.get("words")))
    check("no names before enrolment", not j1.get("speakers"), str(j1.get("speakers")))
    ka = spk_of(j1, t1, 0)
    st, d = req("POST", "/api/speaker", {"job": j1["id"], "spk": ka, "name": "דנה", "learn": True})
    check("name speaker + learn", st == 200 and d["speakers"][str(ka)]["name"] == "דנה"
          and d["speakers"][str(ka)]["voice"], str(d))
    st, vl = req("GET", "/api/voices")
    check("voice library has דנה", st == 200 and [x["name"] for x in vl["voices"]] == ["דנה"], str(vl))

    # meeting 2: voice A (other sentences) + C, queued by /api/import-path
    a2, t2 = build([h2[0], h2[2]], 22)
    p2 = os.path.join(tmp, "meeting2.wav")
    wav(p2, a2)
    st, d = req("POST", "/api/import-path", {"path": p2})
    check("import-path queued", st == 200 and d.get("id"), str(d))
    st_bad, _ = req("POST", "/api/import-path", {"path": os.path.join(tmp, "nope.wav")})
    check("import-path rejects a missing file", st_bad == 400)
    j2 = wait_done(d["id"])
    ka2, kc2 = spk_of(j2, t2, 0), spk_of(j2, t2, 1)
    sp2 = j2.get("speakers") or {}
    check("meeting 2: A recognised as דנה", (sp2.get(str(ka2)) or {}).get("name") == "דנה",
          "speakers %s, A=spk %s, C=spk %s" % (sp2, ka2, kc2))
    check("meeting 2: C not named", str(kc2) not in sp2 or kc2 == ka2)

    # redo the speakers: how many took part + saved people come back by themselves
    st, d = req("POST", "/api/speakers/redo", {"job": j2["id"], "num": 2})
    k2 = len(set(d.get("spk") or [])) if st == 200 else 0
    named = [e.get("name") for e in (d.get("speakers") or {}).values()]
    check("redo num=2 -> 2 speakers, דנה kept", st == 200 and k2 == 2 and "דנה" in named, "%s %s %s" % (st, k2, named))
    st, d = req("POST", "/api/speakers/redo", {"job": j2["id"], "num": 1})
    check("redo num=1 -> one speaker", st == 200 and len(set(d.get("spk") or [0])) == 1, "%s %s" % (st, d.get("spk") and set(d["spk"])))
    st, d = req("POST", "/api/speakers/redo", {"job": j2["id"], "num": 0})
    check("redo auto", st == 200 and len(set(d.get("spk") or [])) == 2, "%s" % st)

    # fixes: correct a word in the sample, it is learned and applied to the next transcript
    s1 = wait_done(upload(SAMPLE, "sample1.mp3"))
    seg = next(i for i, x in enumerate(s1["segments"]) if len(x[2].split()) >= 3)
    old = s1["segments"][seg][2]
    w = old.split()
    target = max(w[:6], key=len).strip(".,?!")
    new = old.replace(target, "תיקוןבדיקה", 1)
    st, d = req("POST", "/api/fix", {"job": s1["id"], "seg": seg, "text": new, "learn": True})
    check("fix stored + learned", st == 200 and d["segment"][2] == new and
          {"from": target, "to": "תיקוןבדיקה"} in d["learned"], str(d)[:300])
    _, jj = req("GET", "/api/job?id=" + s1["id"])
    a, z = jj["segments"][seg][:2]
    in_words = [x[2] for x in jj["words"] if a - 0.05 <= (x[0] + x[1]) / 2 <= z + 0.05]
    check("words follow the fix", "תיקוןבדיקה" in in_words, " ".join(in_words)[:200])
    _, vc = req("GET", "/api/vocab")
    check("fix in /api/vocab", any(f["from"] == target and f["to"] == "תיקוןבדיקה" for f in vc["fixes"]))
    s2 = wait_done(upload(SAMPLE, "sample2.mp3"))
    txt2 = " ".join(x[2] for x in s2["segments"])
    check("learned fix applied on the next transcript", "תיקוןבדיקה" in txt2 and target not in txt2.split(),
          "'%s' -> found %d times" % (target, txt2.count("תיקוןבדיקה")))

    # one voice in a recording (no speaker numbers): naming it still shows the name
    st, d = req("POST", "/api/speaker", {"job": s2["id"], "spk": 0, "name": "קריין", "learn": True})
    _, js = req("GET", "/api/job?id=" + s2["id"])
    check("single-voice recording named", st == 200 and js["spk"] == [0] * len(js["segments"]) and
          js["speakers"]["0"]["name"] == "קריין" and js["speakers"]["0"]["voice"], str(js["speakers"]))

    # editor: peaks, cuts, export
    st, pk = req("GET", "/api/peaks?id=%s&n=500" % j1["id"])
    dur = len(a1) / SR
    check("peaks", st == 200 and len(pk["peaks"]) == 500 and abs(pk["duration"] - dur) < 0.1,
          "duration %.2f vs %.2f" % (pk.get("duration", 0), dur))
    st, pk2 = req("GET", "/api/peaks?id=%s&n=500" % j1["id"])
    check("peaks cached", pk2 == pk and len(os.listdir(os.path.join(out, "_peaks"))) == 1)
    st, cu = req("POST", "/api/cuts", {"job": j1["id"], "cuts": [[4, 8], [2, 5], [20, 25], [dur - 1, dur + 30]]})
    want = [[2.0, 8.0], [20.0, 25.0], [round(dur - 1, 3), round(j1["duration"], 3)]]
    check("cuts merged/clamped", st == 200 and cu["cuts"] == want, "%s vs %s" % (cu, want))
    removed = sum(e - s for s, e in cu["cuts"])
    st, ex = req("POST", "/api/export-audio", {"job": j1["id"], "fmt": "wav"})
    with wave.open(ex["path"]) as wv:
        got = wv.getnframes() / wv.getframerate()
    check("export wav = original - cuts", abs(got - (dur - removed)) <= 0.05,
          "%.3f s vs %.3f - %.3f = %.3f (%s)" % (got, dur, removed, dur - removed, ex["path"]))
    st, ex3 = req("POST", "/api/export-audio", {"job": j1["id"], "fmt": "mp3"})
    d3 = len(decode_audio(ex3["path"], sampling_rate=SR)) / SR
    check("export mp3", st == 200 and ex3["fmt"] == "mp3" and abs(d3 - (dur - removed)) < 0.1,
          "%s %.3f s" % (ex3["fmt"], d3))
    st, (blob, hdr) = req("GET", "/api/export-audio-file?job=%s&fmt=wav" % j1["id"])
    check("export-audio-file download", st == 200 and blob[:4] == b"RIFF" and
          "attachment" in hdr.get("Content-Disposition", ""), "%d bytes" % len(blob))

    # project save / open keeps speakers, cuts, words
    _, before = req("GET", "/api/job?id=" + j1["id"])
    st, sv = req("POST", "/api/project/save?name=" + urllib.parse.quote("בדיקת אודיו"))
    req("POST", "/api/project/new")
    st, _ = req("POST", "/api/project/open?id=" + sv["id"])
    _, after = req("GET", "/api/job?id=" + j1["id"])
    check("project save/open keeps speakers/cuts/words/segments",
          all(after.get(k) == before.get(k) for k in ("speakers", "cuts", "words", "segments", "spk")),
          str({k: after.get(k) == before.get(k) for k in ("speakers", "cuts", "words", "segments", "spk")}))
    # learning after reopening (voice prints are made again from the audio)
    kb = spk_of(after, t1, 1)
    st, d = req("POST", "/api/speaker", {"job": j1["id"], "spk": kb, "name": "יוסי", "learn": True})
    _, vl = req("GET", "/api/voices")
    check("learn after reopen", st == 200 and d["speakers"][str(kb)]["voice"] and
          sorted(x["name"] for x in vl["voices"]) == sorted(["דנה", "יוסי", "קריין"]), str(vl))


if __name__ == "__main__":
    sys.exit(main())
