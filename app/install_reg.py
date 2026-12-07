# Hebrew Whisper - keeps the "Apps & installed apps" entry of Windows up to date.
# Setup.exe (installer/) writes it on install. Installs from before Setup (1.1.0 - 2.1.0, unzipped
# to C:\HebrewWhisper) get it here: the engine calls register() on every start, so once an update
# kit has brought Uninstall.exe the app shows up as installed, with the current version.
# HKCU only (no admin). Idempotent: values are written only when they differ. Never raises.
#   env HW_REG_KEY    another key name (tests)       env HW_NO_REGISTER=1   skip

import os
import sys

APP_NAME = "\u05ea\u05de\u05dc\u05d5\u05dc \u05e2\u05d1\u05e8\u05d9\u05ea"   # "תמלול עברית"
PUBLISHER = "Hebrew Whisper"
UNINSTALL = r"Software\Microsoft\Windows\CurrentVersion\Uninstall"


def _size_kb(root):
    n = 0
    for dp, dirs, names in os.walk(root):
        dirs[:] = [d for d in dirs if d != "_updates"]
        for f in names:
            try:
                n += os.path.getsize(os.path.join(dp, f))
            except OSError:
                pass
    return n // 1024


def register(root, version):
    """Creates / refreshes HKCU\\...\\Uninstall\\HebrewWhisper for the install at root.
    Only for a real install: root holds Uninstall.exe and manifest.sha256 (not a dev checkout)."""
    try:
        if sys.platform != "win32" or os.environ.get("HW_NO_REGISTER") == "1":
            return False
        root = os.path.abspath(root)
        unin = os.path.join(root, "Uninstall.exe")
        if not (os.path.isfile(unin) and os.path.isfile(os.path.join(root, "manifest.sha256"))):
            return False
        import winreg
        key = os.environ.get("HW_REG_KEY") or "HebrewWhisper"
        if "\\" in key or "/" in key:
            return False
        with winreg.CreateKeyEx(winreg.HKEY_CURRENT_USER, UNINSTALL + "\\" + key, 0,
                                winreg.KEY_READ | winreg.KEY_WRITE) as k:
            def get(name):
                try:
                    return winreg.QueryValueEx(k, name)[0]
                except OSError:
                    return None

            want = {
                "DisplayName": APP_NAME,
                "DisplayVersion": version,
                "Publisher": PUBLISHER,
                "DisplayIcon": os.path.join(root, "app", "icon.ico"),
                "InstallLocation": root,
            }
            # Setup.exe may have added test switches after the path: keep its string if it is ours
            cur = get("UninstallString") or ""
            if not cur.lower().startswith(('"%s"' % unin).lower()):
                want["UninstallString"] = '"%s"' % unin
            changed = False
            for name, val in want.items():
                if get(name) != val:
                    winreg.SetValueEx(k, name, 0, winreg.REG_SZ, val)
                    changed = True
            for name in ("NoModify", "NoRepair"):
                if get(name) != 1:
                    winreg.SetValueEx(k, name, 0, winreg.REG_DWORD, 1)
                    changed = True
            if changed or get("EstimatedSize") is None:
                winreg.SetValueEx(k, "EstimatedSize", 0, winreg.REG_DWORD, min(_size_kb(root), 0x7FFFFFFF))
            if get("InstallDate") is None:
                import time
                winreg.SetValueEx(k, "InstallDate", 0, winreg.REG_SZ, time.strftime("%Y%m%d"))
        return True
    except Exception:
        return False


if __name__ == "__main__":
    here = os.path.dirname(os.path.abspath(__file__))
    sys.path.insert(0, here)
    from version import VERSION
    print(register(os.path.dirname(here), VERSION))
