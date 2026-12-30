using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net.Http;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using System.Xml;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace TotusTuusMariae.OverlayHost
{
    public class StartupConfig
    {
        public int port { get; set; }
        public string token { get; set; }
        public int parentPid { get; set; }
        public string uiDir { get; set; }
        public string themesDir { get; set; }
        public string userThemesDir { get; set; }
        public string hotkey { get; set; }
        public bool onlyWhenPremiereFocused { get; set; }
        public string positionMode { get; set; }
        public int overlayWidth { get; set; }
        public bool startVisible { get; set; }
        public bool keepManagerOnTop { get; set; }
        public bool smartPremiereUndo { get; set; }
        public string pendingPremiereQueuePath { get; set; }
        public string premierePresetsPath { get; set; }
        public string premiereProcessName { get; set; }
        public Dictionary<string, object> keybinds { get; set; }

        public StartupConfig()
        {
            keepManagerOnTop = true;
            smartPremiereUndo = true;
            onlyWhenPremiereFocused = true;
        }
    }

    internal class KeybindEntry
    {
        public string id;
        public string binding;
        public bool enabled;
        public bool isMouse;
        public string mouseKind; // Mouse4 | Mouse5 | MouseMiddle | WheelUp | WheelDown
        public int vk;
        public bool requireCtrl;
        public bool requireAlt;
        public bool requireShift;
        public string type;
        public string mediaType;
        public string targetId;
        public string label;
        public string name;
    }

    internal static class NativeWin32
    {
        public const int WH_KEYBOARD_LL = 13;
        public const int WH_MOUSE_LL = 14;
        public const int WM_KEYDOWN = 0x0100;
        public const int WM_SYSKEYDOWN = 0x0104;
        public const int WM_LBUTTONDOWN = 0x0201;
        public const int WM_RBUTTONDOWN = 0x0204;
        public const int WM_MBUTTONDOWN = 0x0207;
        public const int WM_MBUTTONUP = 0x0208;
        public const int WM_MOUSEWHEEL = 0x020A;
        public const int WM_XBUTTONUP = 0x020C;
        public const int WM_XBUTTONDOWN = 0x020B;
        public const int XBUTTON1 = 1;
        public const int XBUTTON2 = 2;
        public const int WM_NCLBUTTONDOWN = 0x00A1;
        public const int HTCAPTION = 2;
        public const int HTLEFT = 10;
        public const int HTRIGHT = 11;
        public const int HTTOP = 12;
        public const int HTTOPLEFT = 13;
        public const int HTTOPRIGHT = 14;
        public const int HTBOTTOM = 15;
        public const int HTBOTTOMLEFT = 16;
        public const int HTBOTTOMRIGHT = 17;

        public const int VK_CONTROL = 0x11;
        public const int VK_LCONTROL = 0xA2;
        public const int VK_RCONTROL = 0xA3;
        public const int VK_SHIFT = 0x10;
        public const int VK_LSHIFT = 0xA0;
        public const int VK_RSHIFT = 0xA1;
        public const int VK_MENU = 0x12;
        public const int VK_LMENU = 0xA4;
        public const int VK_RMENU = 0xA5;
        public const int VK_LWIN = 0x5B;
        public const int VK_RWIN = 0x5C;
        public const int VK_TAB = 0x09;
        public const int VK_PRIOR = 0x21;
        public const int VK_NEXT = 0x22;
        public const int VK_END = 0x23;
        public const int VK_HOME = 0x24;
        public const int VK_LEFT = 0x25;
        public const int VK_UP = 0x26;
        public const int VK_RIGHT = 0x27;
        public const int VK_DOWN = 0x28;
        public const int VK_SPACE = 0x20;
        public const int VK_ESCAPE = 0x1B;
        public const int VK_F1 = 0x70;
        public const int VK_F12 = 0x7B;
        public const int VK_NUMPAD0 = 0x60;
        public const int VK_NUMPAD9 = 0x69;
        public const int WS_EX_TOOLWINDOW = 0x00000080;
        public const int WS_EX_TOPMOST = 0x00000008;

        public const uint EVENT_SYSTEM_FOREGROUND = 0x0003;
        public const uint WINEVENT_OUTOFCONTEXT = 0x0000;
        public const uint SWP_NOSIZE = 0x0001;
        public const uint SWP_NOMOVE = 0x0002;
        public const uint SWP_NOACTIVATE = 0x0010;
        public static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
        public static readonly IntPtr HWND_NOTOPMOST = new IntPtr(-2);

        public delegate void WinEventDelegate(IntPtr hWinEventHook, uint eventType, IntPtr hwnd, int idObject, int idChild, uint dwEventThread, uint dwmsEventTime);

        [DllImport("user32.dll")]
        public static extern IntPtr SetWinEventHook(uint eventMin, uint eventMax, IntPtr hmodWinEventProc, WinEventDelegate lpfnWinEventProc, uint idProcess, uint idThread, uint dwFlags);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool UnhookWinEvent(IntPtr hWinEventHook);

        public const int DWMWA_USE_IMMERSIVE_DARK_MODE_BEFORE_20H1 = 19;
        public const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;
        public const int DWMWA_BORDER_COLOR = 34;
        public const int DWMWA_CAPTION_COLOR = 35;
        public const int DWMWA_TEXT_COLOR = 36;

        [DllImport("dwmapi.dll")]
        public static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

        [DllImport("user32.dll", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool DestroyIcon(IntPtr hIcon);

        [DllImport("user32.dll", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

        [StructLayout(LayoutKind.Sequential)]
        public struct POINT
        {
            public int x;
            public int y;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct MSLLHOOKSTRUCT
        {
            public POINT pt;
            public uint mouseData;
            public uint flags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        public delegate IntPtr LowLevelKeyboardProc(int nCode, IntPtr wParam, IntPtr lParam);
        public delegate IntPtr LowLevelMouseProc(int nCode, IntPtr wParam, IntPtr lParam);

        [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        public static extern IntPtr SetWindowsHookEx(int idHook, LowLevelKeyboardProc lpfn, IntPtr hMod, uint dwThreadId);

        [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        public static extern IntPtr SetWindowsHookEx(int idHook, LowLevelMouseProc lpfn, IntPtr hMod, uint dwThreadId);

        [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool UnhookWindowsHookEx(IntPtr hhk);

        [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        public static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

        [DllImport("kernel32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        public static extern IntPtr GetModuleHandle(string lpModuleName);

        [DllImport("user32.dll")]
        public static extern short GetAsyncKeyState(int vKey);

        [DllImport("user32.dll")]
        public static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll", SetLastError = true)]
        public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool BringWindowToTop(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern IntPtr SetFocus(IntPtr hWnd);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, [MarshalAs(UnmanagedType.Bool)] bool fAttach);

        [DllImport("kernel32.dll")]
        public static extern uint GetCurrentThreadId();

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool AllowSetForegroundWindow(int dwProcessId);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool ReleaseCapture();

        [DllImport("user32.dll")]
        public static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);
    }

    internal static class WindowsPaths
    {
        // Barras misturadas ("/\\servidor") também viram caminho de rede: normaliza antes de comparar
        public static bool IsNetwork(string p)
        {
            return p != null && p.TrimStart().Replace('/', '\\').StartsWith("\\\\", StringComparison.Ordinal);
        }

        // Caminho completo: só pelo nome, um explorer.exe falso ao lado do overlay abriria no lugar
        public static string Explorer()
        {
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows), "explorer.exe");
        }
    }

    public class ManagerForm : Form
    {
        private readonly StartupConfig _config;
        private readonly CoreWebView2Environment _env;
        private readonly HttpClient _http;
        private readonly JavaScriptSerializer _json;
        private readonly WebView2 _webView;
        private readonly Action _showOverlayCallback;
        private readonly Action<bool> _setCaptureCallback;
        private bool _ready = false;
        private bool _isPrewarming = false;
        private bool _keepOnTop = true;
        private bool _hasUserPositioned = false;
        private bool _suppressPositionTrack = false;
        private string _pendingTab = "slots";
        private Icon _customIcon = null;

        public ManagerForm(StartupConfig config, CoreWebView2Environment env, HttpClient http, Action showOverlayCallback, Action<bool> setCaptureCallback)
        {
            _config = config;
            _env = env;
            _http = http;
            _showOverlayCallback = showOverlayCallback;
            _setCaptureCallback = setCaptureCallback;
            _keepOnTop = config.keepManagerOnTop;
            _json = new JavaScriptSerializer();
            _json.MaxJsonLength = 4 * 1024 * 1024;

            Text = "Augustinus — Totus Tuus Mariae";
            Size = new Size(560, 640);
            MinimumSize = new Size(420, 420);
            StartPosition = FormStartPosition.Manual;
            BackColor = Color.FromArgb(17, 18, 22);
            FormBorderStyle = FormBorderStyle.Sizable;
            ShowInTaskbar = true;

            _webView = new WebView2();
            _webView.Dock = DockStyle.Fill;
            _webView.DefaultBackgroundColor = Color.FromArgb(17, 18, 22);
            Controls.Add(_webView);

            Load += OnManagerLoad;
            Move += delegate (object s, EventArgs ev)
            {
                if (Visible && !_isPrewarming && !_suppressPositionTrack) _hasUserPositioned = true;
            };
            ResizeEnd += delegate (object s, EventArgs ev)
            {
                if (Visible && !_isPrewarming && !_suppressPositionTrack) _hasUserPositioned = true;
            };
        }

        private static bool IsOnAnyScreen(Rectangle bounds)
        {
            foreach (Screen sc in Screen.AllScreens)
            {
                Rectangle inter = Rectangle.Intersect(sc.WorkingArea, bounds);
                if (inter.Width >= 80 && inter.Height >= 80) return true;
            }
            return false;
        }

        public void SetFloatingAbovePremiere(bool floatOnTop)
        {
            if (IsDisposed) return;
            Action apply = delegate ()
            {
                if (IsDisposed || !Visible || _isPrewarming) return;
                IntPtr z = (_keepOnTop && floatOnTop) ? NativeWin32.HWND_TOPMOST : NativeWin32.HWND_NOTOPMOST;
                NativeWin32.SetWindowPos(Handle, z, 0, 0, 0, 0, NativeWin32.SWP_NOMOVE | NativeWin32.SWP_NOSIZE | NativeWin32.SWP_NOACTIVATE);
            };
            if (InvokeRequired) BeginInvoke(apply);
            else apply();
        }

        public void UpdateKeepOnTop(bool enabled)
        {
            _keepOnTop = enabled;
            SetFloatingAbovePremiere(enabled);
        }

        private static Color ParseHexColor(string hex, Color fallback)
        {
            if (string.IsNullOrWhiteSpace(hex)) return fallback;
            string s = hex.Trim();
            if (s.StartsWith("#")) s = s.Substring(1);
            if (s.Length == 3)
            {
                s = new string(new char[] { s[0], s[0], s[1], s[1], s[2], s[2] });
            }
            if (s.Length != 6) return fallback;
            int val;
            if (!int.TryParse(s, System.Globalization.NumberStyles.HexNumber, System.Globalization.CultureInfo.InvariantCulture, out val))
            {
                return fallback;
            }
            return Color.FromArgb(255, (val >> 16) & 255, (val >> 8) & 255, val & 255);
        }

        private static int ColorToColorRef(Color c)
        {
            return (c.B << 16) | (c.G << 8) | c.R;
        }

        private static Icon CreateAugustinusIcon(Color bg, Color accent, Color text)
        {
            using (Bitmap bmp = new Bitmap(32, 32))
            using (Graphics g = Graphics.FromImage(bmp))
            {
                g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
                g.Clear(Color.Transparent);

                // Rounded dark crest background + subtle accent gothic border
                using (System.Drawing.Drawing2D.GraphicsPath path = new System.Drawing.Drawing2D.GraphicsPath())
                {
                    int r = 6;
                    path.AddArc(1, 1, r, r, 180, 90);
                    path.AddArc(30 - r, 1, r, r, 270, 90);
                    path.AddArc(30 - r, 30 - r, r, r, 0, 90);
                    path.AddArc(1, 30 - r, r, r, 90, 90);
                    path.CloseFigure();

                    using (SolidBrush bgBrush = new SolidBrush(bg))
                    {
                        g.FillPath(bgBrush, path);
                    }
                    using (Pen borderPen = new Pen(accent, 1.8f))
                    {
                        g.DrawPath(borderPen, path);
                    }
                }

                // Subtle gothic corner ticks
                using (Pen cornerPen = new Pen(Color.FromArgb(140, text), 1.1f))
                {
                    g.DrawLine(cornerPen, 5, 9, 5, 5);
                    g.DrawLine(cornerPen, 5, 5, 9, 5);
                    g.DrawLine(cornerPen, 23, 5, 27, 5);
                    g.DrawLine(cornerPen, 27, 5, 27, 9);
                }

                // Stylized Catholic Gothic Cross (Augustinus emblem)
                using (Pen crossPen = new Pen(accent, 2.5f))
                {
                    crossPen.StartCap = System.Drawing.Drawing2D.LineCap.Round;
                    crossPen.EndCap = System.Drawing.Drawing2D.LineCap.Round;
                    g.DrawLine(crossPen, 16, 7, 16, 25);
                    g.DrawLine(crossPen, 9, 13, 23, 13);
                }
                using (SolidBrush centerDot = new SolidBrush(text))
                {
                    g.FillEllipse(centerDot, 13.7f, 10.7f, 4.6f, 4.6f);
                }

                IntPtr hIcon = bmp.GetHicon();
                try
                {
                    using (Icon temp = Icon.FromHandle(hIcon))
                    {
                        return (Icon)temp.Clone();
                    }
                }
                finally
                {
                    NativeWin32.DestroyIcon(hIcon);
                }
            }
        }

        public void ApplyWindowTheme(string bgHex, string textHex, string accentHex)
        {
            if (IsDisposed) return;
            Action apply = delegate ()
            {
                if (IsDisposed) return;
                Color bg = ParseHexColor(bgHex, Color.FromArgb(9, 10, 14));
                Color text = ParseHexColor(textHex, Color.FromArgb(242, 244, 248));
                Color accent = ParseHexColor(accentHex, Color.FromArgb(91, 154, 255));

                BackColor = bg;
                if (_webView != null && !_webView.IsDisposed)
                {
                    _webView.DefaultBackgroundColor = bg;
                }

                try
                {
                    double lum = (0.299 * bg.R + 0.587 * bg.G + 0.114 * bg.B) / 255.0;
                    int dark = lum < 0.55 ? 1 : 0;
                    NativeWin32.DwmSetWindowAttribute(Handle, NativeWin32.DWMWA_USE_IMMERSIVE_DARK_MODE, ref dark, sizeof(int));
                    NativeWin32.DwmSetWindowAttribute(Handle, NativeWin32.DWMWA_USE_IMMERSIVE_DARK_MODE_BEFORE_20H1, ref dark, sizeof(int));
                    int capCol = ColorToColorRef(bg);
                    int txtCol = ColorToColorRef(text);
                    int brdCol = ColorToColorRef(accent);
                    NativeWin32.DwmSetWindowAttribute(Handle, NativeWin32.DWMWA_CAPTION_COLOR, ref capCol, sizeof(int));
                    NativeWin32.DwmSetWindowAttribute(Handle, NativeWin32.DWMWA_TEXT_COLOR, ref txtCol, sizeof(int));
                    NativeWin32.DwmSetWindowAttribute(Handle, NativeWin32.DWMWA_BORDER_COLOR, ref brdCol, sizeof(int));
                }
                catch { }

                try
                {
                    Icon nextIcon = CreateAugustinusIcon(bg, accent, text);
                    Icon prevIcon = _customIcon;
                    _customIcon = nextIcon;
                    Icon = nextIcon;
                    if (prevIcon != null) prevIcon.Dispose();
                }
                catch { }
            };
            if (InvokeRequired) BeginInvoke(apply);
            else apply();
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            ApplyWindowTheme("#090a0e", "#f2f4f8", "#5b9aff");
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing && _customIcon != null)
            {
                _customIcon.Dispose();
                _customIcon = null;
            }
            base.Dispose(disposing);
        }

        private async void OnManagerLoad(object sender, EventArgs e)
        {
            try
            {
                await _webView.EnsureCoreWebView2Async(_env);
                CoreWebView2 core = _webView.CoreWebView2;
                core.Settings.AreDefaultContextMenusEnabled = false;
                core.Settings.AreDevToolsEnabled = false;
                core.Settings.IsStatusBarEnabled = false;
                core.Settings.AreHostObjectsAllowed = false;

                if (!string.IsNullOrEmpty(_config.uiDir) && Directory.Exists(_config.uiDir))
                {
                    core.SetVirtualHostNameToFolderMapping("augustinus.local", _config.uiDir, CoreWebView2HostResourceAccessKind.Allow);
                }
                if (!string.IsNullOrEmpty(_config.themesDir) && Directory.Exists(_config.themesDir))
                {
                    core.SetVirtualHostNameToFolderMapping("ttm-themes.local", _config.themesDir, CoreWebView2HostResourceAccessKind.Allow);
                }
                if (!string.IsNullOrEmpty(_config.userThemesDir))
                {
                    try { Directory.CreateDirectory(_config.userThemesDir); } catch { }
                    if (Directory.Exists(_config.userThemesDir))
                    {
                        core.SetVirtualHostNameToFolderMapping("ttm-user-themes.local", _config.userThemesDir, CoreWebView2HostResourceAccessKind.Allow);
                    }
                }

                core.WebMessageReceived += OnWebMessageReceived;
                core.NewWindowRequested += delegate (object s, CoreWebView2NewWindowRequestedEventArgs args) { args.Handled = true; };
                core.PermissionRequested += delegate (object s, CoreWebView2PermissionRequestedEventArgs args) { args.State = CoreWebView2PermissionState.Deny; };
                core.NavigationStarting += delegate (object s, CoreWebView2NavigationStartingEventArgs args)
                {
                    if (!args.Uri.StartsWith("https://augustinus.local/", StringComparison.OrdinalIgnoreCase))
                    {
                        args.Cancel = true;
                    }
                };
                core.NavigationCompleted += delegate (object s, CoreWebView2NavigationCompletedEventArgs args)
                {
                    if (_isPrewarming)
                    {
                        _isPrewarming = false;
                        Hide();
                        Opacity = 1;
                        ShowInTaskbar = true;
                    }
                };
                core.Navigate("https://augustinus.local/panel/index.html?tab=" + Uri.EscapeDataString(_pendingTab));
                _ready = true;
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine("Manager init error: " + ex.Message);
            }
        }

        public void Prewarm()
        {
            if (_ready || _isPrewarming || Visible) return;
            _isPrewarming = true;
            ShowInTaskbar = false;
            Opacity = 0;
            Location = new Point(-32000, -32000);
            Show();
        }

        public void NotifyReload()
        {
            if (IsDisposed || _webView == null || _webView.IsDisposed) return;
            Action post = delegate ()
            {
                if (_ready && _webView != null && !_webView.IsDisposed && _webView.CoreWebView2 != null)
                {
                    try { _webView.CoreWebView2.PostWebMessageAsJson("{\"event\":\"reload\"}"); } catch { }
                }
            };
            if (InvokeRequired) BeginInvoke(post);
            else post();
        }

        public void SendCapturedBinding(string binding, bool cancelled)
        {
            if (IsDisposed || _webView == null || _webView.IsDisposed) return;
            string payload;
            if (cancelled) payload = "{\"event\":\"capturedBinding\",\"cancelled\":true}";
            else payload = "{\"event\":\"capturedBinding\",\"cancelled\":false,\"binding\":" + _json.Serialize(binding ?? "") + "}";
            Action post = delegate ()
            {
                if (_ready && _webView != null && !_webView.IsDisposed && _webView.CoreWebView2 != null)
                {
                    try { _webView.CoreWebView2.PostWebMessageAsJson(payload); } catch { }
                }
            };
            if (InvokeRequired) BeginInvoke(post);
            else post();
        }

        public void ShowOnScreen(Screen targetScreen, string tab)
        {
            _isPrewarming = false;
            ShowInTaskbar = true;
            Opacity = 1;
            _pendingTab = string.IsNullOrEmpty(tab) ? "slots" : tab;

            _suppressPositionTrack = true;
            try
            {
                if (!_hasUserPositioned || !IsOnAnyScreen(Bounds))
                {
                    Rectangle wa = targetScreen.WorkingArea;
                    int w = Math.Min(Width, wa.Width - 40);
                    int h = Math.Min(Height, wa.Height - 40);
                    Size = new Size(Math.Max(MinimumSize.Width, w), Math.Max(MinimumSize.Height, h));
                    Location = new Point(wa.Left + (wa.Width - Width) / 2, wa.Top + (wa.Height - Height) / 2);
                }
            }
            finally
            {
                _suppressPositionTrack = false;
            }

            if (_ready && _webView.CoreWebView2 != null)
            {
                string safeTab = _json.Serialize(_pendingTab);
                _webView.CoreWebView2.PostWebMessageAsJson("{\"event\":\"switchTab\",\"tab\":" + safeTab + "}");
            }
            Show();
            WindowState = FormWindowState.Normal;
            SetFloatingAbovePremiere(true);
            NativeWin32.SetForegroundWindow(Handle);
            BringToFront();
            Activate();
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (e.CloseReason == CloseReason.UserClosing)
            {
                e.Cancel = true;
                if (_setCaptureCallback != null) _setCaptureCallback(false);
                Hide();
                return;
            }
            base.OnFormClosing(e);
        }

        private async void OnWebMessageReceived(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            string id = "";
            try
            {
                Dictionary<string, object> msg = _json.Deserialize<Dictionary<string, object>>(e.WebMessageAsJson);
                if (msg == null) return;

                id = msg.ContainsKey("id") ? Convert.ToString(msg["id"]) : "";

                if (msg.ContainsKey("action"))
                {
                    string action = Convert.ToString(msg["action"]);
                    if (action == "hide") { if (_setCaptureCallback != null) _setCaptureCallback(false); Hide(); return; }
                    if (action == "showOverlay") { if (_showOverlayCallback != null) _showOverlayCallback(); return; }
                    if (action == "setWindowTheme")
                    {
                        string bg = msg.ContainsKey("bg") ? Convert.ToString(msg["bg"]) : "#090a0e";
                        string text = msg.ContainsKey("text") ? Convert.ToString(msg["text"]) : "#f2f4f8";
                        string accent = msg.ContainsKey("accent") ? Convert.ToString(msg["accent"]) : "#5b9aff";
                        ApplyWindowTheme(bg, text, accent);
                        SendReply(id, 200, "{\"ok\":true}");
                        return;
                    }
                    if (action == "startKeybindCapture")
                    {
                        if (_setCaptureCallback != null) _setCaptureCallback(true);
                        SendReply(id, 200, "{\"ok\":true,\"capturing\":true}");
                        return;
                    }
                    if (action == "stopKeybindCapture")
                    {
                        if (_setCaptureCallback != null) _setCaptureCallback(false);
                        SendReply(id, 200, "{\"ok\":true,\"capturing\":false}");
                        return;
                    }
                    if (action == "browseFolder")
                    {
                        string desc = msg.ContainsKey("description") ? Convert.ToString(msg["description"]) : "Selecione a pasta para salvar os snapshots";
                        string initDir = msg.ContainsKey("initialDir") ? Convert.ToString(msg["initialDir"]) : "";
                        using (FolderBrowserDialog dlg = new FolderBrowserDialog())
                        {
                            dlg.Description = string.IsNullOrWhiteSpace(desc) ? "Selecione uma pasta" : desc;
                            if (!string.IsNullOrWhiteSpace(initDir)
                                && initDir.IndexOf('\0') == -1
                                && initDir.IndexOf("..", StringComparison.Ordinal) == -1
                                && initDir.IndexOf("://", StringComparison.Ordinal) == -1
                                && !WindowsPaths.IsNetwork(initDir)
                                && !initDir.StartsWith("-", StringComparison.Ordinal)
                                && Directory.Exists(initDir))
                            {
                                dlg.SelectedPath = initDir;
                            }
                            DialogResult r = dlg.ShowDialog(this);
                            string selected = r == DialogResult.OK ? dlg.SelectedPath : "";
                            SendReply(id, 200, _json.Serialize(new Dictionary<string, object> { { "ok", true }, { "path", selected } }));
                        }
                        return;
                    }
                    if (action == "browseFile")
                    {
                        string filter = msg.ContainsKey("filter") ? Convert.ToString(msg["filter"]) : "Premiere Preset (*.prfpset)|*.prfpset|Todos (*.*)|*.*";
                        string initDir = msg.ContainsKey("initialDir") ? Convert.ToString(msg["initialDir"]) : "";
                        using (OpenFileDialog dlg = new OpenFileDialog())
                        {
                            dlg.Filter = filter;
                            if (!string.IsNullOrWhiteSpace(initDir)
                                && initDir.IndexOf('\0') == -1
                                && initDir.IndexOf("..", StringComparison.Ordinal) == -1
                                && initDir.IndexOf("://", StringComparison.Ordinal) == -1
                                && !WindowsPaths.IsNetwork(initDir)
                                && !initDir.StartsWith("-", StringComparison.Ordinal)
                                && Directory.Exists(initDir))
                            {
                                dlg.InitialDirectory = initDir;
                            }
                            DialogResult r = dlg.ShowDialog(this);
                            string selected = r == DialogResult.OK ? dlg.FileName : "";
                            SendReply(id, 200, _json.Serialize(new Dictionary<string, object> { { "ok", true }, { "path", selected } }));
                        }
                        return;
                    }
                    if (action == "openFolder")
                    {
                        string target = msg.ContainsKey("path") ? Convert.ToString(msg["path"]) : "";
                        bool opened = false;
                        string errText = "";
                        if (!string.IsNullOrWhiteSpace(target)
                            && target.IndexOf('\0') == -1
                            && target.IndexOf("..", StringComparison.Ordinal) == -1
                            && target.IndexOf("://", StringComparison.Ordinal) == -1
                            && !WindowsPaths.IsNetwork(target)
                            && !target.StartsWith("-", StringComparison.Ordinal))
                        {
                            try
                            {
                                string full = Path.GetFullPath(target);
                                if (File.Exists(full))
                                {
                                    ProcessStartInfo psi = new ProcessStartInfo(WindowsPaths.Explorer(), "/select,\"" + full + "\"");
                                    psi.UseShellExecute = false;
                                    Process.Start(psi);
                                    opened = true;
                                }
                                else if (Directory.Exists(full))
                                {
                                    ProcessStartInfo psi = new ProcessStartInfo(WindowsPaths.Explorer(), "\"" + full + "\"");
                                    psi.UseShellExecute = false;
                                    Process.Start(psi);
                                    opened = true;
                                }
                                else
                                {
                                    errText = "Pasta ou arquivo ainda nao existe.";
                                }
                            }
                            catch (Exception fex)
                            {
                                errText = fex.Message;
                            }
                        }
                        else
                        {
                            errText = "Caminho invalido.";
                        }
                        SendReply(id, opened ? 200 : 400, _json.Serialize(new Dictionary<string, object> { { "ok", opened }, { "error", errText } }));
                        return;
                    }
                    return;
                }

                string method = msg.ContainsKey("method") ? Convert.ToString(msg["method"]).ToUpperInvariant() : "GET";
                string apiPath = msg.ContainsKey("path") ? Convert.ToString(msg["path"]) : "";
                if (!apiPath.StartsWith("/api/", StringComparison.Ordinal))
                {
                    SendReply(id, 400, "{\"ok\":false,\"error\":\"Invalid API path\"}");
                    return;
                }

                HttpRequestMessage req = new HttpRequestMessage(new HttpMethod(method), "http://127.0.0.1:" + _config.port + apiPath);
                req.Headers.Add("X-TTM-Token", _config.token);
                if (method == "POST")
                {
                    string bodyJson = (msg.ContainsKey("body") && msg["body"] != null) ? _json.Serialize(msg["body"]) : "{}";
                    req.Content = new StringContent(bodyJson, Encoding.UTF8, "application/json");
                }
                HttpResponseMessage resp = await _http.SendAsync(req);
                string respText = await resp.Content.ReadAsStringAsync();
                SendReply(id, (int)resp.StatusCode, respText);
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine("Manager bridge error: " + ex.Message);
                string errJson = _json.Serialize(new Dictionary<string, object> { { "ok", false }, { "error", ex.Message } });
                SendReply(id, 500, errJson);
            }
        }

        private void SendReply(string id, int status, string jsonBody)
        {
            if (_webView == null || _webView.IsDisposed) return;
            string safeBody = string.IsNullOrWhiteSpace(jsonBody) ? "{}" : jsonBody.Trim();
            if (!safeBody.StartsWith("{", StringComparison.Ordinal) && !safeBody.StartsWith("[", StringComparison.Ordinal))
            {
                safeBody = _json.Serialize(new Dictionary<string, object> { { "ok", false }, { "error", safeBody } });
            }
            string safeId = _json.Serialize(id ?? "");
            string payload = "{\"id\":" + safeId + ",\"status\":" + status + ",\"body\":" + safeBody + "}";
            Action post = delegate ()
            {
                if (_webView != null && !_webView.IsDisposed && _webView.CoreWebView2 != null)
                {
                    try { _webView.CoreWebView2.PostWebMessageAsJson(payload); } catch { }
                }
            };
            if (InvokeRequired) BeginInvoke(post);
            else post();
        }
    }

    // Aviso curto perto do cursor. Atalho de teclado/mouse não abre a barra, então sem isto o erro ficava invisível.
    public class HotkeyNotice : Form
    {
        private static HotkeyNotice _current;

        protected override bool ShowWithoutActivation { get { return true; } }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                // TOOLWINDOW | TOPMOST | NOACTIVATE | TRANSPARENT: não rouba foco nem cliques do Premiere
                cp.ExStyle |= NativeWin32.WS_EX_TOOLWINDOW | NativeWin32.WS_EX_TOPMOST | 0x08000000 | 0x00000020;
                return cp;
            }
        }

        private HotkeyNotice(string text)
        {
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            StartPosition = FormStartPosition.Manual;
            BackColor = Color.FromArgb(201, 162, 75);
            Padding = new Padding(1);
            AutoSize = true;
            AutoSizeMode = AutoSizeMode.GrowAndShrink;
            Label label = new Label();
            label.Text = text;
            label.AutoSize = true;
            label.MaximumSize = new Size(420, 0);
            label.Padding = new Padding(12, 9, 12, 9);
            label.Font = new Font("Segoe UI", 9f);
            label.BackColor = Color.FromArgb(24, 21, 18);
            label.ForeColor = Color.FromArgb(240, 230, 208);
            label.Location = new Point(1, 1);
            Controls.Add(label);
        }

        public static void ShowNear(Point cursor, string text)
        {
            if (_current != null && !_current.IsDisposed) _current.Close();
            HotkeyNotice n = new HotkeyNotice(text.Length > 320 ? text.Substring(0, 320) + "…" : text);
            _current = n;
            Rectangle area = Screen.FromPoint(cursor).WorkingArea;
            Size size = n.GetPreferredSize(Size.Empty);
            n.Location = new Point(
                Math.Max(area.Left, Math.Min(cursor.X + 14, area.Right - size.Width - 8)),
                Math.Max(area.Top, Math.Min(cursor.Y + 18, area.Bottom - size.Height - 8)));
            System.Windows.Forms.Timer t = new System.Windows.Forms.Timer();
            t.Interval = 5000;
            t.Tick += delegate { t.Stop(); t.Dispose(); if (!n.IsDisposed) n.Close(); };
            n.FormClosed += delegate { n.Dispose(); };
            n.Show();
            t.Start();
        }
    }

    public class OverlayForm : Form
    {
        private readonly StartupConfig _config;
        private readonly WebView2 _webView;
        private readonly HttpClient _http;
        private readonly JavaScriptSerializer _json;
        private readonly NativeWin32.LowLevelKeyboardProc _hookProc;
        private readonly NativeWin32.LowLevelMouseProc _mouseHookProc;
        private readonly NativeWin32.WinEventDelegate _winEventProc;
        private readonly System.Windows.Forms.Timer _parentWatchTimer;
        private CoreWebView2Environment _wvEnv;
        private ManagerForm _managerForm;
        private IntPtr _hookHandle = IntPtr.Zero;
        private IntPtr _mouseHookHandle = IntPtr.Zero;
        private IntPtr _winEventHook = IntPtr.Zero;
        private readonly object _keybindLock = new object();
        private List<KeybindEntry> _keybinds = new List<KeybindEntry>();
        private readonly Dictionary<string, DateTime> _lastKeybindFire = new Dictionary<string, DateTime>(StringComparer.OrdinalIgnoreCase);
        private volatile bool _keybindsEnabled = true;
        private volatile bool _capturingBinding = false;
        // Gravação pedida pelo painel encaixado no Premiere: termina sozinha se ninguém apertar nada
        private const int PanelCaptureSeconds = 20;
        private volatile bool _panelCapturing = false;
        private DateTime _panelCaptureUntilUtc = DateTime.MinValue;
        // Botões cujo "apertar" foi engolido: o "soltar" também precisa ser, senão o Premiere recebe metade do clique
        private readonly HashSet<string> _swallowUp = new HashSet<string>();
        private volatile bool _undoArmed = false;
        private volatile bool _smartPremiereUndo = true;
        private DateTime _lastUndoFireUtc = DateTime.MinValue;
        // Letras seguidas depois do último clique: sinal de texto sendo digitado no Premiere
        private int _typedRun = 0;
        private DateTime _lastLetterUtc = DateTime.MinValue;
        private bool _isReady = false;
        private bool _isDraggingOrResizing = false;
        private DateTime _lastShownAtUtc = DateTime.MinValue;
        private Point _lastPosition = Point.Empty;
        private int _currentWidth = 612; // ~10% slimmer than 680px
        private int _currentHeight = 132;
        private bool _requireCtrl = true;
        private bool _requireShift = false;
        private bool _requireAlt = false;
        private int _triggerVk = NativeWin32.VK_SPACE;

        public OverlayForm(StartupConfig config)
        {
            _config = config;
            _json = new JavaScriptSerializer();
            _json.MaxJsonLength = 4 * 1024 * 1024;
            _http = new HttpClient();
            _http.Timeout = TimeSpan.FromSeconds(20);

            if (_config.overlayWidth >= 460 && _config.overlayWidth <= 960)
            {
                _currentWidth = _config.overlayWidth;
            }

            ParseHotkey(_config.hotkey);

            FormBorderStyle = FormBorderStyle.None;
            TopMost = true;
            ShowInTaskbar = false;
            StartPosition = FormStartPosition.Manual;
            MinimumSize = new Size(460, 108);
            MaximumSize = new Size(960, 520);
            Size = new Size(_currentWidth, _currentHeight);
            BackColor = Color.FromArgb(18, 19, 24);
            Opacity = 0;

            _webView = new WebView2();
            _webView.Dock = DockStyle.Fill;
            _webView.DefaultBackgroundColor = Color.FromArgb(18, 19, 24);
            Controls.Add(_webView);

            _hookProc = HookCallback;
            _mouseHookProc = MouseHookCallback;
            _winEventProc = OnForegroundChanged;
            _smartPremiereUndo = _config.smartPremiereUndo;
            LoadKeybindsFromObject(_config.keybinds);

            _parentWatchTimer = new System.Windows.Forms.Timer();
            _parentWatchTimer.Interval = 2000;
            _parentWatchTimer.Tick += CheckParentAlive;

            Deactivate += OnOverlayDeactivate;
            Load += OnOverlayLoad;
            ResizeEnd += OnOverlayResizeEnd;
            FormClosing += OnOverlayClosing;
        }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= NativeWin32.WS_EX_TOOLWINDOW | NativeWin32.WS_EX_TOPMOST;
                return cp;
            }
        }

        private void ParseHotkey(string hotkey)
        {
            _requireCtrl = true;
            _requireShift = false;
            _requireAlt = false;
            _triggerVk = NativeWin32.VK_SPACE;

            if (string.IsNullOrWhiteSpace(hotkey) || hotkey.Length > 32) return;
            string[] parts = hotkey.ToLowerInvariant().Split('+');
            bool hasCtrl = false;
            bool hasShift = false;
            bool hasAlt = false;
            int vk = 0;

            foreach (string raw in parts)
            {
                string p = raw.Trim();
                if (p == "ctrl" || p == "control") hasCtrl = true;
                else if (p == "shift") hasShift = true;
                else if (p == "alt") hasAlt = true;
                else if (vk != 0) { return; } // invalid: multiple trigger keys -> fallback Ctrl+Space
                else if (p == "space" || p == "espaco" || p == "espaço") vk = NativeWin32.VK_SPACE;
                else if (p.Length == 1 && ((p[0] >= 'a' && p[0] <= 'z') || (p[0] >= '0' && p[0] <= '9'))) vk = (int)char.ToUpperInvariant(p[0]);
                else if (p.Length >= 2 && p[0] == 'f')
                {
                    int fNum;
                    if (int.TryParse(p.Substring(1), out fNum) && fNum >= 1 && fNum <= 12) vk = 0x70 + (fNum - 1);
                    else return;
                }
                else return;
            }

            // Defense-in-depth: refuse bare keys or Shift-only hotkeys so typing never breaks globally
            if (vk == 0 || (!hasCtrl && !hasAlt)) return;

            _requireCtrl = hasCtrl;
            _requireShift = hasShift;
            _requireAlt = hasAlt;
            _triggerVk = vk;
        }

        private async void OnOverlayLoad(object sender, EventArgs e)
        {
            try
            {
                string userDataDir = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "TotusTuusMariaeHub",
                    "webview2-overlay"
                );
                Directory.CreateDirectory(userDataDir);

                _wvEnv = await CoreWebView2Environment.CreateAsync(null, userDataDir);
                await _webView.EnsureCoreWebView2Async(_wvEnv);

                CoreWebView2 core = _webView.CoreWebView2;
                core.Settings.AreDefaultContextMenusEnabled = false;
                core.Settings.AreDevToolsEnabled = false;
                core.Settings.IsStatusBarEnabled = false;
                core.Settings.AreHostObjectsAllowed = false;

                if (!string.IsNullOrEmpty(_config.uiDir) && Directory.Exists(_config.uiDir))
                {
                    core.SetVirtualHostNameToFolderMapping("augustinus.local", _config.uiDir, CoreWebView2HostResourceAccessKind.Allow);
                }
                if (!string.IsNullOrEmpty(_config.themesDir) && Directory.Exists(_config.themesDir))
                {
                    core.SetVirtualHostNameToFolderMapping("ttm-themes.local", _config.themesDir, CoreWebView2HostResourceAccessKind.Allow);
                }
                if (!string.IsNullOrEmpty(_config.userThemesDir))
                {
                    try { Directory.CreateDirectory(_config.userThemesDir); } catch { }
                    if (Directory.Exists(_config.userThemesDir))
                    {
                        core.SetVirtualHostNameToFolderMapping("ttm-user-themes.local", _config.userThemesDir, CoreWebView2HostResourceAccessKind.Allow);
                    }
                }

                core.WebMessageReceived += OnWebMessageReceived;
                core.NewWindowRequested += delegate (object s, CoreWebView2NewWindowRequestedEventArgs args) { args.Handled = true; };
                core.PermissionRequested += delegate (object s, CoreWebView2PermissionRequestedEventArgs args) { args.State = CoreWebView2PermissionState.Deny; };
                core.NavigationStarting += delegate (object s, CoreWebView2NavigationStartingEventArgs args)
                {
                    if (!args.Uri.StartsWith("https://augustinus.local/", StringComparison.OrdinalIgnoreCase))
                    {
                        args.Cancel = true;
                    }
                };
                core.Navigate("https://augustinus.local/overlay/index.html");

                InstallHook();
                StartCommandLoop();
                if (_config.parentPid > 0)
                {
                    _parentWatchTimer.Start();
                }

                _isReady = true;
                Console.Out.WriteLine("{\"event\":\"ready\"}");
                Console.Out.Flush();

                if (_config.startVisible) ShowOverlay();
                else Hide();

                // Silently pre-warm manager WebView2 shortly after overlay boots so gear icon opens instantaneously
                System.Windows.Forms.Timer prewarmTimer = new System.Windows.Forms.Timer();
                prewarmTimer.Interval = 350;
                prewarmTimer.Tick += delegate (object s, EventArgs ev)
                {
                    prewarmTimer.Stop();
                    prewarmTimer.Dispose();
                    if (IsDisposed || _wvEnv == null) return;
                    if (_managerForm == null || _managerForm.IsDisposed)
                    {
                        _managerForm = CreateManagerForm();
                    }
                    _managerForm.Prewarm();
                };
                prewarmTimer.Start();
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine("Overlay init error: " + ex.Message);
                Console.Error.Flush();
                Application.Exit();
            }
        }

        private ManagerForm CreateManagerForm()
        {
            return new ManagerForm(
                _config,
                _wvEnv,
                _http,
                delegate () { BeginInvoke(new Action(ShowOverlay)); },
                delegate (bool active) { _capturingBinding = active; }
            );
        }

        private static void EmitEvent(string json)
        {
            try
            {
                Console.Out.WriteLine(json);
                Console.Out.Flush();
            }
            catch { }
        }

        private bool IsManagerCapturing()
        {
            return _capturingBinding && _managerForm != null && !_managerForm.IsDisposed && _managerForm.Visible;
        }

        // Só vale com o Premiere na frente: nunca grava o que é apertado em outro programa
        private bool IsPanelCapturing()
        {
            if (!_panelCapturing) return false;
            if (DateTime.UtcNow > _panelCaptureUntilUtc)
            {
                _panelCapturing = false;
                return false;
            }
            return IsPremiereStrictlyForeground();
        }

        private void FinishCapture(string binding, bool cancelled)
        {
            if (IsManagerCapturing())
            {
                _capturingBinding = false;
                _managerForm.SendCapturedBinding(binding, cancelled);
                return;
            }
            _panelCapturing = false;
            EmitEvent("{\"event\":\"capturedBinding\",\"cancelled\":" + (cancelled ? "true" : "false") + ",\"binding\":\"" + (binding ?? "") + "\"}");
        }

        private void InstallHook()
        {
            using (Process curProcess = Process.GetCurrentProcess())
            using (ProcessModule curModule = curProcess.MainModule)
            {
                IntPtr hMod = NativeWin32.GetModuleHandle(curModule.ModuleName);
                int hookError = 0;
                _hookHandle = NativeWin32.SetWindowsHookEx(NativeWin32.WH_KEYBOARD_LL, _hookProc, hMod, 0);
                if (_hookHandle == IntPtr.Zero) hookError = Marshal.GetLastWin32Error();
                _mouseHookHandle = NativeWin32.SetWindowsHookEx(NativeWin32.WH_MOUSE_LL, _mouseHookProc, hMod, 0);
                if (_mouseHookHandle == IntPtr.Zero) hookError = Marshal.GetLastWin32Error();
                EmitEvent("{\"event\":\"hookStatus\",\"keyboard\":" + (_hookHandle != IntPtr.Zero ? "true" : "false") +
                    ",\"mouse\":" + (_mouseHookHandle != IntPtr.Zero ? "true" : "false") + ",\"error\":" + hookError + "}");
            }
            _winEventHook = NativeWin32.SetWinEventHook(
                NativeWin32.EVENT_SYSTEM_FOREGROUND,
                NativeWin32.EVENT_SYSTEM_FOREGROUND,
                IntPtr.Zero,
                _winEventProc,
                0,
                0,
                NativeWin32.WINEVENT_OUTOFCONTEXT
            );
        }

        private void OnForegroundChanged(IntPtr hWinEventHook, uint eventType, IntPtr hwnd, int idObject, int idChild, uint dwEventThread, uint dwmsEventTime)
        {
            if (_managerForm == null || _managerForm.IsDisposed || !_managerForm.Visible) return;
            bool isPremiereOrSelf = false;
            if (hwnd != IntPtr.Zero)
            {
                if (hwnd == Handle || hwnd == _managerForm.Handle)
                {
                    isPremiereOrSelf = true;
                }
                else
                {
                    uint pid;
                    NativeWin32.GetWindowThreadProcessId(hwnd, out pid);
                    if (pid != 0)
                    {
                        try
                        {
                            using (Process p = Process.GetProcessById((int)pid))
                            {
                                string name = p.ProcessName ?? "";
                                isPremiereOrSelf = name.IndexOf("Premiere", StringComparison.OrdinalIgnoreCase) >= 0;
                            }
                        }
                        catch { }
                    }
                }
            }
            _managerForm.SetFloatingAbovePremiere(isPremiereOrSelf);
        }

        private void SetUndoArmed(bool armed)
        {
            _undoArmed = armed;
            if (IsDisposed || _webView == null || _webView.IsDisposed) return;
            string payload = "{\"event\":\"undoState\",\"armed\":" + (armed ? "true" : "false") + "}";
            Action post = delegate ()
            {
                if (_webView != null && !_webView.IsDisposed && _webView.CoreWebView2 != null)
                {
                    try { _webView.CoreWebView2.PostWebMessageAsJson(payload); } catch { }
                }
            };
            if (InvokeRequired) BeginInvoke(post);
            else post();
        }

        private void DispatchPremiereUndoAsync()
        {
            Task.Run(async delegate ()
            {
                try
                {
                    HttpRequestMessage req = new HttpRequestMessage(HttpMethod.Post, "http://127.0.0.1:" + _config.port + "/api/undo");
                    req.Headers.Add("X-TTM-Token", _config.token);
                    req.Content = new StringContent("{}", Encoding.UTF8, "application/json");
                    await _http.SendAsync(req);
                }
                catch { SetUndoArmed(false); } // sem o plugin, o Ctrl+Z volta a ser só do Premiere
            });
        }

        private void NoteTyping(int vk, bool ctrlDown, bool altDown)
        {
            if (vk == NativeWin32.VK_ESCAPE || vk == 0x0D) { _typedRun = 0; return; }
            if (ctrlDown || altDown) return;
            bool letter = (vk >= 'A' && vk <= 'Z') || (vk >= '0' && vk <= '9') || (vk >= 0xBA && vk <= 0xC0) || (vk >= 0xDB && vk <= 0xDF);
            if (!letter) return;
            DateTime now = DateTime.UtcNow;
            // Atalho solto (C, V, M...) não é texto; quem decide aí é o histórico do Premiere
            _typedRun = _typedRun >= 3 || (now - _lastLetterUtc).TotalMilliseconds < 1000 ? _typedRun + 1 : 1;
            _lastLetterUtc = now;
        }

        private void RefreshConfigAsync()
        {
            Task.Run(async delegate ()
            {
                try
                {
                    HttpRequestMessage req = new HttpRequestMessage(HttpMethod.Get, "http://127.0.0.1:" + _config.port + "/api/config");
                    req.Headers.Add("X-TTM-Token", _config.token);
                    HttpResponseMessage resp = await _http.SendAsync(req);
                    if (!resp.IsSuccessStatusCode) return;
                    string txt = await resp.Content.ReadAsStringAsync();
                    Dictionary<string, object> root = _json.Deserialize<Dictionary<string, object>>(txt);
                    if (root != null && root.ContainsKey("config"))
                    {
                        Dictionary<string, object> cfg = root["config"] as Dictionary<string, object>;
                        if (cfg != null)
                        {
                            if (cfg.ContainsKey("smartPremiereUndo") && cfg["smartPremiereUndo"] is bool)
                            {
                                _smartPremiereUndo = (bool)cfg["smartPremiereUndo"];
                                if (!_smartPremiereUndo) SetUndoArmed(false);
                            }
                            if (cfg.ContainsKey("keepManagerOnTop") && cfg["keepManagerOnTop"] is bool)
                            {
                                bool kot = (bool)cfg["keepManagerOnTop"];
                                _config.keepManagerOnTop = kot;
                                if (_managerForm != null && !_managerForm.IsDisposed)
                                {
                                    _managerForm.UpdateKeepOnTop(kot);
                                }
                            }
                        }
                    }
                }
                catch { }
            });
        }

        private bool IsPremiereStrictlyForeground()
        {
            IntPtr hwnd = NativeWin32.GetForegroundWindow();
            if (hwnd == IntPtr.Zero) return false;
            if (hwnd == Handle) return false;
            if (_managerForm != null && !_managerForm.IsDisposed && hwnd == _managerForm.Handle) return false;
            uint pid;
            NativeWin32.GetWindowThreadProcessId(hwnd, out pid);
            if (pid == 0) return false;
            try
            {
                using (Process p = Process.GetProcessById((int)pid))
                {
                    string name = p.ProcessName ?? "";
                    return name.IndexOf("Premiere", StringComparison.OrdinalIgnoreCase) >= 0;
                }
            }
            catch
            {
                return false;
            }
        }

        private void LoadKeybindsFromObject(Dictionary<string, object> kbObj)
        {
            bool enabled = true;
            List<KeybindEntry> parsed = new List<KeybindEntry>();
            if (kbObj != null)
            {
                if (kbObj.ContainsKey("enabled") && kbObj["enabled"] is bool)
                {
                    enabled = (bool)kbObj["enabled"];
                }
                if (kbObj.ContainsKey("items") && kbObj["items"] != null)
                {
                    System.Collections.IEnumerable seq = kbObj["items"] as System.Collections.IEnumerable;
                    if (seq != null)
                    {
                        foreach (object rawItem in seq)
                        {
                            Dictionary<string, object> item = rawItem as Dictionary<string, object>;
                            if (item == null) continue;
                            KeybindEntry entry = TryParseKeybindEntry(item);
                            if (entry != null) parsed.Add(entry);
                        }
                    }
                }
            }
            lock (_keybindLock)
            {
                _keybindsEnabled = enabled;
                _keybinds = parsed;
            }
        }

        private static KeybindEntry TryParseKeybindEntry(Dictionary<string, object> item)
        {
            string binding = item.ContainsKey("binding") ? Convert.ToString(item["binding"]) : "";
            string type = item.ContainsKey("type") ? Convert.ToString(item["type"]) : "";
            string targetId = item.ContainsKey("targetId") ? Convert.ToString(item["targetId"]) : "";
            if (string.IsNullOrWhiteSpace(binding) || string.IsNullOrWhiteSpace(type) || string.IsNullOrWhiteSpace(targetId)) return null;

            bool hasCtrl = false, hasAlt = false, hasShift = false;
            bool isMouse = false;
            string mouseKind = "";
            int vk = 0;
            bool needsMod = false;
            bool isWheel = false;

            string[] parts = binding.Split('+');
            foreach (string rawPart in parts)
            {
                string p = (rawPart ?? "").Trim().ToLowerInvariant();
                if (p == "ctrl" || p == "control") hasCtrl = true;
                else if (p == "alt") hasAlt = true;
                else if (p == "shift") hasShift = true;
                else if (p == "mouse4" || p == "xbutton1") { isMouse = true; mouseKind = "Mouse4"; }
                else if (p == "mouse5" || p == "xbutton2") { isMouse = true; mouseKind = "Mouse5"; }
                else if (p == "mousemiddle" || p == "mbutton") { isMouse = true; mouseKind = "MouseMiddle"; }
                else if (p == "wheelup") { isMouse = true; isWheel = true; mouseKind = "WheelUp"; }
                else if (p == "wheeldown") { isMouse = true; isWheel = true; mouseKind = "WheelDown"; }
                else if (p == "space") { vk = NativeWin32.VK_SPACE; needsMod = true; }
                else if (p.Length == 1 && ((p[0] >= 'a' && p[0] <= 'z') || (p[0] >= '0' && p[0] <= '9')))
                {
                    vk = (int)char.ToUpperInvariant(p[0]);
                    needsMod = true;
                }
                else if (p.StartsWith("f"))
                {
                    int fn;
                    if (int.TryParse(p.Substring(1), out fn) && fn >= 1 && fn <= 12) vk = 0x70 + (fn - 1);
                }
                else if (p.StartsWith("numpad") && p.Length == 7 && p[6] >= '0' && p[6] <= '9')
                {
                    vk = 0x60 + (p[6] - '0');
                }
            }

            // Defense-in-depth: never allow bare letters, bare Space, or bare wheel
            if (isWheel && !hasCtrl && !hasAlt && !hasShift) return null;
            if (needsMod && !hasCtrl && !hasAlt) return null;
            if (!isMouse && vk == 0) return null;

            return new KeybindEntry
            {
                id = item.ContainsKey("id") ? Convert.ToString(item["id"]) : "",
                binding = binding,
                enabled = !item.ContainsKey("enabled") || !(item["enabled"] is bool) || (bool)item["enabled"],
                isMouse = isMouse,
                mouseKind = mouseKind,
                vk = vk,
                requireCtrl = hasCtrl,
                requireAlt = hasAlt,
                requireShift = hasShift,
                type = type,
                mediaType = (item.ContainsKey("mediaType") && Convert.ToString(item["mediaType"]) == "audio") ? "audio" : "video",
                targetId = targetId,
                label = item.ContainsKey("label") ? Convert.ToString(item["label"]) : targetId,
                name = item.ContainsKey("name") ? Convert.ToString(item["name"]) : targetId
            };
        }

        private void RefreshKeybindsAsync()
        {
            Task.Run(async delegate ()
            {
                try
                {
                    HttpRequestMessage req = new HttpRequestMessage(HttpMethod.Get, "http://127.0.0.1:" + _config.port + "/api/keybinds");
                    req.Headers.Add("X-TTM-Token", _config.token);
                    HttpResponseMessage resp = await _http.SendAsync(req);
                    if (!resp.IsSuccessStatusCode) return;
                    string txt = await resp.Content.ReadAsStringAsync();
                    Dictionary<string, object> root = _json.Deserialize<Dictionary<string, object>>(txt);
                    if (root != null && root.ContainsKey("keybinds"))
                    {
                        Dictionary<string, object> kbObj = root["keybinds"] as Dictionary<string, object>;
                        LoadKeybindsFromObject(kbObj);
                    }
                }
                catch { }
            });
        }

        private void DispatchKeybindAsync(KeybindEntry entry)
        {
            if (entry == null) return;
            lock (_keybindLock)
            {
                DateTime last;
                if (_lastKeybindFire.TryGetValue(entry.binding, out last) && (DateTime.UtcNow - last).TotalMilliseconds < 180)
                {
                    return;
                }
                _lastKeybindFire[entry.binding] = DateTime.UtcNow;
            }
            string bodyJson = _json.Serialize(new Dictionary<string, object>
            {
                { "type", entry.type },
                { "mediaType", entry.mediaType },
                { "targetId", entry.targetId },
                { "label", entry.label },
                { "name", entry.name }
            });
            Task.Run(async delegate ()
            {
                try
                {
                    HttpRequestMessage req = new HttpRequestMessage(HttpMethod.Post, "http://127.0.0.1:" + _config.port + "/api/apply");
                    req.Headers.Add("X-TTM-Token", _config.token);
                    req.Content = new StringContent(bodyJson, Encoding.UTF8, "application/json");
                    HttpResponseMessage resp = await _http.SendAsync(req);
                    string notice = BuildKeybindNotice(entry, await resp.Content.ReadAsStringAsync());
                    if (notice != null && IsHandleCreated)
                    {
                        BeginInvoke(new Action(delegate () { HotkeyNotice.ShowNear(Cursor.Position, notice); }));
                    }
                }
                catch { }
            });
        }

        private string BuildKeybindNotice(KeybindEntry entry, string responseJson)
        {
            Dictionary<string, object> root = _json.Deserialize<Dictionary<string, object>>(responseJson);
            if (root == null) return null;
            string title = string.IsNullOrEmpty(entry.label) ? entry.binding : entry.label;
            object okVal;
            if (!root.TryGetValue("ok", out okVal) || !(okVal is bool) || !(bool)okVal)
            {
                object err;
                root.TryGetValue("error", out err);
                return title + ": " + (err != null ? err.ToString() : "não foi possível aplicar.");
            }
            object dataVal;
            Dictionary<string, object> data = root.TryGetValue("data", out dataVal) ? dataVal as Dictionary<string, object> : null;
            object warnVal;
            System.Collections.IList warns = data != null && data.TryGetValue("warnings", out warnVal) ? warnVal as System.Collections.IList : null;
            return warns != null && warns.Count > 0 ? title + ": " + warns[0] : null;
        }

        private static string FormatModifiers(bool ctrlDown, bool altDown, bool shiftDown)
        {
            List<string> mods = new List<string>();
            if (ctrlDown) mods.Add("Ctrl");
            if (altDown) mods.Add("Alt");
            if (shiftDown) mods.Add("Shift");
            return mods.Count > 0 ? (string.Join("+", mods.ToArray()) + "+") : "";
        }

        private static string TryFormatKeyboardCapture(int vkCode, bool ctrlDown, bool altDown, bool shiftDown)
        {
            if (vkCode >= NativeWin32.VK_F1 && vkCode <= NativeWin32.VK_F12)
            {
                return FormatModifiers(ctrlDown, altDown, shiftDown) + "F" + (vkCode - NativeWin32.VK_F1 + 1);
            }
            if (vkCode >= NativeWin32.VK_NUMPAD0 && vkCode <= NativeWin32.VK_NUMPAD9)
            {
                return FormatModifiers(ctrlDown, altDown, shiftDown) + "Numpad" + (vkCode - NativeWin32.VK_NUMPAD0);
            }
            if (ctrlDown || altDown)
            {
                if (vkCode == NativeWin32.VK_SPACE) return FormatModifiers(ctrlDown, altDown, shiftDown) + "Space";
                if ((vkCode >= 'A' && vkCode <= 'Z') || (vkCode >= '0' && vkCode <= '9'))
                {
                    return FormatModifiers(ctrlDown, altDown, shiftDown) + ((char)vkCode).ToString();
                }
            }
            return null;
        }

        private static string ReadXButton(IntPtr lParam)
        {
            NativeWin32.MSLLHOOKSTRUCT hs = (NativeWin32.MSLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(NativeWin32.MSLLHOOKSTRUCT));
            int xBtn = (int)((hs.mouseData >> 16) & 0xFFFF);
            if (xBtn == NativeWin32.XBUTTON1) return "Mouse4";
            if (xBtn == NativeWin32.XBUTTON2) return "Mouse5";
            return null;
        }

        private IntPtr MouseHookCallback(int nCode, IntPtr wParam, IntPtr lParam)
        {
            if (nCode >= 0)
            {
                int msg = wParam.ToInt32();
                if (msg == NativeWin32.WM_LBUTTONDOWN || msg == NativeWin32.WM_RBUTTONDOWN) _typedRun = 0;

                if (msg == NativeWin32.WM_MBUTTONUP || msg == NativeWin32.WM_XBUTTONUP)
                {
                    string released = msg == NativeWin32.WM_MBUTTONUP ? "MouseMiddle" : ReadXButton(lParam);
                    if (released != null && _swallowUp.Remove(released)) return (IntPtr)1;
                }

                string mouseKind = null;
                bool isWheel = false;

                if (msg == NativeWin32.WM_MBUTTONDOWN)
                {
                    mouseKind = "MouseMiddle";
                }
                else if (msg == NativeWin32.WM_XBUTTONDOWN)
                {
                    mouseKind = ReadXButton(lParam);
                }
                else if (msg == NativeWin32.WM_MOUSEWHEEL)
                {
                    NativeWin32.MSLLHOOKSTRUCT hs = (NativeWin32.MSLLHOOKSTRUCT)Marshal.PtrToStructure(lParam, typeof(NativeWin32.MSLLHOOKSTRUCT));
                    short delta = (short)((hs.mouseData >> 16) & 0xFFFF);
                    if (delta > 0) { mouseKind = "WheelUp"; isWheel = true; }
                    else if (delta < 0) { mouseKind = "WheelDown"; isWheel = true; }
                }

                if (mouseKind != null)
                {
                    // Se o "soltar" anterior se perdeu, um clique novo e normal não pode ficar sem o dele
                    _swallowUp.Remove(mouseKind);
                    bool ctrlDown = (NativeWin32.GetAsyncKeyState(NativeWin32.VK_CONTROL) & 0x8000) != 0 ||
                                    (NativeWin32.GetAsyncKeyState(NativeWin32.VK_LCONTROL) & 0x8000) != 0 ||
                                    (NativeWin32.GetAsyncKeyState(NativeWin32.VK_RCONTROL) & 0x8000) != 0;
                    bool shiftDown = (NativeWin32.GetAsyncKeyState(NativeWin32.VK_SHIFT) & 0x8000) != 0;
                    bool altDown = (NativeWin32.GetAsyncKeyState(NativeWin32.VK_MENU) & 0x8000) != 0;

                    if (IsManagerCapturing() || IsPanelCapturing())
                    {
                        if (isWheel && !ctrlDown && !altDown && !shiftDown)
                        {
                            return NativeWin32.CallNextHookEx(_mouseHookHandle, nCode, wParam, lParam);
                        }
                        if (!isWheel) _swallowUp.Add(mouseKind);
                        FinishCapture(FormatModifiers(ctrlDown, altDown, shiftDown) + mouseKind, false);
                        return (IntPtr)1;
                    }

                    // Janela fechada no meio da gravação não pode deixar os atalhos do mouse mudos
                    if (_keybindsEnabled && IsPremiereStrictlyForeground())
                    {
                        KeybindEntry matched = null;
                        lock (_keybindLock)
                        {
                            for (int i = 0; i < _keybinds.Count; i++)
                            {
                                KeybindEntry k = _keybinds[i];
                                if (!k.enabled || !k.isMouse) continue;
                                if (k.mouseKind == mouseKind && k.requireCtrl == ctrlDown && k.requireAlt == altDown && k.requireShift == shiftDown)
                                {
                                    matched = k;
                                    break;
                                }
                            }
                        }
                        if (matched != null)
                        {
                            if (!isWheel) _swallowUp.Add(mouseKind);
                            DispatchKeybindAsync(matched);
                            return (IntPtr)1;
                        }
                    }
                }
            }
            return NativeWin32.CallNextHookEx(_mouseHookHandle, nCode, wParam, lParam);
        }

        private bool IsPremiereForeground()
        {
            if (!_config.onlyWhenPremiereFocused) return true;
            IntPtr hwnd = NativeWin32.GetForegroundWindow();
            if (hwnd == IntPtr.Zero) return false;
            if (hwnd == Handle) return true;
            if (_managerForm != null && hwnd == _managerForm.Handle) return true;
            uint pid;
            NativeWin32.GetWindowThreadProcessId(hwnd, out pid);
            if (pid == 0) return false;
            try
            {
                using (Process p = Process.GetProcessById((int)pid))
                {
                    string name = p.ProcessName ?? "";
                    return name.IndexOf("Premiere", StringComparison.OrdinalIgnoreCase) >= 0;
                }
            }
            catch
            {
                return false;
            }
        }

        private IntPtr HookCallback(int nCode, IntPtr wParam, IntPtr lParam)
        {
            if (nCode >= 0 && (wParam == (IntPtr)NativeWin32.WM_KEYDOWN || wParam == (IntPtr)NativeWin32.WM_SYSKEYDOWN))
            {
                int vkCode = Marshal.ReadInt32(lParam);
                bool ctrlDown = (NativeWin32.GetAsyncKeyState(NativeWin32.VK_CONTROL) & 0x8000) != 0 ||
                                (NativeWin32.GetAsyncKeyState(NativeWin32.VK_LCONTROL) & 0x8000) != 0 ||
                                (NativeWin32.GetAsyncKeyState(NativeWin32.VK_RCONTROL) & 0x8000) != 0;
                bool shiftDown = (NativeWin32.GetAsyncKeyState(NativeWin32.VK_SHIFT) & 0x8000) != 0;
                bool altDown = (NativeWin32.GetAsyncKeyState(NativeWin32.VK_MENU) & 0x8000) != 0;

                if (IsManagerCapturing() || IsPanelCapturing())
                {
                    if (vkCode == NativeWin32.VK_ESCAPE)
                    {
                        FinishCapture("", true);
                        return (IntPtr)1;
                    }
                    string cap = TryFormatKeyboardCapture(vkCode, ctrlDown, altDown, shiftDown);
                    if (cap != null)
                    {
                        FinishCapture(cap, false);
                        return (IntPtr)1;
                    }
                    return NativeWin32.CallNextHookEx(_hookHandle, nCode, wParam, lParam);
                }

                if (vkCode == _triggerVk && ctrlDown == _requireCtrl && shiftDown == _requireShift && altDown == _requireAlt)
                {
                    if (IsPremiereForeground())
                    {
                        BeginInvoke(new Action(ToggleOverlay));
                        return (IntPtr)1;
                    }
                }

                if (_undoArmed && _smartPremiereUndo && IsPremiereStrictlyForeground())
                {
                    if (vkCode == 'Z' && ctrlDown && !altDown && !shiftDown)
                    {
                        if (_typedRun >= 3)
                        {
                            // Digitando um texto: o Ctrl+Z é do texto
                            _typedRun--;
                            return NativeWin32.CallNextHookEx(_hookHandle, nCode, wParam, lParam);
                        }
                        // Clique e atalho não desligam a captura: o plugin confere no histórico do Premiere o que veio por último
                        if ((DateTime.UtcNow - _lastUndoFireUtc).TotalMilliseconds >= 200)
                        {
                            _lastUndoFireUtc = DateTime.UtcNow;
                            DispatchPremiereUndoAsync();
                        }
                        return (IntPtr)1;
                    }
                    NoteTyping(vkCode, ctrlDown, altDown);
                }

                if (_keybindsEnabled && IsPremiereStrictlyForeground())
                {
                    KeybindEntry matched = null;
                    lock (_keybindLock)
                    {
                        for (int i = 0; i < _keybinds.Count; i++)
                        {
                            KeybindEntry k = _keybinds[i];
                            if (!k.enabled || k.isMouse) continue;
                            if (k.vk == vkCode && k.requireCtrl == ctrlDown && k.requireAlt == altDown && k.requireShift == shiftDown)
                            {
                                matched = k;
                                break;
                            }
                        }
                    }
                    if (matched != null)
                    {
                        DispatchKeybindAsync(matched);
                        return (IntPtr)1;
                    }
                }
            }
            return NativeWin32.CallNextHookEx(_hookHandle, nCode, wParam, lParam);
        }

        private void ToggleOverlay()
        {
            if (Visible) HideOverlay();
            else ShowOverlay();
        }

        public void ShowOverlay()
        {
            if (!_isReady) return;
            _lastShownAtUtc = DateTime.UtcNow;
            Point target = ComputeOverlayPosition();
            Location = target;
            Opacity = 0.99;

            // Attach input queue to current foreground thread so Windows grants true keyboard focus immediately
            uint fgThread = 0;
            uint curThread = NativeWin32.GetCurrentThreadId();
            bool attached = false;
            try
            {
                IntPtr fgHwnd = NativeWin32.GetForegroundWindow();
                uint unusedPid;
                if (fgHwnd != IntPtr.Zero) fgThread = NativeWin32.GetWindowThreadProcessId(fgHwnd, out unusedPid);
                NativeWin32.AllowSetForegroundWindow(-1);
                if (fgThread != 0 && fgThread != curThread)
                {
                    attached = NativeWin32.AttachThreadInput(fgThread, curThread, true);
                }
                Show();
                NativeWin32.BringWindowToTop(Handle);
                NativeWin32.SetForegroundWindow(Handle);
                Activate();
                _webView.Focus();
                NativeWin32.SetFocus(_webView.Handle);
            }
            catch { }
            finally
            {
                if (attached) NativeWin32.AttachThreadInput(fgThread, curThread, false);
            }

            try
            {
                _webView.CoreWebView2.PostWebMessageAsJson("{\"event\":\"shown\"}");
            }
            catch { }

            // Secondary focus nudge after WebView2 finishes painting/activating
            System.Windows.Forms.Timer nudge = new System.Windows.Forms.Timer();
            nudge.Interval = 55;
            nudge.Tick += delegate (object s, EventArgs ev)
            {
                nudge.Stop();
                nudge.Dispose();
                if (!Visible) return;
                try
                {
                    NativeWin32.SetForegroundWindow(Handle);
                    _webView.Focus();
                    NativeWin32.SetFocus(_webView.Handle);
                    _webView.CoreWebView2.PostWebMessageAsJson("{\"event\":\"focusInput\"}");
                }
                catch { }
            };
            nudge.Start();
        }

        public void HideOverlay()
        {
            if (_isDraggingOrResizing) return;
            _lastPosition = Location;
            Opacity = 0;
            Hide();
        }

        private Point ComputeOverlayPosition()
        {
            string mode = (_config.positionMode ?? "cursor").ToLowerInvariant();
            Point cursor = Cursor.Position;
            Screen screen = Screen.FromPoint(cursor);
            Rectangle wa = screen.WorkingArea;

            int x;
            int y;
            if (mode == "center")
            {
                x = wa.Left + (wa.Width - Width) / 2;
                y = wa.Top + (wa.Height - Height) / 3;
            }
            else if (mode == "last" && _lastPosition != Point.Empty)
            {
                x = _lastPosition.X;
                y = _lastPosition.Y;
            }
            else
            {
                x = cursor.X - Width / 2;
                y = cursor.Y - 24;
            }

            if (x < wa.Left + 8) x = wa.Left + 8;
            if (y < wa.Top + 8) y = wa.Top + 8;
            if (x + Width > wa.Right - 8) x = wa.Right - Width - 8;
            if (y + Height > wa.Bottom - 8) y = wa.Bottom - Height - 8;
            return new Point(x, y);
        }

        private void OpenManagerOnCurrentScreen(string tab)
        {
            Screen screen = Screen.FromPoint(Visible ? Location : Cursor.Position);
            if (_managerForm == null || _managerForm.IsDisposed)
            {
                _managerForm = CreateManagerForm();
            }
            HideOverlay();
            _managerForm.ShowOnScreen(screen, tab);
        }

        private void OnOverlayDeactivate(object sender, EventArgs e)
        {
            if ((DateTime.UtcNow - _lastShownAtUtc).TotalMilliseconds < 280) return;
            if (Visible && !_isDraggingOrResizing)
            {
                HideOverlay();
            }
        }

        private void OnOverlayResizeEnd(object sender, EventArgs e)
        {
            _currentWidth = Width;
            _currentHeight = Height;
            _lastPosition = Location;
            _isDraggingOrResizing = false;
            try
            {
                _webView.CoreWebView2.PostWebMessageAsJson("{\"event\":\"resized\",\"width\":" + Width + ",\"height\":" + Height + ",\"manual\":true}");
            }
            catch { }
        }

        private void CheckParentAlive(object sender, EventArgs e)
        {
            if (_config.parentPid <= 0) return;
            try
            {
                using (Process p = Process.GetProcessById(_config.parentPid))
                {
                    if (p.HasExited) Application.Exit();
                }
            }
            catch
            {
                Application.Exit();
            }
        }

        private void StartCommandLoop()
        {
            Thread t = new Thread(delegate ()
            {
                try
                {
                    string line;
                    while ((line = Console.In.ReadLine()) != null)
                    {
                        string cmd = line.Trim().ToUpperInvariant();
                        if (cmd == "SHOW") BeginInvoke(new Action(ShowOverlay));
                        else if (cmd == "HIDE") BeginInvoke(new Action(HideOverlay));
                        else if (cmd == "QUIT") BeginInvoke(new Action(Application.Exit));
                        else if (cmd == "RESTART")
                        {
                            // Só trocando de instância com o Premiere aberto: a fila fica para a próxima
                            Program.SkipPresetFlush = true;
                            BeginInvoke(new Action(Application.Exit));
                        }
                        else if (cmd == "RELOAD_KEYBINDS")
                        {
                            RefreshKeybindsAsync();
                        }
                        else if (cmd == "CAPTURE_START")
                        {
                            _panelCaptureUntilUtc = DateTime.UtcNow.AddSeconds(PanelCaptureSeconds);
                            _panelCapturing = true;
                        }
                        else if (cmd == "CAPTURE_STOP")
                        {
                            _panelCapturing = false;
                        }
                        else if (cmd == "ARM_UNDO")
                        {
                            SetUndoArmed(true);
                        }
                        else if (cmd == "DISARM_UNDO")
                        {
                            SetUndoArmed(false);
                        }
                        else if (cmd == "RELOAD_CONFIG")
                        {
                            RefreshConfigAsync();
                        }
                        else if (cmd == "RELOAD")
                        {
                            BeginInvoke(new Action(delegate ()
                            {
                                try { _webView.CoreWebView2.PostWebMessageAsJson("{\"event\":\"reload\"}"); } catch { }
                                if (_managerForm != null && !_managerForm.IsDisposed)
                                {
                                    _managerForm.NotifyReload();
                                }
                            }));
                        }
                    }
                }
                catch { }
                // stdin fechado = o serviço do Augustinus foi embora: não ficar órfão
                try { BeginInvoke(new Action(Application.Exit)); }
                catch { }
            });
            t.IsBackground = true;
            t.Start();
        }

        private async void OnWebMessageReceived(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            string id = "";
            try
            {
                Dictionary<string, object> msg = _json.Deserialize<Dictionary<string, object>>(e.WebMessageAsJson);
                if (msg == null) return;

                id = msg.ContainsKey("id") ? Convert.ToString(msg["id"]) : "";

                if (msg.ContainsKey("action"))
                {
                    string action = Convert.ToString(msg["action"]);
                    HandleNativeAction(action, msg);
                    return;
                }

                string method = msg.ContainsKey("method") ? Convert.ToString(msg["method"]).ToUpperInvariant() : "GET";
                string apiPath = msg.ContainsKey("path") ? Convert.ToString(msg["path"]) : "";

                if (!apiPath.StartsWith("/api/", StringComparison.Ordinal))
                {
                    SendReply(id, 400, "{\"ok\":false,\"error\":\"Invalid API path\"}");
                    return;
                }

                HttpRequestMessage req = new HttpRequestMessage(new HttpMethod(method), "http://127.0.0.1:" + _config.port + apiPath);
                req.Headers.Add("X-TTM-Token", _config.token);

                if (method == "POST")
                {
                    string bodyJson = (msg.ContainsKey("body") && msg["body"] != null) ? _json.Serialize(msg["body"]) : "{}";
                    req.Content = new StringContent(bodyJson, Encoding.UTF8, "application/json");
                }

                HttpResponseMessage resp = await _http.SendAsync(req);
                string respText = await resp.Content.ReadAsStringAsync();
                SendReply(id, (int)resp.StatusCode, respText);
            }
            catch (Exception ex)
            {
                string err = _json.Serialize(new Dictionary<string, object> { { "ok", false }, { "error", ex.Message } });
                SendReply(id, 500, err);
            }
        }

        private void HandleNativeAction(string action, Dictionary<string, object> msg)
        {
            if (action == "hide")
            {
                HideOverlay();
            }
            else if (action == "startDrag")
            {
                _isDraggingOrResizing = true;
                try
                {
                    NativeWin32.ReleaseCapture();
                    NativeWin32.SendMessage(Handle, NativeWin32.WM_NCLBUTTONDOWN, (IntPtr)NativeWin32.HTCAPTION, IntPtr.Zero);
                }
                finally
                {
                    _isDraggingOrResizing = false;
                    _lastPosition = Location;
                }
            }
            else if (action == "startResize")
            {
                string edge = msg.ContainsKey("edge") ? Convert.ToString(msg["edge"]).ToLowerInvariant() : "se";
                int ht = NativeWin32.HTBOTTOMRIGHT;
                if (edge == "nw") ht = NativeWin32.HTTOPLEFT;
                else if (edge == "ne") ht = NativeWin32.HTTOPRIGHT;
                else if (edge == "sw") ht = NativeWin32.HTBOTTOMLEFT;
                else if (edge == "se") ht = NativeWin32.HTBOTTOMRIGHT;
                else if (edge == "w") ht = NativeWin32.HTLEFT;
                else if (edge == "e") ht = NativeWin32.HTRIGHT;
                else if (edge == "s") ht = NativeWin32.HTBOTTOM;

                _isDraggingOrResizing = true;
                try
                {
                    NativeWin32.ReleaseCapture();
                    NativeWin32.SendMessage(Handle, NativeWin32.WM_NCLBUTTONDOWN, (IntPtr)ht, IntPtr.Zero);
                }
                finally
                {
                    _isDraggingOrResizing = false;
                    _currentWidth = Width;
                    _currentHeight = Height;
                    try
                    {
                        _webView.CoreWebView2.PostWebMessageAsJson("{\"event\":\"resized\",\"width\":" + Width + ",\"height\":" + Height + ",\"manual\":true}");
                    }
                    catch { }
                }
            }
            else if (action == "resize" && msg.ContainsKey("height"))
            {
                int h = Convert.ToInt32(msg["height"]);
                if (h < MinimumSize.Height) h = MinimumSize.Height;
                if (h > MaximumSize.Height) h = MaximumSize.Height;
                _currentHeight = h;
                Size = new Size(Width, _currentHeight);
            }
            else if (action == "openManager" || action == "openPanel")
            {
                string tab = msg.ContainsKey("tab") ? Convert.ToString(msg["tab"]) : "slots";
                OpenManagerOnCurrentScreen(tab);
            }
        }

        private void SendReply(string id, int status, string jsonBody)
        {
            if (_webView == null || _webView.IsDisposed) return;
            string safeBody = string.IsNullOrWhiteSpace(jsonBody) ? "{}" : jsonBody.Trim();
            if (!safeBody.StartsWith("{", StringComparison.Ordinal) && !safeBody.StartsWith("[", StringComparison.Ordinal))
            {
                safeBody = _json.Serialize(new Dictionary<string, object> { { "ok", false }, { "error", safeBody } });
            }
            string safeId = _json.Serialize(id ?? "");
            string payload = "{\"id\":" + safeId + ",\"status\":" + status + ",\"body\":" + safeBody + "}";
            Action post = delegate ()
            {
                if (_webView != null && !_webView.IsDisposed && _webView.CoreWebView2 != null)
                {
                    try { _webView.CoreWebView2.PostWebMessageAsJson(payload); } catch { }
                }
            };
            if (InvokeRequired) BeginInvoke(post);
            else post();
        }

        private void OnOverlayClosing(object sender, FormClosingEventArgs e)
        {
            _parentWatchTimer.Stop();
            if (_hookHandle != IntPtr.Zero)
            {
                NativeWin32.UnhookWindowsHookEx(_hookHandle);
                _hookHandle = IntPtr.Zero;
            }
            if (_mouseHookHandle != IntPtr.Zero)
            {
                NativeWin32.UnhookWindowsHookEx(_mouseHookHandle);
                _mouseHookHandle = IntPtr.Zero;
            }
            if (_winEventHook != IntPtr.Zero)
            {
                NativeWin32.UnhookWinEvent(_winEventHook);
                _winEventHook = IntPtr.Zero;
            }
            if (_managerForm != null && !_managerForm.IsDisposed)
            {
                _managerForm.Dispose();
            }
            _http.Dispose();
        }
    }

    internal static class PremierePresetFlusher
    {
        private static bool IsSafeLocalPath(string p)
        {
            if (string.IsNullOrWhiteSpace(p)) return false;
            if (p.IndexOf('\0') != -1) return false;
            if (p.IndexOf("..", StringComparison.Ordinal) != -1) return false;
            if (p.IndexOf("://", StringComparison.Ordinal) != -1) return false;
            if (WindowsPaths.IsNetwork(p)) return false;
            if (p.StartsWith("-", StringComparison.Ordinal)) return false;
            return true;
        }

        private static XmlDocument LoadSafeXml(string xml)
        {
            XmlReaderSettings settings = new XmlReaderSettings();
            settings.DtdProcessing = DtdProcessing.Prohibit;
            settings.XmlResolver = null;
            using (StringReader sr = new StringReader(xml))
            using (XmlReader xr = XmlReader.Create(sr, settings))
            {
                XmlDocument doc = new XmlDocument();
                doc.XmlResolver = null;
                doc.Load(xr);
                return doc;
            }
        }

        private const int MaxWaitForPremiereMs = 5 * 60 * 1000;
        private const string FlushMutexName = "Local\\TotusTuusMariae.Augustinus.PresetFlush";

        private static bool IsPremiereRunning(string processName)
        {
            try
            {
                Process[] found = Process.GetProcessesByName(string.IsNullOrWhiteSpace(processName) ? "Adobe Premiere Pro" : processName);
                foreach (Process p in found) p.Dispose();
                return found.Length > 0;
            }
            catch
            {
                // Na dúvida, considera aberto: gravar com o Premiere aberto faria ele sobrescrever o arquivo
                return true;
            }
        }

        private static System.Collections.ArrayList ReadQueue(string queuePath)
        {
            if (!IsSafeLocalPath(queuePath) || !File.Exists(queuePath)) return null;
            string rawQueue = File.ReadAllText(queuePath, Encoding.UTF8);
            if (string.IsNullOrWhiteSpace(rawQueue)) return null;
            Dictionary<string, object> qObj = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(rawQueue);
            if (qObj == null || !qObj.ContainsKey("items")) return null;
            System.Collections.ArrayList items = qObj["items"] as System.Collections.ArrayList;
            return (items == null || items.Count == 0) ? null : items;
        }

        private static string EntryText(Dictionary<string, object> entry, string key)
        {
            return entry.ContainsKey(key) ? Convert.ToString(entry[key]) : "";
        }

        private static int FindMaxObjectId(string xml)
        {
            int maxId = 4;
            MatchCollection ms = Regex.Matches(xml, "ObjectID=\"(\\d+)\"");
            foreach (Match m in ms)
            {
                int val;
                if (int.TryParse(m.Groups[1].Value, out val) && val > maxId)
                {
                    maxId = val;
                }
            }
            return maxId;
        }

        private static int FindNextItemIndex(string binXml)
        {
            int maxIdx = -1;
            MatchCollection ms = Regex.Matches(binXml, "<Item\\s+Index=\"(\\d+)\"");
            foreach (Match m in ms)
            {
                int val;
                if (int.TryParse(m.Groups[1].Value, out val) && val > maxIdx)
                {
                    maxIdx = val;
                }
            }
            return maxIdx + 1;
        }

        public static void FlushIfPending(string queuePath, string defaultPremierePath, string processName)
        {
            try
            {
                if (ReadQueue(queuePath) == null) return;

                // Recarregar o painel pode deixar duas instâncias esperando: só uma grava por vez
                using (Mutex flushLock = new Mutex(false, FlushMutexName))
                {
                    bool owned = false;
                    try
                    {
                        try { owned = flushLock.WaitOne(MaxWaitForPremiereMs); }
                        catch (AbandonedMutexException) { owned = true; }
                        if (owned) FlushAfterPremiereCloses(queuePath, defaultPremierePath, processName);
                    }
                    finally
                    {
                        if (owned) flushLock.ReleaseMutex();
                    }
                }
            }
            catch
            {
                // Never crash on exit flush
            }
        }

        private static void FlushAfterPremiereCloses(string queuePath, string defaultPremierePath, string processName)
        {
            try
            {
                // Projetos grandes demoram para fechar; o Premiere regrava o arquivo de presets no final
                Stopwatch waited = Stopwatch.StartNew();
                while (IsPremiereRunning(processName))
                {
                    if (waited.ElapsedMilliseconds >= MaxWaitForPremiereMs) return; // A fila continua intacta
                    Thread.Sleep(400);
                }
                Thread.Sleep(1200);

                // Relê: a fila pode ter mudado durante a espera
                System.Collections.ArrayList items = ReadQueue(queuePath);
                if (items == null) return;
                List<object> remaining = new List<object>();

                Dictionary<string, List<Dictionary<string, object>>> byTarget = new Dictionary<string, List<Dictionary<string, object>>>(StringComparer.OrdinalIgnoreCase);
                foreach (object rawItem in items)
                {
                    Dictionary<string, object> entry = rawItem as Dictionary<string, object>;
                    if (entry == null) continue;
                    string sPath = EntryText(entry, "standalonePath");
                    string tPath = EntryText(entry, "targetPrfpsetPath");
                    // Sem o .prfpset exportado não há o que gravar: sai da fila
                    if (!IsSafeLocalPath(sPath) || !File.Exists(sPath)) continue;
                    // Perfil/versão antiga do Premiere: usa o arquivo de presets atual
                    if (!IsSafeLocalPath(tPath) || !File.Exists(tPath)) tPath = defaultPremierePath;
                    if (!IsSafeLocalPath(tPath) || !File.Exists(tPath)) { remaining.Add(entry); continue; }
                    if (!byTarget.ContainsKey(tPath)) byTarget[tPath] = new List<Dictionary<string, object>>();
                    byTarget[tPath].Add(entry);
                }

                foreach (KeyValuePair<string, List<Dictionary<string, object>>> kv in byTarget)
                {
                    try
                    {
                        string targetPath = kv.Key;
                        string destXml = File.ReadAllText(targetPath, Encoding.UTF8);
                        LoadSafeXml(destXml);

                        string marker = "<HandlerEffects.EffectItemTree.PresetsBin>1</HandlerEffects.EffectItemTree.PresetsBin>";
                        int mIdx = destXml.IndexOf(marker, StringComparison.Ordinal);
                        if (mIdx == -1) { remaining.AddRange(kv.Value.ToArray()); continue; }
                        int binStart = destXml.LastIndexOf("<BinTreeItem ", mIdx, StringComparison.Ordinal);
                        int binEndTag = destXml.IndexOf("</BinTreeItem>", mIdx, StringComparison.Ordinal);
                        int rootClose = destXml.LastIndexOf("</PremiereData>", StringComparison.Ordinal);
                        if (binStart == -1 || binEndTag == -1 || rootClose == -1) { remaining.AddRange(kv.Value.ToArray()); continue; }
                        int binEnd = binEndTag + "</BinTreeItem>".Length;

                        string binXml = destXml.Substring(binStart, binEnd - binStart);
                        int nextItemIdx = FindNextItemIndex(binXml);
                        int maxObjId = FindMaxObjectId(destXml);

                        StringBuilder newItems = new StringBuilder();
                        StringBuilder newBlocks = new StringBuilder();
                        int injected = 0;
                        HashSet<string> seenKeys = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

                        foreach (Dictionary<string, object> entry in kv.Value)
                        {
                            string sPath = EntryText(entry, "standalonePath");
                            string uid = EntryText(entry, "uid");
                            string pName = EntryText(entry, "name");
                            if (!string.IsNullOrEmpty(uid) && !seenKeys.Add("uid:" + uid)) continue;
                            if (!string.IsNullOrEmpty(pName) && !seenKeys.Add("name:" + pName)) continue;
                            if (!string.IsNullOrEmpty(uid) && destXml.IndexOf("<MZ.EffectPresets.PresetUID>" + uid + "</MZ.EffectPresets.PresetUID>", StringComparison.Ordinal) != -1)
                            {
                                continue;
                            }
                            string sXml = File.ReadAllText(sPath, Encoding.UTF8);
                            // Um preset ilegível não pode impedir os outros de entrar
                            try { LoadSafeXml(sXml); }
                            catch (XmlException) { continue; }

                            int treeStart = sXml.IndexOf("<TreeItem ", StringComparison.Ordinal);
                            int sRootClose = sXml.LastIndexOf("</PremiereData>", StringComparison.Ordinal);
                            if (treeStart == -1 || sRootClose == -1 || sRootClose <= treeStart) continue;

                            if (!string.IsNullOrEmpty(pName))
                            {
                                string escapedName = System.Security.SecurityElement.Escape(pName);
                                if (destXml.IndexOf("<Name>" + escapedName + "</Name>", StringComparison.OrdinalIgnoreCase) != -1)
                                {
                                    continue;
                                }
                            }

                            string fragment = sXml.Substring(treeStart, sRootClose - treeStart);
                            int offset = maxObjId - 4;
                            string remapped = Regex.Replace(fragment, "(ObjectID|ObjectRef)=\"(\\d+)\"", delegate (Match m)
                            {
                                int oldId;
                                if (!int.TryParse(m.Groups[2].Value, out oldId) || oldId < 5) return m.Value;
                                return m.Groups[1].Value + "=\"" + (oldId + offset) + "\"";
                            });

                            int fragMax = FindMaxObjectId(remapped);
                            if (fragMax > maxObjId) maxObjId = fragMax;
                            int newTreeId = 5 + offset;
                            newItems.Append("\t\t\t<Item Index=\"" + nextItemIdx + "\" ObjectRef=\"" + newTreeId + "\"/>\n");
                            nextItemIdx++;
                            newBlocks.Append(remapped);
                            injected++;
                        }

                        if (injected > 0)
                        {
                            string updatedBin = binXml;
                            int itemsClose = binXml.LastIndexOf("</Items>", StringComparison.Ordinal);
                            if (itemsClose != -1)
                            {
                                updatedBin = binXml.Substring(0, itemsClose) + newItems.ToString() + binXml.Substring(itemsClose);
                            }
                            else
                            {
                                int selfClose = binXml.IndexOf("<Items Version=\"1\"/>", StringComparison.Ordinal);
                                if (selfClose != -1)
                                {
                                    updatedBin = binXml.Substring(0, selfClose) + "<Items Version=\"1\">\n" + newItems.ToString() + "\t\t</Items>" + binXml.Substring(selfClose + "<Items Version=\"1\"/>".Length);
                                }
                                else
                                {
                                    throw new InvalidDataException("Lista de presets do Premiere sem <Items>.");
                                }
                            }

                            string finalXml =
                                destXml.Substring(0, binStart) +
                                updatedBin +
                                destXml.Substring(binEnd, rootClose - binEnd) +
                                newBlocks.ToString() +
                                destXml.Substring(rootClose);

                            LoadSafeXml(finalXml);

                            string bakPath = targetPath + ".augustinus.bak";
                            string tmpPath = targetPath + ".augustinus.tmp";
                            File.Copy(targetPath, bakPath, true);
                            File.WriteAllText(tmpPath, finalXml, new UTF8Encoding(false));
                            File.Replace(tmpPath, targetPath, null, true);
                        }
                    }
                    catch
                    {
                        // Nada foi gravado neste arquivo: tudo volta para a fila
                        remaining.AddRange(kv.Value.ToArray());
                    }
                }

                Dictionary<string, object> nextQueue = new Dictionary<string, object>();
                nextQueue["items"] = remaining;
                File.WriteAllText(queuePath, new JavaScriptSerializer().Serialize(nextQueue), new UTF8Encoding(false));
            }
            catch
            {
                // Never crash on exit flush
            }
        }
    }

    internal static class Program
    {
        internal static volatile bool SkipPresetFlush = false;

        [STAThread]
        private static void Main()
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            string configLine = Console.In.ReadLine();
            if (string.IsNullOrWhiteSpace(configLine))
            {
                Console.Error.WriteLine("Missing startup JSON config on stdin.");
                return;
            }

            StartupConfig cfg;
            try
            {
                JavaScriptSerializer serializer = new JavaScriptSerializer();
                cfg = serializer.Deserialize<StartupConfig>(configLine);
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine("Invalid startup JSON config: " + ex.Message);
                return;
            }

            if (cfg == null || cfg.port <= 0 || cfg.port > 65535 || string.IsNullOrEmpty(cfg.token))
            {
                Console.Error.WriteLine("Startup config requires valid port and token.");
                return;
            }

            Application.Run(new OverlayForm(cfg));
            if (!SkipPresetFlush)
            {
                PremierePresetFlusher.FlushIfPending(cfg.pendingPremiereQueuePath, cfg.premierePresetsPath, cfg.premiereProcessName);
            }
        }
    }
}
