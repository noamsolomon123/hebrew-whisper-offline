# Vocabulary: names/terms Whisper should prefer (hotwords) + word fixes learned from the user's
# corrections, applied to every new transcript. Stored in <Output>\_vocab.json:
#   {"terms": ["רפאל", ...], "fixes": [{"from": "כיפת ברזל", "to": "כיפת-ברזל", "count": 2}, ...]}

import difflib
import json
import os
import re
import threading

PREFIX = "והבלמשכ"          # Hebrew one-letter prefixes: ו ה ב ל מ ש כ (and chains, e.g. "וכש")
MAX_TERMS = 300
MAX_HOTWORDS_CHARS = 600     # hotwords go into Whisper's prompt (448 tokens max with the text)
PUNCT = ".,!?;:\"'()[]{}«»״׳-–—…"
lock = threading.RLock()


def _clean_list(xs, n):
    out, seen = [], set()
    for x in xs or []:
        x = " ".join(str(x).split())[:80]
        if x and x not in seen:
            seen.add(x)
            out.append(x)
    return out[:n]


def load(path):
    try:
        with open(path, encoding="utf-8") as f:
            d = json.load(f)
    except (OSError, ValueError):
        d = {}
    return normalize(d)


def normalize(d):
    terms = _clean_list(d.get("terms") if isinstance(d, dict) else None, MAX_TERMS)
    fixes, seen = [], {}
    for f in (d.get("fixes") if isinstance(d, dict) else None) or []:
        if not isinstance(f, dict):
            continue
        a, b = " ".join(str(f.get("from") or "").split()), " ".join(str(f.get("to") or "").split())
        if not a or a == b or len(a) > 80 or len(b) > 80:
            continue
        try:
            c = max(1, int(f.get("count") or 1))
        except (TypeError, ValueError):
            c = 1
        if a in seen:
            seen[a].update(to=b, count=max(c, seen[a]["count"]))
        else:
            seen[a] = {"from": a, "to": b, "count": c}
            fixes.append(seen[a])
    return {"terms": terms, "fixes": fixes}


def save(path, d):
    d = normalize(d)
    with lock:
        os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
        with open(path + ".tmp", "w", encoding="utf-8") as f:
            json.dump(d, f, ensure_ascii=False, indent=1)
        os.replace(path + ".tmp", path)
    return d


def hotwords(d):
    out, size = [], 0
    for t in d.get("terms") or []:
        if size + len(t) + 2 > MAX_HOTWORDS_CHARS:
            break
        out.append(t)
        size += len(t) + 2
    return ", ".join(out) or None


def _pattern(fixes):
    # One pass, longest "from" first, so phrases win and a fix never re-fixes another's output.
    # Whole words only, optionally after Hebrew prefix letters ("ו" + "רפאל" -> "ורפאל" fixed too);
    # 1-2 letter words take no prefix ("שה" must not hit "משה").
    alts = []
    for f in sorted(fixes, key=lambda f: -len(f["from"])):
        pre = "[%s]{0,3}" % PREFIX if len(f["from"]) >= 3 else ""
        alts.append("(?:(?P<p%d>%s)%s)" % (len(alts), pre, re.escape(f["from"])))
    return re.compile(r"(?<!\w)(?:%s)(?!\w)" % "|".join(alts)), sorted(fixes, key=lambda f: -len(f["from"]))


def apply(text, fixes):
    """Learned fixes on a text."""
    if not text or not fixes:
        return text
    rx, order = _pattern(fixes)

    def rep(m):
        for i, f in enumerate(order):
            if m.group("p%d" % i) is not None:
                return m.group("p%d" % i) + f["to"]
        return m.group(0)
    return rx.sub(rep, text)


def _strip(w):
    return w.strip(PUNCT)


def diff(old, new, max_words=3):
    """Word-level corrections between two versions of a text -> [(from, to)].
    Only replacements of up to max_words words (deleted/added words teach nothing)."""
    a, b = old.split(), new.split()
    out = []
    sm = difflib.SequenceMatcher(None, [_strip(w) for w in a], [_strip(w) for w in b], autojunk=False)
    for op, i1, i2, j1, j2 in sm.get_opcodes():
        if op != "replace" or i2 - i1 > max_words or j2 - j1 > max_words:
            continue
        x = " ".join(_strip(w) for w in a[i1:i2]).strip()
        y = " ".join(_strip(w) for w in b[j1:j2]).strip()
        if x and y and x != y:
            out.append((x, y))
    return out


def learn(d, pairs):
    """Adds (from, to) pairs to d["fixes"] (count++ when known). -> d."""
    fixes = {f["from"]: f for f in d.setdefault("fixes", [])}
    for x, y in pairs:
        f = fixes.get(x)
        if f:
            f["count"] = f.get("count", 1) + 1 if f["to"] == y else 1
            f["to"] = y
        else:
            f = fixes[x] = {"from": x, "to": y, "count": 1}
            d["fixes"].append(f)
    return d


def retime_words(words, a, z, new_text):
    """job["words"] after segment [a, z] became new_text: words inside keep their times where the
    text is the same; changed words share the time of the words they replace."""
    words = words or []
    inside = [i for i, w in enumerate(words) if a - 0.05 <= (w[0] + w[1]) / 2 <= z + 0.05]
    old = [words[i] for i in inside]
    toks = new_text.split()
    sm = difflib.SequenceMatcher(None, [_strip(w[2]) for w in old], [_strip(t) for t in toks],
                                 autojunk=False)
    out = []
    for op, i1, i2, j1, j2 in sm.get_opcodes():
        if op == "equal":
            out += [[old[i][0], old[i][1], toks[j1 + i - i1]] for i in range(i1, i2)]
            continue
        if j2 == j1:
            continue   # deleted words
        if i2 > i1:
            s, e = old[i1][0], old[i2 - 1][1]
        else:   # inserted: a point between the neighbours
            s = old[i1 - 1][1] if i1 > 0 else (old[0][0] if old else a)
            e = s
        step = (e - s) / (j2 - j1)
        out += [[round(s + k * step, 3), round(s + (k + 1) * step, 3), toks[j1 + k]]
                for k in range(j2 - j1)]
    if not inside:
        # no words there (words were off, or a new segment): place them evenly over the segment
        step = (z - a) / max(1, len(toks))
        out = [[round(a + k * step, 3), round(a + (k + 1) * step, 3), t] for k, t in enumerate(toks)]
        pos = next((i for i, w in enumerate(words) if w[0] >= a), len(words))
        return words[:pos] + out + words[pos:]
    return words[:inside[0]] + out + words[inside[-1] + 1:]
