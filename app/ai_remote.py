# The AI engine the user picked: the built-in one (Ollama / AutoPoint's gemma4, ai.py) or a
# server at work that speaks the OpenAI API (vLLM, LM Studio, LiteLLM, Ollama's /v1, TGI...).
# Settings live in <Output>\_ai.json: {"kind": "local"|"remote", "url", "key", "model"}.
# The key is kept on this PC only and is never sent to the page (has_key instead).

import json
import os
import socket
import time
import urllib.error
import urllib.parse
import urllib.request

PATH = None   # set by api_ai: <Output>\_ai.json
_cache = {"mt": None, "cfg": None}


def load():
    try:
        mt = os.path.getmtime(PATH)
    except (OSError, TypeError):
        return {"kind": "local"}
    if _cache["mt"] != mt:
        try:
            with open(PATH, encoding="utf-8") as f:
                _cache["cfg"] = json.load(f)
        except (OSError, ValueError):
            _cache["cfg"] = {"kind": "local"}
        _cache["mt"] = mt
    return dict(_cache["cfg"])


def save(cfg):
    with open(PATH + ".tmp", "w", encoding="utf-8") as f:
        json.dump(cfg, f, ensure_ascii=False, indent=1)
    os.replace(PATH + ".tmp", PATH)
    _cache["mt"] = None


def active():
    """The remote settings when the user chose a work server, else None (built-in engine)."""
    c = load()
    return c if c.get("kind") == "remote" and c.get("url") and c.get("model") else None


def check_url(url):
    url = (url or "").strip().rstrip("/")
    u = urllib.parse.urlparse(url)
    if u.scheme not in ("http", "https") or not u.netloc:
        raise ValueError("כתובת לא תקינה. צריך להתחיל ב-http:// או https://")
    return url


def _req(url, key, body=None, timeout=20.0):
    h = {"Content-Type": "application/json", "Accept": "application/json"}
    if key:
        h["Authorization"] = "Bearer " + key
    data = json.dumps(body).encode("utf-8") if body is not None else None
    return urllib.request.urlopen(urllib.request.Request(url, data=data, headers=h), timeout=timeout)


def _err(e):
    if isinstance(e, urllib.error.HTTPError):
        msg = e.read().decode("utf-8", "replace")[:300]
        if e.code in (401, 403):
            return RuntimeError("השרת סירב: מפתח ה-API לא נכון או חסר (%d)." % e.code)
        if e.code == 400 and "context" in msg.lower():
            return RuntimeError("the prompt is longer than the context (%s)" % msg)   # api_ai retries smaller
        return RuntimeError("שרת ה-AI החזיר שגיאה (%d): %s" % (e.code, msg))
    return RuntimeError("אין חיבור לשרת ה-AI (%s)." % e)


def models(url, key):
    """-> (base url that answered, [model ids]). Tries the address as given and with /v1."""
    url = check_url(url)
    bases = [url] if url.endswith("/v1") else [url + "/v1", url]
    last = None
    for b in bases:
        try:
            with _req(b + "/models", key, timeout=10) as r:
                d = json.loads(r.read().decode("utf-8"))
            ids = sorted(m.get("id") for m in d.get("data") or d.get("models") or [] if isinstance(m, dict) and m.get("id"))
            return b, ids
        except urllib.error.HTTPError as e:
            last = _err(e)
            if e.code in (401, 403):
                raise last
        except (urllib.error.URLError, ConnectionError, socket.timeout, ValueError) as e:
            last = _err(e)
    raise last


def chat(messages, on_text=None, max_tokens=2048, temperature=0.3, cfg=None):
    """Streams /chat/completions. -> (text, model). on_text(text so far) as it grows."""
    c = cfg or active()
    body = {"model": c["model"], "messages": messages, "stream": True,
            "temperature": temperature, "top_p": 0.9, "max_tokens": max_tokens}
    parts, last = [], 0.0
    try:
        with _req(c["url"] + "/chat/completions", c.get("key"), body, timeout=900) as r:
            for raw in r:
                line = raw.decode("utf-8", "replace").strip()
                if not line.startswith("data:"):
                    continue
                data = line[5:].strip()
                if data == "[DONE]":
                    break
                d = json.loads(data)
                if d.get("error"):
                    raise RuntimeError("שרת ה-AI: %s" % (d["error"].get("message") if isinstance(d["error"], dict) else d["error"]))
                ch = (d.get("choices") or [{}])[0]
                parts.append((ch.get("delta") or {}).get("content") or "")
                now = time.time()
                if on_text and now - last > 0.15:
                    last = now
                    on_text("".join(parts))
    except (urllib.error.HTTPError, urllib.error.URLError, ConnectionError, socket.timeout) as e:
        raise _err(e)
    text = "".join(parts)
    text = text.split("</think>")[-1] if "</think>" in text else text   # reasoning models: answer only
    if on_text:
        on_text(text)
    return text, c["model"]
