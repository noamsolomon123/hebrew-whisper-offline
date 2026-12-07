// Hebrew Whisper - Setup (התקנה.exe / Setup.exe at the top of the bundle).
// Copies the bundle (the files listed in its manifest.sha256) to C:\HebrewWhisper, removes files an
// older version had and this one does not, makes the Desktop + Start menu shortcuts, registers in
// "Apps & installed apps" (HKCU) and runs the self-test (app\transcribe.py --selftest) hidden.
// The user's work (Documents\Hebrew-Whisper-Output) and _updates\ are never touched.

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace HW
{
    class SetupForm : Shell
    {
        readonly string src;
        readonly string dst = Cfg.Target;
        string newVer, oldVer;
        List<string> files;
        long total;
        Bar bar;
        HLabel status, detail;
        TextBox log;
        readonly StringBuilder logText = new StringBuilder();
        int exitCode;
        string result = "";   // OK / CPU / FAIL

        public SetupForm() : base("התקנה")
        {
            src = Path.GetDirectoryName(Application.ExecutablePath);
            Primary.Click += (s, e) => OnPrimary();
            Secondary.Click += (s, e) => Close();
            Shown += (s, e) => Welcome();
        }

        Action primaryAction;
        void OnPrimary() { if (primaryAction != null) primaryAction(); }

        // ---- 1. welcome ------------------------------------------------------------------------
        void Welcome()
        {
            Clear();
            newVer = Util.ReadVersion(src);
            files = Util.ReadManifest(Path.Combine(src, "manifest.sha256"));
            string missing = null;
            if (newVer == null || files.Count == 0) missing = "manifest.sha256";
            else
            {
                foreach (string rel in new[] { Cfg.ShellExe, @"python\python.exe", @"app\server.py", "Uninstall.exe" })
                    if (!File.Exists(Path.Combine(src, rel))) { missing = rel; break; }
            }
            if (missing != null)
            {
                Fail("התיקייה הזאת לא שלמה (חסר " + missing + ").\r\nחלצו שוב את HebrewWhisper.zip והפעילו את התקנה.exe מתוך התיקייה שנוצרה.");
                return;
            }
            total = 0;
            foreach (string rel in files)
            {
                var fi = new FileInfo(Path.Combine(src, rel));
                if (!fi.Exists) { Fail("חסר קובץ: " + rel + "\r\nחלצו שוב את HebrewWhisper.zip."); return; }
                total += fi.Length;
            }
            oldVer = Directory.Exists(dst) ? Util.ReadVersion(dst) : null;
            bool inPlace = Util.SameDir(src, dst);

            Subtitle("התקנה · גרסה " + newVer);
            Add(oldVer == null ? "תמלול עברית יותקן במחשב הזה." : "עדכון תמלול עברית במחשב הזה.", 0, 30, Theme.F(13f, FontStyle.Bold), Theme.Text);
            Add("לא צריך אינטרנט ולא הרשאות מנהל.", 32, 24, Theme.F(10f), Theme.Muted);

            int y = 74;
            Row("מיקום", dst, y, true); y += 30;
            Row("גודל", Util.Mb(total), y, true); y += 30;
            Row("פנוי בכונן", FreeText(), y, true); y += 30;
            if (oldVer != null && !inPlace) { Row("מותקנת עכשיו", "גרסה " + oldVer + "  ←  " + newVer, y, false); y += 30; }
            y += 8;
            Add(oldVer != null
                ? "התמלולים והפרויקטים שלכם נשמרים כמו שהם."
                : "ייווצרו קיצורי דרך \"" + Cfg.ShortcutName + "\" בשולחן העבודה ובתפריט התחל.", y, 44, Theme.F(10f), Theme.Muted);
            Buttons(oldVer != null && !inPlace ? "עדכון" : "התקנה", "ביטול");
            primaryAction = Start;
            Shot("1-welcome");
            if (Cfg.Auto) BeginInvoke((Action)Start);
        }

        void Row(string name, string value, int y, bool ltr)
        {
            var n = Add(name, y, 24, Theme.F(10f), Theme.Muted);
            n.SetBounds(Body.Width - D(120), D(y), D(120), D(24));
            var v = Add(value, y, 24, Theme.F(10f, FontStyle.Bold), Theme.Text);
            v.SetBounds(0, D(y), Body.Width - D(130), D(24));
            if (ltr) { v.RightToLeft = RightToLeft.No; v.TextAlign = ContentAlignment.TopRight; }
        }

        string FreeText()
        {
            try { return Util.Mb(new DriveInfo(Path.GetPathRoot(dst)).AvailableFreeSpace); }
            catch (Exception) { return "?"; }
        }

        // ---- 2. copy ---------------------------------------------------------------------------
        void Start()
        {
            if (Util.RunningFrom(dst).Count > 0)
            {
                if (!Cfg.Auto && MessageBox.Show(this, "תמלול עברית פתוחה עכשיו. לסגור אותה ולהמשיך?\r\n(העבודה נשמרת אוטומטית)",
                        Cfg.AppName, MessageBoxButtons.OKCancel, MessageBoxIcon.Question, MessageBoxDefaultButton.Button1,
                        MessageBoxOptions.RtlReading | MessageBoxOptions.RightAlign) != DialogResult.OK) return;
                Buttons(null, null);
                if (!Util.CloseApp(dst)) { Fail("לא הצלחתי לסגור את תמלול עברית. סגרו אותה והפעילו את ההתקנה שוב."); return; }
            }
            Clear();
            Buttons(null, null);
            ControlBox = false;
            Add(oldVer != null ? "מעדכן..." : "מתקין...", 0, 30, Theme.F(13f, FontStyle.Bold), Theme.Text);
            status = Add("", 44, 24, Theme.F(10f), Theme.Text);
            bar = new Bar { Bounds = new Rectangle(0, D(76), Body.Width, D(6)) };
            Body.Controls.Add(bar);
            detail = Add("", 94, 40, Theme.F(9f), Theme.Muted);
            Add("אפשר להמשיך לעבוד בינתיים. העתקה ראשונה לוקחת כמה דקות.", 150, 24, Theme.F(9.5f), Theme.Muted);
            new Thread(Work) { IsBackground = true }.Start();
        }

        void Ui(Action a) { try { BeginInvoke(a); } catch (Exception) { } }

        void Work()
        {
            try
            {
                bool inPlace = Util.SameDir(src, dst);
                if (!inPlace)
                {
                    Copy();
                }
                Ui(() => { status.Text = "קיצורי דרך ורישום ב\"אפליקציות מותקנות\"..."; bar.Value = 1; });
                try { Shortcuts.Create(dst); }
                catch (Exception e) { Log("shortcuts: " + e.Message); }
                Reg.Write(dst, Util.ReadVersion(dst), total);
                Log("registered " + Cfg.UninstallKeyPath);
                Ui(SelfTest);
            }
            catch (Exception e)
            {
                Log("FAILED: " + e);
                Ui(() => Fail("ההתקנה נעצרה:\r\n" + e.Message + "\r\n\r\nאפשר להפעיל את ההתקנה שוב, היא תמשיך מאיפה שנעצרה."));
            }
        }

        void Copy()
        {
            Directory.CreateDirectory(dst);
            var oldFiles = Util.ReadManifest(Path.Combine(dst, "manifest.sha256"));
            // enough room? (files that are already there and the same are skipped)
            long need = 0;
            foreach (string rel in files) if (!Same(rel)) need += new FileInfo(Path.Combine(src, rel)).Length;
            try
            {
                long free = new DriveInfo(Path.GetPathRoot(dst)).AvailableFreeSpace;
                if (free < need + (200L << 20))
                    throw new IOException("אין מספיק מקום בכונן: צריך " + Util.Mb(need) + ", פנוי " + Util.Mb(free) + ".");
            }
            catch (ArgumentException) { }

            // (the old manifest stays until the end: a stopped copy, run again, still knows the old files)
            string man = Path.Combine(dst, "manifest.sha256");
            bool slow = Cfg.Auto && Environment.GetEnvironmentVariable("HW_TEST_SLOW_COPY") == "1";
            bool shot = false;

            long done = 0;
            var sw = Stopwatch.StartNew();
            long copied = 0;
            byte[] buf = new byte[4 << 20];
            DateTime lastUi = DateTime.MinValue;
            foreach (string rel in files)
            {
                string s = Path.Combine(src, rel), d = Path.Combine(dst, rel);
                var si = new FileInfo(s);
                if (Same(rel)) { done += si.Length; continue; }
                Directory.CreateDirectory(Path.GetDirectoryName(d));
                string tmp = d + ".hw-new";
                using (var fin = new FileStream(s, FileMode.Open, FileAccess.Read, FileShare.Read, 1 << 16, FileOptions.SequentialScan))
                using (var fout = new FileStream(tmp, FileMode.Create, FileAccess.Write, FileShare.None, 1 << 16))
                {
                    int n;
                    while ((n = fin.Read(buf, 0, buf.Length)) > 0)
                    {
                        fout.Write(buf, 0, n);
                        done += n; copied += n;
                        if ((DateTime.Now - lastUi).TotalMilliseconds > 150)
                        {
                            lastUi = DateTime.Now;
                            Progress(done, copied, sw.Elapsed.TotalSeconds, rel);
                        }
                        if (slow) Thread.Sleep(120);
                        if (slow && !shot && done * 2 > total) { shot = true; Thread.Sleep(300); Invoke((Action)(() => Shot("2-copy"))); }
                    }
                }
                File.SetLastWriteTimeUtc(tmp, si.LastWriteTimeUtc);
                if (File.Exists(d)) { File.SetAttributes(d, FileAttributes.Normal); File.Delete(d); }
                File.Move(tmp, d);
            }
            Progress(done, copied, sw.Elapsed.TotalSeconds, "");
            Log(string.Format("copied {0} of {1} in {2:0}s", Util.Mb(copied), Util.Mb(total), sw.Elapsed.TotalSeconds));

            // files of the old version that this one does not have (only those: nothing of the user's)
            var keep = new HashSet<string>(files, StringComparer.OrdinalIgnoreCase);
            int removed = 0;
            foreach (string rel in oldFiles)
            {
                if (keep.Contains(rel)) continue;
                try { string p = Path.Combine(dst, rel); if (File.Exists(p)) { File.Delete(p); removed++; } }
                catch (Exception e) { Log("could not remove " + rel + ": " + e.Message); }
            }
            if (removed > 0) Log("removed " + removed + " old files");
            File.Copy(Path.Combine(src, "manifest.sha256"), man, true);
        }

        bool Same(string rel)
        {
            var a = new FileInfo(Path.Combine(src, rel));
            var b = new FileInfo(Path.Combine(dst, rel));
            return b.Exists && a.Length == b.Length && a.LastWriteTimeUtc == b.LastWriteTimeUtc;
        }

        void Progress(long done, long copied, double secs, string rel)
        {
            const string Sep = "‏   ·   ‏";   // RLM: the parts stay in Hebrew order
            double rate = secs > 0.5 ? copied / secs : 0;
            string eta = "";
            if (rate > 0 && done < total)
            {
                double left = (total - done) / rate;
                eta = left < 60 ? Sep + "פחות מדקה" : Sep + "עוד כ-" + Math.Ceiling(left / 60) + " דקות";
            }
            string speed = rate > 0 ? Sep + Util.Ltr((rate / (1 << 20)).ToString("0") + " MB/s") : "";
            Ui(() =>
            {
                bar.Value = total > 0 ? (double)done / total : 1;
                status.Text = Util.Mb(done) + " מתוך " + Util.Mb(total) + speed + eta;
                detail.Text = rel;
            });
        }

        // ---- 3. self-test ----------------------------------------------------------------------
        void SelfTest()
        {
            Clear();
            Add("בדיקה עצמית...", 0, 30, Theme.F(13f, FontStyle.Bold), Theme.Text);
            Add("בודק את הקבצים, את כרטיס המסך ותמלול של קטע קצר. בערך דקה או שתיים.", 34, 24, Theme.F(10f), Theme.Muted);
            bar = new Bar { Bounds = new Rectangle(0, D(66), Body.Width, D(6)) };
            Body.Controls.Add(bar);
            bar.SetBusy(true);
            log = new TextBox
            {
                Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.None, WordWrap = false,   // owner: no scrollbars; the wheel and arrow keys still scroll
                BackColor = Theme.Panel, ForeColor = Theme.Muted, BorderStyle = BorderStyle.None,
                Font = new Font("Consolas", 8.5f), RightToLeft = RightToLeft.No,
                Bounds = new Rectangle(0, D(84), Body.Width, Body.Height - D(84)),
            };
            Body.Controls.Add(log);
            new Thread(RunSelfTest) { IsBackground = true }.Start();
            Shot("3-selftest");
        }

        void RunSelfTest()
        {
            string py = Path.Combine(dst, @"python\python.exe");
            var lines = new StringBuilder();
            try
            {
                var psi = new ProcessStartInfo(py, "-X utf8 \"" + Path.Combine(dst, @"app\transcribe.py") + "\" --selftest")
                {
                    UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = dst,
                    RedirectStandardOutput = true, RedirectStandardError = true,
                    StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8,
                };
                psi.EnvironmentVariables["PYTHONIOENCODING"] = "utf-8";
                using (var p = new Process { StartInfo = psi })
                {
                    DataReceivedEventHandler h = (s, e) =>
                    {
                        if (e.Data == null) return;
                        lock (lines) lines.AppendLine(e.Data);
                        string l = e.Data;
                        Ui(() => { log.AppendText(l + "\r\n"); });
                    };
                    p.OutputDataReceived += h;
                    p.ErrorDataReceived += h;
                    p.Start();
                    p.BeginOutputReadLine();
                    p.BeginErrorReadLine();
                    if (!p.WaitForExit(20 * 60 * 1000)) { try { p.Kill(); } catch (Exception) { } lines.AppendLine("TIMEOUT"); }
                    p.WaitForExit();
                }
            }
            catch (Exception e) { lines.AppendLine("could not run the self-test: " + e.Message); }
            string all;
            lock (lines) all = lines.ToString();
            Log("self-test:\r\n" + all);
            if (all.Contains("RESULT: OK") && all.Contains("(GPU)")) result = "OK";
            else if (all.Contains("RESULT: OK")) result = "CPU";
            else result = "FAIL";
            Ui(() => Done(all));
        }

        // ---- 4. done ---------------------------------------------------------------------------
        void Done(string testOut)
        {
            ControlBox = true;
            Clear();
            Add(oldVer != null && !Util.SameDir(src, dst) ? "העדכון הסתיים" : "ההתקנה הסתיימה", 0, 30, Theme.F(13f, FontStyle.Bold), Theme.Text);
            string msg; Color c;
            if (result == "OK") { msg = "בדיקה עצמית: הכול תקין (כרטיס מסך)"; c = Theme.Ok; }
            else if (result == "CPU") { msg = "בדיקה עצמית: עובד, אבל בלי כרטיס מסך - התמלול יהיה איטי"; c = Theme.Warn; exitCode = 2; }
            else { msg = "בדיקה עצמית: נמצאה בעיה. צלמו את החלון הזה ושלחו."; c = Theme.Err; exitCode = 2; }
            var dot = new Panel { BackColor = c, Bounds = new Rectangle(Body.Width - D(10), D(44), D(10), D(10)) };
            Body.Controls.Add(dot);
            var m = Add(msg, 37, 24, Theme.F(10.5f, FontStyle.Bold), c);
            m.Width = Body.Width - D(18);
            Add("\"" + Cfg.ShortcutName + "\" נמצאת בשולחן העבודה ובתפריט התחל, וגם ב\"אפליקציות מותקנות\" של Windows.", 66, 40, Theme.F(10f), Theme.Muted);
            log = new TextBox
            {
                Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.None, WordWrap = false,   // owner: no scrollbars; the wheel and arrow keys still scroll
                BackColor = Theme.Panel, ForeColor = Theme.Muted, BorderStyle = BorderStyle.None,
                Font = new Font("Consolas", 8.5f), RightToLeft = RightToLeft.No,
                Bounds = new Rectangle(0, D(112), Body.Width, Body.Height - D(112)),
                Text = testOut.TrimEnd(),
            };
            Body.Controls.Add(log);
            log.SelectionStart = log.TextLength; log.ScrollToCaret();
            Buttons("פתיחת " + Cfg.AppName, "סגירה");
            primaryAction = Launch;
            Primary.Width = D(190); LayoutButtons();
            Primary.Focus();
            Shot("4-done");
            if (Cfg.Auto) Close();
        }

        void Launch()
        {
            try
            {
                Process.Start(new ProcessStartInfo(Path.Combine(dst, Cfg.ShellExe)) { WorkingDirectory = dst, UseShellExecute = true });
            }
            catch (Exception e) { MessageBox.Show(this, e.Message, Cfg.AppName); return; }
            Close();
        }

        void Fail(string msg)
        {
            ControlBox = true;
            exitCode = 1;
            Clear();
            Add("משהו השתבש", 0, 30, Theme.F(13f, FontStyle.Bold), Theme.Err);
            Add(msg, 40, 200, Theme.F(10f), Theme.Text);
            Buttons("סגירה", null);
            primaryAction = Close;
            Shot("9-error");
            if (Cfg.Auto) BeginInvoke((Action)Close);
        }

        void Log(string s)
        {
            lock (logText) logText.AppendLine(DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss ") + s);
            try
            {
                string d = Path.Combine(dst, "_updates");
                if (!Directory.Exists(dst)) return;
                Directory.CreateDirectory(d);
                File.AppendAllText(Path.Combine(d, "setup-log.txt"), DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss ") + s + "\r\n", Encoding.UTF8);
            }
            catch (Exception) { }
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (!ControlBox && e.CloseReason == CloseReason.UserClosing) { e.Cancel = true; return; }   // mid-copy
            base.OnFormClosing(e);
        }

        public int ExitCode { get { return exitCode; } }

        [STAThread]
        static int Main(string[] args)
        {
            Cfg.Parse(args);
            Util.Guard();
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            var f = new SetupForm();
            Application.Run(f);
            return f.ExitCode;
        }
    }
}
