using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net.Http;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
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
    }

    internal static class NativeWin32
    {
        public const int WH_KEYBOARD_LL = 13;
        public const int WM_KEYDOWN = 0x0100;
        public const int WM_SYSKEYDOWN = 0x0104;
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
        public const int VK_MENU = 0x12;
        public const int VK_SPACE = 0x20;
        public const int WS_EX_TOOLWINDOW = 0x00000080;
        public const int WS_EX_TOPMOST = 0x00000008;

        public delegate IntPtr LowLevelKeyboardProc(int nCode, IntPtr wParam, IntPtr lParam);

        [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        public static extern IntPtr SetWindowsHookEx(int idHook, LowLevelKeyboardProc lpfn, IntPtr hMod, uint dwThreadId);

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

    public class ManagerForm : Form
    {
        private readonly StartupConfig _config;
        private readonly CoreWebView2Environment _env;
        private readonly HttpClient _http;
        private readonly JavaScriptSerializer _json;
        private readonly WebView2 _webView;
        private readonly Action _showOverlayCallback;
        private bool _ready = false;
        private string _pendingTab = "settings";

        public ManagerForm(StartupConfig config, CoreWebView2Environment env, HttpClient http, Action showOverlayCallback)
        {
            _config = config;
            _env = env;
            _http = http;
            _showOverlayCallback = showOverlayCallback;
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
                core.NavigationStarting += delegate (object s, CoreWebView2NavigationStartingEventArgs args)
                {
                    if (!args.Uri.StartsWith("https://augustinus.local/", StringComparison.OrdinalIgnoreCase))
                    {
                        args.Cancel = true;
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

        public void ShowOnScreen(Screen targetScreen, string tab)
        {
            _pendingTab = string.IsNullOrEmpty(tab) ? "settings" : tab;
            Rectangle wa = targetScreen.WorkingArea;
            int w = Math.Min(Width, wa.Width - 40);
            int h = Math.Min(Height, wa.Height - 40);
            Size = new Size(Math.Max(MinimumSize.Width, w), Math.Max(MinimumSize.Height, h));
            Location = new Point(wa.Left + (wa.Width - Width) / 2, wa.Top + (wa.Height - Height) / 2);

            if (_ready && _webView.CoreWebView2 != null)
            {
                string safeTab = _json.Serialize(_pendingTab);
                _webView.CoreWebView2.PostWebMessageAsJson("{\"event\":\"switchTab\",\"tab\":" + safeTab + "}");
            }
            Show();
            WindowState = FormWindowState.Normal;
            NativeWin32.SetForegroundWindow(Handle);
            BringToFront();
            Activate();
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (e.CloseReason == CloseReason.UserClosing)
            {
                e.Cancel = true;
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
                    if (action == "hide") { Hide(); return; }
                    if (action == "showOverlay") { if (_showOverlayCallback != null) _showOverlayCallback(); return; }
                    if (action == "browseFolder")
                    {
                        using (FolderBrowserDialog dlg = new FolderBrowserDialog())
                        {
                            dlg.Description = "Selecione a pasta para salvar os snapshots";
                            DialogResult r = dlg.ShowDialog(this);
                            string selected = r == DialogResult.OK ? dlg.SelectedPath : "";
                            SendReply(id, 200, _json.Serialize(new Dictionary<string, object> { { "ok", true }, { "path", selected } }));
                        }
                        return;
                    }
                    if (action == "browseFile")
                    {
                        string filter = msg.ContainsKey("filter") ? Convert.ToString(msg["filter"]) : "Premiere Preset (*.prfpset)|*.prfpset|Todos (*.*)|*.*";
                        using (OpenFileDialog dlg = new OpenFileDialog())
                        {
                            dlg.Filter = filter;
                            DialogResult r = dlg.ShowDialog(this);
                            string selected = r == DialogResult.OK ? dlg.FileName : "";
                            SendReply(id, 200, _json.Serialize(new Dictionary<string, object> { { "ok", true }, { "path", selected } }));
                        }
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

    public class OverlayForm : Form
    {
        private readonly StartupConfig _config;
        private readonly WebView2 _webView;
        private readonly HttpClient _http;
        private readonly JavaScriptSerializer _json;
        private readonly NativeWin32.LowLevelKeyboardProc _hookProc;
        private readonly System.Windows.Forms.Timer _parentWatchTimer;
        private CoreWebView2Environment _wvEnv;
        private ManagerForm _managerForm;
        private IntPtr _hookHandle = IntPtr.Zero;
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
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine("Overlay init error: " + ex.Message);
                Console.Error.Flush();
                Application.Exit();
            }
        }

        private void InstallHook()
        {
            using (Process curProcess = Process.GetCurrentProcess())
            using (ProcessModule curModule = curProcess.MainModule)
            {
                _hookHandle = NativeWin32.SetWindowsHookEx(NativeWin32.WH_KEYBOARD_LL, _hookProc, NativeWin32.GetModuleHandle(curModule.ModuleName), 0);
            }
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
                if (vkCode == _triggerVk)
                {
                    bool ctrlDown = (NativeWin32.GetAsyncKeyState(NativeWin32.VK_CONTROL) & 0x8000) != 0 ||
                                    (NativeWin32.GetAsyncKeyState(NativeWin32.VK_LCONTROL) & 0x8000) != 0 ||
                                    (NativeWin32.GetAsyncKeyState(NativeWin32.VK_RCONTROL) & 0x8000) != 0;
                    bool shiftDown = (NativeWin32.GetAsyncKeyState(NativeWin32.VK_SHIFT) & 0x8000) != 0;
                    bool altDown = (NativeWin32.GetAsyncKeyState(NativeWin32.VK_MENU) & 0x8000) != 0;

                    if (ctrlDown == _requireCtrl && shiftDown == _requireShift && altDown == _requireAlt)
                    {
                        if (IsPremiereForeground())
                        {
                            BeginInvoke(new Action(ToggleOverlay));
                            return (IntPtr)1;
                        }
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
                _managerForm = new ManagerForm(_config, _wvEnv, _http, delegate () { BeginInvoke(new Action(ShowOverlay)); });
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
                _webView.CoreWebView2.PostWebMessageAsJson("{\"event\":\"resized\",\"width\":" + Width + ",\"height\":" + Height + "}");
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
                        else if (cmd == "RELOAD")
                        {
                            BeginInvoke(new Action(delegate ()
                            {
                                try { _webView.CoreWebView2.PostWebMessageAsJson("{\"event\":\"reload\"}"); } catch { }
                            }));
                        }
                    }
                }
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
                string tab = msg.ContainsKey("tab") ? Convert.ToString(msg["tab"]) : "settings";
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
            if (_managerForm != null && !_managerForm.IsDisposed)
            {
                _managerForm.Dispose();
            }
            _http.Dispose();
        }
    }

    internal static class Program
    {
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
        }
    }
}
