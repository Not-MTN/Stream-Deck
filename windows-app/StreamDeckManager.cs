using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: System.Reflection.AssemblyVersion("1.2.0.0")]
[assembly: System.Reflection.AssemblyFileVersion("1.2.0.0")]

namespace StreamDeckManager
{
    public class MainForm : Form
    {
        private Process serverProcess;
        private NotifyIcon trayIcon;
        private Label lblStatus;
        private ComboBox cmbDevices;
        private TextBox txtPin;
        private CheckBox chkSavePin;
        private CheckBox chkAutoLaunch;
        private CheckBox chkStartWithWin;
        private TextBox txtWifiIp;
        private TextBox txtLog;
        private Button btnLaunchTablet;
        private Button btnOpenEditor;
        private bool diagCheckedOnce = false;
        private readonly string repoRoot;
        private readonly string dataDir;
        private readonly string pinFile;
        private readonly string autoLaunchFile;
        private const int Port = 8420;
        private const string RunKeyPath = @"Software\Microsoft\Windows\CurrentVersion\Run";
        private const string RunValName = "StreamDeckManager";

        public MainForm(string rootDir, bool forceAutoLaunch, bool startMinimized)
        {
            repoRoot = rootDir;
            dataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "StreamDeckManager");
            Directory.CreateDirectory(dataDir);
            pinFile = Path.Combine(dataDir, "pin.dat");
            autoLaunchFile = Path.Combine(dataDir, "autolaunch.flag");

            Text = "Wi-Fi & USB Stream Deck Manager v1.2.0";
            Size = new Size(560, 575);
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(15, 19, 28);
            ForeColor = Color.FromArgb(241, 245, 249);
            Font = new Font("Segoe UI", 9.5f);
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;

            BuildUI();
            BuildTray();
            LoadSavedSettings();
            StartNodeServer();
            InitStartupSequence(forceAutoLaunch || chkAutoLaunch.Checked);
            if (startMinimized)
            {
                WindowState = FormWindowState.Minimized;
                ShowInTaskbar = false;
                Load += (s, e) => Hide();
            }
        }

        private void BuildUI()
        {
            var title = new Label
            {
                Text = "Stream Deck PC Manager (USB Cable + Wi-Fi)",
                Font = new Font("Segoe UI", 13f, FontStyle.Bold),
                Location = new Point(18, 14),
                AutoSize = true
            };
            Controls.Add(title);

            lblStatus = new Label
            {
                Text = "Starting Stream Deck Server...",
                ForeColor = Color.FromArgb(148, 163, 184),
                Location = new Point(18, 42),
                Size = new Size(510, 22)
            };
            Controls.Add(lblStatus);

            btnOpenEditor = new Button
            {
                Text = "Open Deck Studio",
                Location = new Point(18, 72),
                Size = new Size(185, 36),
                BackColor = Color.FromArgb(37, 99, 235),
                ForeColor = Color.White,
                FlatStyle = FlatStyle.Flat
            };
            btnOpenEditor.FlatAppearance.BorderSize = 0;
            btnOpenEditor.Click += (s, e) => OpenEditorWindow("");
            Controls.Add(btnOpenEditor);

            var btnShowQr = new Button
            {
                Text = "Phone / Tablet QR",
                Location = new Point(211, 72),
                Size = new Size(125, 36),
                BackColor = Color.FromArgb(5, 150, 105),
                ForeColor = Color.White,
                Font = new Font("Segoe UI", 9f, FontStyle.Bold),
                FlatStyle = FlatStyle.Flat
            };
            btnShowQr.FlatAppearance.BorderSize = 0;
            btnShowQr.Click += (s, e) => OpenEditorWindow("?pair=1");
            Controls.Add(btnShowQr);

            var btnRestart = new Button
            {
                Text = "Restart",
                Location = new Point(344, 72),
                Size = new Size(90, 36),
                BackColor = Color.FromArgb(30, 41, 59),
                ForeColor = Color.White,
                FlatStyle = FlatStyle.Flat
            };
            btnRestart.Click += async (s, e) =>
            {
                StopNodeServer();
                await Task.Delay(350);
                StartNodeServer();
                await Task.Delay(500);
                await RefreshDevicesAsync();
            };
            Controls.Add(btnRestart);

            var btnTray = new Button
            {
                Text = "Tray",
                Location = new Point(442, 72),
                Size = new Size(86, 36),
                BackColor = Color.FromArgb(30, 41, 59),
                ForeColor = Color.White,
                FlatStyle = FlatStyle.Flat
            };
            btnTray.Click += (s, e) => Hide();
            Controls.Add(btnTray);

            var lblDev = new Label { Text = "Connected Android Tablet (USB / Wi-Fi ADB):", Location = new Point(18, 124), AutoSize = true };
            Controls.Add(lblDev);

            cmbDevices = new ComboBox
            {
                Location = new Point(18, 146),
                Size = new Size(310, 26),
                DropDownStyle = ComboBoxStyle.DropDownList,
                BackColor = Color.FromArgb(11, 14, 20),
                ForeColor = Color.White
            };
            Controls.Add(cmbDevices);

            var btnRefresh = new Button
            {
                Text = "Refresh",
                Location = new Point(334, 145),
                Size = new Size(92, 27),
                BackColor = Color.FromArgb(30, 41, 59),
                ForeColor = Color.White,
                FlatStyle = FlatStyle.Flat
            };
            btnRefresh.Click += async (s, e) => await RefreshDevicesAsync();
            Controls.Add(btnRefresh);

            var btnResetAdb = new Button
            {
                Text = "Reset ADB",
                Location = new Point(432, 145),
                Size = new Size(96, 27),
                BackColor = Color.FromArgb(51, 65, 85),
                ForeColor = Color.White,
                FlatStyle = FlatStyle.Flat
            };
            btnResetAdb.Click += async (s, e) =>
            {
                AppendLog("Restarting ADB daemon (kill-server + start-server)...");
                await PostAdb("/api/adb/restart", "{}");
                await RefreshDevicesAsync();
            };
            Controls.Add(btnResetAdb);

            var btnUsbTunnel = new Button
            {
                Text = "Setup USB Cable Tunnel",
                Location = new Point(18, 184),
                Size = new Size(168, 32),
                BackColor = Color.FromArgb(30, 41, 59),
                ForeColor = Color.White,
                FlatStyle = FlatStyle.Flat
            };
            btnUsbTunnel.Click += async (s, e) => await PostAdb("/api/adb/reverse", "{\"serial\":\"" + EscapeJson(SelectedSerial()) + "\"}");
            Controls.Add(btnUsbTunnel);

            var btnEnableWifi = new Button
            {
                Text = "Enable Wi-Fi ADB",
                Location = new Point(194, 184),
                Size = new Size(136, 32),
                BackColor = Color.FromArgb(30, 41, 59),
                ForeColor = Color.White,
                FlatStyle = FlatStyle.Flat
            };
            btnEnableWifi.Click += async (s, e) =>
            {
                string resJson = await PostAdb("/api/adb/wifi-enable", "{\"serial\":\"" + EscapeJson(SelectedSerial()) + "\"}");
                string target = ExtractJsonField(resJson, "target");
                if (!string.IsNullOrEmpty(target))
                {
                    int cIdx = target.IndexOf(':');
                    txtWifiIp.Text = cIdx > 0 ? target.Substring(0, cIdx) : target;
                }
                await RefreshDevicesAsync();
            };
            Controls.Add(btnEnableWifi);

            txtWifiIp = new TextBox
            {
                Location = new Point(338, 187),
                Size = new Size(112, 26),
                BackColor = Color.FromArgb(11, 14, 20),
                ForeColor = Color.White,
                Text = "192.168.1.50"
            };
            Controls.Add(txtWifiIp);

            var btnConnIp = new Button
            {
                Text = "Connect",
                Location = new Point(456, 184),
                Size = new Size(72, 32),
                BackColor = Color.FromArgb(30, 41, 59),
                ForeColor = Color.White,
                FlatStyle = FlatStyle.Flat
            };
            btnConnIp.Click += async (s, e) =>
            {
                await PostAdb("/api/adb/wifi-connect", "{\"target\":\"" + EscapeJson(txtWifiIp.Text.Trim()) + "\"}");
                await RefreshDevicesAsync();
            };
            Controls.Add(btnConnIp);

            var btnFixFw = new Button
            {
                Text = "Fix Wi-Fi Firewall",
                Location = new Point(18, 218),
                Size = new Size(106, 28),
                BackColor = Color.FromArgb(180, 83, 9),
                ForeColor = Color.White,
                Font = new Font("Segoe UI", 8.2f, FontStyle.Bold),
                FlatStyle = FlatStyle.Flat
            };
            btnFixFw.FlatAppearance.BorderSize = 0;
            btnFixFw.Click += async (s, e) =>
            {
                AppendLog("Opening Windows Firewall (TCP 8420, UDP 8421, Node.exe)...");
                await PostAdb("/api/network/fix-firewall", "{}");
            };
            Controls.Add(btnFixFw);

            var btnHotspot = new Button
            {
                Text = "Hotspot",
                Location = new Point(128, 218),
                Size = new Size(76, 28),
                BackColor = Color.FromArgb(30, 41, 59),
                ForeColor = Color.FromArgb(167, 243, 208),
                Font = new Font("Segoe UI", 8.2f, FontStyle.Bold),
                FlatStyle = FlatStyle.Flat
            };
            btnHotspot.Click += (s, e) =>
            {
                AppendLog("Tip: Turn on Windows Mobile Hotspot & connect your tablet to it (192.168.137.1:8420) to bypass strict routers!");
                try { Process.Start(new ProcessStartInfo("ms-settings:network-mobilehotspot") { UseShellExecute = true }); } catch { }
            };
            Controls.Add(btnHotspot);

            var btnCloudTunnel = new Button
            {
                Text = "Cloud / 4G",
                Location = new Point(208, 218),
                Size = new Size(104, 28),
                BackColor = Color.FromArgb(109, 40, 217),
                ForeColor = Color.White,
                Font = new Font("Segoe UI", 8.2f, FontStyle.Bold),
                FlatStyle = FlatStyle.Flat
            };
            btnCloudTunnel.FlatAppearance.BorderSize = 0;
            btnCloudTunnel.Click += async (s, e) =>
            {
                AppendLog("Starting Cloud / 4G HTTPS Tunnel (works on any Wi-Fi or 4G)...");
                string resJson = await PostAdb("/api/network/tunnel/start", "{}");
                string tUrl = ExtractJsonField(resJson, "url");
                string tPin = ExtractJsonField(resJson, "pin");
                if (!string.IsNullOrEmpty(tUrl))
                {
                    try { Clipboard.SetText(tUrl); } catch { }
                    AppendLog("READY! Tunnel URL copied: " + tUrl + (string.IsNullOrEmpty(tPin) ? "" : " | PIN: " + tPin));
                    OpenEditorWindow("?pair=1");
                }
            };
            Controls.Add(btnCloudTunnel);

            var btnInstallApk = new Button
            {
                Text = "Install App (USB)",
                Location = new Point(316, 218),
                Size = new Size(212, 28),
                BackColor = Color.FromArgb(30, 41, 59),
                ForeColor = Color.FromArgb(147, 197, 253),
                FlatStyle = FlatStyle.Flat
            };
            btnInstallApk.Click += async (s, e) =>
            {
                AppendLog("Installing TabStreamDeck.apk onto tablet over USB...");
                await PostAdb("/api/adb/install", "{\"serial\":\"" + EscapeJson(SelectedSerial()) + "\"}");
            };
            Controls.Add(btnInstallApk);

            var lblPin = new Label { Text = "Tablet Lockscreen PIN / Password (optional):", Location = new Point(18, 256), AutoSize = true };
            Controls.Add(lblPin);

            txtPin = new TextBox
            {
                Location = new Point(18, 278),
                Size = new Size(180, 26),
                UseSystemPasswordChar = true,
                BackColor = Color.FromArgb(11, 14, 20),
                ForeColor = Color.White
            };
            txtPin.TextChanged += (s, e) => SavePinIfEnabled();
            Controls.Add(txtPin);

            btnLaunchTablet = new Button
            {
                Text = "Wake, Unlock && Launch on Tablet",
                Location = new Point(210, 274),
                Size = new Size(318, 34),
                BackColor = Color.FromArgb(16, 185, 129),
                ForeColor = Color.Black,
                Font = new Font("Segoe UI", 9.5f, FontStyle.Bold),
                FlatStyle = FlatStyle.Flat
            };
            btnLaunchTablet.FlatAppearance.BorderSize = 0;
            btnLaunchTablet.Click += async (s, e) => await LaunchTabletAsync();
            Controls.Add(btnLaunchTablet);

            chkSavePin = new CheckBox
            {
                Text = "Remember PIN securely (Windows DPAPI)",
                Location = new Point(18, 316),
                AutoSize = true,
                ForeColor = Color.FromArgb(203, 213, 225)
            };
            chkSavePin.CheckedChanged += (s, e) => SavePinIfEnabled();
            Controls.Add(chkSavePin);

            chkAutoLaunch = new CheckBox
            {
                Text = "Auto-launch tablet when PC Stream Deck opens",
                Location = new Point(268, 316),
                AutoSize = true,
                ForeColor = Color.FromArgb(203, 213, 225)
            };
            chkAutoLaunch.CheckedChanged += (s, e) =>
            {
                try { File.WriteAllText(autoLaunchFile, chkAutoLaunch.Checked ? "1" : "0"); } catch { }
            };
            Controls.Add(chkAutoLaunch);

            chkStartWithWin = new CheckBox
            {
                Text = "Start silently with Windows (System Tray)",
                Location = new Point(18, 340),
                AutoSize = true,
                ForeColor = Color.FromArgb(203, 213, 225)
            };
            chkStartWithWin.CheckedChanged += (s, e) => SetStartWithWindows(chkStartWithWin.Checked);
            Controls.Add(chkStartWithWin);

            txtLog = new TextBox
            {
                Location = new Point(18, 370),
                Size = new Size(510, 152),
                Multiline = true,
                ReadOnly = true,
                ScrollBars = ScrollBars.Vertical,
                BackColor = Color.FromArgb(9, 11, 16),
                ForeColor = Color.FromArgb(203, 213, 225),
                Font = new Font("Consolas", 8.5f)
            };
            Controls.Add(txtLog);
        }

        private void LoadSavedSettings()
        {
            try
            {
                if (File.Exists(autoLaunchFile))
                {
                    chkAutoLaunch.Checked = File.ReadAllText(autoLaunchFile).Trim() == "1";
                }
                else
                {
                    chkAutoLaunch.Checked = true; // Auto-launch enabled by default when clicking Stream Deck!
                    File.WriteAllText(autoLaunchFile, "1");
                }

                if (File.Exists(pinFile))
                {
                    byte[] enc = File.ReadAllBytes(pinFile);
                    byte[] dec = ProtectedData.Unprotect(enc, null, DataProtectionScope.CurrentUser);
                    txtPin.Text = Encoding.UTF8.GetString(dec);
                    chkSavePin.Checked = true;
                }

                using (var rk = Registry.CurrentUser.OpenSubKey(RunKeyPath, false))
                {
                    chkStartWithWin.Checked = rk != null && rk.GetValue(RunValName) != null;
                }
            }
            catch { }
        }

        private void SetStartWithWindows(bool enabled)
        {
            try
            {
                using (var rk = Registry.CurrentUser.OpenSubKey(RunKeyPath, true))
                {
                    if (rk == null) return;
                    if (enabled)
                    {
                        string exe = Application.ExecutablePath;
                        rk.SetValue(RunValName, "\"" + exe + "\" \"" + repoRoot + "\" --minimized");
                    }
                    else
                    {
                        rk.DeleteValue(RunValName, false);
                    }
                }
            }
            catch { }
        }

        private void SavePinIfEnabled()
        {
            try
            {
                if (chkSavePin.Checked && !string.IsNullOrEmpty(txtPin.Text))
                {
                    byte[] raw = Encoding.UTF8.GetBytes(txtPin.Text);
                    byte[] enc = ProtectedData.Protect(raw, null, DataProtectionScope.CurrentUser);
                    File.WriteAllBytes(pinFile, enc);
                }
                else if (!chkSavePin.Checked && File.Exists(pinFile))
                {
                    File.Delete(pinFile);
                }
            }
            catch { }
        }

        private async void InitStartupSequence(bool shouldAutoLaunch)
        {
            await Task.Delay(1000);
            await RefreshDevicesAsync();
            if (shouldAutoLaunch && cmbDevices.Items.Count > 0)
            {
                AppendLog("Auto-launching Stream Deck on tablet...");
                await LaunchTabletAsync();
            }
        }

        private async Task LaunchTabletAsync()
        {
            string pin = txtPin.Text;
            string payload = "{\"serial\":\"" + EscapeJson(SelectedSerial()) + "\",\"pin\":\"" + EscapeJson(pin) + "\"}";
            await PostAdb("/api/adb/launch", payload);
        }

        private void BuildTray()
        {
            var menu = new ContextMenuStrip();
            menu.Items.Add("Open Manager", null, (s, e) => { Show(); WindowState = FormWindowState.Normal; Activate(); });
            menu.Items.Add("Open Visual Studio", null, (s, e) => OpenEditorWindow(""));
            menu.Items.Add("Show Phone / Tablet QR", null, (s, e) => OpenEditorWindow("?pair=1"));
            menu.Items.Add("Wake & Launch on Tablet", null, async (s, e) => await LaunchTabletAsync());
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Exit", null, (s, e) => { StopNodeServer(); trayIcon.Visible = false; Application.Exit(); });

            trayIcon = new NotifyIcon
            {
                Icon = SystemIcons.Application,
                Text = "Wi-Fi & USB Stream Deck",
                Visible = true,
                ContextMenuStrip = menu
            };
            trayIcon.DoubleClick += (s, e) => { Show(); WindowState = FormWindowState.Normal; Activate(); };
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (e.CloseReason == CloseReason.UserClosing)
            {
                e.Cancel = true;
                Hide();
                trayIcon.ShowBalloonTip(1500, "Stream Deck Running", "Minimized to tray so your tablet stays connected.", ToolTipIcon.Info);
                return;
            }
            StopNodeServer();
            base.OnFormClosing(e);
        }

        private string ResolveNodeExecutable()
        {
            string[] fixedPaths = new[]
            {
                Path.Combine(repoRoot, "tools", "node", "node.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "nodejs", "node.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "nodejs", "node.exe")
            };
            foreach (string p in fixedPaths)
            {
                if (!string.IsNullOrEmpty(p) && File.Exists(p)) return p;
            }
            return "node";
        }

        private bool IsServerAlreadyRunning()
        {
            try
            {
                using (var wc = new WebClient())
                {
                    string r = wc.DownloadString("http://127.0.0.1:" + Port + "/api/health");
                    return r.Contains("\"ok\":true");
                }
            }
            catch { return false; }
        }

        private void StartNodeServer()
        {
            if (IsServerAlreadyRunning())
            {
                lblStatus.Text = "Connected to running Stream Deck Server on port " + Port;
                lblStatus.ForeColor = Color.FromArgb(52, 211, 153);
                AppendLog("Using already-running Stream Deck server on port " + Port);
                return;
            }
            if (!File.Exists(Path.Combine(repoRoot, "server", "index.js")))
            {
                lblStatus.Text = "ERROR: server/index.js not found in " + repoRoot;
                lblStatus.ForeColor = Color.FromArgb(248, 113, 113);
                AppendLog("ERROR: Cannot locate server/index.js inside " + repoRoot);
                return;
            }
            try
            {
                var psi = new ProcessStartInfo
                {
                    FileName = ResolveNodeExecutable(),
                    Arguments = "server/index.js",
                    WorkingDirectory = repoRoot,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true
                };
                serverProcess = new Process { StartInfo = psi, EnableRaisingEvents = true };
                serverProcess.OutputDataReceived += (s, e) => { if (!string.IsNullOrWhiteSpace(e.Data)) AppendLog(e.Data.Trim()); };
                serverProcess.ErrorDataReceived += (s, e) => { if (!string.IsNullOrWhiteSpace(e.Data)) AppendLog("ERR: " + e.Data.Trim()); };
                serverProcess.Start();
                serverProcess.BeginOutputReadLine();
                serverProcess.BeginErrorReadLine();
                lblStatus.Text = "Running on http://localhost:" + Port + " (USB + Wi-Fi ready)";
                lblStatus.ForeColor = Color.FromArgb(52, 211, 153);
                AppendLog("Server started on port " + Port + " (root: " + repoRoot + ")");
            }
            catch (Exception ex)
            {
                lblStatus.Text = "Node.js not found! Install from nodejs.org or run SETUP-AND-START.bat";
                lblStatus.ForeColor = Color.FromArgb(248, 113, 113);
                AppendLog("ERROR starting Node.js: " + ex.Message);
            }
        }

        private void StopNodeServer()
        {
            try
            {
                if (serverProcess != null && !serverProcess.HasExited)
                {
                    serverProcess.Kill();
                    serverProcess.WaitForExit(1500);
                }
            }
            catch { }
        }

        private void OpenEditorWindow(string query)
        {
            string url = "http://localhost:" + Port + "/editor" + (query ?? "");
            try
            {
                Process.Start(new ProcessStartInfo("msedge", "--app=" + url) { UseShellExecute = true });
            }
            catch
            {
                Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
            }
        }

        private string SelectedSerial()
        {
            if (cmbDevices.SelectedItem == null) return "";
            string item = cmbDevices.SelectedItem.ToString();
            int idx = item.IndexOf(" | ");
            return idx > 0 ? item.Substring(0, idx) : "";
        }

        private async Task RefreshDevicesAsync()
        {
            try
            {
                using (var wc = new WebClient())
                {
                    try
                    {
                        string netJson = await wc.DownloadStringTaskAsync("http://127.0.0.1:" + Port + "/api/network");
                        var urls = new System.Collections.Generic.List<string>();
                        int upos = 0;
                        while ((upos = netJson.IndexOf("\"url\":\"http://", upos, StringComparison.Ordinal)) != -1)
                        {
                            upos += 7;
                            int uEnd = netJson.IndexOf("\"", upos, StringComparison.Ordinal);
                            if (uEnd > upos)
                            {
                                string u = netJson.Substring(upos, uEnd - upos);
                                if (!urls.Contains(u)) urls.Add(u);
                            }
                        }
                        if (urls.Count > 0)
                        {
                            lblStatus.Text = "Wi-Fi URLs: " + string.Join("  |  ", urls.ToArray());
                            if (txtWifiIp.Text == "192.168.1.50")
                            {
                                string firstHost = urls[0].Replace("http://", "");
                                int colon = firstHost.IndexOf(':');
                                if (colon > 0) firstHost = firstHost.Substring(0, colon);
                                int dot = firstHost.LastIndexOf('.');
                                if (dot > 0) txtWifiIp.Text = firstHost.Substring(0, dot + 1);
                            }
                        }
                    }
                    catch { }

                    if (!diagCheckedOnce)
                    {
                        diagCheckedOnce = true;
                        try
                        {
                            string diagJson = await wc.DownloadStringTaskAsync("http://127.0.0.1:" + Port + "/api/network/diagnose");
                            string fwDetail = ExtractJsonField(diagJson, "firewallDetail");
                            if (!string.IsNullOrEmpty(fwDetail))
                            {
                                AppendLog("Wi-Fi Check: " + fwDetail);
                            }
                            if (diagJson.Contains("\"firewallOk\":false"))
                            {
                                AppendLog("TIP: Click 'Fix Wi-Fi Firewall' button above so your phone/tablet can connect over Wi-Fi!");
                            }
                        }
                        catch { }
                    }

                    string prevSerial = SelectedSerial();
                    string json = await wc.DownloadStringTaskAsync("http://127.0.0.1:" + Port + "/api/adb/status");
                    cmbDevices.Items.Clear();
                    int pos = 0;
                    int restoreIdx = 0;
                    bool hasUnauthorized = false;
                    while ((pos = json.IndexOf("\"serial\":\"", pos, StringComparison.Ordinal)) != -1)
                    {
                        int objStart = json.LastIndexOf('{', pos);
                        int objEnd = json.IndexOf('}', pos);
                        string objSlice = (objStart >= 0 && objEnd > objStart) ? json.Substring(objStart, objEnd - objStart + 1) : "";
                        pos += 10;
                        int end = json.IndexOf("\"", pos, StringComparison.Ordinal);
                        if (end == -1) break;
                        string serial = json.Substring(pos, end - pos);
                        string status = ExtractJsonField(objSlice, "status");
                        string model = ExtractJsonField(objSlice, "model");
                        string transport = ExtractJsonField(objSlice, "transport");
                        if (string.IsNullOrEmpty(model)) model = "Android Tablet";
                        string tag = string.IsNullOrEmpty(transport) ? "" : " [" + transport.ToUpper() + "]";
                        string stTag = (!string.IsNullOrEmpty(status) && status != "device") ? " (" + status.ToUpper() + ")" : "";
                        if (status == "unauthorized") hasUnauthorized = true;
                        if (!string.IsNullOrEmpty(prevSerial) && serial == prevSerial)
                        {
                            restoreIdx = cmbDevices.Items.Count;
                        }
                        cmbDevices.Items.Add(serial + " | " + model + tag + stTag);
                    }
                    if (cmbDevices.Items.Count > 0)
                    {
                        cmbDevices.SelectedIndex = restoreIdx;
                        AppendLog("Tablet detected! (" + cmbDevices.Items.Count + " device(s))");
                        if (hasUnauthorized)
                        {
                            AppendLog("ACTION REQUIRED: Look at your tablet screen and tap 'Allow USB debugging' (check Always allow).");
                        }
                    }
                    else
                    {
                        if (json.Contains("\"available\":false"))
                        {
                            AppendLog("ADB not found. Run SETUP-AND-START.bat to download adb.exe.");
                        }
                        else
                        {
                            string diag = ExtractJsonField(json, "diagnostic");
                            if (!string.IsNullOrEmpty(diag))
                                AppendLog("USB Diagnostic: " + diag);
                            else
                                AppendLog("No USB tablet detected yet. Check: 1) Data USB cable, 2) Tablet notification -> File Transfer (MTP) or PTP, 3) Samsung USB Driver, or open the Wi-Fi URL above in tablet Chrome.");
                        }
                    }
                }
            }
            catch (Exception ex)
            {
                AppendLog("Waiting for server: " + ex.Message);
            }
        }

        private static string ExtractJsonField(string json, string field)
        {
            if (string.IsNullOrEmpty(json)) return "";
            string key = "\"" + field + "\":\"";
            int idx = json.IndexOf(key, StringComparison.Ordinal);
            if (idx == -1) return "";
            idx += key.Length;
            var sb = new StringBuilder();
            for (int i = idx; i < json.Length; i++)
            {
                char ch = json[i];
                if (ch == '\\' && i + 1 < json.Length)
                {
                    char nxt = json[++i];
                    if (nxt == 'n') sb.Append(' ');
                    else sb.Append(nxt);
                    continue;
                }
                if (ch == '"') break;
                sb.Append(ch);
            }
            return sb.ToString();
        }

        private async Task<string> PostAdb(string path, string jsonBody)
        {
            try
            {
                using (var wc = new WebClient())
                {
                    wc.Headers[HttpRequestHeader.ContentType] = "application/json";
                    wc.Encoding = Encoding.UTF8;
                    string res = await wc.UploadStringTaskAsync("http://127.0.0.1:" + Port + path, "POST", jsonBody);
                    AppendLog(path + " -> " + res);
                    return res;
                }
            }
            catch (Exception ex)
            {
                AppendLog("ERROR " + path + ": " + ex.Message);
                return "";
            }
        }

        private void AppendLog(string line)
        {
            if (InvokeRequired) { BeginInvoke(new Action<string>(AppendLog), line); return; }
            txtLog.AppendText("[" + DateTime.Now.ToString("HH:mm:ss") + "] " + line + Environment.NewLine);
        }

        private static string EscapeJson(string s)
        {
            return (s ?? "").Replace("\\", "\\\\").Replace("\"", "\\\"");
        }

        private static string FindRepoRoot(string candidate)
        {
            string[] checks = new[]
            {
                candidate,
                Directory.GetCurrentDirectory(),
                AppDomain.CurrentDomain.BaseDirectory,
                Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "..")),
                Path.GetFullPath(Path.Combine(Directory.GetCurrentDirectory(), ".."))
            };
            foreach (string dir in checks)
            {
                try
                {
                    if (!string.IsNullOrEmpty(dir) && File.Exists(Path.Combine(dir, "server", "index.js")))
                        return dir;
                }
                catch { }
            }
            return candidate;
        }

        [STAThread]
        public static void Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            string argDir = "";
            bool forceAuto = false;
            bool startMin = false;
            foreach (string a in args)
            {
                if (a == "--auto-launch") forceAuto = true;
                else if (a == "--minimized") startMin = true;
                else if (Directory.Exists(a)) argDir = a;
            }
            string root = FindRepoRoot(argDir);
            Application.Run(new MainForm(root, forceAuto, startMin));
        }
    }
}
