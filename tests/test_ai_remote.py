# AI through a work server (OpenAI API): a fake server here checks the key, lists models and
# streams answers; ai.chat_stream / ai._chat must go there once Settings say "remote".
#   python -X utf8 tests/test_ai_remote.py

import json
import os
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "app"))
import ai  # noqa: E402
import ai_remote  # noqa: E402

KEY = "sk-test-123"
seen = []


class Fake(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _auth(self):
        if self.headers.get("Authorization") != "Bearer " + KEY:
            self.send_response(401)
            self.end_headers()
            self.wfile.write(b'{"error":"bad key"}')
            return False
        return True

    def do_GET(self):
        if self.path != "/v1/models":
            self.send_response(404)
            self.end_headers()
            return
        if self._auth():
            self.send_response(200)
            self.end_headers()
            self.wfile.write(json.dumps({"data": [{"id": "work-llm-70b"}, {"id": "dicta-lm"}]}).encode())

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        seen.append(body)
        if not self._auth():
            return
        if "ארוך מאוד" in json.dumps(body, ensure_ascii=False):
            self.send_response(400)
            self.end_headers()
            self.wfile.write(b'{"error":{"message":"This model\'s maximum context length is 8192 tokens"}}')
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        sysmsg = body["messages"][0]["content"]
        answer = '{"summary": "סיכום"}' if "JSON" in sysmsg or "json" in sysmsg else "<think>hmm</think>ירושלים היא הבירה."
        for i in range(0, len(answer), 5):
            d = {"choices": [{"delta": {"content": answer[i:i + 5]}}]}
            self.wfile.write(("data: " + json.dumps(d, ensure_ascii=False) + "\n\n").encode())
        self.wfile.write(b"data: [DONE]\n\n")


def main():
    srv = ThreadingHTTPServer(("127.0.0.1", 0), Fake)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = "http://127.0.0.1:%d" % srv.server_address[1]
    ai_remote.PATH = os.path.join(tempfile.mkdtemp(), "_ai.json")
    ok = True

    def check(name, cond, info=""):
        nonlocal ok
        ok &= bool(cond)
        print("%s  %s  %s" % ("PASS" if cond else "FAIL", name, info))

    check("no settings = built-in engine", ai_remote.active() is None)
    url, ids = ai_remote.models(base, KEY)   # no /v1 typed: found anyway
    check("models (adds /v1)", url == base + "/v1" and ids == ["dicta-lm", "work-llm-70b"], "%s %s" % (url, ids))
    try:
        ai_remote.models(base, "wrong")
        check("wrong key refused", False)
    except RuntimeError as e:
        check("wrong key refused", "מפתח" in str(e), str(e))
    try:
        ai_remote.check_url("file:///c:/x")
        check("bad url refused", False)
    except ValueError:
        check("bad url refused", True)
    ai_remote.save({"kind": "remote", "url": url, "key": KEY, "model": "work-llm-70b"})
    check("remote active", (ai_remote.active() or {}).get("model") == "work-llm-70b")
    got = []
    text, model = ai.chat_stream([{"role": "system", "content": "אתה עוזר"}, {"role": "user", "content": "מה הבירה?"}],
                                 8192, got.append, 200)
    check("chat_stream via server, think stripped", text == "ירושלים היא הבירה." and model == "work-llm-70b" and got, text)
    check("model + max_tokens sent", seen[-1]["model"] == "work-llm-70b" and seen[-1]["max_tokens"] == 200)
    raw = ai._chat(url, "work-llm-70b", "החזר JSON בלבד", "תמלול", 8192)
    check("summary call (JSON) via server", json.loads(raw) == {"summary": "סיכום"}, raw)
    try:
        ai.chat_stream([{"role": "system", "content": "x"}, {"role": "user", "content": "ארוך מאוד"}], 8192)
        check("context overflow -> retry signal", False)
    except RuntimeError as e:
        check("context overflow -> retry signal", "longer than the context" in str(e), str(e)[:80])
    ai_remote.save({"kind": "local", "url": url, "key": KEY, "model": "work-llm-70b"})
    check("back to built-in", ai_remote.active() is None)
    srv.shutdown()
    print("ALL OK" if ok else "FAILED")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
