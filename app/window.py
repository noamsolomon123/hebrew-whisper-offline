# Shows the page as its own app window (Edge/Chrome "--app" mode: no tabs, no address bar,
# own taskbar icon) and puts a shortcut on the desktop. Both are on every Windows 10/11 PC,
# so nothing new has to be installed. Falls back to the default browser.

import os
import subprocess
import webbrowser

APP_NAME = "תמלול עברית"


def _browser():
    pf = [os.environ.get(k, "") for k in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA")]
    for base in pf:
        for rel in (r"Microsoft\Edge\Application\msedge.exe", r"Google\Chrome\Application\chrome.exe"):
            p = os.path.join(base, rel)
            if base and os.path.isfile(p):
                return p
    return None


def open_window(url):
    """Returns the browser process when an app window was opened, else None."""
    exe = _browser()
    if not exe:
        webbrowser.open(url)
        return None
    profile = os.path.join(os.environ.get("LOCALAPPDATA", os.path.expanduser("~")), "HebrewWhisper", "window")
    os.makedirs(profile, exist_ok=True)
    args = [exe, "--app=" + url, "--user-data-dir=" + profile, "--window-size=1320,860",
            "--no-first-run", "--no-default-browser-check", "--disable-features=Translate",
            # keep the page's 1-second poll alive while the window is minimized
            "--disable-background-timer-throttling", "--disable-renderer-backgrounding",
            "--disable-backgrounding-occluded-windows"]
    try:
        return subprocess.Popen(args, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except OSError:
        webbrowser.open(url)
        return None


# Shortcut logic shared (copied, stdlib only) with apply_update.py: keep the two in step.
# Desktop + Start menu "תמלול עברית.lnk" -> shell\HebrewWhisper.exe (2.0 desktop app) when it is
# there, else the old pythonw target. A shortcut with another target is replaced. Paths travel
# through env vars and the folders come from Windows (the user name may be Hebrew, the desktop
# may be redirected to OneDrive).
SHORTCUT_PS = (
    "$w=New-Object -ComObject WScript.Shell;"
    "foreach($k in 'Desktop','Programs'){"
    " $d=[Environment]::GetFolderPath($k); if(-not $d -or -not (Test-Path -LiteralPath $d)){continue};"
    " $p=Join-Path $d ($env:HW_NAME+'.lnk');"
    " if(Test-Path -LiteralPath $p){ $o=$w.CreateShortcut($p);"
    "  if($o.TargetPath -eq $env:HW_TARGET -and $o.Arguments -eq $env:HW_ARGS){continue} };"
    " $s=$w.CreateShortcut($p);$s.TargetPath=$env:HW_TARGET;$s.Arguments=$env:HW_ARGS;"
    " $s.IconLocation=$env:HW_ICON;$s.WorkingDirectory=$env:HW_DIR;$s.Save()}")


def shortcut_target(root):
    exe = os.path.join(root, "shell", "HebrewWhisper.exe")
    if os.path.isfile(exe):
        return exe, ""
    return (os.path.join(root, "python", "pythonw.exe"),
            '-X utf8 "%s"' % os.path.join(root, "app", "server.py"))


def ensure_shortcut(root):
    """Desktop + Start menu shortcuts to the app, with its icon. Best effort."""
    target, args = shortcut_target(root)
    env = dict(os.environ, HW_NAME=APP_NAME, HW_TARGET=target, HW_ARGS=args,
               HW_ICON=os.path.join(root, "app", "icon.ico"), HW_DIR=root)
    try:
        subprocess.run([os.path.join(os.environ.get("SystemRoot", r"C:\Windows"),
                                     r"System32\WindowsPowerShell\v1.0\powershell.exe"),
                        "-NoProfile", "-NonInteractive", "-Command", SHORTCUT_PS],
                       env=env, timeout=30, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except Exception:
        pass
