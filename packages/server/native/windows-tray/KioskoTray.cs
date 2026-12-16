// Kioskito in the Windows notification area, for `kiosko tray`.
//
// Only the drawing: Node (packages/server/src/tray/tray-windows.ts) knows
// Kiosko, its alerts and the menu, and drives this program over its standard
// input; the clicks come back on its standard output. One line per message,
// fields separated by tabs, text in base64 (UTF-8), so nothing needs escaping:
//
//   in   icon <png>…              the face, at several sizes (it takes the one for the screen)
//        tip <text>               the tooltip
//        menu <item>…             the right-click menu; item = id 0x1F flags 0x1F label
//                                 (id "-" is a separator; flags "d" is greyed out)
//        balloon <id> <title> <text> <info|warn|critical>   a notification
//        quit
//   out  ready | click | menu <id> | balloon <id> | error <text>
//
// It ends when its input closes (Node ended, however it did) or on `quit`.
// .NET Framework 4 (in every Windows since 8), C# 5: the compiler that comes
// with it builds this file, and Mono's does elsewhere (scripts/build-tray-helper.mjs).
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("Kiosko")]
[assembly: AssemblyDescription("Kioskito in the notification area: opens the Kiosko editor, tells its alerts")]
[assembly: AssemblyProduct("Kiosko")]
[assembly: AssemblyCompany("Kiosko")]
[assembly: AssemblyCopyright("Kiosko contributors, MIT licence")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]

namespace Kiosko
{
    static class TrayHelper
    {
        [DllImport("user32.dll")]
        static extern bool SetProcessDPIAware();

        [DllImport("user32.dll")]
        static extern bool DestroyIcon(IntPtr handle);

        static NotifyIcon icon;
        static Control ui;
        static StreamWriter output;
        static readonly object writing = new object();
        static string balloonId = "";
        static string menuLine = "";
        static IntPtr iconHandle = IntPtr.Zero;
        static int lastClick = -100000;

        [STAThread]
        static int Main()
        {
            // Pixels are pixels: the face is drawn at the size the screen wants, not stretched.
            try { SetProcessDPIAware(); } catch (Exception) { }
            Application.EnableVisualStyles();
            output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));
            output.AutoFlush = true;
            ui = new Control();
            ui.CreateControl();
            IntPtr made = ui.Handle; // the handle Invoke needs, made on this thread
            icon = new NotifyIcon();
            icon.Text = "Kiosko";
            icon.ContextMenuStrip = new ContextMenuStrip();
            icon.MouseClick += OnClick;
            icon.BalloonTipClicked += delegate { Send("balloon", balloonId); };
            Thread reader = new Thread(Read);
            reader.IsBackground = true;
            reader.Start();
            Send("ready");
            Application.Run();
            icon.Visible = false;
            icon.Dispose();
            if (iconHandle != IntPtr.Zero) DestroyIcon(iconHandle);
            return made == IntPtr.Zero ? 1 : 0;
        }

        // A click opens the editor; the second click of a double click does nothing more.
        static void OnClick(object sender, MouseEventArgs e)
        {
            if (e.Button != MouseButtons.Left) return;
            int now = Environment.TickCount;
            if (unchecked(now - lastClick) < SystemInformation.DoubleClickTime) return;
            lastClick = now;
            Send("click");
        }

        static void Read()
        {
            StreamReader input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
            string line;
            while ((line = input.ReadLine()) != null)
            {
                string l = line;
                ui.BeginInvoke((MethodInvoker)delegate { Handle(l); });
            }
            ui.BeginInvoke((MethodInvoker)delegate { Application.ExitThread(); });
        }

        static void Handle(string line)
        {
            string[] f = line.TrimEnd('\r').Split('\t');
            try
            {
                switch (f[0])
                {
                    case "icon": SetIcon(f); break;
                    case "tip": SetTip(Field(f, 1)); break;
                    case "menu": SetMenu(line, f); break;
                    case "balloon": ShowBalloon(f); break;
                    case "quit": Application.ExitThread(); break;
                    default: Send("error", "unknown: " + f[0]); break;
                }
            }
            catch (Exception e)
            {
                Send("error", f[0] + ": " + e.Message);
            }
        }

        static string Field(string[] f, int i)
        {
            return i < f.Length && f[i].Length > 0 ? Encoding.UTF8.GetString(Convert.FromBase64String(f[i])) : "";
        }

        static void Send(string what, params string[] fields)
        {
            StringBuilder line = new StringBuilder(what);
            foreach (string s in fields) line.Append('\t').Append(Convert.ToBase64String(Encoding.UTF8.GetBytes(s)));
            lock (writing)
            {
                try { output.WriteLine(line.ToString()); } catch (IOException) { }
            }
        }

        // The face at the notification area's size: the picture of that size if
        // there is one, else the next bigger one, scaled down.
        static void SetIcon(string[] f)
        {
            int want = SystemInformation.SmallIconSize.Width;
            Bitmap best = null;
            List<Bitmap> all = new List<Bitmap>();
            for (int i = 1; i < f.Length; i++)
            {
                Bitmap b = new Bitmap(new MemoryStream(Convert.FromBase64String(f[i])));
                all.Add(b);
                if (best == null) { best = b; continue; }
                bool fits = b.Width >= want, bestFits = best.Width >= want;
                if ((fits && (!bestFits || b.Width < best.Width)) || (!fits && !bestFits && b.Width > best.Width)) best = b;
            }
            if (best == null) return;
            Bitmap sized = new Bitmap(want, want);
            using (Graphics g = Graphics.FromImage(sized))
            {
                g.InterpolationMode = InterpolationMode.HighQualityBicubic;
                g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                g.DrawImage(best, 0, 0, want, want);
            }
            IntPtr handle = sized.GetHicon();
            icon.Icon = Icon.FromHandle(handle);
            if (iconHandle != IntPtr.Zero) DestroyIcon(iconHandle);
            iconHandle = handle;
            sized.Dispose();
            foreach (Bitmap b in all) b.Dispose();
            icon.Visible = true;
        }

        // The notification area cuts tooltips at 63 characters.
        static void SetTip(string text)
        {
            icon.Text = text.Length > 63 ? text.Substring(0, 62) + "…" : text;
        }

        static void SetMenu(string line, string[] f)
        {
            if (line == menuLine) return; // the same menu: an open one stays open
            menuLine = line;
            ContextMenuStrip menu = icon.ContextMenuStrip;
            menu.Items.Clear();
            for (int i = 1; i < f.Length; i++)
            {
                string[] item = Field(f, i).Split('\u001f');
                string id = item[0];
                if (id == "-") { menu.Items.Add(new ToolStripSeparator()); continue; }
                ToolStripMenuItem entry = new ToolStripMenuItem(item.Length > 2 ? item[2] : id);
                entry.Enabled = !(item.Length > 1 && item[1].Contains("d"));
                entry.Click += delegate { Send("menu", id); };
                menu.Items.Add(entry);
            }
        }

        static void ShowBalloon(string[] f)
        {
            balloonId = Field(f, 1);
            string title = Field(f, 2), text = Field(f, 3);
            string level = f.Length > 4 ? f[4] : "";
            ToolTipIcon kind = level == "critical" ? ToolTipIcon.Error : level == "warn" ? ToolTipIcon.Warning : ToolTipIcon.Info;
            // A balloon with no text is not shown at all.
            icon.ShowBalloonTip(10000, title.Length > 0 ? title : "Kiosko", text.Length > 0 ? text : " ", kind);
        }
    }
}
