'use strict';

const { spawn, exec } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');

// Virtual Key map for Windows keybd_event / SendInput
const VK_MAP = {
  CTRL: 0x11,
  CONTROL: 0x11,
  LCTRL: 0xa2,
  RCTRL: 0xa3,
  ALT: 0x12,
  MENU: 0x12,
  LALT: 0xa4,
  RALT: 0xa5,
  SHIFT: 0x10,
  LSHIFT: 0xa0,
  RSHIFT: 0xa1,
  WIN: 0x5b,
  LWIN: 0x5b,
  RWIN: 0x5c,
  META: 0x5b,
  CMD: 0x5b,
  ENTER: 0x0d,
  RETURN: 0x0d,
  TAB: 0x09,
  ESC: 0x1b,
  ESCAPE: 0x1b,
  SPACE: 0x20,
  BACKSPACE: 0x08,
  BKSP: 0x08,
  DEL: 0x2e,
  DELETE: 0x2e,
  INS: 0x2d,
  INSERT: 0x2d,
  HOME: 0x24,
  END: 0x23,
  PGUP: 0x21,
  PAGEUP: 0x21,
  PGDN: 0x22,
  PAGEDOWN: 0x22,
  UP: 0x26,
  DOWN: 0x28,
  LEFT: 0x25,
  RIGHT: 0x27,
  CAPSLOCK: 0x14,
  NUMLOCK: 0x90,
  SCROLLLOCK: 0x91,
  PRINTSCREEN: 0x2c,
  PRTSC: 0x2c,
  PAUSE: 0x13,
  APPS: 0x5d,
  PLUS: 0xbb,
  '=': 0xbb,
  MINUS: 0xbd,
  '-': 0xbd,
  ',': 0xbc,
  COMMA: 0xbc,
  '.': 0xbe,
  PERIOD: 0xbe,
  '/': 0xbf,
  SLASH: 0xbf,
  ';': 0xba,
  SEMICOLON: 0xba,
  "'": 0xde,
  QUOTE: 0xde,
  '[': 0xdb,
  ']': 0xdd,
  '\\': 0xdc,
  '`': 0xc0,
  TILDE: 0xc0,
  VOLUME_MUTE: 0xad,
  VOLUME_DOWN: 0xae,
  VOLUME_UP: 0xaf,
  MEDIA_NEXT: 0xb0,
  MEDIA_PREV: 0xb1,
  MEDIA_STOP: 0xb2,
  MEDIA_PLAY_PAUSE: 0xb3,
};

for (let i = 1; i <= 24; i++) {
  VK_MAP[`F${i}`] = 0x6f + i;
}
for (let c = 65; c <= 90; c++) {
  VK_MAP[String.fromCharCode(c)] = c;
}
for (let d = 0; d <= 9; d++) {
  VK_MAP[String(d)] = 0x30 + d;
  VK_MAP[`NUM${d}`] = 0x60 + d;
}

const PS_WORKER_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;

public class DeckWin32 {
    [DllImport("user32.dll")]
    public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);

    [DllImport("user32.dll")]
    public static extern bool LockWorkStation();

    [DllImport("user32.dll")]
    public static extern IntPtr SendMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);

    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    [DllImport("user32.dll")]
    public static extern void mouse_event(uint dwFlags, int dx, int dy, uint dwData, UIntPtr dwExtraInfo);

    public const uint KEYEVENTF_EXTENDEDKEY = 0x0001;
    public const uint KEYEVENTF_KEYUP = 0x0002;
    public const uint MOUSEEVENTF_MOVE = 0x0001;
    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP = 0x0004;
    public const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
    public const uint MOUSEEVENTF_RIGHTUP = 0x0010;
    public const uint MOUSEEVENTF_WHEEL = 0x0800;

    public static void MoveMouse(int dx, int dy) {
        mouse_event(MOUSEEVENTF_MOVE, dx, dy, 0, UIntPtr.Zero);
    }

    public static void MouseClick(string btn) {
        if (btn == "right") {
            mouse_event(MOUSEEVENTF_RIGHTDOWN | MOUSEEVENTF_RIGHTUP, 0, 0, 0, UIntPtr.Zero);
        } else {
            mouse_event(MOUSEEVENTF_LEFTDOWN | MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);
        }
    }

    public static void MouseScroll(int delta) {
        mouse_event(MOUSEEVENTF_WHEEL, 0, 0, (uint)delta, UIntPtr.Zero);
    }

    public static void SendCombo(byte[] vks) {
        foreach (byte vk in vks) {
            keybd_event(vk, 0, 0, UIntPtr.Zero);
            System.Threading.Thread.Sleep(8);
        }
        System.Threading.Thread.Sleep(15);
        for (int i = vks.Length - 1; i >= 0; i--) {
            keybd_event(vks[i], 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
            System.Threading.Thread.Sleep(8);
        }
    }

    public static void TapKey(byte vk) {
        keybd_event(vk, 0, KEYEVENTF_EXTENDEDKEY, UIntPtr.Zero);
        System.Threading.Thread.Sleep(10);
        keybd_event(vk, 0, KEYEVENTF_EXTENDEDKEY | KEYEVENTF_KEYUP, UIntPtr.Zero);
    }

    public static string ActiveWindowTitle() {
        IntPtr h = GetForegroundWindow();
        if (h == IntPtr.Zero) return "";
        StringBuilder sb = new StringBuilder(512);
        GetWindowText(h, sb, 512);
        return sb.ToString();
    }
}

[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume {
    int RegisterControlChangeNotify(IntPtr pNotify);
    int UnregisterControlChangeNotify(IntPtr pNotify);
    int GetChannelCount(out uint pnChannelCount);
    int SetMasterVolumeLevel(float fLevelDB, ref Guid pguidEventContext);
    int SetMasterVolumeLevelScalar(float fLevel, ref Guid pguidEventContext);
    int GetMasterVolumeLevel(out float pfLevelDB);
    int GetMasterVolumeLevelScalar(out float pfLevel);
    int SetChannelVolumeLevel(uint nChannel, float fLevelDB, ref Guid pguidEventContext);
    int SetChannelVolumeLevelScalar(uint nChannel, float fLevel, ref Guid pguidEventContext);
    int GetChannelVolumeLevel(uint nChannel, out float pfLevelDB);
    int GetChannelVolumeLevelScalar(uint nChannel, out float pfLevel);
    int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, ref Guid pguidEventContext);
    int GetMute([MarshalAs(UnmanagedType.Bool)] out bool pbMute);
    int GetVolumeStepInfo(out uint pnStep, out uint pnStepCount);
    int VolumeStepUp(ref Guid pguidEventContext);
    int VolumeStepDown(ref Guid pguidEventContext);
}

[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice {
    int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
    int OpenPropertyStore(int stgmAccess, out IPropertyStore ppProperties);
    int GetId([MarshalAs(UnmanagedType.LPWStr)] out string ppstrId);
    int GetState(out int pdwState);
}

[Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceCollection {
    int GetCount(out uint pcDevices);
    int Item(uint nDevice, out IMMDevice ppDevice);
}

[StructLayout(LayoutKind.Sequential)]
public struct PROPERTYKEY {
    public Guid fmtid;
    public uint pid;
}

[StructLayout(LayoutKind.Explicit)]
public struct PROPVARIANT {
    [FieldOffset(0)] public ushort vt;
    [FieldOffset(8)] public IntPtr pwszVal;
}

[Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IPropertyStore {
    int GetCount(out uint cProps);
    int GetAt(uint iProp, out PROPERTYKEY pkey);
    int GetValue(ref PROPERTYKEY key, out PROPVARIANT pv);
}

[Guid("F8679F50-850A-41CF-9C72-430F290290C8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IPolicyConfig {
    int GetMixFormat(string pszDeviceName, IntPtr ppFormat);
    int GetDeviceFormat(string pszDeviceName, int bDefault, IntPtr ppFormat);
    int ResetDeviceFormat(string pszDeviceName);
    int GetProcessingPeriod(string pszDeviceName, int bDefault, IntPtr pmftDefaultPeriod, IntPtr pmftMinimumPeriod);
    int SetProcessingPeriod(string pszDeviceName, IntPtr pmftPeriod);
    int GetShareMode(string pszDeviceName, IntPtr pMode);
    int SetShareMode(string pszDeviceName, IntPtr mode);
    int GetPropertyValue(string pszDeviceName, int bFxStore, ref PROPERTYKEY key, out PROPVARIANT pv);
    int SetPropertyValue(string pszDeviceName, int bFxStore, ref PROPERTYKEY key, ref PROPVARIANT pv);
    int SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string wszDeviceId, int eRole);
}

[ComImport, Guid("870AF99C-171D-4F9E-AF0D-E63DF40C2BC9")]
class CPolicyConfigClient {}

[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator {
    int EnumAudioEndpoints(int dataFlow, int dwStateMask, out IMMDeviceCollection ppDevices);
    int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppEndpoint);
}

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
class MMDeviceEnumeratorCom {}

[Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionManager2 {
    int GetAudioSessionControl(IntPtr AudioSessionGuid, uint StreamFlags, out IntPtr SessionControl);
    int GetSimpleAudioVolume(IntPtr AudioSessionGuid, uint StreamFlags, out IntPtr AudioVolume);
    int GetSessionEnumerator(out IAudioSessionEnumerator SessionEnum);
}

[Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionEnumerator {
    int GetCount(out int SessionCount);
    int GetSession(int SessionCount, out IAudioSessionControl Session);
}

[Guid("F4B1A599-7266-4319-A8CA-E70ACB11E8CD"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionControl {
    int NotImpl1();
    int GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
}

[Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioSessionControl2 {
    int NotImpl1();
    int GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
    int SetDisplayName([MarshalAs(UnmanagedType.LPWStr)] string Value, ref Guid EventContext);
    int GetIconPath([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
    int SetIconPath([MarshalAs(UnmanagedType.LPWStr)] string Value, ref Guid EventContext);
    int GetGroupingParam(out Guid pRetVal);
    int SetGroupingParam(ref Guid Override, ref Guid EventContext);
    int NotImpl2();
    int NotImpl3();
    int GetSessionIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
    int GetSessionInstanceIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
    int GetProcessId(out uint pRetVal);
}

[Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISimpleAudioVolume {
    int SetMasterVolume(float fLevel, ref Guid EventContext);
    int GetMasterVolume(out float pfLevel);
    int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, ref Guid EventContext);
    int GetMute([MarshalAs(UnmanagedType.Bool)] out bool pbMute);
}

public class DeckAudio {
    private static IAudioEndpointVolume GetVol() {
        var enumerator = new MMDeviceEnumeratorCom() as IMMDeviceEnumerator;
        IMMDevice dev;
        enumerator.GetDefaultAudioEndpoint(0, 1, out dev);
        Guid iid = typeof(IAudioEndpointVolume).GUID;
        object epv;
        dev.Activate(ref iid, 23, IntPtr.Zero, out epv);
        return (IAudioEndpointVolume)epv;
    }

    public static int GetVolume() {
        float level;
        GetVol().GetMasterVolumeLevelScalar(out level);
        return (int)Math.Round(level * 100);
    }

    public static bool GetMute() {
        bool m;
        GetVol().GetMute(out m);
        return m;
    }

    public static void SetVolume(int pct) {
        if (pct < 0) pct = 0;
        if (pct > 100) pct = 100;
        Guid g = Guid.Empty;
        GetVol().SetMasterVolumeLevelScalar(pct / 100.0f, ref g);
    }

    public static void SetMute(bool mute) {
        Guid g = Guid.Empty;
        GetVol().SetMute(mute, ref g);
    }

    public static int AdjustAppVolume(string appFilter, string mode, int val, out bool mutedOut) {
        mutedOut = false;
        var enumerator = new MMDeviceEnumeratorCom() as IMMDeviceEnumerator;
        IMMDevice dev;
        enumerator.GetDefaultAudioEndpoint(0, 1, out dev);
        Guid iid = typeof(IAudioSessionManager2).GUID;
        object mgrObj;
        dev.Activate(ref iid, 23, IntPtr.Zero, out mgrObj);
        var mgr = (IAudioSessionManager2)mgrObj;
        IAudioSessionEnumerator sesEnum;
        mgr.GetSessionEnumerator(out sesEnum);
        int count;
        sesEnum.GetCount(out count);
        string needle = (appFilter ?? "").ToLowerInvariant().Replace(".exe", "");
        int matchedCount = 0;
        int lastVol = -1;
        for (int i = 0; i < count; i++) {
            IAudioSessionControl ctrl;
            sesEnum.GetSession(i, out ctrl);
            var ctrl2 = ctrl as IAudioSessionControl2;
            if (ctrl2 == null) continue;
            uint pid;
            ctrl2.GetProcessId(out pid);
            string pname = "";
            try {
                if (pid > 0) pname = System.Diagnostics.Process.GetProcessById((int)pid).ProcessName.ToLowerInvariant();
            } catch {}
            string dname = "";
            try { ctrl2.GetDisplayName(out dname); } catch {}
            if (string.IsNullOrEmpty(needle) || pname.Contains(needle) || (dname != null && dname.ToLowerInvariant().Contains(needle))) {
                var sav = ctrl as ISimpleAudioVolume;
                if (sav == null) continue;
                float cur = 1.0f;
                sav.GetMasterVolume(out cur);
                bool m = false;
                sav.GetMute(out m);
                Guid g = Guid.Empty;
                if (mode == "mute") {
                    m = !m;
                    sav.SetMute(m, ref g);
                } else {
                    float next = mode == "set" ? (val / 100.0f) : (cur + (val / 100.0f));
                    if (next < 0f) next = 0f;
                    if (next > 1f) next = 1f;
                    sav.SetMasterVolume(next, ref g);
                    cur = next;
                }
                mutedOut = m;
                lastVol = (int)Math.Round(cur * 100);
                matchedCount++;
            }
        }
        return matchedCount > 0 ? lastVol : -1;
    }

    public static bool GetMicMute() {
        try {
            var enumerator = new MMDeviceEnumeratorCom() as IMMDeviceEnumerator;
            IMMDevice dev;
            enumerator.GetDefaultAudioEndpoint(1, 0, out dev);
            Guid iid = typeof(IAudioEndpointVolume).GUID;
            object epv;
            dev.Activate(ref iid, 23, IntPtr.Zero, out epv);
            bool m;
            ((IAudioEndpointVolume)epv).GetMute(out m);
            return m;
        } catch { return false; }
    }

    public static bool SetMicMute(bool mute) {
        try {
            var enumerator = new MMDeviceEnumeratorCom() as IMMDeviceEnumerator;
            IMMDevice dev;
            enumerator.GetDefaultAudioEndpoint(1, 0, out dev);
            Guid iid = typeof(IAudioEndpointVolume).GUID;
            object epv;
            dev.Activate(ref iid, 23, IntPtr.Zero, out epv);
            Guid g = Guid.Empty;
            ((IAudioEndpointVolume)epv).SetMute(mute, ref g);
            return GetMicMute();
        } catch { return false; }
    }

    public static System.Collections.Generic.List<string[]> ListPlaybackDevices(out string defaultId) {
        defaultId = "";
        var list = new System.Collections.Generic.List<string[]>();
        try {
            var enumerator = new MMDeviceEnumeratorCom() as IMMDeviceEnumerator;
            try {
                IMMDevice defDev;
                enumerator.GetDefaultAudioEndpoint(0, 0, out defDev);
                if (defDev != null) defDev.GetId(out defaultId);
            } catch {}
            IMMDeviceCollection col;
            enumerator.EnumAudioEndpoints(0, 1, out col);
            uint count;
            col.GetCount(out count);
            PROPERTYKEY pkey = new PROPERTYKEY {
                fmtid = new Guid("a45c254e-df1c-4efd-8020-67d146a850e0"),
                pid = 14
            };
            for (uint i = 0; i < count; i++) {
                IMMDevice d;
                col.Item(i, out d);
                string id = "";
                d.GetId(out id);
                string name = id;
                try {
                    IPropertyStore ps;
                    d.OpenPropertyStore(0, out ps);
                    PROPVARIANT pv;
                    ps.GetValue(ref pkey, out pv);
                    if (pv.vt == 31 && pv.pwszVal != IntPtr.Zero) {
                        name = Marshal.PtrToStringUni(pv.pwszVal);
                    }
                } catch {}
                list.Add(new string[] { id, name });
            }
        } catch {}
        return list;
    }

    public static string SwitchPlaybackDevice(string matchName) {
        string defId;
        var list = ListPlaybackDevices(out defId);
        if (list.Count == 0) return "";
        string targetId = "";
        string targetName = "";
        if (!string.IsNullOrEmpty(matchName)) {
            string needle = matchName.ToLowerInvariant();
            foreach (var item in list) {
                if (item[1].ToLowerInvariant().Contains(needle) || item[0].ToLowerInvariant() == needle) {
                    targetId = item[0];
                    targetName = item[1];
                    break;
                }
            }
        } else {
            int curIdx = -1;
            for (int i = 0; i < list.Count; i++) {
                if (list[i][0] == defId) { curIdx = i; break; }
            }
            int nextIdx = (curIdx + 1) % list.Count;
            targetId = list[nextIdx][0];
            targetName = list[nextIdx][1];
        }
        if (string.IsNullOrEmpty(targetId)) return "";
        var cfg = (IPolicyConfig)(new CPolicyConfigClient());
        cfg.SetDefaultEndpoint(targetId, 0);
        cfg.SetDefaultEndpoint(targetId, 1);
        cfg.SetDefaultEndpoint(targetId, 2);
        return targetName;
    }
}
"@

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
Write-Output '{"ready":true}'

while ($true) {
    $line = [Console]::ReadLine()
    if ($null -eq $line) { break }
    if ($line -eq '') { continue }
    try {
        $req = $line | ConvertFrom-Json
        $id = $req.id
        $op = $req.op
        $res = @{ id = $id; ok = $true }

        switch ($op) {
            'ping' {
                $res.activeWindow = [DeckWin32]::ActiveWindowTitle()
            }
            'hotkey' {
                $vks = [byte[]]($req.vks | ForEach-Object { [byte]$_ })
                [DeckWin32]::SendCombo($vks)
            }
            'tap' {
                [DeckWin32]::TapKey([byte]$req.vk)
            }
            'type_text' {
                $txt = [string]$req.text
                if ($req.mode -eq 'sendkeys') {
                    [System.Windows.Forms.SendKeys]::SendWait($txt)
                } else {
                    [System.Windows.Forms.Clipboard]::SetText($txt)
                    Start-Sleep -Milliseconds 30
                    [DeckWin32]::SendCombo([byte[]]@(0x11, 0x56))
                }
            }
            'volume_get' {
                $res.volume = [DeckAudio]::GetVolume()
                $res.muted = [DeckAudio]::GetMute()
            }
            'volume_set' {
                $target = [int]$req.volume
                [DeckAudio]::SetVolume($target)
                $res.volume = [DeckAudio]::GetVolume()
                $res.muted = [DeckAudio]::GetMute()
            }
            'volume_delta' {
                $cur = [DeckAudio]::GetVolume()
                $next = $cur + [int]$req.delta
                [DeckAudio]::SetVolume($next)
                $res.volume = [DeckAudio]::GetVolume()
                $res.muted = [DeckAudio]::GetMute()
            }
            'mute_toggle' {
                $m = [DeckAudio]::GetMute()
                [DeckAudio]::SetMute(-not $m)
                $res.volume = [DeckAudio]::GetVolume()
                $res.muted = [DeckAudio]::GetMute()
            }
            'system' {
                switch ($req.action) {
                    'lock' { [DeckWin32]::LockWorkStation() | Out-Null }
                    'display_off' { [DeckWin32]::SendMessage([IntPtr]0xffff, 0x0112, [IntPtr]0xF170, [IntPtr]2) | Out-Null }
                    'sleep' { [System.Windows.Forms.Application]::SetSuspendState('Suspend', $false, $false) | Out-Null }
                    'minimize_all' { [DeckWin32]::SendCombo([byte[]]@(0x5b, 0x44)) }
                    'task_manager' { [DeckWin32]::SendCombo([byte[]]@(0x11, 0x10, 0x1b)) }
                    'snipping_tool' { [DeckWin32]::SendCombo([byte[]]@(0x5b, 0x10, 0x53)) }
                    'desktop_left' { [DeckWin32]::SendCombo([byte[]]@(0x11, 0x5b, 0x25)) }
                    'desktop_right' { [DeckWin32]::SendCombo([byte[]]@(0x11, 0x5b, 0x27)) }
                    'screenshot' {
                        $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
                        $bmp = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height
                        $g = [System.Drawing.Graphics]::FromImage($bmp)
                        $g.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
                        $dest = [string]$req.path
                        $dir = Split-Path -Parent $dest
                        if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
                        $bmp.Save($dest, [System.Drawing.Imaging.ImageFormat]::Png)
                        $g.Dispose()
                        $bmp.Dispose()
                        $res.path = $dest
                    }
                }
            }
            'play_sound' {
                $p = [Environment]::ExpandEnvironmentVariables([string]$req.path)
                if (Test-Path $p) {
                    if ($p -match '\.wav$') {
                        $sp = New-Object System.Media.SoundPlayer $p
                        $sp.Play()
                    } else {
                        Add-Type -AssemblyName PresentationCore -ErrorAction SilentlyContinue
                        $mp = New-Object System.Windows.Media.MediaPlayer
                        $mp.Open([Uri]$p)
                        $mp.Volume = 1.0
                        $mp.Play()
                    }
                    $res.message = "Playing $(Split-Path -Leaf $p) on PC"
                } else {
                    $res.ok = $false
                    $res.error = "Sound file not found: $p"
                }
            }
            'launch' {
                $target = [Environment]::ExpandEnvironmentVariables([string]$req.target)
                $args = [string]$req.args
                $resolved = $target
                $found = $false
                if ($target -match '^[a-zA-Z]+://') {
                    $found = $true
                } elseif (Test-Path $target) {
                    $found = $true
                } else {
                    $cmdObj = Get-Command $target -ErrorAction SilentlyContinue
                    if ($cmdObj) {
                        $resolved = $cmdObj.Source
                        $found = $true
                    } else {
                        $base = $target -replace '\.exe$',''
                        $pf86 = [Environment]::GetEnvironmentVariable('ProgramFiles(x86)')
                        if ($base -match 'discord') {
                            $disc = "$env:LOCALAPPDATA\Discord\Update.exe"
                            if (Test-Path $disc) { $resolved = $disc; $found = $true; if (-not $args) { $args = '--processStart Discord.exe' } }
                        } elseif ($base -match 'telegram') {
                            $tgHit = @("$env:APPDATA\Telegram Desktop\Telegram.exe", "$env:LOCALAPPDATA\Telegram Desktop\Telegram.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
                            if ($tgHit) { $resolved = $tgHit; $found = $true }
                        } elseif ($base -match 'steam') {
                            $stHit = @("$pf86\Steam\steam.exe", "$env:ProgramFiles\Steam\steam.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
                            if ($stHit) { $resolved = $stHit; $found = $true } else { $resolved = 'steam://open/main'; $found = $true }
                        } elseif ($base -match 'spotify') {
                            $spHit = @("$env:APPDATA\Spotify\Spotify.exe", "$env:LOCALAPPDATA\Microsoft\WindowsApps\Spotify.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
                            if ($spHit) { $resolved = $spHit; $found = $true }
                        } elseif ($base -match 'chrome') {
                            $chHit = @("$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "$pf86\Google\Chrome\Application\chrome.exe", "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
                            if ($chHit) { $resolved = $chHit; $found = $true }
                        } elseif ($base -match 'obs') {
                            $obsExe = @("$env:ProgramFiles\obs-studio\bin\\64bit\obs64.exe", "$pf86\obs-studio\bin\\64bit\obs64.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
                            if ($obsExe) { $resolved = $obsExe; $found = $true }
                        } elseif ($base -match 'vlc') {
                            $vlcHit = @("$env:ProgramFiles\VideoLAN\VLC\vlc.exe", "$pf86\VideoLAN\VLC\vlc.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
                            if ($vlcHit) { $resolved = $vlcHit; $found = $true }
                        } elseif ($base -match '^(code|vscode)$' -and (Test-Path "$env:LOCALAPPDATA\Programs\Microsoft VS Code\Code.exe")) {
                            $resolved = "$env:LOCALAPPDATA\Programs\Microsoft VS Code\Code.exe"
                            $found = $true
                        }
                        if (-not $found) {
                            foreach ($regRoot in @("HKCU:\Software\Microsoft\Windows\CurrentVersion\App Paths", "HKLM:\Software\Microsoft\Windows\CurrentVersion\App Paths")) {
                                $rp = Get-ItemProperty -Path "$regRoot\$base.exe" -ErrorAction SilentlyContinue
                                if ($rp -and $rp.'(default)') {
                                    $cand = [string]$rp.'(default)' -replace '"',''
                                    if (Test-Path $cand) { $resolved = $cand; $found = $true; break }
                                }
                            }
                        }
                        if (-not $found) {
                            $lnk = Get-ChildItem -Path "$env:ProgramData\Microsoft\Windows\Start Menu\Programs", "$env:APPDATA\Microsoft\Windows\Start Menu\Programs" -Filter "*$base*.lnk" -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
                            if ($lnk) { $resolved = $lnk.FullName; $found = $true }
                        }
                        if (-not $found) {
                            $uwp = Get-StartApps -ErrorAction SilentlyContinue | Where-Object { $_.Name -like "*$base*" } | Select-Object -First 1
                            if ($uwp -and $uwp.AppID) {
                                $resolved = "explorer.exe"
                                $args = "shell:AppsFolder\$($uwp.AppID)"
                                $found = $true
                            }
                        }
                        if (-not $found -and $base -match 'spotify|whatsapp|telegram') {
                            $uriMap = @{ 'spotify'='spotify:'; 'whatsapp'='whatsapp://'; 'telegram'='tg://' }
                            foreach ($k in $uriMap.Keys) {
                                if ($base -match $k) { $resolved = $uriMap[$k]; $found = $true; break }
                            }
                        }
                    }
                }
                $spParams = @{ FilePath = $resolved; ErrorAction = 'Stop' }
                if ($args) { $spParams.ArgumentList = $args }
                if ($resolved -notmatch '^[a-zA-Z]+://' -and $resolved -notmatch '\.lnk$' -and (Test-Path $resolved -PathType Leaf)) {
                    $wd = Split-Path -Parent $resolved
                    if ($wd) { $spParams.WorkingDirectory = $wd }
                }
                Start-Process @spParams
                $res.message = "Launched $target"
            }
            'spotify_control' {
                $act = [string]$req.action
                $spProc = Get-Process -Name 'Spotify' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero } | Select-Object -First 1
                if ($act -eq 'open') {
                    if ($spProc) {
                        [DeckWin32]::ShowWindow($spProc.MainWindowHandle, 9) | Out-Null
                        [DeckWin32]::SetForegroundWindow($spProc.MainWindowHandle) | Out-Null
                        $res.message = 'Focused Spotify'
                    } else {
                        $spExe = @("$env:APPDATA\Spotify\Spotify.exe", "$env:LOCALAPPDATA\Microsoft\WindowsApps\Spotify.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
                        if ($spExe) { Start-Process -FilePath $spExe } else { Start-Process 'spotify:' }
                        $res.message = 'Launched Spotify'
                    }
                } elseif ($act -in @('vol_up','vol_down','mute')) {
                    # Silent background per-app audio control — never steals window focus!
                    $mutedOut = $false
                    $mode = if ($act -eq 'mute') { 'mute' } else { 'delta' }
                    $val = if ($act -eq 'vol_up') { 10 } elseif ($act -eq 'vol_down') { -10 } else { 0 }
                    $newLvl = [DeckAudio]::AdjustAppVolume('Spotify', $mode, $val, [ref]$mutedOut)
                    if ($newLvl -ge 0) {
                        $res.appVolume = $newLvl
                        $res.muted = $mutedOut
                        $res.message = "Spotify: $(if ($mutedOut) { 'Muted' } else { "$newLvl%" })"
                    } else {
                        $vkMap = @{ 'mute'=0xAD; 'vol_up'=0xAF; 'vol_down'=0xAE }
                        [DeckWin32]::TapKey([byte]$vkMap[$act])
                        $res.message = "Spotify: $act"
                    }
                } elseif ($act -in @('play_pause','next','prev')) {
                    $appCmdMap = @{
                        'play_pause' = 0xE0000
                        'next'       = 0xB0000
                        'prev'       = 0xC0000
                    }
                    if ($spProc) {
                        [DeckWin32]::SendMessage($spProc.MainWindowHandle, 0x0319, [IntPtr]::Zero, [IntPtr]$appCmdMap[$act]) | Out-Null
                    } else {
                        $vkMap = @{ 'play_pause'=0xB3; 'next'=0xB0; 'prev'=0xB1 }
                        [DeckWin32]::TapKey([byte]$vkMap[$act])
                    }
                    $res.message = "Spotify: $act"
                } else {
                    if (-not $spProc) {
                        $spExe = @("$env:APPDATA\Spotify\Spotify.exe", "$env:LOCALAPPDATA\Microsoft\WindowsApps\Spotify.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
                        if ($spExe) { Start-Process -FilePath $spExe } else { Start-Process 'spotify:' }
                        Start-Sleep -Milliseconds 900
                        $spProc = Get-Process -Name 'Spotify' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero } | Select-Object -First 1
                    }
                    if ($spProc) {
                        $prevHwnd = [DeckWin32]::GetForegroundWindow()
                        [DeckWin32]::ShowWindow($spProc.MainWindowHandle, 9) | Out-Null
                        [DeckWin32]::SetForegroundWindow($spProc.MainWindowHandle) | Out-Null
                        Start-Sleep -Milliseconds 70
                        switch ($act) {
                            'like'      { [DeckWin32]::SendCombo([byte[]]@(0x12, 0x10, 0x42)) }
                            'shuffle'   { [DeckWin32]::SendCombo([byte[]]@(0x11, 0x53)) }
                            'repeat'    { [DeckWin32]::SendCombo([byte[]]@(0x11, 0x52)) }
                            'seek_fwd'  { [DeckWin32]::SendCombo([byte[]]@(0x10, 0x27)) }
                            'seek_back' { [DeckWin32]::SendCombo([byte[]]@(0x10, 0x25)) }
                            'search'    { [DeckWin32]::SendCombo([byte[]]@(0x11, 0x4C)) }
                        }
                        if ($act -ne 'search' -and $prevHwnd -ne [IntPtr]::Zero -and $prevHwnd -ne $spProc.MainWindowHandle) {
                            Start-Sleep -Milliseconds 40
                            [DeckWin32]::SetForegroundWindow($prevHwnd) | Out-Null
                        }
                    }
                    $res.message = "Spotify: $act"
                }
            }
            'active_window' {
                $res.title = [DeckWin32]::ActiveWindowTitle()
            }
            'app_volume' {
                $mutedOut = $false
                $newLvl = [DeckAudio]::AdjustAppVolume([string]$req.app, [string]$req.mode, [int]$req.value, [ref]$mutedOut)
                if ($newLvl -ge 0) {
                    $res.appVolume = $newLvl
                    $res.muted = $mutedOut
                    $res.message = "$($req.app): $(if ($mutedOut) { 'Muted' } else { "$newLvl%" })"
                } else {
                    $res.ok = $false
                    $res.error = "No active audio session for '$($req.app)' (play audio in that app first)"
                }
            }
            'media_info' {
                $title = ''
                $artist = ''
                $album = ''
                $app = ''
                $playing = $false
                $thumb = ''
                try {
                    Add-Type -AssemblyName System.Runtime.WindowsRuntime -ErrorAction SilentlyContinue
                    $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation*' })[0]
                    $sm = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType=WindowsRuntime]
                    $mgrTask = $asTaskGeneric.MakeGenericMethod([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]).Invoke($null, @($sm::RequestAsync()))
                    $mgr = $mgrTask.GetAwaiter().GetResult()
                    $cur = $mgr.GetCurrentSession()
                    if ($cur) {
                        $pb = $cur.GetPlaybackInfo()
                        $playing = ($pb -and $pb.PlaybackStatus -eq 'Playing')
                        $app = [string]$cur.SourceAppUserModelId
                        if ($app -match 'Spotify') { $app = 'Spotify' }
                        $propsTask = $asTaskGeneric.MakeGenericMethod([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]).Invoke($null, @($cur.TryGetMediaPropertiesAsync()))
                        $props = $propsTask.GetAwaiter().GetResult()
                        if ($props) {
                            $title = [string]$props.Title
                            $artist = [string]$props.Artist
                            $album = [string]$props.AlbumTitle
                            $key = "$artist|$title"
                            if ($key -ne '|' -and $script:LastArtKey -ne $key -and $props.Thumbnail) {
                                try {
                                    $stTask = $asTaskGeneric.MakeGenericMethod([Windows.Storage.Streams.IRandomAccessStreamWithContentType]).Invoke($null, @($props.Thumbnail.OpenReadAsync()))
                                    $st = $stTask.GetAwaiter().GetResult()
                                    if ($st -and $st.Size -gt 0 -and $st.Size -lt 262144) {
                                        $netSt = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($st)
                                        $ms = New-Object System.IO.MemoryStream
                                        $netSt.CopyTo($ms)
                                        $script:LastArtData = 'data:image/jpeg;base64,' + [Convert]::ToBase64String($ms.ToArray())
                                        $script:LastArtKey = $key
                                        $ms.Dispose()
                                        $netSt.Dispose()
                                    }
                                } catch {}
                            }
                            if ($script:LastArtKey -eq $key) { $thumb = $script:LastArtData }
                        }
                    }
                } catch {}
                if (-not $title) {
                    $sp = Get-Process -Name 'Spotify' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle } | Select-Object -First 1
                    if ($sp -and $sp.MainWindowTitle -and $sp.MainWindowTitle -notmatch '^Spotify') {
                        $parts = $sp.MainWindowTitle -split ' - ', 2
                        if ($parts.Count -eq 2) {
                            $artist = $parts[0].Trim()
                            $title = $parts[1].Trim()
                            $app = 'Spotify'
                            $playing = $true
                        }
                    }
                }
                $res.title = $title
                $res.artist = $artist
                $res.album = $album
                $res.app = $app
                $res.playing = $playing
                $res.thumbnail = $thumb
            }
            'mic_get' {
                $res.micMuted = [DeckAudio]::GetMicMute()
            }
            'mic_toggle' {
                $cur = [DeckAudio]::GetMicMute()
                $next = [DeckAudio]::SetMicMute(-not $cur)
                $res.micMuted = $next
                $res.message = if ($next) { 'Microphone Muted' } else { 'Microphone Live' }
            }
            'mic_set' {
                $next = [DeckAudio]::SetMicMute([bool]$req.muted)
                $res.micMuted = $next
                $res.message = if ($next) { 'Microphone Muted' } else { 'Microphone Live' }
            }
            'audio_devices' {
                $defId = ''
                $devs = [DeckAudio]::ListPlaybackDevices([ref]$defId)
                $res.defaultId = $defId
                $res.devices = @($devs | ForEach-Object { @{ id = $_[0]; name = $_[1]; isDefault = ($_[0] -eq $defId) } })
            }
            'audio_set' {
                $picked = [DeckAudio]::SwitchPlaybackDevice([string]$req.deviceName)
                if ($picked) {
                    $res.deviceName = $picked
                    $res.message = "Audio Output: $picked"
                } else {
                    $res.ok = $false
                    $res.error = 'No matching playback device found'
                }
            }
            'mouse' {
                switch ([string]$req.action) {
                    'move' { [DeckWin32]::MoveMouse([int]$req.dx, [int]$req.dy) }
                    'click' { [DeckWin32]::MouseClick([string]$req.button) }
                    'scroll' { [DeckWin32]::MouseScroll([int]$req.delta) }
                    'key' {
                        $k = [string]$req.key
                        if ($k -eq 'enter') { [DeckWin32]::TapKey(0x0D) }
                        elseif ($k -eq 'backspace') { [DeckWin32]::TapKey(0x08) }
                        elseif ($k -eq 'esc') { [DeckWin32]::TapKey(0x1B) }
                    }
                }
            }
            'clipboard_get' {
                $res.text = if ([System.Windows.Forms.Clipboard]::ContainsText()) { [System.Windows.Forms.Clipboard]::GetText() } else { '' }
            }
            'clipboard_set' {
                [System.Windows.Forms.Clipboard]::SetText([string]$req.text)
                $res.message = 'Copied to PC clipboard'
            }
            'pc_extra' {
                $locked = [bool](Get-Process -Name 'LogonUI' -ErrorAction SilentlyContinue)
                $res.pcLocked = $locked
                $gpuPct = 0
                $gpuTemp = 0
                $cpuTemp = 0
                $netDown = 0.0
                $netUp = 0.0
                try {
                    if (-not $script:LastGpuCheck -or ((Get-Date) - $script:LastGpuCheck).TotalSeconds -ge 4) {
                        $script:LastGpuCheck = Get-Date
                        # 1. Try nvidia-smi for GPU % and Temp
                        $nvCmd = Get-Command 'nvidia-smi.exe' -ErrorAction SilentlyContinue
                        if (-not $nvCmd -and (Test-Path "$env:ProgramFiles\NVIDIA Corporation\NVSMI\nvidia-smi.exe")) {
                            $nvCmd = @{ Source = "$env:ProgramFiles\NVIDIA Corporation\NVSMI\nvidia-smi.exe" }
                        }
                        if ($nvCmd) {
                            $nvOut = & $nvCmd.Source --query-gpu=utilization.gpu,temperature.gpu --format=csv,noheader,nounits 2>$null | Select-Object -First 1
                            if ($nvOut -match '(\d+)\s*,\s*(\d+)') {
                                $script:LastGpuVal = [int]$matches[1]
                                $script:LastGpuTemp = [int]$matches[2]
                            }
                        } else {
                            $c = Get-Counter '\GPU Engine(*engtype_3D)\Utilization Percentage' -ErrorAction SilentlyContinue
                            if ($c -and $c.CounterSamples) {
                                $sum = ($c.CounterSamples | Measure-Object -Property CookedValue -Sum).Sum
                                $script:LastGpuVal = [Math]::Min(100, [Math]::Round($sum))
                            }
                        }
                        # 2. Try LibreHardwareMonitor / OpenHardwareMonitor WMI for CPU & GPU Temp
                        foreach ($ns in @('root\LibreHardwareMonitor', 'root\OpenHardwareMonitor')) {
                            $sensors = Get-CimInstance -Namespace $ns -ClassName Sensor -ErrorAction SilentlyContinue | Where-Object { $_.SensorType -eq 'Temperature' }
                            if ($sensors) {
                                $cpuS = $sensors | Where-Object { $_.Name -match 'CPU Package|Core|Tctl|Tdie' } | Select-Object -First 1
                                if ($cpuS -and $cpuS.Value) { $script:LastCpuTemp = [Math]::Round([double]$cpuS.Value) }
                                $gpuS = $sensors | Where-Object { $_.Name -match 'GPU Core|GPU' } | Select-Object -First 1
                                if ($gpuS -and $gpuS.Value -and -not $script:LastGpuTemp) { $script:LastGpuTemp = [Math]::Round([double]$gpuS.Value) }
                                break
                            }
                        }
                        # 3. Try HWiNFO shared/gadget registry if active
                        if (-not $script:LastCpuTemp -and (Test-Path 'HKCU:\Software\HWiNFO64\VSB')) {
                            $hwProps = Get-ItemProperty -Path 'HKCU:\Software\HWiNFO64\VSB' -ErrorAction SilentlyContinue
                            if ($hwProps) {
                                foreach ($p in $hwProps.PSObject.Properties) {
                                    if ($p.Name -like 'Label*' -and ([string]$p.Value -match 'CPU|Tctl|Package')) {
                                        $idx = $p.Name -replace 'Label',''
                                        $val = $hwProps."ValueRaw$idx"
                                        if ($val) { $script:LastCpuTemp = [Math]::Round([double]($val -replace '[^0-9\.]','')); break }
                                    }
                                }
                            }
                        }
                        # 4. Fallback ACPI Thermal Zone for CPU temp
                        if (-not $script:LastCpuTemp) {
                            $tz = Get-CimInstance -Namespace 'root\WMI' -ClassName MSAcpi_ThermalZoneTemperature -ErrorAction SilentlyContinue | Select-Object -First 1
                            if ($tz -and $tz.CurrentTemperature) {
                                $script:LastCpuTemp = [Math]::Round(($tz.CurrentTemperature / 10.0) - 273.15)
                            }
                        }
                        # 5. Network throughput Mbps
                        $nic = Get-CimInstance -ClassName Win32_PerfFormattedData_Tcpip_NetworkInterface -ErrorAction SilentlyContinue |
                            Sort-Object -Property BytesTotalPersec -Descending | Select-Object -First 1
                        if ($nic) {
                            $script:LastNetDown = [Math]::Round(($nic.BytesReceivedPersec * 8) / 1000000.0, 1)
                            $script:LastNetUp = [Math]::Round(($nic.BytesSentPersec * 8) / 1000000.0, 1)
                        }
                    }
                    $gpuPct = [int]$script:LastGpuVal
                    $gpuTemp = [int]$script:LastGpuTemp
                    $cpuTemp = [int]$script:LastCpuTemp
                    $netDown = [double]$script:LastNetDown
                    $netUp = [double]$script:LastNetUp
                } catch {}
                $res.gpuPercent = $gpuPct
                $res.gpuTemp = $gpuTemp
                $res.cpuTemp = $cpuTemp
                $res.netDownMbps = $netDown
                $res.netUpMbps = $netUp
            }
            'proc_running' {
                $pname = ([string]$req.name) -replace '\.exe$',''
                $res.running = [bool](Get-Process -Name $pname -ErrorAction SilentlyContinue | Select-Object -First 1)
            }
            'notify' {
                $ni = New-Object System.Windows.Forms.NotifyIcon
                $ni.Icon = [System.Drawing.SystemIcons]::Information
                $ni.BalloonTipTitle = [string]$req.title
                $ni.BalloonTipText = [string]$req.text
                $ni.Visible = $true
                $ni.ShowBalloonTip(3000)
                Start-Sleep -Milliseconds 150
                $ni.Dispose()
            }
            'list_apps' {
                $items = @()
                $roots = @("$env:ProgramData\Microsoft\Windows\Start Menu\Programs", "$env:APPDATA\Microsoft\Windows\Start Menu\Programs")
                $seen = @{}
                foreach ($rt in $roots) {
                    if (Test-Path $rt) {
                        Get-ChildItem -Path $rt -Filter '*.lnk' -Recurse -ErrorAction SilentlyContinue | ForEach-Object {
                            $name = $_.BaseName
                            if (-not $seen.ContainsKey($name) -and $name -notmatch 'Uninstall|Help|Readme|Manual') {
                                $seen[$name] = $true
                                $items += @{ name = $name; target = $_.FullName }
                            }
                        }
                    }
                }
                $res.apps = $items | Sort-Object { $_.name } | Select-Object -First 120
            }
        }
        Write-Output ($res | ConvertTo-Json -Compress)
    } catch {
        $errRes = @{ id = $id; ok = $false; error = $_.Exception.Message }
        Write-Output ($errRes | ConvertTo-Json -Compress)
    }
}
`;

function parseComboToVks(combo) {
  const parts = Array.isArray(combo)
    ? combo
    : String(combo || '')
        .split('+')
        .map((s) => s.trim())
        .filter(Boolean);
  const vks = [];
  for (const raw of parts) {
    const upper = raw.toUpperCase();
    if (VK_MAP[upper] !== undefined) {
      vks.push(VK_MAP[upper]);
    } else if (upper.length === 1) {
      vks.push(upper.charCodeAt(0));
    }
  }
  return vks;
}

class OSBridge {
  constructor() {
    this.isWindows = process.platform === 'win32';
    this.worker = null;
    this.ready = false;
    this.pending = new Map();
    this.seq = 0;
    this._stdoutBuf = '';
    this._simState = {
      volume: 65,
      muted: false,
      activeWindow: this.isWindows ? '' : 'Simulated PC Desktop (Preview Mode)',
    };
  }

  _ensureWorker() {
    if (!this.isWindows) return Promise.resolve(false);
    if (this.worker && !this.worker.killed && this.ready) {
      return Promise.resolve(true);
    }
    if (this._bootPromise) return this._bootPromise;

    this._bootPromise = new Promise((resolve) => {
      const ps = spawn(
        'powershell.exe',
        ['-Sta', '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', '-'],
        { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }
      );
      this.worker = ps;
      this.ready = false;
      this._stdoutBuf = '';

      const timeout = setTimeout(() => {
        this._bootPromise = null;
        resolve(false);
      }, 8000);

      ps.stdout.on('data', (chunk) => {
        this._stdoutBuf += chunk.toString('utf8');
        let idx;
        while ((idx = this._stdoutBuf.indexOf('\n')) !== -1) {
          const line = this._stdoutBuf.slice(0, idx).trim();
          this._stdoutBuf = this._stdoutBuf.slice(idx + 1);
          if (!line) continue;
          try {
            const msg = JSON.parse(line);
            if (msg.ready) {
              this.ready = true;
              clearTimeout(timeout);
              this._bootPromise = null;
              resolve(true);
              continue;
            }
            if (msg.id && this.pending.has(msg.id)) {
              const { resolve: resFn, timer } = this.pending.get(msg.id);
              clearTimeout(timer);
              this.pending.delete(msg.id);
              resFn(msg);
            }
          } catch (_) {}
        }
      });

      ps.on('exit', () => {
        this.ready = false;
        this.worker = null;
        this._bootPromise = null;
        for (const [, entry] of this.pending) {
          clearTimeout(entry.timer);
          entry.resolve({ ok: false, error: 'PowerShell bridge exited' });
        }
        this.pending.clear();
      });

      // Use STA mode requirement via Runspace or direct script
      ps.stdin.write(PS_WORKER_SCRIPT + '\n');
    });

    return this._bootPromise;
  }

  async _sendWorker(payload, timeoutMs = 4000) {
    const ok = await this._ensureWorker();
    if (!ok || !this.worker) {
      return { ok: false, error: 'Windows bridge unavailable' };
    }
    const id = ++this.seq;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({ ok: false, error: 'Windows bridge command timeout' });
      }, timeoutMs);
      this.pending.set(id, { resolve, timer });
      try {
        this.worker.stdin.write(JSON.stringify({ id, ...payload }) + '\n');
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        resolve({ ok: false, error: err.message });
      }
    });
  }

  async sendHotkey(keys) {
    const vks = parseComboToVks(keys);
    if (!vks.length) return { ok: false, error: 'No valid keys in shortcut' };
    if (!this.isWindows) {
      return {
        ok: true,
        simulated: true,
        message: `Simulated hotkey: ${Array.isArray(keys) ? keys.join('+') : keys}`,
      };
    }
    return this._sendWorker({ op: 'hotkey', vks });
  }

  async tapMediaKey(action) {
    const map = {
      play_pause: VK_MAP.MEDIA_PLAY_PAUSE,
      next: VK_MAP.MEDIA_NEXT,
      prev: VK_MAP.MEDIA_PREV,
      stop: VK_MAP.MEDIA_STOP,
      vol_up: VK_MAP.VOLUME_UP,
      vol_down: VK_MAP.VOLUME_DOWN,
      mute: VK_MAP.VOLUME_MUTE,
    };
    const vk = map[action];
    if (!vk) return { ok: false, error: `Unknown media action: ${action}` };

    if (!this.isWindows) {
      if (action === 'vol_up') this._simState.volume = Math.min(100, this._simState.volume + 5);
      if (action === 'vol_down') this._simState.volume = Math.max(0, this._simState.volume - 5);
      if (action === 'mute') this._simState.muted = !this._simState.muted;
      return {
        ok: true,
        simulated: true,
        volume: this._simState.volume,
        muted: this._simState.muted,
        message: `Simulated media: ${action}`,
      };
    }

    if (action === 'mute') return this._sendWorker({ op: 'mute_toggle' });
    if (action === 'vol_up') return this._sendWorker({ op: 'volume_delta', delta: 5 });
    if (action === 'vol_down') return this._sendWorker({ op: 'volume_delta', delta: -5 });
    return this._sendWorker({ op: 'tap', vk });
  }

  async getVolume() {
    if (!this.isWindows) {
      return { ok: true, simulated: true, volume: this._simState.volume, muted: this._simState.muted };
    }
    return this._sendWorker({ op: 'volume_get' });
  }

  async setVolume(volume) {
    const clamped = Math.max(0, Math.min(100, Number(volume) || 0));
    if (!this.isWindows) {
      this._simState.volume = clamped;
      return { ok: true, simulated: true, volume: clamped, muted: this._simState.muted };
    }
    return this._sendWorker({ op: 'volume_set', volume: clamped });
  }

  async deltaVolume(delta) {
    const d = Number(delta) || 0;
    if (!this.isWindows) {
      this._simState.volume = Math.max(0, Math.min(100, (this._simState.volume || 65) + d));
      return { ok: true, simulated: true, volume: this._simState.volume, muted: this._simState.muted };
    }
    return this._sendWorker({ op: 'volume_delta', delta: d });
  }

  async toggleMute() {
    if (!this.isWindows) {
      this._simState.muted = !this._simState.muted;
      return { ok: true, simulated: true, volume: this._simState.volume, muted: this._simState.muted };
    }
    return this._sendWorker({ op: 'mute_toggle' });
  }

  async typeText(text, mode = 'clipboard') {
    if (!this.isWindows) {
      return { ok: true, simulated: true, message: `Simulated typing (${String(text).length} chars)` };
    }
    return this._sendWorker({ op: 'type_text', text: String(text || ''), mode });
  }

  async systemAction(action) {
    if (action === 'lock_and_dim') {
      const r = await this.systemAction('lock');
      return { ...r, clientDim: true, message: r.simulated ? 'Simulated Lock PC + Dim Tablet' : 'Locked PC & dimmed tablet' };
    }
    if (!this.isWindows) {
      return { ok: true, simulated: true, message: `Simulated Windows system action: ${action}` };
    }
    let extraPath = '';
    if (action === 'screenshot') {
      const picDir = path.join(os.homedir(), 'Pictures', 'StreamDeck');
      extraPath = path.join(picDir, `capture-${Date.now()}.png`);
    }
    return this._sendWorker({ op: 'system', action, path: extraPath });
  }

  async showNotification(title = 'Stream Deck', text = 'Notification') {
    if (!this.isWindows) {
      return { ok: true, simulated: true, message: `Simulated Windows Toast: ${title} - ${text}` };
    }
    return this._sendWorker({ op: 'notify', title: String(title), text: String(text) });
  }

  async launchApp(target, args = '') {
    if (!target) return { ok: false, error: 'Missing target path or app name' };
    if (!this.isWindows) {
      return { ok: true, simulated: true, message: `Simulated app launch: ${target} ${args}`.trim() };
    }
    return this._sendWorker({ op: 'launch', target, args });
  }

  async spotifyControl(action = 'play_pause') {
    if (!this.isWindows) {
      return { ok: true, simulated: true, message: `Simulated Spotify: ${action}` };
    }
    return this._sendWorker({ op: 'spotify_control', action: String(action || 'play_pause') });
  }

  async getActiveWindowTitle() {
    if (!this.isWindows) {
      return { ok: true, simulated: true, title: this._simState.activeWindow };
    }
    return this._sendWorker({ op: 'active_window' }, 2000);
  }

  async adjustAppVolume({ app = 'Spotify', mode = 'delta', value = 10 } = {}) {
    if (!app) return { ok: false, error: 'Missing target app name' };
    if (!this.isWindows) {
      return { ok: true, simulated: true, appVolume: 75, muted: false, message: `Simulated ${app} volume (${mode} ${value})` };
    }
    return this._sendWorker({ op: 'app_volume', app: String(app), mode: String(mode), value: Number(value) || 0 });
  }

  async getMediaInfo() {
    if (!this.isWindows) {
      return {
        ok: true,
        simulated: true,
        title: 'Midnight City',
        artist: 'M83',
        album: 'Hurry Up, Were Dreaming',
        app: 'Spotify',
        playing: true,
        thumbnail: '',
      };
    }
    return this._sendWorker({ op: 'media_info' }, 2000);
  }

  async getMicMute() {
    if (!this.isWindows) {
      return { ok: true, simulated: true, micMuted: Boolean(this._simState.micMuted) };
    }
    return this._sendWorker({ op: 'mic_get' }, 1500);
  }

  async toggleMicMute() {
    if (!this.isWindows) {
      this._simState.micMuted = !this._simState.micMuted;
      return {
        ok: true,
        simulated: true,
        micMuted: this._simState.micMuted,
        message: this._simState.micMuted ? 'Simulated Microphone Muted' : 'Simulated Microphone Live',
      };
    }
    return this._sendWorker({ op: 'mic_toggle' });
  }

  async listAudioDevices() {
    if (!this.isWindows) {
      return {
        ok: true,
        simulated: true,
        defaultId: 'sim-hp',
        devices: [
          { id: 'sim-hp', name: 'Headphones (Realtek Audio)', isDefault: this._simState.audioDev !== 'Speakers' },
          { id: 'sim-spk', name: 'Speakers (Desktop)', isDefault: this._simState.audioDev === 'Speakers' },
        ],
      };
    }
    return this._sendWorker({ op: 'audio_devices' }, 3000);
  }

  async setAudioDevice(deviceName = '') {
    if (!this.isWindows) {
      this._simState.audioDev = deviceName || (this._simState.audioDev === 'Speakers' ? 'Headphones' : 'Speakers');
      return { ok: true, simulated: true, deviceName: this._simState.audioDev, message: `Simulated Audio Output: ${this._simState.audioDev}` };
    }
    return this._sendWorker({ op: 'audio_set', deviceName: String(deviceName || '') }, 3000);
  }

  async mouseControl({ action = 'move', dx = 0, dy = 0, button = 'left', delta = 0, key = '' } = {}) {
    if (!this.isWindows) {
      return { ok: true, simulated: true, action };
    }
    return this._sendWorker({ op: 'mouse', action, dx: Number(dx) || 0, dy: Number(dy) || 0, button, delta: Number(delta) || 0, key }, 1500);
  }

  async getClipboard() {
    if (!this.isWindows) {
      return { ok: true, simulated: true, text: this._simState.clipboard || 'Sample PC Clipboard Text' };
    }
    return this._sendWorker({ op: 'clipboard_get' }, 2000);
  }

  async setClipboard(text = '') {
    if (!this.isWindows) {
      this._simState.clipboard = String(text || '');
      return { ok: true, simulated: true, message: 'Simulated copy to PC clipboard' };
    }
    return this._sendWorker({ op: 'clipboard_set', text: String(text || '') }, 2000);
  }

  async getPcExtra() {
    if (!this.isWindows) {
      return {
        ok: true,
        simulated: true,
        pcLocked: false,
        gpuPercent: 22,
        cpuTemp: 54,
        gpuTemp: 49,
        netDownMbps: 14.2,
        netUpMbps: 3.8,
      };
    }
    return this._sendWorker({ op: 'pc_extra' }, 2000);
  }

  async isProcessRunning(name) {
    if (!name) return false;
    if (!this.isWindows) {
      const n = String(name).toLowerCase();
      return n.includes('spotify') || n.includes('obs');
    }
    const res = await this._sendWorker({ op: 'proc_running', name: String(name) }, 1500);
    return Boolean(res && res.running);
  }

  async listInstalledApps() {
    if (!this.isWindows) {
      return {
        ok: true,
        simulated: true,
        apps: [
          { name: 'Calculator', target: 'calc.exe' },
          { name: 'Notepad', target: 'notepad.exe' },
          { name: 'Windows Terminal', target: 'wt.exe' },
          { name: 'Visual Studio Code', target: 'code' },
          { name: 'Google Chrome', target: 'chrome' },
          { name: 'Microsoft Edge', target: 'msedge' },
          { name: 'Discord', target: 'discord' },
          { name: 'Telegram', target: 'telegram' },
          { name: 'Spotify', target: 'spotify' },
          { name: 'Steam', target: 'steam' },
          { name: 'OBS Studio', target: 'obs64' },
          { name: 'VLC Media Player', target: 'vlc' },
        ],
      };
    }
    const res = await this._sendWorker({ op: 'list_apps' }, 6000);
    return {
      ok: Boolean(res && res.ok),
      apps: Array.isArray(res && res.apps) ? res.apps : [],
    };
  }

  async openUrl(url) {
    let clean = String(url || '').trim();
    if (!clean) {
      return { ok: false, error: 'Missing website URL' };
    }
    if (!/^[a-zA-Z]+:\/\//i.test(clean)) {
      clean = `https://${clean}`;
    }
    if (!this.isWindows) {
      return { ok: true, simulated: true, message: `Simulated open URL: ${clean}` };
    }
    return this._sendWorker({ op: 'launch', target: clean, args: '' });
  }

  async playSound(soundPath) {
    if (!soundPath) return { ok: false, error: 'Missing sound file path' };
    if (!this.isWindows) {
      return { ok: true, simulated: true, message: `Simulated PC sound: ${path.basename(soundPath)}` };
    }
    return this._sendWorker({ op: 'play_sound', path: soundPath });
  }

  async runShell(command, shellType = 'powershell') {
    if (!command) return { ok: false, error: 'Empty command' };
    return new Promise((resolve) => {
      const cmd =
        this.isWindows && shellType === 'powershell'
          ? `powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -Command ${JSON.stringify(command)}`
          : command;
      exec(cmd, { timeout: 10000, windowsHide: true }, (err, stdout, stderr) => {
        if (err) {
          resolve({
            ok: false,
            error: err.message,
            stdout: (stdout || '').trim().slice(0, 500),
            stderr: (stderr || '').trim().slice(0, 500),
          });
        } else {
          resolve({
            ok: true,
            stdout: (stdout || '').trim().slice(0, 500),
            stderr: (stderr || '').trim().slice(0, 500),
          });
        }
      });
    });
  }

  shutdown() {
    if (this.worker && !this.worker.killed) {
      try {
        this.worker.stdin.end();
        this.worker.kill();
      } catch (_) {}
    }
  }
}

module.exports = {
  OSBridge,
  VK_MAP,
  parseComboToVks,
};
