# Route + hook registry, so feature modules (api_audio.py, api_ai.py, ...) add endpoints and
# hooks without editing server.py. server.py fills `ctx`, then calls load_plugins().
#
#   import api_registry as R
#   @R.get("/api/peaks")
#   def peaks(h, q):            # h = the request handler (h.send / h.send_file), q = parse_qs dict
#       return h.send(200, {...})
#   @R.post("/api/voices/enroll")
#   def enroll(h, q, body):     # body = parsed JSON (dict) or raw bytes when not JSON
#       return h.send(200, {...})
#   R.hook("after_transcribe", fn)
#
# Hooks (called by server.py, every exception is logged and swallowed - a hook never breaks a job):
#   transcribe_kwargs(job) -> dict   extra kwargs for transcribe.transcribe (prompt/hotwords/words)
#   diarize_kwargs(job) -> dict      extra kwargs for transcribe.find_speakers (num, known)
#   after_transcribe(job)            job has segments/spk/words; may edit them (speaker names, fixes)
#   after_save(pid, name, jobs)      a project was saved (jobs = list of job dicts)
#   after_delete(pid)                a project was deleted

import importlib
import json
import traceback

GET = {}
POST = {}
HOOKS = {"transcribe_kwargs": [], "diarize_kwargs": [], "after_transcribe": [], "after_save": [], "after_delete": []}
PLUGINS = ("api_audio", "api_ai", "api_people")
ctx = None   # SimpleNamespace from server.py: jobs, order, lock, log, OUT_DIR, project, touch, audio_of,
#              todo, engine, gpu, status, save_project(name) -> pid


def get(path):
    def deco(fn):
        GET[path] = fn
        return fn
    return deco


def post(path):
    def deco(fn):
        POST[path] = fn
        return fn
    return deco


def hook(name, fn):
    HOOKS[name].append(fn)
    return fn


def run_hooks(name, *args):
    out = []
    for fn in HOOKS[name]:
        try:
            out.append(fn(*args))
        except Exception:
            ctx.log("hook %s/%s FAILED\n%s" % (name, getattr(fn, "__name__", "?"), traceback.format_exc()))
    return out


def parse_body(raw):
    try:
        return json.loads(raw.decode("utf-8")) if raw else {}
    except (ValueError, UnicodeDecodeError):
        return raw


def load_plugins():
    for name in PLUGINS:
        try:
            importlib.import_module(name)
        except ModuleNotFoundError as e:
            if e.name != name:
                ctx.log("plugin %s FAILED\n%s" % (name, traceback.format_exc()))
        except Exception:
            ctx.log("plugin %s FAILED\n%s" % (name, traceback.format_exc()))
