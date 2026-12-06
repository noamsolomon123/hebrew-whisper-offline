# Search index tests: Hebrew prefixes, normalization, cuts, FTS5 trigram and the LIKE fallback,
# open-window jobs, stale/missing index rebuild. Run: python -X utf8 tests\test_ai_search.py
import json
import os
import shutil
import sys
import tempfile

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "app"))
import search  # noqa: E402

JOB_A = {"id": "ja", "name": "ישיבת תקציב.mp3", "created": 1764000000,
         "segments": [[0, 4, "בוקר טוב, נתחיל בתקציב של הרבעון."],
                      [4, 9, "דני, מה מצב ההזמנות מהספק?"],
                      [9, 15, "החלטנו להעביר את הכסף לשיווק."],
                      [15, 20, "המשפט הזה נמחק בעריכה ומדבר על תקציב סודי."],
                      [20, 26, "וכשנגיע לסוף החודש נבדוק שוב את ההוצאות."]],
         "spk": [0, 1, 0, 1, 2],
         "speakers": {"0": {"name": "רונית"}, "1": {"name": "דני"}},
         "cuts": [[14.5, 20.5]]}
JOB_B = {"id": "jb", "name": "פגישת צוות.mp3",
         "segments": [[0, 5, "השיחה היום על הגיוס של המפתחים."], [5, 9, "תקציבים לא נדונו."]],
         "spk": None}


def check(cond, what):
    print(("ok   " if cond else "FAIL ") + what)
    if not cond:
        check.failed += 1


check.failed = 0


def run(force_plain):
    tag = "plain" if force_plain else "fts5"
    d = tempfile.mkdtemp()
    try:
        pdir = os.path.join(d, "_projects")
        os.makedirs(pdir)
        with open(os.path.join(pdir, "p1.json"), "w", encoding="utf-8") as f:
            json.dump({"id": "p1", "name": "רבעון 4", "jobs": [JOB_A]}, f, ensure_ascii=False)
        idx = search.Index(os.path.join(d, "_index.sqlite"), pdir, force_plain=force_plain)
        check(idx.sync() == 1, "%s: sync indexes the project file" % tag)
        check(idx.fts == (not force_plain), "%s: fts flag %s" % (tag, idx.fts))
        check(idx.count() == 4, "%s: 4 rows (the cut segment is left out), got %d" % (tag, idx.count()))
        hits = search.search(idx, "תקציב")
        check(len(hits) == 1 and hits[0]["start"] == 0 and hits[0]["spk_name"] == "רונית",
              "%s: 'תקציב' finds 'בתקציב' with the speaker name" % tag)
        check(hits and hits[0]["project"] == "רבעון 4" and hits[0]["job"] == "ja", "%s: hit has project/job" % tag)
        hits = search.search(idx, "בתקציב")
        check(len(hits) == 1, "%s: 'בתקציב' (prefixed query) finds it too" % tag)
        hits = search.search(idx, "הספק")
        check(len(hits) == 1 and hits[0]["spk_name"] == "דני", "%s: 'הספק' finds 'מהספק'" % tag)
        hits = search.search(idx, "סודי")
        check(not hits, "%s: words in cut parts are not found" % tag)
        hits = search.search(idx, "כשנגיע")
        check(len(hits) == 1, "%s: 'כשנגיע' finds 'וכשנגיע'" % tag)
        hits = search.search(idx, "הוצאה")   # final-letter/plural forms: 'הוצאות' contains 'הוצא'
        check(len(hits) == 0 or hits[0]["start"] == 20, "%s: no false hit for 'הוצאה'" % tag)
        hits = search.search(idx, "ההוצאות")
        check(len(hits) == 1, "%s: 'ההוצאות' matches" % tag)
        hits = search.search(idx, "תקציב", open_jobs=[JOB_B], open_pid=None, open_project="")
        check(len(hits) == 2 and any(h.get("open") for h in hits), "%s: open window job 'תקציבים' found" % tag)
        # the saved copy of an open job is skipped (the open one is newer)
        hits = search.search(idx, "תקציב", open_jobs=[dict(JOB_A, segments=JOB_A["segments"][1:])])
        check(not hits, "%s: saved copy of an open job is skipped" % tag)
        # after_save / after_delete
        idx.index_project("p2", "צוות", [JOB_B])
        check(len(search.search(idx, "מפתחים")) == 1, "%s: index_project adds rows" % tag)
        idx.remove_project("p2")
        check(len(search.search(idx, "מפתחים")) == 0, "%s: remove_project drops rows" % tag)
        # missing index file -> rebuilt by sync
        os.remove(idx.path)
        idx.sync()
        check(len(search.search(idx, "תקציב")) == 1, "%s: deleted index rebuilt from the project files" % tag)
        # stale: project file changed on disk
        with open(os.path.join(pdir, "p1.json"), "w", encoding="utf-8") as f:
            json.dump({"id": "p1", "name": "רבעון 4", "jobs": [JOB_B]}, f, ensure_ascii=False)
        os.utime(os.path.join(pdir, "p1.json"), (1, 1))
        idx.sync()
        check(len(search.search(idx, "מפתחים")) == 1 and not search.search(idx, "הספק"),
              "%s: changed project file re-indexed" % tag)
        os.remove(os.path.join(pdir, "p1.json"))
        idx.sync()
        check(idx.count() == 0, "%s: deleted project file dropped" % tag)
    finally:
        shutil.rmtree(d, ignore_errors=True)


def unit():
    check(search.norm("בְּתַקְצִיב, ש\"ח!").strip() == "בתקציב שח", "norm: niqqud + punctuation + quote")
    check(search.norm("מלך").strip() == "מלכ", "norm: final letters")
    check("תקציב" in search.variants("בתקציב") and "תקציב" in search.variants("ובתקציב"), "variants strip prefixes")
    check(search.variants("של") == ["של"], "short word keeps itself")
    check(search.terms("מה הוחלט על התקציב?") == [search.variants("הוחלט"), search.variants("התקציב")],
          "terms drop stop words")
    check(search.in_cuts(10, 12, [(9, 13)]) and not search.in_cuts(10, 20, [(19, 21)]), "in_cuts")
    long = "א" * 300 + " בתקציב " + "ב" * 300
    sn = search.snippet(long, search.terms("תקציב"))
    check("בתקציב" in sn and len(sn) < 200, "snippet around the hit")


if __name__ == "__main__":
    unit()
    run(False)
    run(True)
    print("FAILED: %d" % check.failed if check.failed else "ALL OK")
    sys.exit(1 if check.failed else 0)
