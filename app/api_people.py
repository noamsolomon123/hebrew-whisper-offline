# People (plugin): every voice in the library is a person, like faces in Google Photos.
# A person page lists every meeting they spoke in (open window + saved projects), with talk time
# and a first quote, and holds an optional photo (<Output>\_voices\<id>.jpg, made 256x256 by the UI).
#
#   GET  /api/people                 -> {people:[{id,name,samples,updated,photo,meetings,talk,last}]}
#   GET  /api/people/one?id=         -> {person, meetings:[{pid,project,job,name,when,talk,start,quote,open}]}
#   GET  /api/people/photo?id=       -> the jpeg
#   POST /api/people/photo?id=       body = jpeg bytes (<= 2 MB); ?remove=1 deletes it

import os
import threading

import api_audio
import api_registry as R

C = R.ctx
MAX_PHOTO = 2 * 1024 * 1024
_cache = {}            # project file path -> (mtime, [job summaries])
_cache_lock = threading.Lock()


def _vid(q):
    return "".join(c for c in ((q.get("id") or [""])[0]) if c.isalnum())[:40]


def photo_path(vid):
    return os.path.join(api_audio.lib().dir, vid + ".jpg")


def _summ(job):
    """Speakers of one job -> {key: {voice, name, talk, start, quote}} (key = voice id or name)."""
    segs, spk, sp = job.get("segments") or [], job.get("spk"), job.get("speakers") or {}
    if not segs or not sp:
        return {}
    out = {}
    for k, e in sp.items():
        if not isinstance(e, dict) or not e.get("name"):
            continue
        try:
            ki = int(k)
        except ValueError:
            continue
        mine = [s for i, s in enumerate(segs) if (spk[i] if spk and i < len(spk) else 0) == ki]
        if not mine:
            continue
        quote = next((s[2].strip() for s in mine if len(s[2].split()) >= 4), mine[0][2].strip())
        out[str(k)] = {"voice": e.get("voice"), "name": " ".join(e["name"].split()),
                       "talk": round(sum(s[1] - s[0] for s in mine), 1), "start": mine[0][0],
                       "quote": quote[:160]}
    return out


def _job_entry(job, pid, project, opened):
    return {"pid": pid, "project": project, "job": job.get("id"), "name": job.get("name") or "",
            "when": job.get("created"), "open": opened, "spk": _summ(job)}


def _saved():
    d = C.projects.DIR
    if not os.path.isdir(d):
        return []
    out, seen = [], set()
    for fn in os.listdir(d):
        if not fn.endswith(".json"):
            continue
        p = os.path.join(d, fn)
        seen.add(p)
        try:
            mt = os.path.getmtime(p)
        except OSError:
            continue
        with _cache_lock:
            hit = _cache.get(p)
        if not hit or hit[0] != mt:
            try:
                pr = C.projects.load(fn[:-5])
                rows = [_job_entry(j, pr.get("id"), pr.get("name") or "", False) for j in pr.get("jobs") or []]
            except (OSError, ValueError, TypeError, AttributeError):
                rows = []
            hit = (mt, rows)
            with _cache_lock:
                _cache[p] = hit
        out += hit[1]
    with _cache_lock:
        for p in [p for p in _cache if p not in seen]:
            _cache.pop(p, None)
    return out


def all_entries():
    """Open window first (its jobs replace their saved copies), then saved projects."""
    with C.lock:
        opened = [C.jobs[i] for i in C.order if i in C.jobs]
    pid, pname = C.project.get("id"), C.project.get("name") or ""
    rows = [_job_entry(j, pid, pname, True) for j in opened if j.get("state") == "done"]
    have = {(r["pid"], r["job"]) for r in rows}
    return rows + [r for r in _saved() if (r["pid"], r["job"]) not in have]


def _is(person, s):
    return s["voice"] == person["id"] or (not s["voice"] and s["name"] == " ".join(person["name"].split()))


def meetings_of(person, rows):
    out = []
    for r in rows:
        mine = [s for s in r["spk"].values() if _is(person, s)]
        if mine:
            first = min(mine, key=lambda s: s["start"])
            out.append({k: r[k] for k in ("pid", "project", "job", "name", "when", "open")} | {
                "talk": round(sum(s["talk"] for s in mine), 1), "start": first["start"], "quote": first["quote"]})
    out.sort(key=lambda m: m["when"] or 0, reverse=True)
    return out


def _person(v, ms):
    return {"id": v["id"], "name": v["name"], "samples": v.get("samples") or 0, "updated": v.get("updated"),
            "photo": int(os.path.getmtime(photo_path(v["id"]))) if os.path.isfile(photo_path(v["id"])) else 0,
            "meetings": len(ms), "talk": round(sum(m["talk"] for m in ms), 1),
            "last": max((m["when"] or 0 for m in ms), default=0) or None}


@R.get("/api/people")
def people(h, q):
    rows = all_entries()
    out = [_person(v, meetings_of(v, rows)) for v in api_audio.lib().list()]
    out.sort(key=lambda p: (-p["meetings"], p["name"]))
    return h.send(200, {"people": out})


@R.get("/api/people/one")
def person(h, q):
    v = api_audio.lib().get(_vid(q))
    if not v:
        return h.send(404, {"error": "not found"})
    ms = meetings_of(v, all_entries())
    return h.send(200, {"person": _person(v, ms), "meetings": ms})


@R.get("/api/people/photo")
def photo(h, q):
    p = photo_path(_vid(q))
    if not os.path.isfile(p):
        return h.send(404, {"error": "no photo"})
    with open(p, "rb") as f:
        return h.send(200, f.read(), "image/jpeg")


@R.post("/api/people/photo")
def set_photo(h, q, body):
    vid = _vid(q)
    if not vid or not api_audio.lib().get(vid):
        return h.send(404, {"error": "not found"})
    p = photo_path(vid)
    if (q.get("remove") or [""])[0] == "1":
        try:
            os.remove(p)
        except OSError:
            pass
        return h.send(200, {"ok": True})
    if not isinstance(body, bytes) or not body.startswith(b"\xff\xd8") or len(body) > MAX_PHOTO:
        return h.send(400, {"error": "צריך תמונת JPEG עד 2MB"})
    with open(p + ".tmp", "wb") as f:
        f.write(body)
    os.replace(p + ".tmp", p)
    return h.send(200, {"ok": True})
