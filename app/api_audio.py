# Audio plugin: voice library + speaker names, vocabulary + learned fixes, editor (peaks, cuts,
# audio export), import of a local file. Auto-imported by api_registry.load_plugins().
# Contract: docs/superpowers/specs/2026-12-06-hebrew-whisper-v2-design.md ("Audio/speakers/...").

import json
import os
import re
import shutil
import time
import urllib.parse
import uuid

import api_registry as R
import diarize
import editor
import vocab
import voices

ctx = R.ctx
SR = 16000
LEARN_SCORE = 0.80   # auto-learn only from sure matches (match threshold is 0.65)
_lib = []


def _p(*names):
    return os.path.join(ctx.OUT_DIR, *names)


def lib():
    if not _lib:
        _lib.append(voices.Library(_p("_voices")))
    return _lib[0]


VOCAB = lambda: _p("_vocab.json")  # noqa: E731
SETTINGS = lambda: _p("_settings.json")  # noqa: E731
DEFAULTS = {"denoise": False}   # denoise: clean background noise before transcribing


def settings():
    try:
        with open(SETTINGS(), encoding="utf-8") as f:
            d = json.load(f)
    except (OSError, ValueError):
        d = {}
    return {k: type(v)(d.get(k, v)) for k, v in DEFAULTS.items()}


@R.get("/api/settings")
def get_settings(h, q):
    return h.send(200, settings())


@R.post("/api/settings")
def set_settings(h, q, body):
    b = body if isinstance(body, dict) else {}
    d = settings()
    d.update({k: type(DEFAULTS[k])(b[k]) for k in DEFAULTS if k in b})
    with open(SETTINGS() + ".tmp", "w", encoding="utf-8") as f:
        json.dump(d, f)
    os.replace(SETTINGS() + ".tmp", SETTINGS())
    return h.send(200, d)


def _err(h, code, msg):
    return h.send(code, {"error": msg})


def _job(body_or_q, key="job"):
    v = body_or_q.get(key) if isinstance(body_or_q, dict) else None
    if isinstance(v, list):
        v = v[0] if v else None
    return ctx.jobs.get(v) if isinstance(v, str) else None


def _body(body):
    return body if isinstance(body, dict) else {}


def _safe_name(name):
    name = os.path.basename(str(name).replace("\\", "/")) or "audio"
    name = "".join("_" if c in '<>:"/\\|?*' or ord(c) < 32 else c for c in name).strip(". ")
    return name[:150] or "audio"


# ---------------------------------------------------------------- speakers

def _spk_prints(job, k):
    """Voice prints of speaker k: kept from diarization, else made again from its segments."""
    E = (job.get("_emb") or {}).get(k)
    if E is not None and len(E):
        return E
    p = ctx.audio_of(job)
    if not p or not diarize.available():
        return None
    segs, spk = job.get("segments") or [], job.get("spk")
    if spk and len(spk) == len(segs):
        ranges = [(s[0], s[1]) for s, x in zip(segs, spk) if x == k]
    else:
        ranges = [(s[0], s[1]) for s in segs] if k == 0 else []
    if not ranges:
        return None
    E = diarize.embed_ranges(editor.decode(p), ranges)
    job.setdefault("_emb", {})[k] = E
    return E


def _match_job(job, only_missing=False):
    emb = job.get("_emb") or {}
    if not emb:
        return
    got = lib().match(emb)
    sp = job.get("speakers") or {}
    if not only_missing:
        sp = {k: v for k, v in sp.items() if not v.get("voice")}   # keep hand-typed names
    for k, m in got.items():
        if str(k) not in sp:
            sp[str(k)] = m
    job["speakers"] = sp
    if sp and not job.get("spk") and len(emb) == 1 and job.get("segments"):
        job["spk"] = [0] * len(job["segments"])   # one known voice: show its name too


def _known():
    """Saved people for diarization: [(voice id, centroid)], overall + one per recording condition."""
    out = []
    for vid, (_, c, parts) in lib().centroids(multi=True).items():
        out += [(vid, x) for x in [c] + list(parts)]
    return out


def diarize_kwargs(job):
    return {"known": _known(), "num": job.get("num_spk") or None}


def _apply_known(job, known_of):
    """Speakers that grew from a saved person's windows but missed the cluster match keep that person."""
    sp, used = job.get("speakers") or {}, {e.get("voice") for e in (job.get("speakers") or {}).values()}
    for k, vid in (known_of or {}).items():
        v = lib().get(vid)
        if str(k) in sp or vid in used or not v:
            continue
        E = (job.get("_emb") or {}).get(k)
        cent = lib().centroids(multi=True).get(vid)
        score = round(lib().score(voices.centroid(E), cent), 3) if E is not None and len(E) and cent else None
        sp[str(k)] = {"name": v["name"], "voice": vid, "score": score}
        used.add(vid)
    job["speakers"] = sp


def after_transcribe_speakers(job):
    emb = ctx.engine.state.pop("emb", None)
    known_of = ctx.engine.state.pop("known_of", None)
    if emb:
        job["_emb"] = emb   # underscore: in memory only (projects.KEEP leaves it out)
    job["speakers"] = {}
    _match_job(job)
    _apply_known(job, known_of)
    for k, m in job["speakers"].items():   # sure matches feed the person's voice: it keeps learning
        E = (job.get("_emb") or {}).get(int(k)) if k.lstrip("-").isdigit() else None
        if m.get("voice") and (m.get("score") or 0) >= LEARN_SCORE and E is not None and len(E):
            lib().add(m["name"], E)
    if job["speakers"]:
        ctx.log("voices recognised in %s: %s" % (job.get("name"), ", ".join(
            "%s=%s (%.2f)" % (k, v["name"], v.get("score") or 0) for k, v in sorted(job["speakers"].items()))))


@R.post("/api/speakers/redo")
def redo_speakers(h, q, body):
    """Separate the speakers again (no new transcript): with how many took part, if given, and
    the saved people. Names typed by hand are lost (speaker numbers change); saved people come back."""
    b = _body(body)
    job = _job(b)
    if not job or job.get("state") != "done" or not job.get("segments"):
        return _err(h, 404, "not found")
    if not diarize.available():
        return _err(h, 503, "זיהוי דוברים לא מותקן")
    p = ctx.audio_of(job)
    if not p:
        return _err(h, 404, "no audio")
    try:
        num = int(b.get("num") or 0)
    except (TypeError, ValueError):
        return _err(h, 400, "num")
    num = min(max(num, 0), 12) or None
    turns, emb, known_of = diarize.run(editor.decode(p), num=num, known=_known())
    segs = job["segments"]
    spk = diarize.assign(segs, turns)
    with ctx.lock:
        job.update(spk=spk, num_spk=num, speakers={})
        job["_emb"] = emb
        _match_job(job)
        _apply_known(job, known_of)
        if job["speakers"] and not spk:
            job["spk"] = [0] * len(segs)
    ctx.touch()
    ctx.log("speakers redone for %s: num=%s -> %d speakers" % (job.get("name"), num, diarize.count(spk)))
    return h.send(200, {"spk": job["spk"], "speakers": job["speakers"]})


@R.get("/api/voices")
def get_voices(h, q):
    return h.send(200, {"voices": [{k: v.get(k) for k in ("id", "name", "samples", "updated")}
                                   for v in lib().list()]})


@R.post("/api/voices/enroll")
def enroll(h, q, body):
    b = _body(body)
    name = " ".join(str(b.get("name") or "").split())
    if not name:
        return _err(h, 400, "name")
    if not diarize.available():
        return _err(h, 503, "זיהוי דוברים לא מותקן")
    try:
        if b.get("path"):
            p = str(b["path"])
            if not os.path.isfile(p):
                return _err(h, 400, "הקובץ לא נמצא")
            audio = editor.decode(p)
            ranges = [(0.0, len(audio) / SR)]
        else:
            job = _job(b)
            p = ctx.audio_of(job) if job else None
            if not p:
                return _err(h, 404, "no audio")
            s, e = float(b.get("start")), float(b.get("end"))
            if not e - s >= 1.0:
                return _err(h, 400, "קטע קצר מדי (לפחות שנייה)")
            audio = editor.decode(p)
            ranges = [(s, e)]
        E = diarize.embed_ranges(audio, ranges)
    except (TypeError, ValueError) as ex:
        return _err(h, 400, "bad request: %s" % ex)
    if not len(E):
        return _err(h, 400, "לא נשמע דיבור בקטע")
    v = lib().add(name, E)
    _rematch_open()
    return h.send(200, {"voice": v})


@R.post("/api/voices/rename")
def rename_voice(h, q, body):
    b = _body(body)
    v = lib().rename(str(b.get("id") or ""), str(b.get("name") or ""))
    if not v:
        return _err(h, 404, "not found")
    for job in list(ctx.jobs.values()):   # the new name shows in the open recordings too
        for e in (job.get("speakers") or {}).values():
            if e.get("voice") == b.get("id"):
                e.update(name=v["name"], voice=v["id"])
    ctx.touch()
    return h.send(200, {"voice": v})


@R.post("/api/voices/delete")
def delete_voice(h, q, body):
    vid = str(_body(body).get("id") or "")
    lib().delete(vid)
    return h.send(200, {"ok": True})


def _rematch_open():
    for job in list(ctx.jobs.values()):
        if job.get("_emb"):
            _match_job(job, only_missing=True)
            ctx.touch()


@R.post("/api/speaker")
def set_speaker(h, q, body):
    b = _body(body)
    job = _job(b)
    if not job:
        return _err(h, 404, "not found")
    try:
        k = int(b.get("spk"))
    except (TypeError, ValueError):
        return _err(h, 400, "spk")
    name = " ".join(str(b.get("name") or "").split())[:80]
    sp = job.get("speakers") or {}
    if not name:
        sp.pop(str(k), None)   # back to "דובר N"
    else:
        entry = {"name": name, "voice": None, "score": None}
        if b.get("learn", True):
            E = _spk_prints(job, k)
            if E is not None and len(E):
                v = lib().add(name, E)
                entry["voice"] = v["id"]
        sp[str(k)] = entry
        if k == 0 and not job.get("spk") and job.get("segments"):
            job["spk"] = [0] * len(job["segments"])   # one voice in the recording: show the name
    job["speakers"] = sp
    ctx.touch()
    if name and b.get("learn", True):
        _rematch_open()
    return h.send(200, {"speakers": job["speakers"]})


# ---------------------------------------------------------------- vocabulary

def transcribe_kwargs(job):
    hw = vocab.hotwords(vocab.load(VOCAB()))
    if hw:
        ctx.log("hotwords for %s: %s" % (job.get("name"), hw[:200]))
    return {"hotwords": hw, "words": True, "denoise": settings()["denoise"]}


def after_transcribe_fixes(job):
    fixes = vocab.load(VOCAB())["fixes"]
    if not fixes:
        return
    n = 0
    for s in job.get("segments") or []:
        t = vocab.apply(s[2], fixes)
        n += t != s[2]
        s[2] = t
    one = [f for f in fixes if " " not in f["from"]]
    if job.get("words") and one:
        job["words"] = [[w[0], w[1], t] + (list(w[3:]) if t == w[2] else [])   # fixed word: confidence gone
                        for w in job["words"] for t in [vocab.apply(w[2], one)]]
    if n:
        ctx.log("vocab: %d segments fixed in %s" % (n, job.get("name")))


@R.get("/api/vocab")
def get_vocab(h, q):
    return h.send(200, vocab.load(VOCAB()))


@R.post("/api/vocab")
def set_vocab(h, q, body):
    if not isinstance(body, dict):
        return _err(h, 400, "json")
    return h.send(200, vocab.save(VOCAB(), body))


@R.post("/api/fix")
def fix(h, q, body):
    b = _body(body)
    job = _job(b)
    if not job:
        return _err(h, 404, "not found")
    segs = job.get("segments") or []
    try:
        i = int(b.get("seg"))
        seg = segs[i]
    except (TypeError, ValueError, IndexError):
        return _err(h, 400, "seg")
    if i < 0:
        return _err(h, 400, "seg")
    new = " ".join(str(b.get("text") or "").split())
    old = seg[2]
    learned = []
    with ctx.lock:
        segs[i] = [seg[0], seg[1], new]
        if job.get("words") is not None:
            job["words"] = vocab.retime_words(job["words"], seg[0], seg[1], new)
    if b.get("learn", True) and new:
        learned = vocab.diff(old, new)
        if learned:
            with vocab.lock:
                d = vocab.load(VOCAB())
                vocab.save(VOCAB(), vocab.learn(d, learned))
    ctx.touch()
    return h.send(200, {"segment": segs[i], "learned": [{"from": a, "to": z} for a, z in learned]})


# ---------------------------------------------------------------- filler words ("אממ")
#   POST /api/fillers {job, words: ["אממ", ...]} -> {removed, segments}
# Takes the chosen words out of the text and out of the word times together (so the editor keeps
# exact word times). Cutting them from the audio is a separate, undoable cut sent by the page.

def bare(tok):
    return re.sub(r"[^\w]", "", str(tok))


@R.post("/api/fillers")
def remove_fillers(h, q, body):
    b = _body(body)
    job = _job(b)
    if not job:
        return _err(h, 404, "not found")
    drop = {bare(w) for w in (b.get("words") or []) if bare(w)}
    if not drop:
        return _err(h, 400, "words")
    n = 0
    with ctx.lock:
        segs = job.get("segments") or []
        for i, s in enumerate(segs):
            toks = str(s[2]).split()
            keep = [t for t in toks if bare(t) not in drop]
            if len(keep) != len(toks):
                n += len(toks) - len(keep)
                segs[i] = [s[0], s[1], " ".join(keep)]
        if job.get("words"):
            job["words"] = [w for w in job["words"] if bare(w[2]) not in drop]
    ctx.touch()
    ctx.log("fillers: %d removed from %s" % (n, job.get("name")))
    return h.send(200, {"removed": n, "segments": segs})


# ---------------------------------------------------------------- editor

@R.get("/api/peaks")
def get_peaks(h, q):
    job = ctx.jobs.get((q.get("id") or [""])[0])
    p = ctx.audio_of(job) if job else None
    if not p:
        return _err(h, 404, "no audio")
    try:
        n = int((q.get("n") or ["2000"])[0])
    except ValueError:
        n = 2000
    try:
        return h.send(200, editor.peaks(p, n, _p("_peaks")))
    except Exception as e:
        return _err(h, 500, "peaks: %s" % str(e)[:200])


def _duration(job):
    return job.get("duration") or None


@R.post("/api/cuts")
def set_cuts(h, q, body):
    b = _body(body)
    job = _job(b)
    if not job:
        return _err(h, 404, "not found")
    if not isinstance(b.get("cuts"), list):
        return _err(h, 400, "cuts")
    job["cuts"] = editor.merge_cuts(b["cuts"], _duration(job))
    ctx.touch()
    return h.send(200, {"cuts": job["cuts"]})


def _unique(path):
    stem, ext = os.path.splitext(path)
    n = 2
    while os.path.exists(path):
        path = "%s (%d)%s" % (stem, n, ext)
        n += 1
    return path


@R.post("/api/export-audio")
def export_audio(h, q, body):
    b = _body(body)
    job = _job(b)
    p = ctx.audio_of(job) if job else None
    if not p:
        return _err(h, 404, "no audio")
    fmt = "mp3" if b.get("fmt") == "mp3" else "wav"
    clean = bool(b.get("clean"))
    stem = os.path.splitext(job["name"])[0] + (" - נקי" if clean else " - ערוך")
    try:
        out, got, sec = editor.export(p, job.get("cuts"), _unique(os.path.join(ctx.OUT_DIR, stem + "." + fmt)), fmt, clean)
    except Exception as e:
        ctx.log("export audio FAILED: %s" % e)
        return _err(h, 500, "הייצוא נכשל: %s" % str(e)[:200])
    d = {"path": out, "fmt": got, "seconds": round(sec, 3)}
    if got != fmt:
        d["note"] = "אין מקודד MP3 במחשב הזה, נשמר כ-WAV"
    return h.send(200, d)


@R.get("/api/export-audio-file")
def export_audio_file(h, q):
    job = ctx.jobs.get((q.get("job") or q.get("id") or [""])[0])
    p = ctx.audio_of(job) if job else None
    if not p:
        return _err(h, 404, "no audio")
    fmt = "mp3" if (q.get("fmt") or ["wav"])[0] == "mp3" else "wav"
    clean = (q.get("clean") or ["0"])[0] == "1"
    folder = _p("_exports")
    os.makedirs(folder, exist_ok=True)
    try:
        out, got, _ = editor.export(p, job.get("cuts"), os.path.join(folder, job["id"] + "." + fmt), fmt, clean)
    except Exception as e:
        return _err(h, 500, "הייצוא נכשל: %s" % str(e)[:200])
    name = os.path.splitext(job["name"])[0] + (" - נקי." if clean else " - ערוך.") + got
    size = os.path.getsize(out)
    h.send_response(200)
    h.send_header("Content-Type", "audio/mpeg" if got == "mp3" else "audio/wav")
    h.send_header("Content-Length", str(size))
    h.send_header("Content-Disposition", "attachment; filename*=UTF-8''" + urllib.parse.quote(name))
    h.send_header("Cache-Control", "no-store")
    h.end_headers()
    try:
        with open(out, "rb") as f:
            shutil.copyfileobj(f, h.wfile, 1 << 18)
    except OSError:
        pass


# ---------------------------------------------------------------- import a local file

@R.post("/api/import-path")
def import_path(h, q, body):
    path = _body(body).get("path")
    if not isinstance(path, str) or not path.strip():
        return _err(h, 400, "path")
    path = os.path.abspath(os.path.expandvars(path.strip().strip('"')))
    if not os.path.isfile(path):
        return _err(h, 400, "הקובץ לא נמצא")
    size = os.path.getsize(path)
    if size <= 0:
        return _err(h, 400, "empty")
    work = _p("_incoming")
    free = shutil.disk_usage(ctx.OUT_DIR).free
    if free < size * 2 + (500 << 20):
        return _err(h, 507, "אין מספיק מקום פנוי בדיסק לקובץ הזה.")
    os.makedirs(work, exist_ok=True)
    jid = uuid.uuid4().hex[:12]
    name = _safe_name(os.path.basename(path))
    dest = os.path.join(work, jid + "_" + name)
    try:
        shutil.copyfile(path, dest)
    except OSError as e:
        return _err(h, 500, "ההעתקה נכשלה: %s" % e)
    with ctx.lock:
        ctx.jobs[jid] = {"id": jid, "name": name, "size": size, "path": dest, "created": time.time(),
                         "keep": False, "state": "queued", "progress": 0.0, "segments": []}
        ctx.order.append(jid)
        ctx.touch()
    ctx.todo.put(jid)
    return h.send(200, {"id": jid})


R.hook("transcribe_kwargs", transcribe_kwargs)
R.hook("diarize_kwargs", diarize_kwargs)
R.hook("after_transcribe", after_transcribe_speakers)
R.hook("after_transcribe", after_transcribe_fixes)
