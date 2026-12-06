# Hebrew Whisper 2.0 — design (2026-12-06)

Owner: meetings at work + conversations/interviews, on the offline A5000 PC (24 GB, gemma4:26b in
AutoPoint's Ollama). Today 1.1.0: Python server + HTML page in an Edge --app window, opened by a
.bat/shortcut to pythonw. Owner asked for (all in ONE release, he carries one update kit):

1. A real app like AutoPoint: icon in Start menu / desktop, NO bat, opens fast, pro editor look
   (Premiere-like), updates the SAME way as AutoPoint (update kit through the malbin ->
   "עדכון והפעלה מחדש" in the app) — the existing 1.1.0 kit system already works like that; keep it.
2. Who said what: speakers with NAMES; a voice library — owner tags a voice once (pick a passage or
   give a sample), it is remembered for every later meeting, and every correction adds samples so
   recognition improves over time. Accuracy: names/terms vocabulary; manual word fixes are learned.
3. AI chat per meeting: free questions/commands, no fixed format for everybody (each meeting needs
   something else); quick prompts incl. "מייל סיכום רשמי לכל המשתתפים"; saved prompts.
4. Editor: waveform timeline, select relevant parts, delete what is not needed (audio + text cut
   together), fix words by hand, export the edited audio.
5. Search across all meetings + chat over all meetings ("מה הוחלט על X?") with citations.

Out (ponytail): cloud anything, real model fine-tuning (the voice library is embeddings, which is
what "learns" here — say so honestly), video, multi-user.

## Architecture

```
C:\HebrewWhisper\
  shell\HebrewWhisper.exe      Electron 44.3.0 (same version AutoPoint runs on that PC), renamed
  shell\resources\app\         our Electron code (repo: desktop\) — main.js, preload.js, splash.html
  python\  model\  model-diar\speaker.onnx
  app\                         Python engine + the UI (repo: app\, UI in app\ui\)
```

- Electron is a THIN shell: single instance; shows `splash.html` instantly; spawns
  `python\python.exe -X utf8 app\server.py` hidden with env `HW_SHELL=1 HW_NO_BROWSER=1
  HW_PARENT_PID=<pid>`; finds the port by polling `/api/ping` on 8765-8770 (`app=="hebrew-whisper"`);
  then loads `http://127.0.0.1:<port>/` in the same window. The Whisper model keeps loading in the
  background (server already does this) — the UI shows "המודל נטען…" until `/api/status` says ready.
- Native bits via preload (`window.hwShell`): `openFiles()` (audio/video dialog -> paths, server
  `POST /api/import-path {path}`), `saveFile(defaultName, url)` (download to a chosen path),
  `version`, `isShell`. UI must also work in a plain browser (dev) without hwShell.
- Server in HW_SHELL mode: no Edge window, no idle-exit; exits when HW_PARENT_PID is gone.
  Electron quits when the engine exits for an update (apply_update), and never restarts it then.
- Old 1.1.0 shortcut/bat (pythonw server.py): if `shell\HebrewWhisper.exe` exists and HW_SHELL is
  not set, server.py launches the exe and exits. Shortcuts (desktop + Start menu, "תמלול עברית",
  icon app\icon.ico) point to the exe; created by apply_update after install and by the shell on
  first run. `apply_update --restart` starts the exe.
- prepare.ps1 adds Electron (pinned URL + sha256 from SHASUMS256.txt), sherpa-onnx==2.0.3 and the
  speaker model (k2-fsa 3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx, pinned sha) to
  the bundle. VERSION 2.0.0, releases\2.0.0.notes-he.txt. MAKE-UPDATE-KIT builds the 1.1.0->2.0.0
  kit as before (new folders shell\, model-diar\ are just new files in the kit).

## Data model (job dict; saved by projects.py KEEP — already extended)

- `segments`: `[[start, end, text], ...]` (unchanged)
- `spk`: `[int, ...]` parallel to segments, or null (unchanged)
- `words`: `[[start, end, word], ...]` flat for the whole job (transcribe with words=True), or null
- `speakers`: `{"<spk int as str>": {"name": "דני", "voice": "<voice id>|null", "score": 0.83}}`
- `cuts`: `[[start, end], ...]` removed time ranges, sorted + merged (non-destructive)
- `chat`: `[{"role": "user|assistant", "text": "...", "ts": 1733480000.0}]`
- `ai`: existing structured summary (kept, shown as "סיכום מסודר")

`GET /api/job?id=` returns `public(job)` + all of the above (already in server.py).

## Extension mechanism (done, in base commit)

`app/api_registry.py`: `@R.get(path)` / `@R.post(path)` handlers `(h, q[, body])`, hooks
`transcribe_kwargs(job)->dict`, `after_transcribe(job)`, `after_save(pid,name,jobs)`,
`after_delete(pid)`; `R.ctx` = jobs, order, lock, log, OUT_DIR, project, touch, audio_of, todo,
engine, gpu, status, projects. Plugins: `app/api_audio.py`, `app/api_ai.py` (auto-imported).

## API contract (new)

Audio/speakers/vocab/editor — `app/api_audio.py` (+ voices.py, vocab.py, editor.py, diarize.py):
- `GET /api/voices` -> `{voices:[{id,name,samples,updated}]}`
- `POST /api/voices/enroll {name, job, start, end}` (a passage of a job) or `{name, path}` (a sample file) -> `{voice}`
- `POST /api/voices/rename {id,name}`, `POST /api/voices/delete {id}`
- `POST /api/speaker {job, spk, name, learn:true}` -> sets `job.speakers[spk]`; learn = add this
  speaker's embeddings to the named voice (create if new). Returns `{speakers}`.
- after_transcribe: clusters matched to the library (cosine, threshold tuned on the eval) ->
  `job.speakers`. Unknown speakers stay "דובר N".
- `GET /api/vocab` -> `{terms:[str], fixes:[{from,to,count}]}`; `POST /api/vocab {terms, fixes}`
- transcribe_kwargs: `hotwords` from terms, `words=True`. after_transcribe applies learned fixes.
- `POST /api/fix {job, seg, text, learn:true}` -> replaces segment text; learn = word diffs -> fixes.
- `GET /api/peaks?id=&n=2000` -> `{duration, peaks:[[min,max],...]}` (n buckets, -1..1), cached.
- `POST /api/cuts {job, cuts:[[s,e],...]}` -> stores merged cuts; `{cuts}`.
- `POST /api/export-audio {job, fmt:"wav"|"mp3"}` -> writes the kept parts to the output folder -> `{path}`;
  `GET /api/export-audio-file?job=&fmt=` streams it (download).
- `POST /api/import-path {path}` -> queues a local file like an upload (used by the shell dialog).

AI chat + search — `app/api_ai.py` (+ chat.py, search.py, ai.py, ai_prompts.py):
- `POST /api/chat {jobs:[id,...]|"all", text}` -> appends the user message, starts the answer in
  the background -> `{chat_id}`; `GET /api/chat/poll?id=` -> `{text, done, error, sources:[{pid,job,name,start}]}`
  (text grows while generating: Ollama streaming). Single job -> stored in `job.chat`.
  Context: speaker-labelled transcript with [mm:ss] times, cuts excluded; long meetings -> relevant
  chunks (keyword retrieval) + previous turns. "all" -> retrieval over the search index, answer cites
  meeting + time. Hebrew system prompt: answer only from the transcript, say when it is not there.
- `GET /api/prompts`, `POST /api/prompts {prompts:[{id,title,text}]}` — saved quick prompts; defaults:
  "מייל סיכום רשמי" (formal email to all participants: subject, greeting, summary, decisions,
  tasks with owners, closing), "סיכום קצר", "החלטות ומשימות", "נקודות פתוחות".
- `POST /api/chat/clear {job}`.
- `GET /api/search?q=` -> `{hits:[{pid, project, job, name, start, spk_name, snippet}]}` over saved
  projects AND the open window. SQLite FTS5 (trigram tokenizer: Hebrew prefixes ו/ה/ב/ל/מ/ש/כ),
  index in OUT_DIR\_index.sqlite, updated by after_save/after_delete, rebuilt if missing.
- GPU: chat unloads Whisper first exactly like the existing run_ai (gpu["holder"]).

## UI (`app/ui/` — index.html, app.css, *.js ES modules; served by server.py at `/`)

Hebrew RTL, dark pro editor look (Premiere-like, calm, no emoji chrome, real icons as inline SVG).
- Top bar: name, project name + save, engine/model status, updates button, settings.
- Right side (RTL start): Library — meetings (history) + search box with results (click -> opens the
  meeting at that time); new / import files / record.
- Center: transcript — paragraphs per speaker (color chip + name; click name -> rename/assign voice),
  [time] stamps, click a word -> seek; current word highlighted while playing; edit text inline;
  select text -> "תקן ולמד"; cut parts greyed (toggle hide).
- Bottom: timeline — waveform canvas, speaker color lanes, playhead, zoom (Ctrl+wheel), drag to
  select, I/O marks, Delete = cut, "השאר רק את הנבחר", undo/redo, export audio.
- Left (RTL end): AI panel — chat (messages, streaming answer, copy, save Word/TXT, quick-prompt chips,
  manage prompts), scope toggle "פגישה זו / כל הפגישות"; tab "דוברים" (speakers of this meeting,
  voice library, enroll); tab "מילון" (terms + learned fixes).
- Keys: Space play, J/K/L, ←/→ 5 s, I/O in/out, Delete cut, Ctrl+Z/Ctrl+Shift+Z, Ctrl+S, Ctrl+F.
- Keeps every 1.1.0 feature: upload/drag-drop, record from mic, queue + progress/ETA, find/replace,
  export TXT/Word (cuts excluded), structured AI summary, history, updates dialog, autosave restore.

## Dev environment (noams: RTX 3060 12 GB, internet)

Python: `C:\dev\hebrew-whisper-offline\build\HebrewWhisper\python\python.exe` (has faster-whisper,
sherpa-onnx, numpy). Run a private server: env `HW_OUT=<own temp dir> HW_PORT=<own port>
HW_NO_BROWSER=1 HW_MODEL_DIR=C:\dev\hebrew-whisper-offline\build\HebrewWhisper\model`
`python -X utf8 app\server.py`. Speaker model via `HW_DIAR_MODEL`. Ollama: system Ollama on 11434
(empty; `ollama pull gemma4:e4b` for tests — never 26b here). Test audio: tests\sample-he.mp3; TTS
dialogs from tests\diar_eval.py.

## Verification

- Python unit/self tests per module (tests\test_*.py, run with the bundle python, no pytest needed).
- Headless end-to-end: server in a temp HW_OUT, upload sample, wait done, speakers named, chat answer
  returned (e4b), search hit, cuts + export wav length = original - cuts, project save/open keeps all.
- UI driven in a browser against a dev server: every screen, no console errors.
- Electron shell: launches, splash -> UI, quits cleanly (no leftover python), single instance.
- Update path: build a 1.1.0 -> 2.0.0 kit locally from build\releases, apply on a scratch 1.1.0
  install, app opens from the new shortcut. Real offline PC = owner.
