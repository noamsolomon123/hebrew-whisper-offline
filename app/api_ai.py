# AI chat + search endpoints (plugin: auto-imported by api_registry.load_plugins).
#
#   POST /api/chat {jobs:[id,...]|"all", text}  -> {chat_id}
#   GET  /api/chat/poll?id=                     -> {text, done, error, sources, status}
#   POST /api/chat/clear {job}                  -> {ok}      (job id, or "all")
#   GET  /api/prompts                           -> {prompts:[{id,title,text}]}
#   POST /api/prompts {prompts:[...]|null}      -> {prompts}  (null/[] = back to the defaults)
#   GET  /api/search?q=&limit=                  -> {hits:[{pid,project,job,name,start,spk_name,snippet,open?}]}
#
# GPU: one answer at a time; waits while a transcription runs, then frees Whisper exactly like
# server.run_ai (gpu["holder"] = "ai"). ai.generating() makes the worker's ai.unload() wait for
# a streaming answer before it loads Whisper back.

import contextlib
import gc
import os
import threading
import time
import traceback
import uuid

import ai
import api_registry as R
import appbase
import chat
import search
from ai_prompts import DEFAULT_PROMPTS

C = R.ctx
INDEX = search.Index(os.path.join(C.OUT_DIR, "_index.sqlite"), C.projects.DIR)
PROMPTS = os.path.join(C.OUT_DIR, "_prompts.json")
ai.ai_remote.PATH = os.path.join(C.OUT_DIR, "_ai.json")
chats = {}            # chat_id -> state dict
all_history = []      # the "all meetings" conversation (not tied to one job; kept in memory)
gen_lock = threading.Lock()
MAX_TEXT = 8000


def _err(h, code, msg):
    return h.send(code, {"error": msg})


# ---- search ---------------------------------------------------------------------------------

def _open_jobs():
    with C.lock:
        return [C.jobs[i] for i in C.order if i in C.jobs and C.jobs[i].get("segments")]


def do_search(q, limit=50, all_words=True, drop_stop=True):
    try:
        INDEX.sync()
    except Exception:
        C.log("search sync FAILED\n" + traceback.format_exc())
    return search.search(INDEX, q, _open_jobs(), C.project.get("id"), C.project.get("name") or "",
                         limit=limit, all_words=all_words, drop_stop=drop_stop)


@R.get("/api/search")
def api_search(h, q):
    text = ((q.get("q") or [""])[0]).strip()[:200]
    try:
        limit = max(1, min(200, int((q.get("limit") or ["50"])[0])))
    except ValueError:
        limit = 50
    if not text:
        return h.send(200, {"hits": []})
    hits = do_search(text, limit, drop_stop=False)
    for x in hits:
        x.pop("text", None)
    return h.send(200, {"hits": hits})


def _after_save(pid, name, jobs):
    INDEX.index_project(pid, name, jobs)


def _after_delete(pid):
    INDEX.remove_project(pid)


def _safe(fn, *a):
    try:
        return fn(*a)
    except Exception:
        C.log("ai plugin: %s FAILED\n%s" % (getattr(fn, "__name__", "?"), traceback.format_exc()))


R.hook("after_save", _after_save)
R.hook("after_delete", _after_delete)
threading.Thread(target=_safe, args=(INDEX.sync,), daemon=True).start()   # warm / rebuild at start


# ---- prompts --------------------------------------------------------------------------------

def load_prompts():
    d = appbase.read_json(PROMPTS)
    if isinstance(d, dict) and isinstance(d.get("prompts"), list):
        return d["prompts"]
    return [dict(p) for p in DEFAULT_PROMPTS]


def clean_prompts(items):
    out, ids = [], set()
    for p in items[:50]:
        if not isinstance(p, dict):
            raise ValueError("prompt must be an object")
        title = str(p.get("title") or "").strip()[:80]
        text = str(p.get("text") or "").strip()[:4000]
        if not title or not text:
            raise ValueError("every prompt needs a title and a text")
        pid = "".join(c for c in str(p.get("id") or "") if c.isalnum() or c in "-_")[:40] or uuid.uuid4().hex[:8]
        while pid in ids:
            pid = uuid.uuid4().hex[:8]
        ids.add(pid)
        out.append({"id": pid, "title": title, "text": text})
    return out


@R.get("/api/prompts")
def api_prompts(h, q):
    return h.send(200, {"prompts": load_prompts()})


@R.post("/api/prompts")
def api_prompts_save(h, q, body):
    if not isinstance(body, dict) or "prompts" not in body:
        return _err(h, 400, "expected {prompts:[...]}")
    items = body["prompts"]
    if not items:   # null / [] -> defaults
        try:
            os.remove(PROMPTS)
        except OSError:
            pass
        return h.send(200, {"prompts": load_prompts()})
    if not isinstance(items, list):
        return _err(h, 400, "prompts must be a list")
    try:
        items = clean_prompts(items)
    except ValueError as e:
        return _err(h, 400, str(e))
    appbase.write_json_atomic(PROMPTS, {"prompts": items})
    return h.send(200, {"prompts": items})


# ---- chat -----------------------------------------------------------------------------------

def _wait_gpu(st):
    """Never next to a running transcription; then Whisper leaves the GPU (like server.run_ai)."""
    t0 = time.time()
    while time.time() - t0 < 6 * 3600:
        running = any(j.get("state") == "running" for j in list(C.jobs.values()))
        loading = C.status.get("model") == "loading"
        if not running and not loading:
            break
        st["status"] = "ממתין לסיום התמלול…" if running else "ממתין לטעינת מודל התמלול…"
        time.sleep(0.5)



def _take_gpu():
    """Called with C.gpu_lock held: Whisper leaves the GPU (like server.run_ai)."""
    if C.gpu["holder"] == "whisper":
        C.engine._models.clear()
        gc.collect()
        C.gpu["holder"] = "ai"


def _project_job(pid, jid):
    for j in _open_jobs():
        if j.get("id") == jid:
            return j
    try:
        for j in C.projects.load(pid).get("jobs") or []:
            if j.get("id") == jid:
                return j
    except (OSError, ValueError, TypeError):
        pass
    return None


def _run(cid, st, build, on_done, on_error):
    try:
        remote = ai.ai_remote.active()
        with gen_lock if not remote else contextlib.nullcontext():   # one answer at a time on the GPU
            if not remote:
                _wait_gpu(st)
            with C.gpu_lock if not remote else contextlib.nullcontext():   # held to the end of the answer
                if not remote:
                    _take_gpu()
                st["status"] = "מחפש בהקלטות…" if st.get("all") else "קורא את התמלול…"

                def grow(text):
                    st["text"] = text
                for scale in (1.0, 0.55, 0.3):   # the context estimate is a guess: shrink and retry
                    msgs, num_ctx, sources = build(scale)
                    st["sources"] = sources
                    st["status"] = "כותב…"
                    try:
                        with ai.generating():
                            text, model = ai.chat_stream(msgs, num_ctx, grow, chat.NUM_PREDICT, C.log)
                        break
                    except RuntimeError as e:
                        if "longer than the context" not in str(e) or scale == 0.3:
                            raise
                        C.log("chat %s: prompt too long for ctx %d, retrying smaller" % (cid, num_ctx))
        text = text.strip() or "לא התקבלה תשובה מהמודל. לנסות שוב."
        if st.get("all") and sources:
            st["sources"] = chat.cited(text, sources)
        st.update(text=text, done=True, status="", model=model)
        on_done(text, model)
        C.log("chat done %s (%s, ctx %d, %d chars)" % (cid, model, num_ctx, len(text)))
    except Exception as e:
        msg = str(e).splitlines()[0][:300] if str(e) else repr(e)
        if "Connection refused" in msg or "actively refused" in msg or "timed out" in msg:
            msg = "אין חיבור למנוע ה-AI (%s)" % msg
        st.update(error=msg, done=True, status="")
        on_error()
        C.log("chat FAILED %s\n%s" % (cid, traceback.format_exc()))


def _prune():
    old = time.time() - 3600
    for k in [k for k, v in chats.items() if v["done"] and v["t"] < old]:
        chats.pop(k, None)


@R.post("/api/chat")
def api_chat(h, q, body):
    if not isinstance(body, dict):
        return _err(h, 400, "expected JSON")
    text = str(body.get("text") or "").strip()[:MAX_TEXT]
    want = body.get("jobs")
    if not text:
        return _err(h, 400, "empty text")
    _prune()
    cid = uuid.uuid4().hex[:12]
    st = {"text": "", "done": False, "error": None, "sources": [], "status": "ממתין…", "t": time.time()}

    if want == "all":
        st["all"] = True
        hist = list(all_history)
        all_history.append({"role": "user", "text": text, "ts": time.time()})

        def build(scale):
            hits = do_search(text + " " + " ".join(t["text"] for t in hist[-2:] if t["role"] == "user"),
                             limit=60, all_words=False)
            if not hits:
                hits = do_search(text, limit=60, all_words=False, drop_stop=False)
            blocks, sources = chat.gather(hits, _project_job, budget=int(chat.budget_chars(4000) * scale))
            if not blocks:
                blocks = "(לא נמצאו קטעים מתאימים בחיפוש)"
            msgs, num_ctx = chat.build_all_messages(blocks, text, hist)
            return msgs, num_ctx, sources

        def done(answer, model):
            all_history.append({"role": "assistant", "text": answer, "ts": time.time(), "model": model})

        def fail():
            if all_history and all_history[-1]["role"] == "user":
                all_history.pop()
    else:
        ids = want if isinstance(want, list) else [want] if isinstance(want, str) else []
        sel = [C.jobs.get(str(i)) for i in ids[:20]]
        if not sel or any(j is None for j in sel):
            return _err(h, 404, "job not found")
        if any(j.get("state") != "done" or not j.get("segments") for j in sel):
            return _err(h, 400, "not ready")
        one = sel[0] if len(sel) == 1 else None
        if one is not None:
            hist = list(one.get("chat") or [])
            turn = {"role": "user", "text": text, "ts": time.time()}
            one["chat"] = (one.get("chat") or []) + [turn]
            C.touch()
        else:
            key = tuple(sorted(str(i) for i in ids))
            hist = list(_multi.get(key, []))

        def build(scale):
            msgs, num_ctx, partial = chat.build_messages(sel, text, hist, scale=scale)
            st["partial"] = partial
            return msgs, num_ctx, []

        def done(answer, model):
            if one is not None:
                one["chat"] = (one.get("chat") or []) + [
                    {"role": "assistant", "text": answer, "ts": time.time(), "model": model}]
                C.touch()
            else:
                _multi[key] = hist + [{"role": "user", "text": text}, {"role": "assistant", "text": answer}]

        def fail():
            if one is not None:
                one["chat"] = [t for t in (one.get("chat") or []) if t is not turn]
                C.touch()

    chats[cid] = st
    threading.Thread(target=_run, args=(cid, st, build, done, fail), daemon=True).start()
    return h.send(200, {"chat_id": cid})


_multi = {}   # chats over a few chosen meetings: tuple(ids) -> turns (in memory)


@R.get("/api/chat/poll")
def api_chat_poll(h, q):
    st = chats.get((q.get("id") or [""])[0])
    if not st:
        return _err(h, 404, "not found")
    return h.send(200, {k: st.get(k) for k in ("text", "done", "error", "sources", "status", "partial", "model")})


@R.post("/api/chat/clear")
def api_chat_clear(h, q, body):
    jid = body.get("job") if isinstance(body, dict) else None
    if jid == "all":
        all_history.clear()
        return h.send(200, {"ok": True})
    job = C.jobs.get(str(jid or ""))
    if not job:
        return _err(h, 404, "job not found")
    job["chat"] = []
    C.touch()
    return h.send(200, {"ok": True})


# ---- AI engine: built-in (Ollama/AutoPoint) or a work server (OpenAI API) --------------------
#   GET  /api/ai/settings             -> {kind, url, model, has_key}   (the key never goes back)
#   POST /api/ai/settings {kind, url, key?, model}   key omitted = keep, "" = remove
#   POST /api/ai/models {url, key?}   -> {url (the base that answered), models:[id]}
#   POST /api/ai/test {url?, key?, model?} -> {text, model, seconds}

def _public_cfg(c):
    return {"kind": c.get("kind") or "local", "url": c.get("url") or "", "model": c.get("model") or "",
            "has_key": bool(c.get("key"))}


def _with_key(b):
    """The key from the request, or the saved one when the page left it out."""
    k = b.get("key")
    return ai.ai_remote.load().get("key") if k is None else str(k).strip()


@R.get("/api/ai/settings")
def ai_settings(h, q):
    return h.send(200, _public_cfg(ai.ai_remote.load()))


@R.post("/api/ai/settings")
def ai_settings_save(h, q, body):
    b = body if isinstance(body, dict) else {}
    kind = "remote" if b.get("kind") == "remote" else "local"
    c = ai.ai_remote.load()
    c["kind"] = kind
    if kind == "remote":
        try:
            c["url"] = ai.ai_remote.check_url(b.get("url"))
        except ValueError as e:
            return _err(h, 400, str(e))
        c["model"] = str(b.get("model") or "").strip()[:200]
        if not c["model"]:
            return _err(h, 400, "צריך לבחור מודל")
        c["key"] = _with_key(b)
    ai.ai_remote.save(c)
    C.log("AI engine: %s%s" % (kind, " %s / %s" % (c["url"], c["model"]) if kind == "remote" else ""))
    return h.send(200, _public_cfg(c))


@R.post("/api/ai/models")
def ai_models(h, q, body):
    b = body if isinstance(body, dict) else {}
    try:
        base, ids = ai.ai_remote.models(b.get("url"), _with_key(b))
    except (ValueError, RuntimeError) as e:
        return _err(h, 400, str(e))
    return h.send(200, {"url": base, "models": ids})


@R.post("/api/ai/test")
def ai_test(h, q, body):
    b = body if isinstance(body, dict) else {}
    try:
        cfg = {"url": ai.ai_remote.check_url(b.get("url")), "key": _with_key(b), "model": str(b.get("model") or "")}
        t0 = time.time()
        text, model = ai.ai_remote.chat([{"role": "user", "content": "ענה במשפט אחד קצר בעברית: מה בירת ישראל?"}],
                                        max_tokens=60, temperature=0.0, cfg=cfg)
    except (ValueError, RuntimeError) as e:
        return _err(h, 400, str(e))
    return h.send(200, {"text": text.strip()[:300], "model": model, "seconds": round(time.time() - t0, 1)})



# ---- meeting background ("רקע"): the user's note on topic, people and terms; sent to the AI summary
#   POST /api/context {job, text}   -> {context}
@R.post("/api/context")
def set_context(h, q, body):
    b = body if isinstance(body, dict) else {}
    job = C.jobs.get(b.get("job")) if isinstance(b.get("job"), str) else None
    if not job:
        return _err(h, 404, "not found")
    job["context"] = str(b.get("text") or "").strip()[:2000]
    C.touch()
    return h.send(200, {"context": job["context"]})
