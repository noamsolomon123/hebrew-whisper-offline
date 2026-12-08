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
exe (made by Setup, and by the app / every update install when missing). An old 1.x shortcut/bat
(`pythonw server.py`) just starts the exe. Dev: `HW_ROOT=<install> HebrewWhisper.exe --dev` (F12 = devtools).
Speakers: `model-diar\speaker.onnx` (3D-Speaker CAM++, sherpa-onnx 2.0.3) + `model-diar\segmentation.onnx`
(pyannote segmentation-3.0, 6 MB; overlap-aware "v3", people talking at once shown as "כמה דוברים";
missing -> the older windows-only separation). Real-meeting check: `tests/ami_eval.py`, results in
`docs/diar-v3-report.md`; synthetic: `tests/diar_eval.py`.

## Full install (first time, or when an update kit says so)
- blackberry: `git pull`, double-click `PREPARE-ON-BLACKBERRY.bat` (~5 GB download, ~15 GB free disk)
  -> copy all of `build\HebrewWhisper-text\` (~5.5 GB, 13 .txt) to the stick.
- Offline PC (START-HERE-HE.txt): `DECODE.bat` (~25 min) -> extract `decoded\HebrewWhisper.zip` anywhere ->
  double-click `התקנה.exe` (= `Setup.exe`) in the extracted `HebrewWhisper` folder. No admin, no console.
- Setup (`installer/`, C# WinForms compiled by `prepare.ps1` with Windows' own .NET Framework `csc.exe`;
  test build: `powershell -File installer\build.ps1`): copies the files listed in `manifest.sha256` to
  `C:\HebrewWhisper` (fixed: the kit .bat files and the docs expect it; skips files already there with the
  same size + time, removes files the older version had and this one does not, never touches
  `_updates\` or other files), makes the Start menu + desktop shortcuts "תמלול עברית" (with the app's
  AppUserModelID, so main.js leaves them alone), registers in Windows "Apps & installed apps" (HKCU),
  runs the self-test hidden and shows the result, then "פתיחת תמלול עברית". Running it again = upgrade/repair.
  Log: `C:\HebrewWhisper\_updates\setup-log.txt`. `SELFTEST.bat` stays in the folder for support only.
- Uninstall: Windows "Apps & installed apps" -> תמלול עברית -> Uninstall (= `C:\HebrewWhisper\Uninstall.exe`).
  Removes shortcuts, the entry and the program files; the user's work (`Documents\Hebrew-Whisper-Output`)
  stays unless they tick the box. `Uninstall.exe` is in the manifest, so update kits bring it to installs
  that never ran Setup; the engine (`app/install_reg.py`, on every start) then creates/refreshes the entry
  with the current version. Test switches (both exes): `/target:` (or `/root:`), `/key:`, `/name:`,
  `/shots:<dir>`, `/auto`; env `HW_SETUP_TARGET`, `HW_REG_KEY`, `HW_SHORTCUT_NAME`; `HW_NO_REGISTER=1`.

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
