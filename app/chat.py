# AI chat over meetings: builds what the local model sees (pure functions, unit-tested in
# tests\test_ai_chat.py). The HTTP side, threads and GPU hand-over live in api_ai.py.
#
# One meeting: the whole speaker-labelled transcript with [mm:ss] times (cut parts left out)
# when it fits the model context; a long one -> the start + the lines that match the request
# (keyword retrieval, Hebrew prefixes stripped) + evenly spaced lines to fill the room left.
# All meetings: the best search hits with their neighbours, each one a numbered [מקור N].

import os
import re
import time

import search
from ai_prompts import CHAT_ALL_SYSTEM, CHAT_PARTIAL_NOTE, CHAT_SYSTEM

CTX_MAX = int(os.environ.get("HW_CHAT_CTX", "32768") or 32768)   # gemma4:26b on the A5000: 32k fits
NUM_PREDICT = 2048
CHARS_PER_TOKEN = 2.5      # Hebrew in gemma's tokenizer, on the safe side
HIST_CHARS = 6000          # previous turns kept (newest first)
HIST_TURNS = 10
LINE_CHARS = 450           # consecutive segments of one speaker are joined up to this
HEAD_CHARS = 2500          # the start of a long meeting always goes in (who, what, agenda)
SYS_TOKENS = 900


def mmss(sec):
    sec = int(sec or 0)
    return "%d:%02d" % (sec // 60, sec % 60) if sec < 3600 else "%d:%02d:%02d" % (sec // 3600, sec % 3600 // 60, sec % 60)


def lines_for(job):
    """[(start, "[mm:ss] name: text")] - one line per speaker turn (joined segments)."""
    out, cur = [], None
    for a, z, who, t in search.job_rows(job):
        if cur and cur[1] == who and cur[2] + 3.0 >= a and len(cur[3]) + len(t) < LINE_CHARS:
            cur[2], cur[3] = z, cur[3] + " " + t
            continue
        if cur:
            out.append(cur)
        cur = [a, who, z, t]
    if cur:
        out.append(cur)
    return [(a, "[%s] %s%s" % (mmss(a), (who + ": ") if who else "", t)) for a, who, _, t in out]


def participants(job):
    """Speaker names in order of first appearance; unnamed ones as "דובר N"."""
    seen = []
    for _, _, who, _ in search.job_rows(job):
        if who and who not in seen:
            seen.append(who)
    return seen


def tokens(chars):
    return int(chars / CHARS_PER_TOKEN) + 1


def ctx_for(chars):
    need = tokens(chars) + SYS_TOKENS + NUM_PREDICT
    for n in (8192, 16384, 32768, 65536):
        if need <= n or n >= CTX_MAX:
            return min(n, CTX_MAX)
    return CTX_MAX


def budget_chars(history_chars=0):
    """Transcript room inside the largest context we allow."""
    return int((CTX_MAX - SYS_TOKENS - NUM_PREDICT - tokens(history_chars)) * CHARS_PER_TOKEN)


def pick_lines(lines, query, budget):
    """lines: [(start, text)] in time order. Returns (text, partial)."""
    total = sum(len(t) + 1 for _, t in lines)
    if total <= budget:
        return "\n".join(t for _, t in lines), False
    chosen, used = set(), 0

    def take(i):
        nonlocal used
        if i in chosen or not (0 <= i < len(lines)):
            return True
        n = len(lines[i][1]) + 1
        if used + n > budget:
            return False
        chosen.add(i)
        used += n
        return True

    for i in range(len(lines)):                       # the start
        if used + len(lines[i][1]) > min(HEAD_CHARS, budget // 8):
            break
        take(i)
    qt = search.terms(query)
    if qt:
        scored = []
        for i, (_, t) in enumerate(lines):
            got, bonus = search.score(search.norm(t), qt)
            if got:
                scored.append((got + bonus, i))
        scored.sort(key=lambda x: (-x[0], x[1]))
        room = int(budget * 0.75)
        for _, i in scored:
            if used >= room:
                break
            for k in (i, i - 1, i + 1):               # the hit and its neighbours
                take(k)
    left = [i for i in range(len(lines)) if i not in chosen]
    if left and used < budget:                        # fill evenly with the rest
        avg = max(1, sum(len(lines[i][1]) + 1 for i in left) // len(left))
        n = max(1, (budget - used) // avg)
        step = max(1.0, len(left) / float(n))
        k = 0.0
        while int(k) < len(left):
            if not take(left[int(k)]):
                break
            k += step
    out, prev = [], -1
    for i in sorted(chosen):
        if prev >= 0 and i != prev + 1:
            out.append("…")
        out.append(lines[i][1])
        prev = i
    return "\n".join(out), True


def history_msgs(history):
    """The last turns that fit HIST_CHARS, oldest first, as Ollama messages."""
    out, n = [], 0
    for turn in reversed([t for t in history or [] if t.get("text")][-HIST_TURNS:]):
        n += len(turn["text"])
        if n > HIST_CHARS and out:
            break
        out.append({"role": "assistant" if turn.get("role") == "assistant" else "user",
                    "content": turn["text"][:HIST_CHARS]})
    return list(reversed(out))


def build_messages(jobs, question, history=None, budget=None):
    """jobs: [job dict] (usually one). Returns (messages, num_ctx, partial)."""
    hist = history_msgs(history)
    hchars = sum(len(m["content"]) for m in hist)
    budget = budget or budget_chars(hchars + len(question))
    lines, head = [], []
    for j in jobs:
        name = os.path.splitext(j.get("name") or "")[0]
        if len(jobs) > 1:
            lines.append((0, "=== %s ===" % name))
        lines += lines_for(j)
        when = time.strftime("%d.%m.%Y", time.localtime(j["created"])) if j.get("created") else ""
        ppl = participants(j)
        head.append("ההקלטה: %s%s\nמשתתפים (לפי שמות הדוברים): %s" % (
            name, (" (%s)" % when) if when else "", ", ".join(ppl) if ppl else "לא זוהו דוברים"))
    # the recent questions help find the right parts for a follow-up ("ומה איתו?")
    query = question + " " + " ".join(t.get("text", "") for t in (history or [])[-2:] if t.get("role") == "user")
    text, partial = pick_lines(lines, query, budget)
    if not text.strip():
        raise ValueError("empty transcript")
    system = CHAT_SYSTEM + "\n" + "\n".join(head) + "\n" + (CHAT_PARTIAL_NOTE if partial else "") + \
        "\nהתמלול:\n" + text
    msgs = [{"role": "system", "content": system}] + hist + [{"role": "user", "content": question}]
    return msgs, ctx_for(len(system) + hchars + len(question)), partial


# ---- all meetings ---------------------------------------------------------------------------

def gather(hits, get_job, max_sources=10, around=2, budget=None):
    """hits: search hits (best first). get_job(pid, job id) -> job dict or None.
    Returns (blocks text, sources) - each source one numbered passage with its neighbours."""
    budget = budget or budget_chars(4000)
    blocks, sources, used, taken = [], [], 0, {}
    for h in hits:
        if len(sources) >= max_sources:
            break
        key = (h.get("pid"), h.get("job"))
        if any(abs(h["start"] - s) < 45 for s in taken.get(key, [])):
            continue                                   # same passage already in
        job = get_job(h.get("pid"), h.get("job"))
        rows = search.job_rows(job) if job else []
        i = next((k for k, r in enumerate(rows) if abs(r[0] - h["start"]) < 0.01), None)
        if i is None:
            sel = [(h["start"], 0, h.get("spk_name") or "", h.get("snippet") or h.get("text") or "")]
        else:
            sel = rows[max(0, i - around): i + around + 1]
        n = len(sources) + 1
        title = " / ".join(x for x in (h.get("project"), os.path.splitext(h.get("name") or "")[0]) if x)
        when = ""
        if job and job.get("created"):
            when = " (%s)" % time.strftime("%d.%m.%Y", time.localtime(job["created"]))
        body = "\n".join("[%s] %s%s" % (mmss(a), (who + ": ") if who else "", t) for a, _, who, t in sel)
        block = "[מקור %d] פגישה: %s%s\n%s" % (n, title or "ללא שם", when, body)
        if used + len(block) > budget:
            break
        used += len(block)
        blocks.append(block)
        taken.setdefault(key, []).append(h["start"])
        sources.append({"n": n, "pid": h.get("pid"), "job": h.get("job"), "name": h.get("name"),
                        "project": h.get("project"), "start": h["start"]})
    return "\n\n".join(blocks), sources


def build_all_messages(blocks, question, history=None):
    hist = history_msgs(history)
    system = CHAT_ALL_SYSTEM + "\nהקטעים שנמצאו:\n\n" + blocks
    msgs = [{"role": "system", "content": system}] + hist + [{"role": "user", "content": question}]
    return msgs, ctx_for(len(system) + sum(len(m["content"]) for m in hist) + len(question))


def cited(text, sources):
    """The sources the answer actually cites ([מקור 2, 3:10] / מקור 2 ו-3); all of them if none."""
    nums = {int(d) for d in re.findall(r"מקור\s*(\d+)(?![:\d])", text)}
    for m in re.finditer(r"מקורות\s*([\d\s,ו\-]+)", text):
        nums.update(int(d) for d in re.findall(r"\d+", m.group(1)))
    got = [s for s in sources if s["n"] in nums]
    return got or sources
