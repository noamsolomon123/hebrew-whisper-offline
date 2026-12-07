# Hebrew Whisper (offline)

Hebrew speech-to-text for the offline A5000 PC. Model: `ivrit-ai/whisper-large-v3-ct2`
(Whisper large-v3 fine-tuned on Hebrew) on faster-whisper / CTranslate2, CUDA float16,
CPU int8 fallback. Fully self-contained: embeddable Python 3.12 + CUDA 12 libs (pip wheels) + model.
Version: `app/version.py` (2.1.0). Design: `docs/superpowers/specs/2026-12-06-hebrew-whisper-v2-design.md`.

## The app (2.0)
`C:\HebrewWhisper\shell\HebrewWhisper.exe` = Electron 44.3.0 (same as AutoPoint), code in `desktop\`
(main.js, preload.js, splash.html; plain JS, no npm). It shows a splash at once, starts
`python\python.exe -X utf8 app\server.py` hidden (`HW_SHELL=1 HW_NO_BROWSER=1 HW_PARENT_PID`), waits for
`/api/ping` on 8765-8770 and loads the page. Closing the window stops the engine (autosave first);
the engine also stops if the window process dies. Start menu + desktop shortcuts "תמלול עברית" point at the
exe (made by the app on first run and by every update install). An old 1.x shortcut/bat
(`pythonw server.py`) just starts the exe. Dev: `HW_ROOT=<install> HebrewWhisper.exe --dev` (F12 = devtools).
Speakers: `model-diar\speaker.onnx` (3D-Speaker CAM++, sherpa-onnx 2.0.3).

## Full install (first time, or when an update kit says so)
- blackberry: `git pull`, double-click `PREPARE-ON-BLACKBERRY.bat` (~5 GB download, ~15 GB free disk)
  -> copy all of `build\HebrewWhisper-text\` (~5.5 GB, 13 .txt) to the stick.
- Offline PC (START-HERE-HE.txt): `DECODE.bat` (~25 min) -> extract `decoded\HebrewWhisper.zip` to `C:\` -> `C:\HebrewWhisper\SELFTEST.bat`
  -> double-click `C:\HebrewWhisper\shell\HebrewWhisper.exe` once (it makes the Start menu + desktop shortcuts).

## Updates (like AutoPoint)
- Release: raise `VERSION` in `app/version.py`, write `releases/<version>.notes-he.txt` (one line per change), push.
- blackberry: `git pull`, double-click `MAKE-UPDATE-KIT.bat` -> copy all of `build\kit-<version>-text\` to the stick.
  Only the files that changed since the base are carried (the base = the newest version built on
  this PC before; its file list is in `build\releases\`). The script decodes its own text files to check them.
- Offline PC (HOW-TO-UPDATE-HE.txt): `DECODE.bat` -> extract the kit zip into the updates folder ->
  in the app: **עדכונים -> עדכון והפעלה מחדש** (open work is autosaved and comes back).
  1.1.0 -> 2.0.0 (~195 MB zip: Electron, sherpa-onnx, speaker model, app): same button in 1.1.0. The installer
  closes the old Edge window, points the shortcuts at `shell\HebrewWhisper.exe` and opens the new app.
  The AI chat uses AutoPoint's Ollama: `gemma4:26b` must already be installed there for the big model.
  Missing there? blackberry: double-click `GET-AI-MODEL.bat` (finds or downloads gemma4:26b, ~17 GB) ->
  send all of `build\gemma26b-SEND\` -> offline: `DECODE.bat` -> AutoPoint **Install models...** (HOW-TO-HE.txt).
  Sources: `tools/ai-model/` (`assemble.ps1` rebuilds the bat).
  An install without the button (before 1.1.0): `UPDATE-HEBREW-WHISPER.bat` from the kit, once.
- `RESTORE-HEBREW-WHISPER.bat` (in every kit) puts the previous version back from `C:\HebrewWhisper\_updates\`.
- The installer (`app/apply_update.py`, also inside each kit) checks every file's SHA-256, refuses an
  install that is not the kit's base, backs up what it replaces, rolls back on any error, and keeps
  `manifest.sha256` right so SELFTEST still passes.
