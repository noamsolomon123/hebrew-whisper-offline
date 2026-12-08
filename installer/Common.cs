// Hebrew Whisper - shared code of Setup.exe and Uninstall.exe.
// C# 5 (the csc.exe that ships with .NET Framework 4.x on every Windows), WinForms, no admin rights:
// everything goes to HKCU and the user's own Desktop / Start menu.
//
// Test switches (both exes): /key:<name> registry key name (default HebrewWhisper),
// /name:<text> shortcut name, /target:<folder> (Setup) or /root:<folder> (Uninstall),
// /shots:<folder> save a screenshot of every screen, /auto click through without a person.
// The same values can come from env HW_REG_KEY, HW_SHORTCUT_NAME, HW_SETUP_TARGET.

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;
using System.Text.RegularExpressions;
using System.Windows.Forms;
using Microsoft.Win32;

namespace HW
{
    static class Cfg
    {
        public const string AppName = "תמלול עברית";
        public const string DefaultTarget = @"C:\HebrewWhisper";
        public const string DefaultKey = "HebrewWhisper";
        public const string Publisher = "Hebrew Whisper";
        public const string AumId = "HebrewWhisper";   // = app.setAppUserModelId in desktop/main.js
        public const string ShellExe = @"shell\HebrewWhisper.exe";
        public const string OutName = "Hebrew-Whisper-Output";

        public static string Key = DefaultKey;
        public static string ShortcutName = AppName;
        public static string Target = DefaultTarget;
        public static string Shots;
        public static bool Auto;
        public static bool Custom;   // a test switch was used: the uninstall entry carries it along

        public static void Parse(string[] args)
        {
            string v;
            if (!string.IsNullOrEmpty(v = Environment.GetEnvironmentVariable("HW_REG_KEY"))) { Key = v; Custom = true; }
            if (!string.IsNullOrEmpty(v = Environment.GetEnvironmentVariable("HW_SHORTCUT_NAME"))) { ShortcutName = v; Custom = true; }
            if (!string.IsNullOrEmpty(v = Environment.GetEnvironmentVariable("HW_SETUP_TARGET"))) { Target = v; Custom = true; }
            foreach (string a in args)
            {
                if (Opt(a, "key", out v)) { Key = v; Custom = true; }
                else if (Opt(a, "name", out v)) { ShortcutName = v; Custom = true; }
                else if (Opt(a, "target", out v) || Opt(a, "root", out v)) { Target = v; Custom = true; }
                else if (Opt(a, "shots", out v)) Shots = v;
                else if (a.Equals("/auto", StringComparison.OrdinalIgnoreCase)) Auto = true;
            }
            Target = Path.GetFullPath(Target).TrimEnd('\\');
            if (Regex.IsMatch(Key, @"[\\/]")) Key = DefaultKey;
        }

        static bool Opt(string a, string name, out string v)
        {
            v = null;
            string p = "/" + name + ":";
            if (!a.StartsWith(p, StringComparison.OrdinalIgnoreCase)) return false;
            v = a.Substring(p.Length).Trim('"');
            return v.Length > 0;
        }

        // Extra arguments for UninstallString, so a test install is removed with its own names.
        public static string UninstallArgs()
        {
            if (!Custom) return "";
            return " \"/key:" + Key + "\" \"/name:" + ShortcutName + "\" \"/root:" + Target + "\"";
        }

        public static string UninstallKeyPath { get { return @"Software\Microsoft\Windows\CurrentVersion\Uninstall\" + Key; } }
    }

    static class Util
    {
        public static string ReadVersion(string root)
        {
            try
            {
                string t = File.ReadAllText(Path.Combine(root, @"app\version.py"));
                Match m = Regex.Match(t, "VERSION\\s*=\\s*\"([0-9.]+)\"");
                if (m.Success) return m.Groups[1].Value;
            }
            catch (Exception) { }
            return File.Exists(Path.Combine(root, @"python\python.exe")) ? "1.0.0" : null;
        }

        // manifest.sha256: "<64 hex>  <relative path>" per line (UTF-8). Returns the relative paths.
        public static List<string> ReadManifest(string path)
        {
            var list = new List<string>();
            if (!File.Exists(path)) return list;
            foreach (string line in File.ReadAllLines(path, Encoding.UTF8))
            {
                if (line.Length < 67) continue;
                string rel = line.Substring(66).Replace('/', '\\');
                if (rel.Length == 0 || rel.StartsWith("\\") || rel.Contains(":") || rel.Contains("..")) continue;
                list.Add(rel);
            }
            return list;
        }

        public static bool SameDir(string a, string b)
        {
            try
            {
                return string.Equals(Path.GetFullPath(a).TrimEnd('\\'), Path.GetFullPath(b).TrimEnd('\\'),
                                     StringComparison.OrdinalIgnoreCase);
            }
            catch (Exception) { return false; }
        }

        public static string Mb(long b)
        {
            if (b >= 1L << 30) return Ltr((b / (double)(1L << 30)).ToString("0.0") + " GB");
            return Ltr((b / (double)(1L << 20)).ToString("0") + " MB");
        }

        // Left-to-right text (sizes, paths) inside a Hebrew line keeps its order.
        public static string Ltr(string s) { return "\u202A" + s + "\u202C"; }

        // Processes whose exe lives under root (the desktop app and its Python engine).
        public static List<Process> RunningFrom(string root)
        {
            var list = new List<Process>();
            string pre = Path.GetFullPath(root).TrimEnd('\\') + "\\";
            foreach (string name in new[] { "HebrewWhisper", "python", "pythonw" })
            {
                foreach (Process p in Process.GetProcessesByName(name))
                {
                    try
                    {
                        string f = p.MainModule.FileName;
                        if (f.StartsWith(pre, StringComparison.OrdinalIgnoreCase)) list.Add(p);
                    }
                    catch (Exception) { }
                }
            }
            return list;
        }

        // Asks the app to close (like the X), then ends what is left. True when nothing runs.
        public static bool CloseApp(string root)
        {
            foreach (Process p in RunningFrom(root))
            {
                try { if (p.ProcessName.Equals("HebrewWhisper", StringComparison.OrdinalIgnoreCase)) p.CloseMainWindow(); }
                catch (Exception) { }
            }
            for (int i = 0; i < 40 && RunningFrom(root).Count > 0; i++) { System.Threading.Thread.Sleep(500); Application.DoEvents(); }
            foreach (Process p in RunningFrom(root))
            {
                try { p.Kill(); p.WaitForExit(5000); } catch (Exception) { }
            }
            System.Threading.Thread.Sleep(800);   // the files are let go a moment after the process
            return RunningFrom(root).Count == 0;
        }

        // Where the app keeps the user's work (same order as app/appbase.py out_dir).
        public static List<string> OutputDirs()
        {
            var list = new List<string>();
            string env = Environment.GetEnvironmentVariable("HW_OUT");
            if (!string.IsNullOrEmpty(env)) { if (Directory.Exists(env)) list.Add(env); return list; }
            var bases = new List<string>();
            bases.Add(Path.Combine(Environment.GetEnvironmentVariable("USERPROFILE") ?? "", "Documents"));
            bases.Add(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments));
            bases.Add(Environment.GetEnvironmentVariable("LOCALAPPDATA") ?? "");
            foreach (string b in bases)
            {
                if (string.IsNullOrEmpty(b)) continue;
                string d = Path.Combine(b, Cfg.OutName);
                bool dup = false;
                foreach (string x in list) if (SameDir(x, d)) dup = true;
                if (!dup && Directory.Exists(d)) list.Add(d);
            }
            return list;
        }

        public static string DefaultOutputDir()
        {
            List<string> l = OutputDirs();
            if (l.Count > 0) return l[0];
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), Cfg.OutName);
        }

        // Any unexpected error: a plain message instead of a silent crash.
        public static void Guard()
        {
            Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
            Application.ThreadException += (s, e) => Crash(e.Exception);
            AppDomain.CurrentDomain.UnhandledException += (s, e) => Crash(e.ExceptionObject as Exception);
        }

        static void Crash(Exception e)
        {
            string t = e == null ? "unknown error" : e.ToString();
            try { File.WriteAllText(Path.Combine(Path.GetTempPath(), "HebrewWhisper-setup-error.txt"), t); } catch (Exception) { }
            if (!Cfg.Auto)
                MessageBox.Show("שגיאה לא צפויה. צלמו את ההודעה ושלחו.\r\n\r\n" + t, Cfg.AppName, MessageBoxButtons.OK, MessageBoxIcon.Error,
                    MessageBoxDefaultButton.Button1, MessageBoxOptions.RtlReading | MessageBoxOptions.RightAlign);
            Environment.Exit(3);
        }

        public static long DirSize(string d)
        {
            long n = 0;
            try
            {
                foreach (string f in Directory.GetFiles(d, "*", SearchOption.AllDirectories))
                {
                    try { n += new FileInfo(f).Length; } catch (Exception) { }
                }
            }
            catch (Exception) { }
            return n;
        }
    }

    // ---- Apps & installed apps (HKCU, no admin) -------------------------------------------------
    static class Reg
    {
        public static void Write(string root, string version, long sizeBytes)
        {
            using (RegistryKey k = Registry.CurrentUser.CreateSubKey(Cfg.UninstallKeyPath))
            {
                string unin = Path.Combine(root, "Uninstall.exe");
                k.SetValue("DisplayName", Cfg.AppName);
                k.SetValue("DisplayVersion", version ?? "");
                k.SetValue("Publisher", Cfg.Publisher);
                k.SetValue("DisplayIcon", Path.Combine(root, @"app\icon.ico"));
                k.SetValue("InstallLocation", root);
                k.SetValue("UninstallString", "\"" + unin + "\"" + Cfg.UninstallArgs());
                k.SetValue("EstimatedSize", (int)Math.Min(int.MaxValue, sizeBytes / 1024), RegistryValueKind.DWord);
                k.SetValue("NoModify", 1, RegistryValueKind.DWord);
                k.SetValue("NoRepair", 1, RegistryValueKind.DWord);
                k.SetValue("InstallDate", DateTime.Now.ToString("yyyyMMdd"));
            }
        }

        public static void Delete()
        {
            try { Registry.CurrentUser.DeleteSubKeyTree(Cfg.UninstallKeyPath, false); } catch (Exception) { }
        }
    }

    // ---- shortcuts (IShellLink, with the AppUserModelID so the taskbar groups the window) ------
    static class Shortcuts
    {
        [ComImport, Guid("00021401-0000-0000-C000-000000000046")]
        class CShellLink { }

        [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("000214F9-0000-0000-C000-000000000046")]
        interface IShellLinkW
        {
            void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszFile, int cch, IntPtr pfd, int fFlags);
            void GetIDList(out IntPtr ppidl);
            void SetIDList(IntPtr pidl);
            void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszName, int cch);
            void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string pszName);
            void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszDir, int cch);
            void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string pszDir);
            void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszArgs, int cch);
            void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string pszArgs);
            void GetHotkey(out short w);
            void SetHotkey(short w);
            void GetShowCmd(out int i);
            void SetShowCmd(int i);
            void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszIconPath, int cch, out int piIcon);
            void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string pszIconPath, int iIcon);
            void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string pszPathRel, int dwReserved);
            void Resolve(IntPtr hwnd, int fFlags);
            void SetPath([MarshalAs(UnmanagedType.LPWStr)] string pszFile);
        }

        [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99")]
        interface IPropertyStore
        {
            void GetCount(out uint c);
            void GetAt(uint i, out PropKey k);
            void GetValue(ref PropKey k, out PropVar v);
            void SetValue(ref PropKey k, ref PropVar v);
            void Commit();
        }

        [StructLayout(LayoutKind.Sequential, Pack = 4)]
        struct PropKey { public Guid fmtid; public uint pid; }

        [StructLayout(LayoutKind.Explicit, Size = 16)]
        struct PropVar
        {
            [FieldOffset(0)] public ushort vt;
            [FieldOffset(8)] public IntPtr p;
        }

        public static List<string> Dirs()
        {
            var l = new List<string>();
            foreach (Environment.SpecialFolder f in new[] { Environment.SpecialFolder.DesktopDirectory, Environment.SpecialFolder.Programs })
            {
                string d = Environment.GetFolderPath(f);
                if (!string.IsNullOrEmpty(d) && Directory.Exists(d)) l.Add(d);
            }
            return l;
        }

        public static List<string> Paths()
        {
            var l = new List<string>();
            foreach (string d in Dirs()) l.Add(Path.Combine(d, Cfg.ShortcutName + ".lnk"));
            return l;
        }

        public static void Create(string root)
        {
            string exe = Path.Combine(root, Cfg.ShellExe);
            string icon = Path.Combine(root, @"app\icon.ico");
            foreach (string lnk in Paths())
            {
                var link = (IShellLinkW)new CShellLink();
                link.SetPath(exe);
                link.SetArguments("");
                link.SetWorkingDirectory(root);
                link.SetIconLocation(icon, 0);
                link.SetDescription(Cfg.AppName);
                var store = (IPropertyStore)link;
                var key = new PropKey { fmtid = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), pid = 5 };
                var val = new PropVar { vt = 31, p = Marshal.StringToCoTaskMemUni(Cfg.AumId) };   // VT_LPWSTR
                try { store.SetValue(ref key, ref val); store.Commit(); }
                finally { Marshal.FreeCoTaskMem(val.p); }
                ((IPersistFile)link).Save(lnk, true);
                Marshal.ReleaseComObject(link);
            }
            Refresh();
        }

        public static string TargetOf(string lnk)
        {
            try
            {
                var link = (IShellLinkW)new CShellLink();
                ((IPersistFile)link).Load(lnk, 0);
                var sb = new StringBuilder(1024);
                link.GetPath(sb, sb.Capacity, IntPtr.Zero, 0x4);   // SLGP_RAWPATH
                Marshal.ReleaseComObject(link);
                return sb.ToString();
            }
            catch (Exception) { return ""; }
        }

        // Removes our shortcuts: only those that open a program inside root.
        public static void Remove(string root)
        {
            string pre = Path.GetFullPath(root).TrimEnd('\\') + "\\";
            foreach (string lnk in Paths())
            {
                if (!File.Exists(lnk)) continue;
                string t = TargetOf(lnk);
                if (t.Length == 0 || t.StartsWith(pre, StringComparison.OrdinalIgnoreCase))
                {
                    try { File.Delete(lnk); } catch (Exception) { }
                }
            }
            Refresh();
        }

        [DllImport("shell32.dll")]
        static extern void SHChangeNotify(int eventId, int flags, IntPtr a, IntPtr b);
        static void Refresh() { try { SHChangeNotify(0x08000000, 0, IntPtr.Zero, IntPtr.Zero); } catch (Exception) { } }
    }

    // ---- the look: the app's own dark palette (app/ui/app.css) ---------------------------------
    static class Theme
    {
        public static readonly Color Bg = Color.FromArgb(0x16, 0x16, 0x17);
        public static readonly Color Panel = Color.FromArgb(0x1f, 0x1f, 0x21);
        public static readonly Color Raise = Color.FromArgb(0x2c, 0x2c, 0x30);
        public static readonly Color Line = Color.FromArgb(0x33, 0x33, 0x37);
        public static readonly Color Text = Color.FromArgb(0xd9, 0xd9, 0xdc);
        public static readonly Color Muted = Color.FromArgb(0x8c, 0x8c, 0x93);
        public static readonly Color Accent = Color.FromArgb(0x3a, 0x8e, 0xe6);
        public static readonly Color Ok = Color.FromArgb(0x3f, 0xae, 0x6a);
        public static readonly Color Warn = Color.FromArgb(0xd9, 0xa2, 0x3b);
        public static readonly Color Err = Color.FromArgb(0xd6, 0x5a, 0x5a);

        public static Font F(float size, FontStyle st = FontStyle.Regular) { return new Font("Segoe UI", size, st, GraphicsUnit.Point); }

        [DllImport("dwmapi.dll")]
        static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int val, int size);

        public static void DarkTitle(Form f)
        {
            try { int on = 1; DwmSetWindowAttribute(f.Handle, 20, ref on, 4); } catch (Exception) { }
        }

        public static Icon AppIcon(int size)
        {
            try
            {
                using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream("HW.icon.ico"))
                    if (s != null) return new Icon(s, new Size(size, size));
            }
            catch (Exception) { }
            return Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        }

        // The header picture: the icon file's biggest frame (PNG frames included, which
        // Icon.ToBitmap cannot read), drawn smoothly at the wanted size.
        public static Bitmap AppImage(int size)
        {
            Image best = null;
            try
            {
                byte[] ico;
                using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream("HW.icon.ico"))
                using (var ms = new MemoryStream()) { s.CopyTo(ms); ico = ms.ToArray(); }
                int count = BitConverter.ToUInt16(ico, 4), bestW = 0;
                for (int i = 0; i < count; i++)
                {
                    int e = 6 + 16 * i;
                    int w = ico[e] == 0 ? 256 : ico[e];
                    int len = BitConverter.ToInt32(ico, e + 8), off = BitConverter.ToInt32(ico, e + 12);
                    if (w <= bestW) continue;
                    try
                    {
                        Image img;
                        if (ico[off] == 0x89 && ico[off + 1] == 0x50) img = Image.FromStream(new MemoryStream(ico, off, len));
                        else using (var ic = new Icon(new MemoryStream(ico), new Size(w, w))) img = ic.ToBitmap();
                        if (best != null) best.Dispose();
                        best = img; bestW = w;
                    }
                    catch (Exception) { }
                }
            }
            catch (Exception) { }
            var bmp = new Bitmap(size, size);
            using (Graphics g = Graphics.FromImage(bmp))
            {
                g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                g.PixelOffsetMode = System.Drawing.Drawing2D.PixelOffsetMode.HighQuality;
                if (best != null) g.DrawImage(best, 0, 0, size, size);
                else using (Icon ic = AppIcon(32)) g.DrawIcon(ic, new Rectangle(0, 0, size, size));
            }
            if (best != null) best.Dispose();
            return bmp;
        }
    }

    // A label laid out right-to-left (Hebrew) inside a fixed box.
    class HLabel : Label
    {
        public HLabel(string text, Font font, Color color)
        {
            Text = text; Font = font; ForeColor = color; BackColor = Color.Transparent;
            RightToLeft = RightToLeft.Yes; TextAlign = ContentAlignment.TopLeft;   // mirrored = right
            AutoSize = false; UseMnemonic = false;
        }
    }

    class FlatBtn : Button
    {
        public FlatBtn(string text, bool primary)
        {
            Text = text; FlatStyle = FlatStyle.Flat; Font = Theme.F(10f, primary ? FontStyle.Bold : FontStyle.Regular);
            BackColor = primary ? Theme.Accent : Theme.Raise; ForeColor = Color.White;
            FlatAppearance.BorderSize = 0;
            FlatAppearance.MouseOverBackColor = primary ? Color.FromArgb(0x4a, 0x9c, 0xf0) : Color.FromArgb(0x38, 0x38, 0x3d);
            FlatAppearance.MouseDownBackColor = primary ? Color.FromArgb(0x2a, 0x6f, 0xb8) : Theme.Line;
            Size = new Size(Shell.D(150), Shell.D(38)); Cursor = Cursors.Hand; RightToLeft = RightToLeft.Yes; UseMnemonic = false;
        }
    }

    // A thin progress bar that fills from the right (Hebrew reading direction).
    class Bar : Control
    {
        double v;
        public bool Busy;      // unknown length: a moving segment
        int phase;
        readonly Timer t = new Timer { Interval = 30 };
        public Bar()
        {
            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.UserPaint, true);
            Height = 6;
            t.Tick += (s, e) => { phase = (phase + 6) % 1000; Invalidate(); };
        }
        public double Value { get { return v; } set { v = Math.Max(0, Math.Min(1, value)); Invalidate(); } }
        public void SetBusy(bool b) { Busy = b; t.Enabled = b; Invalidate(); }
        public Color Fill = Theme.Accent;
        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            using (var b = new SolidBrush(Theme.Line)) g.FillRectangle(b, ClientRectangle);
            using (var b = new SolidBrush(Fill))
            {
                if (Busy)
                {
                    int w = Width / 4;
                    int x = Width - (int)((phase / 1000.0) * (Width + w));
                    g.FillRectangle(b, x, 0, w, Height);
                }
                else
                {
                    int w = (int)(Width * v);
                    g.FillRectangle(b, Width - w, 0, w, Height);
                }
            }
        }
        protected override void Dispose(bool disposing) { if (disposing) t.Dispose(); base.Dispose(disposing); }
    }

    // The common window: header (icon, name, subtitle), a body that each screen fills, a button row.
    class Shell : Form
    {
        public readonly Panel Body = new Panel();
        public readonly FlatBtn Primary;
        public readonly FlatBtn Secondary;
        readonly HLabel sub;
        public const int W = 620, H = 430, Pad = 28;

        // Screen scale (the exe is DPI aware): layout numbers below are at 100%.
        static float k = 0;
        public static int D(int v)
        {
            if (k == 0) { try { using (Graphics g = Graphics.FromHwnd(IntPtr.Zero)) k = g.DpiX / 96f; } catch (Exception) { k = 1; } }
            return (int)Math.Round(v * k);
        }

        public Shell(string subtitle)
        {
            AutoScaleMode = AutoScaleMode.None;
            Text = Cfg.AppName;
            FormBorderStyle = FormBorderStyle.FixedSingle; MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(D(W), D(H));
            BackColor = Theme.Bg; ForeColor = Theme.Text; Font = Theme.F(10f);
            RightToLeft = RightToLeft.Yes;
            Icon = Theme.AppIcon(32);

            var pic = new PictureBox { Image = Theme.AppImage(D(56)), SizeMode = PictureBoxSizeMode.Zoom, Size = new Size(D(56), D(56)) };
            pic.Location = new Point(D(W - Pad - 56), D(24));
            Controls.Add(pic);
            var title = new HLabel(Cfg.AppName, Theme.F(18f, FontStyle.Bold), Theme.Text);
            title.SetBounds(D(Pad), D(22), D(W - 2 * Pad - 70), D(36));
            Controls.Add(title);
            sub = new HLabel(subtitle, Theme.F(10f), Theme.Muted);
            sub.SetBounds(D(Pad), D(58), D(W - 2 * Pad - 70), D(22));
            Controls.Add(sub);
            var line = new Panel { BackColor = Theme.Line, Bounds = new Rectangle(0, D(100), D(W), 1) };
            Controls.Add(line);

            Body.Bounds = new Rectangle(D(Pad), D(118), D(W - 2 * Pad), D(H - 118 - 74));
            Body.BackColor = Theme.Bg;
            Body.RightToLeft = RightToLeft.Yes;
            Controls.Add(Body);

            var foot = new Panel { BackColor = Theme.Panel, Bounds = new Rectangle(0, D(H - 70), D(W), D(70)) };
            Controls.Add(foot);
            // Windows' Hebrew button row (mirrored): at the left end, [secondary] [primary]
            Primary = new FlatBtn("", true);
            Secondary = new FlatBtn("", false);
            foot.Controls.Add(Primary);
            foot.Controls.Add(Secondary);
            AcceptButton = Primary;
        }

        protected override void OnHandleCreated(EventArgs e) { base.OnHandleCreated(e); Theme.DarkTitle(this); }

        public void Subtitle(string s) { sub.Text = s; }

        public void Clear() { Body.Controls.Clear(); }

        // y, height inside the body; full width, right aligned.
        public HLabel Add(string text, int y, int h, Font f, Color c)
        {
            var l = new HLabel(text, f, c);
            l.SetBounds(0, D(y), Body.Width, D(h));
            Body.Controls.Add(l);
            return l;
        }

        public void Buttons(string primary, string secondary)
        {
            Primary.Text = primary ?? ""; Primary.Visible = primary != null; Primary.Enabled = true;
            Secondary.Text = secondary ?? ""; Secondary.Visible = secondary != null; Secondary.Enabled = true;
            LayoutButtons();
        }

        public void LayoutButtons()
        {
            int x = D(Pad), y = D(16);
            if (Secondary.Visible) { Secondary.Location = new Point(x, y); x = Secondary.Right + D(10); }
            Primary.Location = new Point(x, y);
        }

        // Test mode: a picture of the window as it is on screen.
        public void Shot(string name)
        {
            if (string.IsNullOrEmpty(Cfg.Shots)) return;
            try
            {
                Directory.CreateDirectory(Cfg.Shots);
                TopMost = true; Activate();   // other windows must not cover the picture
                Refresh(); Application.DoEvents();
                System.Threading.Thread.Sleep(150); Application.DoEvents();
                Rectangle r = Bounds;
                using (var bmp = new Bitmap(r.Width, r.Height))
                {
                    using (Graphics g = Graphics.FromImage(bmp)) g.CopyFromScreen(r.Location, Point.Empty, r.Size);
                    bmp.Save(Path.Combine(Cfg.Shots, name + ".png"), System.Drawing.Imaging.ImageFormat.Png);
                }
            }
            catch (Exception) { }
        }
    }
}
