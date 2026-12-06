# Voice library: people the user named once, recognised in every later recording.
#
# A voice = a name + a set of voice prints (CAM++ embeddings of 1.5 s windows, from diarize.py),
# kept in <Output>\_voices\: voices.json (names) + <id>.npy (the prints, newest MAX_SAMPLES).
# "Learning" = every naming/correction adds that speaker's prints to the voice, so its centroid
# gets better. No model is trained.
#
# Matching: each speaker of a new recording (mean of its prints) against each voice's centroid,
# cosine similarity; best pairs first, one voice per speaker, only above THRESH (tuned on
# tests/test_audio_voices_eval.py).

import os
import threading
import time
import uuid

import numpy as np

SESSION_MIN = 8      # a recording/passage with this many prints gets its own centroid (its mic/room)
MAX_SAMPLES = 1000   # prints kept per voice (newest): ~12+ meetings of variety (rooms, mics, moods)
PER_ADD = 80         # prints taken from one recording/passage, so one meeting cannot fill a voice
THRESH = float(os.environ.get("HW_VOICE_THRESH", "0.65"))


def _unit(v):
    v = np.asarray(v, np.float32)
    return v / (np.linalg.norm(v, axis=-1, keepdims=True) + 1e-9)


def centroid(E):
    return _unit(_unit(E).mean(0))


class Library:
    def __init__(self, folder):
        self.dir = folder
        self.lock = threading.RLock()
        self._cent = {}   # id -> (mtime, centroid)

    # ---- storage
    def _index(self):
        p = os.path.join(self.dir, "voices.json")
        try:
            import json
            with open(p, encoding="utf-8") as f:
                return json.load(f).get("voices") or []
        except FileNotFoundError:
            return []
        except (OSError, ValueError):
            # a damaged list must not be rewritten with one voice (every other name would be lost)
            raise RuntimeError("קובץ ספריית הקולות פגום: %s" % p)

    def _write(self, voices):
        import json
        os.makedirs(self.dir, exist_ok=True)
        p = os.path.join(self.dir, "voices.json")
        with open(p + ".tmp", "w", encoding="utf-8") as f:
            json.dump({"voices": voices}, f, ensure_ascii=False, indent=1)
        os.replace(p + ".tmp", p)

    def _npy(self, vid):
        return os.path.join(self.dir, "".join(c for c in vid if c.isalnum()) + ".npy")

    def _photo(self, vid):
        return os.path.join(self.dir, "".join(c for c in vid if c.isalnum()) + ".jpg")

    def _ses(self, vid):
        return self._npy(vid)[:-4] + ".ses.npy"

    def sessions(self, vid, n):
        """Which add() each print came from (older libraries: all one session)."""
        try:
            s = np.load(self._ses(vid))
            if len(s) == n:
                return s
        except (OSError, ValueError):
            pass
        return np.zeros(n, np.int32)

    def prints(self, vid):
        try:
            return np.load(self._npy(vid))
        except (OSError, ValueError):
            return np.zeros((0, 0), np.float32)

    # ---- API
    def list(self):
        with self.lock:
            return self._index()

    def get(self, vid):
        return next((v for v in self.list() if v["id"] == vid), None)

    def by_name(self, name):
        key = " ".join((name or "").split())
        return next((v for v in self.list() if " ".join(v["name"].split()) == key), None)

    def add(self, name, E):
        """Adds prints to the voice called `name` (made if new). -> the voice dict."""
        name = " ".join((name or "").split())[:80]
        if not name:
            raise ValueError("name")
        E = np.asarray(E, np.float32)
        E = _unit(E[None] if E.ndim == 1 else E) if E.size else np.zeros((0, 1), np.float32)
        if len(E) > PER_ADD:
            E = E[np.linspace(0, len(E) - 1, PER_ADD).astype(int)]
        with self.lock:
            voices = self._index()
            v = next((x for x in voices if " ".join(x["name"].split()) == name), None)
            if v is None:
                v = {"id": uuid.uuid4().hex[:10], "name": name, "samples": 0, "created": time.time()}
                voices.append(v)
            if len(E):
                old = self.prints(v["id"])
                same = old.size and old.shape[1] == E.shape[1]
                oses = self.sessions(v["id"], len(old)) if same else np.zeros(0, np.int32)
                allp = np.concatenate([old, E]) if same else E
                ses = np.concatenate([oses, np.full(len(E), (oses.max() + 1) if len(oses) else 0, np.int32)])
                allp, ses = allp[-MAX_SAMPLES:], ses[-MAX_SAMPLES:]
                os.makedirs(self.dir, exist_ok=True)
                for path, arr in ((self._ses(v["id"]), ses), (self._npy(v["id"]), allp.astype(np.float32))):
                    with open(path + ".tmp", "wb") as f:   # whole file or nothing: never half a voice
                        np.save(f, arr)
                    os.replace(path + ".tmp", path)
                v["samples"] = int(len(allp))
            v["updated"] = time.time()
            self._write(voices)
            return dict(v)

    def rename(self, vid, name):
        name = " ".join((name or "").split())[:80]
        with self.lock:
            voices = self._index()
            v = next((x for x in voices if x["id"] == vid), None)
            if not v or not name:
                return None
            other = next((x for x in voices if x["name"] == name and x["id"] != vid), None)
            if other:   # renamed to an existing person: the two become one voice
                E = self.prints(vid)
                ph, ph2 = self._photo(vid), self._photo(other["id"])
                if os.path.isfile(ph) and not os.path.isfile(ph2):
                    os.replace(ph, ph2)   # keep the photo when the merged-into person has none
                self.delete(vid)
                return self.add(name, E) if E.size else self.get(other["id"])
            v["name"] = name
            v["updated"] = time.time()
            self._write(voices)
            return dict(v)

    def delete(self, vid):
        with self.lock:
            voices = [v for v in self._index() if v["id"] != vid]
            self._write(voices)
            for p in (self._npy(vid), self._ses(vid), self._photo(vid)):
                try:
                    os.remove(p)
                except OSError:
                    pass

    def centroids(self, multi=False):
        out = {}
        for v in self.list():
            p = self._npy(v["id"])
            try:
                mt = os.path.getmtime(p)
            except OSError:
                continue
            c = self._cent.get(v["id"])
            if not c or c[0] != mt:
                E = self.prints(v["id"])
                if not E.size:
                    continue
                ses = self.sessions(v["id"], len(E))
                parts = [centroid(E[ses == k]) for k in np.unique(ses) if (ses == k).sum() >= SESSION_MIN]
                c = self._cent[v["id"]] = (mt, centroid(E), parts)
            out[v["id"]] = (v["name"], c[1])
            if multi:
                out[v["id"]] = (v["name"], c[1], c[2])
        return out

    def score(self, c, entry):
        """Similarity of a speaker (centroid c) to a person: the best of the overall centroid and
        each recording's own centroid, so a voice heard on several mics/rooms matches on all."""
        cs = [entry[1]] + list(entry[2] if len(entry) > 2 else [])
        return max(float(c @ x) for x in cs if x.shape == c.shape) if any(x.shape == c.shape for x in cs) else -1.0

    def match(self, clusters, thresh=None):
        """clusters {spk: (n, dim) prints} -> {spk: {"name", "voice", "score"}} for the speakers
        recognised; each voice goes to at most one speaker (best score first)."""
        th = THRESH if thresh is None else thresh
        cents = self.centroids(multi=True)
        pairs = []
        for k, E in (clusters or {}).items():
            E = np.asarray(E, np.float32)
            if not E.size:
                continue
            c = centroid(E)
            for vid, entry in cents.items():
                s = self.score(c, entry)
                if s > -1:
                    pairs.append((s, k, vid, entry[0]))
        pairs.sort(reverse=True)
        out, used = {}, set()
        for s, k, vid, name in pairs:
            if s < th or k in out or vid in used:
                continue
            out[k] = {"name": name, "voice": vid, "score": round(s, 3)}
            used.add(vid)
        return out
