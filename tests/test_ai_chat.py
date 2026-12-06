# Chat context tests: speaker names, [mm:ss], cuts, long-meeting retrieval, history, the
# all-meetings sources and citations, default prompts. Run: python -X utf8 tests\test_ai_chat.py
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "app"))
import chat  # noqa: E402
import search  # noqa: E402
from ai_prompts import DEFAULT_PROMPTS  # noqa: E402


def check(cond, what):
    print(("ok   " if cond else "FAIL ") + what)
    if not cond:
        check.failed += 1


check.failed = 0

JOB = {"id": "j1", "name": "ישיבת הנהלה.mp3",
       "segments": [[0, 3, "שלום לכולם."], [3, 6, "נתחיל בתקציב."], [6, 70, "הוחלט לקצץ עשרה אחוז."],
                    [70, 75, "את זה מחקנו מהעריכה."], [75, 80, "מיכל תשלח דוח עד יום חמישי."]],
       "spk": [0, 0, 1, 2, 2], "speakers": {"0": {"name": "יוסי"}, "2": {"name": "מיכל"}},
       "cuts": [[69.5, 75.2]], "created": 1764000000}


def test_lines():
    ls = [t for _, t in chat.lines_for(JOB)]
    check(ls[0] == "[0:00] יוסי: שלום לכולם. נתחיל בתקציב.", "same speaker joined, name + time: %r" % ls[0])
    check(ls[1].startswith("[0:06] דובר 2: "), "unnamed speaker -> 'דובר 2': %r" % ls[1])
    check(not any("מחקנו" in l for l in ls), "cut segment left out")
    check(ls[-1] == "[1:15] מיכל: מיכל תשלח דוח עד יום חמישי.", "last line %r" % ls[-1])
    check(chat.participants(JOB) == ["יוסי", "דובר 2", "מיכל"], "participants in order")


def test_messages():
    msgs, ctx, partial = chat.build_messages([JOB], "מה הוחלט?", [])
    sysm = msgs[0]["content"]
    check(msgs[0]["role"] == "system" and msgs[-1] == {"role": "user", "content": "מה הוחלט?"}, "message roles")
    check("משתתפים (לפי שמות הדוברים): יוסי, דובר 2, מיכל" in sysm, "participants in the system prompt")
    check("[0:06] דובר 2: הוחלט לקצץ" in sysm and "מחקנו" not in sysm, "transcript with times, no cuts")
    check(not partial and ctx == 8192, "short meeting: whole, ctx 8192 (got %d)" % ctx)
    hist = [{"role": "user", "text": "מי ישלח דוח?"}, {"role": "assistant", "text": "מיכל [1:15]"}]
    msgs, _, _ = chat.build_messages([JOB], "ועד מתי?", hist)
    check([m["role"] for m in msgs] == ["system", "user", "assistant", "user"], "history kept in order")
    big = [{"role": "user", "text": "x" * 5000}] * 30
    check(len(chat.history_msgs(big)) <= 2, "history bounded by chars")


def test_retrieval():
    segs, spk = [], []
    for i in range(3000):   # ~2.5 hours of talk
        segs.append([i * 3.0, i * 3.0 + 3, "דיברנו על נושאים כלליים שונים בפגישה הזאת מספר %d." % i])
        spk.append(i % 3)
    segs[2100][2] = "הספק החדש של המזגנים יגיע ביום ראשון."
    job = {"id": "long", "name": "ארוכה", "segments": segs, "spk": spk, "speakers": {}}
    msgs, ctx, partial = chat.build_messages([job], "מתי יגיע הספק של המזגנים?", [], budget=20000)
    s = msgs[0]["content"]
    check(partial and "המזגנים יגיע" in s, "long meeting: relevant line retrieved")
    check("מספר 0." in s, "long meeting: the start is always in")
    check("…" in s and len(s) < 24000, "long meeting: gaps marked, within budget (%d chars)" % len(s))
    check("רק הקטעים הרלוונטיים" in s, "partial note in the prompt")
    # follow-up without the keyword still finds it via the previous user turn
    hist = [{"role": "user", "text": "מה עם הספק של המזגנים?"}, {"role": "assistant", "text": "יגיע ביום ראשון"}]
    msgs, _, _ = chat.build_messages([job], "ומי אחראי על זה?", hist, budget=20000)
    check("המזגנים יגיע" in msgs[0]["content"], "follow-up retrieval uses the previous question")
    msgs, _, partial = chat.build_messages([job, JOB], "סכם כל הקלטה", [], budget=20000)
    s = msgs[0]["content"]
    check(partial and "=== ישיבת הנהלה ===" in s and "מיכל תשלח דוח" in s and "=== ארוכה ===" in s,
          "two meetings: the short one whole next to a long one")
    whole = sum(len(t) for _, t in chat.lines_for(job))
    check(chat.ctx_for(whole) == chat.CTX_MAX, "ctx capped at CTX_MAX")


def test_all():
    jobs = {("p1", "j1"): JOB}
    hits = [{"pid": "p1", "job": "j1", "name": JOB["name"], "project": "הנהלה", "start": 6.0, "spk_name": "דובר 2"},
            {"pid": "p1", "job": "j1", "name": JOB["name"], "project": "הנהלה", "start": 6.0, "spk_name": "דובר 2"},
            {"pid": "p1", "job": "j1", "name": JOB["name"], "project": "הנהלה", "start": 75.0, "spk_name": "מיכל"}]
    blocks, sources = chat.gather(hits, lambda p, j: jobs.get((p, j)), around=1)
    check(len(sources) == 1 and sources[0]["n"] == 1 and sources[0]["start"] == 6.0, "gather: one source per meeting")
    check(blocks.count("נתחיל בתקציב") == 1 and "מיכל תשלח" in blocks, "gather: passages merged without repeats")
    b1, _ = chat.gather([dict(hits[0], start=0.0), hits[2]], lambda p, j: jobs.get((p, j)), around=0)
    check("\n…\n" in b1, "gather: gap between passages marked")
    check("[מקור 1] פגישה: הנהלה / ישיבת הנהלה" in blocks and "[0:03] יוסי: נתחיל בתקציב." in blocks,
          "blocks carry meeting name and neighbours")
    msgs, ctx = chat.build_all_messages(blocks, "מה הוחלט?", [])
    check("[מקור N, mm:ss]" in msgs[0]["content"], "all-meetings prompt asks for citations")
    sources = [dict(sources[0]), dict(sources[0], n=2, start=75.0)]
    got = chat.cited("הוחלט לקצץ [מקור 2, 1:15].", sources)
    check([s["n"] for s in got] == [2], "cited() keeps only cited sources")
    check(got[0]["start"] == 75.0, "cited() start = cited time")
    got = chat.cited("[מקור 1, 0:03]", sources)
    check(got[0]["start"] == 3.0, "cited() moves start to the cited moment")
    check(len(chat.cited("אין ציטוט", sources)) == 2, "cited() falls back to all")
    check(chat.cited("לא מצאתי את זה בהקלטות.", sources) == [], "cited(): not found -> no sources")
    old = dict(JOB, id="j0", created=1700000000)
    jobs[("p0", "j0")] = old
    hits2 = [dict(hits[0])] + [{"pid": "p0", "job": "j0", "name": "ישנה", "project": "ישן", "start": 6.0}]
    b2, s2 = chat.gather(hits2, lambda p, j: jobs.get((p, j)))
    check([s["job"] for s in s2] == ["j0", "j1"] and b2.index("ישן") < b2.index("הנהלה /"),
          "gather orders passages oldest meeting first")
    check([s["n"] for s in chat.cited("ראו מקורות 1 ו-2", sources)] == [1, 2], "cited() 'מקורות 1 ו-2'")


def test_prompts():
    ids = [p["id"] for p in DEFAULT_PROMPTS]
    check(ids == ["email", "short", "decisions", "open"], "default prompts")
    em = DEFAULT_PROMPTS[0]["text"]
    check(all(w in em for w in ("נושא", "פתיחה", "תקציר", "החלטות", "משימות", "אחראי", "סגירה")),
          "email prompt has all parts")


if __name__ == "__main__":
    test_lines()
    test_messages()
    test_retrieval()
    test_all()
    test_prompts()
    print("FAILED: %d" % check.failed if check.failed else "ALL OK")
    sys.exit(1 if check.failed else 0)
