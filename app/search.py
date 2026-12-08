# Search across all meetings: one row per transcript segment in OUT_DIR\_index.sqlite.
#
# SQLite FTS5 with the trigram tokenizer when this Python's sqlite has it (3.34+), so a LIKE
# '%word%' is answered from the index; otherwise a plain table and the same LIKE (a scan - still
# fast for thousands of meetings). Text is normalized (no niqqud, final letters -> regular,
# no punctuation) on both sides, and Hebrew prefix letters (ו/ה/ב/ל/מ/ש/כ) are stripped from
# the query words, so "תקציב" finds "בתקציב" and "בתקציב" finds "תקציב".
#
# The index follows the project files: after_save/after_delete update it, and sync() (run
# before every search) re-reads any project file whose mtime changed, so a missing or stale
# index file rebuilds itself.

import json
import os
import re
import sqlite3
import threading

SPK_HE = "דובר %d"
_NIQQUD = re.compile("[֑-ׇ]")
_FINALS = str.maketrans("ךםןףץ", "כמנפצ")
_NONWORD = re.compile(r"[^\w]+")
PREFIXES = ("וכש", "ושה", "וכשה", "שכש", "וב", "ול", "וה", "ומ", "וש", "וכ", "כש", "מה", "שה", "שב", "של",
            "לה", "בה", "כה", "ו", "ב", "ל", "ה", "מ", "ש", "כ")
STOP = set("""של את על עם זה זו זאת הוא היא הם הן אני אתה את אנחנו אתם לא כן גם אבל או כי אם יש אין מה מי
איך למה מתי איפה כמה היה היתה היו יהיה כל עוד רק כבר אז פה שם לי לך לו לה לנו להם אותו אותה אותם
the a an of to in on and or is are was what who when where how""".split())


def norm(text):
    t = _NIQQUD.sub("", str(text or "")).translate(_FINALS).lower()
    t = t.replace("״", "").replace("׳", "").replace('"', "").replace("'", "")
    return " " + " ".join(_NONWORD.sub(" ", t).split()) + " "


def variants(word):
    """The (normalized) word and its forms without Hebrew prefix letters (3+ letters must remain)."""
    w = norm(word).strip()
    out = [w] if w else []
    for p in PREFIXES:
        p = p.translate(_FINALS)
        if w.startswith(p) and len(w) - len(p) >= 3 and w[len(p):] not in out:
            out.append(w[len(p):])
    return out


def terms(query, drop_stop=True):
    """Query -> [[variants of word 1], [variants of word 2], ...]."""
    words = [w for w in norm(query).split() if len(w) >= 2]
    keep = [w for w in words if w not in STOP] if drop_stop else words
    words = keep or words
    seen, out = set(), []
    for w in words:
        if w not in seen:
            seen.add(w)
            out.append(variants(w))
    return out


def score(ntext, qterms):
    """(matched words, bonus). ntext = norm(text). Substring match per word variant; a whole-word
    match (with an optional prefix letter in the text) scores a little more."""
    got, bonus = 0, 0.0
    for vs in qterms:
        hit = False
        for v in vs:
            i = ntext.find(v)
            if i >= 0:
                hit = True
                if re.search(r"(?:\s|\s[ובלמשכה]{1,3})" + re.escape(v) + r"\s", ntext):
                    bonus += 0.5
                break
        got += hit
    return got, bonus


def snippet(text, qterms, width=160):
    text = str(text or "").strip()
    if len(text) <= width:
        return text
    nt = text.lower()
    pos = -1
    for vs in qterms:
        for v in vs:
            # the original text still has final letters: try both forms
            for cand in (v, v[:-1] + {"כ": "ך", "מ": "ם", "נ": "ן", "פ": "ף", "צ": "ץ"}.get(v[-1:], v[-1:])):
                pos = nt.find(cand)
                if pos >= 0:
                    break
            if pos >= 0:
                break
        if pos >= 0:
            break
    a = max(0, (pos if pos >= 0 else 0) - width // 3)
    s = text[a:a + width]
    return ("…" if a > 0 else "") + s + ("…" if a + width < len(text) else "")


# ---- rows from a job ---------------------------------------------------------------------

def spk_name(job, k):
    if k is None:
        return ""
    if int(k) < 0:
        return "כמה דוברים"
    sp = (job.get("speakers") or {}).get(str(k)) or {}
    return (sp.get("name") or "").strip() or SPK_HE % (int(k) + 1)


def in_cuts(a, z, cuts):
    """True when most of [a, z] is inside the removed ranges."""
    if not cuts:
        return False
    dur = max(z - a, 1e-6)
    cut = sum(max(0.0, min(z, ce) - max(a, cs)) for cs, ce in cuts)
    return cut / dur >= 0.5


def job_rows(job):
    """[(start, end, speaker name, text)] of the kept (not cut) segments."""
    segs = job.get("segments") or []
    spk = job.get("spk")
    if not spk or len(spk) != len(segs):
        spk = None
    cuts = [(float(c[0]), float(c[1])) for c in (job.get("cuts") or []) if len(c) >= 2]
    out = []
    for i, s in enumerate(segs):
        a, z, t = float(s[0]), float(s[1]), str(s[2] or "").strip()
        if not t or in_cuts(a, z, cuts):
            continue
        out.append((a, z, spk_name(job, spk[i]) if spk else "", t))
    return out


# ---- the index -----------------------------------------------------------------------------

class Index:
    def __init__(self, path, projects_dir, force_plain=False):
        self.path = path
        self.dir = projects_dir
        self.lock = threading.RLock()
        self.fts = False
        self.force_plain = force_plain
        self._ready = False

    def _db(self):
        db = sqlite3.connect(self.path, timeout=10)
        return db

    def _setup(self, db):
        if self._ready and os.path.exists(self.path):
            return
        have = {r[0] for r in db.execute("select name from sqlite_master")}
        if "seg" not in have:
            made = False
            if not self.force_plain:
                try:
                    db.execute("create virtual table seg using fts5(norm, text unindexed, pid unindexed, "
                               "project unindexed, job unindexed, name unindexed, start unindexed, "
                               "spk unindexed, tokenize='trigram')")
                    made = True
                except sqlite3.OperationalError:
                    pass
            if not made:
                db.execute("create table seg (norm text, text text, pid text, project text, job text, "
                           "name text, start real, spk text)")
                db.execute("create index seg_pid on seg(pid)")
            db.execute("create table if not exists files (pid text primary key, mtime real)")
            db.commit()
        sql = (db.execute("select sql from sqlite_master where name='seg'").fetchone() or [""])[0] or ""
        self.fts = "fts5" in sql.lower()
        self._ready = True

    def _put(self, db, pid, project, jobs):
        db.execute("delete from seg where pid = ?", (pid,))
        rows = []
        for j in jobs:
            for a, _, who, t in job_rows(j):
                rows.append((norm(t), t, pid, project or "", j.get("id") or "", j.get("name") or "", a, who))
        db.executemany("insert into seg (norm, text, pid, project, job, name, start, spk) "
                       "values (?, ?, ?, ?, ?, ?, ?, ?)", rows)
        return len(rows)

    def index_project(self, pid, name, jobs):
        with self.lock:
            db = self._db()
            try:
                self._setup(db)
                n = self._put(db, pid, name, jobs)
                f = os.path.join(self.dir, pid + ".json")
                mt = os.path.getmtime(f) if os.path.exists(f) else 0.0
                db.execute("insert or replace into files (pid, mtime) values (?, ?)", (pid, mt))
                db.commit()
                return n
            finally:
                db.close()

    def remove_project(self, pid):
        with self.lock:
            db = self._db()
            try:
                self._setup(db)
                db.execute("delete from seg where pid = ?", (pid,))
                db.execute("delete from files where pid = ?", (pid,))
                db.commit()
            finally:
                db.close()

    def sync(self):
        """Re-reads changed project files, drops deleted ones. Returns how many were re-indexed."""
        with self.lock:
            if not os.path.exists(self.path):
                self._ready = False
            db = self._db()
            try:
                self._setup(db)
                known = dict(db.execute("select pid, mtime from files").fetchall())
                now = {}
                if os.path.isdir(self.dir):
                    for fn in os.listdir(self.dir):
                        if fn.endswith(".json"):
                            try:
                                now[fn[:-5]] = os.path.getmtime(os.path.join(self.dir, fn))
                            except OSError:
                                pass
                n = 0
                for pid in set(known) - set(now):
                    db.execute("delete from seg where pid = ?", (pid,))
                    db.execute("delete from files where pid = ?", (pid,))
                for pid, mt in now.items():
                    if known.get(pid) == mt:
                        continue
                    try:
                        with open(os.path.join(self.dir, pid + ".json"), encoding="utf-8") as f:
                            d = json.load(f)
                    except (OSError, ValueError):
                        continue
                    self._put(db, pid, d.get("name") or "", d.get("jobs") or [])
                    db.execute("insert or replace into files (pid, mtime) values (?, ?)", (pid, mt))
                    n += 1
                db.commit()
                return n
            finally:
                db.close()

    def candidates(self, qterms, limit=4000):
        """Index rows where any word variant appears (one LIKE per variant: the trigram index
        answers each one; variants shorter than 3 letters fall back to a scan)."""
        out = {}
        with self.lock:
            db = self._db()
            try:
                self._setup(db)
                for vs in qterms:
                    for v in vs:
                        pat = "%" + v.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
                        for r in db.execute("select rowid, norm, text, pid, project, job, name, start, spk "
                                            "from seg where norm like ? escape '\\' limit ?", (pat, limit)):
                            out[r[0]] = r[1:]
            finally:
                db.close()
        return list(out.values())

    def count(self):
        with self.lock:
            db = self._db()
            try:
                self._setup(db)
                return db.execute("select count(*) from seg").fetchone()[0]
            finally:
                db.close()


def search(index, query, open_jobs=(), open_pid=None, open_project="", limit=50, all_words=True,
           drop_stop=True):
    """Hits over the index + the jobs open in the window (their saved copies are skipped).
    all_words: only rows with every query word if there are any; else the best partial ones."""
    qt = terms(query, drop_stop)
    if not qt:
        return []
    open_ids = {j.get("id") for j in open_jobs}
    hits = []
    for nt, text, pid, project, job, name, start, spk in (index.candidates(qt) if index else []):
        if job in open_ids:
            continue
        got, bonus = score(nt, qt)
        if got:
            hits.append((got, bonus, {"pid": pid, "project": project, "job": job, "name": name,
                                      "start": float(start), "spk_name": spk, "text": text}))
    for j in open_jobs:
        for a, _, who, t in job_rows(j):
            got, bonus = score(norm(t), qt)
            if got:
                hits.append((got, bonus, {"pid": open_pid, "project": open_project, "job": j.get("id"),
                                          "name": j.get("name") or "", "start": a, "spk_name": who,
                                          "text": t, "open": True}))
    if not hits:
        return []
    best = max(h[0] for h in hits)
    if all_words and best == len(qt):
        hits = [h for h in hits if h[0] == best]
    hits.sort(key=lambda h: (-h[0], -h[1], str(h[2]["project"]), str(h[2]["name"]), h[2]["start"]))
    out = []
    for got, _, h in hits[:limit]:
        h["snippet"] = snippet(h["text"], qt)
        h["words"] = got   # how many of the query words this row has
        out.append(h)
    return out
