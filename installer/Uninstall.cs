// Hebrew Whisper - Uninstall.exe (in the install folder; "Apps & installed apps" runs it).
// Removes the shortcuts, the uninstall entry and the program files. The user's work
// (Documents\Hebrew-Whisper-Output) stays unless they tick the box. Deletes itself after it exits.
// Only what is ours goes: the folders the bundle brings, the files in manifest.sha256 and the
// known top-level files. Anything else in the folder (the user's own files) stays.

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Threading;
using System.Windows.Forms;

namespace HW
{
    class UninstallForm : Shell
    {
        readonly string root = Cfg.Target;
        CheckBox wipe;
        Bar bar;
        int exitCode;
        bool selfDelete;
        Action primaryAction;

        static readonly string[] OurDirs = { "app", "python", "model", "model-diar", "shell", "_updates", "tests" };
        static readonly string[] OurFiles = {
            "manifest.sha256", "HEBREW-WHISPER.bat", "TRANSCRIBE.bat", "SELFTEST.bat", "HOW-TO-HE.txt",
            "START-HERE-HE.txt", "Setup.exe", "התקנה.exe", "pid.txt" };

        public UninstallForm() : base("הסרה")
        {
            Primary.Click += (s, e) => { if (primaryAction != null) primaryAction(); };
            Secondary.Click += (s, e) => Close();
            Shown += (s, e) => Confirm();
        }

        void Confirm()
        {
            Clear();
            string ver = Util.ReadVersion(root);
            Subtitle("הסרה" + (ver != null ? " · גרסה " + ver : ""));
            Add("להסיר את תמלול עברית מהמחשב?", 0, 30, Theme.F(13f, FontStyle.Bold), Theme.Text);
            Add("התוכנה, קיצורי הדרך והרישום ב\"אפליקציות מותקנות\" יוסרו.", 36, 24, Theme.F(10f), Theme.Muted);
            string outDir = Util.DefaultOutputDir();
            bool hasWork = Util.OutputDirs().Count > 0;
            Add(hasWork ? "התמלולים והפרויקטים שלכם נשארים במחשב:" : "אין תמלולים שמורים במחשב.", 78, 24, Theme.F(10f), Theme.Text);
            if (hasWork)
            {
                var p = Add(outDir, 102, 24, Theme.F(9.5f), Theme.Muted);
                wipe = new CheckBox
                {
                    Text = "למחוק גם את התמלולים והפרויקטים שלי (" + Util.Mb(DirSizeAll()) + ")",
                    ForeColor = Theme.Text, BackColor = Theme.Bg, Font = Theme.F(10f),
                    RightToLeft = RightToLeft.Yes, AutoSize = false, FlatStyle = FlatStyle.Standard, UseMnemonic = false,
                    Bounds = new Rectangle(0, D(140), Body.Width, D(28)), CheckAlign = ContentAlignment.MiddleLeft,
                    TextAlign = ContentAlignment.MiddleLeft,
                };
                wipe.CheckedChanged += (s, e) => { Primary.Text = wipe.Checked ? "הסרה ומחיקה" : "הסרה"; Primary.BackColor = wipe.Checked ? Theme.Err : Theme.Accent; };
                Body.Controls.Add(wipe);
            }
            Buttons("הסרה", "ביטול");
            AcceptButton = null;          // Enter must not remove by accident
            primaryAction = Remove;
            Secondary.Focus();
            Shot("1-confirm");
            if (Cfg.Auto)
            {
                if (wipe != null && Environment.GetEnvironmentVariable("HW_TEST_WIPE") == "1") { wipe.Checked = true; Shot("1b-confirm-wipe"); }
                BeginInvoke((Action)Remove);
            }
        }

        long DirSizeAll()
        {
            long n = 0;
            foreach (string d in Util.OutputDirs()) n += Util.DirSize(d);
            return n;
        }

        void Remove()
        {
            bool alsoWork = wipe != null && wipe.Checked;
            if (alsoWork && !Cfg.Auto && MessageBox.Show(this, "התמלולים והפרויקטים יימחקו לצמיתות. להמשיך?", Cfg.AppName,
                    MessageBoxButtons.OKCancel, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2,
                    MessageBoxOptions.RtlReading | MessageBoxOptions.RightAlign) != DialogResult.OK) return;
            if (Util.RunningFrom(root).Count > 0)
            {
                if (!Cfg.Auto && MessageBox.Show(this, "תמלול עברית פתוחה עכשיו. לסגור אותה ולהמשיך?", Cfg.AppName,
                        MessageBoxButtons.OKCancel, MessageBoxIcon.Question, MessageBoxDefaultButton.Button1,
                        MessageBoxOptions.RtlReading | MessageBoxOptions.RightAlign) != DialogResult.OK) return;
                if (!Util.CloseApp(root)) { Finish(false, "לא הצלחתי לסגור את תמלול עברית. סגרו אותה ונסו שוב.", null); return; }
            }
            Clear();
            Buttons(null, null);
            ControlBox = false;
            Add("מסיר...", 0, 30, Theme.F(13f, FontStyle.Bold), Theme.Text);
            bar = new Bar { Bounds = new Rectangle(0, D(44), Body.Width, D(6)) };
            Body.Controls.Add(bar);
            bar.SetBusy(true);
            Shot("2-removing");
            new Thread(() =>
            {
                var problems = new List<string>();
                try { Shortcuts.Remove(root); } catch (Exception e) { problems.Add("shortcuts: " + e.Message); }
                Reg.Delete();
                DeleteProgram(problems);
                if (alsoWork)
                {
                    foreach (string d in Util.OutputDirs())
                    {
                        try { Directory.Delete(d, true); } catch (Exception e) { problems.Add(d + ": " + e.Message); }
                    }
                    // the window's settings/cache are shared by every copy of the app: not for a
                    // test install, and not while any copy still runs
                    if (!Cfg.Custom && Process.GetProcessesByName("HebrewWhisper").Length == 0)
                    foreach (string d in AppDataDirs())
                    {
                        try { if (Directory.Exists(d)) Directory.Delete(d, true); } catch (Exception) { }
                    }
                }
                BeginInvoke((Action)(() => Finish(true, null, problems)));
            }) { IsBackground = true }.Start();
        }

        // The desktop window's own settings/cache (Electron userData) and the 1.x window profile.
        static IEnumerable<string> AppDataDirs()
        {
            yield return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "Hebrew Whisper");
            yield return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "HebrewWhisper");
        }

        void DeleteProgram(List<string> problems)
        {
            if (!Directory.Exists(root)) return;
            // Safety: never a drive root, never a folder that does not look like ours.
            if (Path.GetPathRoot(root).TrimEnd('\\').Equals(root.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase)) return;
            if (!File.Exists(Path.Combine(root, @"app\version.py")) && !File.Exists(Path.Combine(root, "manifest.sha256"))
                && !File.Exists(Path.Combine(root, Cfg.ShellExe))) return;
            foreach (string rel in Util.ReadManifest(Path.Combine(root, "manifest.sha256")))
            {
                if (rel.Equals("Uninstall.exe", StringComparison.OrdinalIgnoreCase)) continue;
                try { string p = Path.Combine(root, rel); if (File.Exists(p)) { File.SetAttributes(p, FileAttributes.Normal); File.Delete(p); } }
                catch (Exception) { }
            }
            foreach (string d in OurDirs)
            {
                string p = Path.Combine(root, d);
                for (int i = 0; i < 3 && Directory.Exists(p); i++)
                {
                    try { Directory.Delete(p, true); }
                    catch (Exception e) { if (i == 2) problems.Add(d + ": " + e.Message); else Thread.Sleep(1000); }
                }
            }
            foreach (string f in OurFiles)
            {
                try { string p = Path.Combine(root, f); if (File.Exists(p)) File.Delete(p); } catch (Exception) { }
            }
            selfDelete = true;
        }

        void Finish(bool ok, string error, List<string> problems)
        {
            ControlBox = true;
            Clear();
            if (!ok)
            {
                exitCode = 1;
                Add("ההסרה לא הושלמה", 0, 30, Theme.F(13f, FontStyle.Bold), Theme.Err);
                Add(error, 40, 60, Theme.F(10f), Theme.Text);
                Buttons("סגירה", null);
                primaryAction = Close;
                Shot("9-error");
                if (Cfg.Auto) BeginInvoke((Action)Close);
                return;
            }
            Add("תמלול עברית הוסרה מהמחשב", 0, 30, Theme.F(13f, FontStyle.Bold), Theme.Text);
            bool kept = Util.OutputDirs().Count > 0;
            Add(kept ? "התמלולים והפרויקטים שלכם נשארו ב:" : "", 40, 24, Theme.F(10f), Theme.Text);
            if (kept) Add(Util.DefaultOutputDir(), 64, 24, Theme.F(9.5f), Theme.Muted);
            if (problems != null && problems.Count > 0)
            {
                exitCode = 2;
                Add("חלק מהקבצים לא נמחקו (אפשר למחוק את " + root + " ידנית):\r\n" + string.Join("\r\n", problems.ToArray()),
                    100, 130, Theme.F(9f), Theme.Warn);
            }
            Buttons("סגירה", null);
            primaryAction = Close;
            Shot("3-done");
            if (Cfg.Auto) BeginInvoke((Action)Close);
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (!ControlBox && e.CloseReason == CloseReason.UserClosing) { e.Cancel = true; return; }
            base.OnFormClosing(e);
        }

        // After this process ends: delete Uninstall.exe, then the folder if nothing else is left in it.
        void DeleteSelfLater()
        {
            if (!selfDelete) return;
            string exe = Application.ExecutablePath;
            if (!Util.SameDir(Path.GetDirectoryName(exe), root)) return;   // a copy run from elsewhere
            string cmd = "/c ping 127.0.0.1 -n 3 >nul & del /f /q \"" + exe + "\" & rmdir \"" + root + "\"";
            try
            {
                Process.Start(new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "cmd.exe"), cmd)
                {
                    CreateNoWindow = true, UseShellExecute = false, WindowStyle = ProcessWindowStyle.Hidden,
                    WorkingDirectory = Path.GetTempPath(),
                });
            }
            catch (Exception) { }
        }

        [STAThread]
        static int Main(string[] args)
        {
            // default root = the folder Uninstall.exe is in
            Cfg.Target = Path.GetDirectoryName(Application.ExecutablePath);
            Cfg.Parse(args);
            Util.Guard();
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            var f = new UninstallForm();
            Application.Run(f);
            f.DeleteSelfLater();
            return f.exitCode;
        }
    }
}
