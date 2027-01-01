// SPIDY COMPUTER native helper (first written for Slipstream). Compiled with the C# 5 compiler that ships with Windows (csc.exe).
// Protocol: one JSON object per line. Request {id, method, params}; reply {id, ok, result|error}; event {event, ...}.
//
// Safety properties held here, below the planner, so no model output can bypass them:
//  - every injected event is tagged (dwExtraInfo) so the hooks can tell the agent's input from the person's;
//  - person input or Esc-Esc cancels the running action from inside the hook, before the app is told;
//  - every action names the epoch it was planned in; a stale epoch is refused;
//  - anything still held (button, modifier) is let go on every exit path;
//  - password fields are never read and never typed into.
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;
using System.Text.RegularExpressions;

namespace Slipstream
{
    class HelperException : Exception
    {
        public readonly string Code;
        public HelperException(string code, string message) : base(message) { Code = code; }
    }

    static class Native
    {
        // Marks an INPUT as SPIDY's while it is built. Never sent: Input.Send replaces it with a fresh per-call tag (Tags).
        public static readonly UIntPtr Tag = new UIntPtr(SecureTags.Next()); // the helper's own mark on input it sends (Deep Audit F9: 56 random bits from the OS CSPRNG)
        // Window understanding, as Skydive.exe imports them (REA, 30 Dec): the input desktop (lock screen, UAC), the focused
        // control of the front window's thread, and whether a window hides itself from screen capture.
        [DllImport("user32.dll", SetLastError = true)] public static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
        [DllImport("user32.dll")] public static extern bool CloseDesktop(IntPtr h);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool GetUserObjectInformationW(IntPtr h, int index, StringBuilder info, int length, out int needed);
        [StructLayout(LayoutKind.Sequential)] public struct GUITHREADINFO { public int cbSize; public uint flags; public IntPtr hwndActive, hwndFocus, hwndCapture, hwndMenuOwner, hwndMoveSize, hwndCaret; public RECT rcCaret; }
        [DllImport("user32.dll")] public static extern bool GetGUIThreadInfo(uint thread, ref GUITHREADINFO info);
        [DllImport("user32.dll")] public static extern bool GetWindowDisplayAffinity(IntPtr h, out uint affinity);

        [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
        [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
        [StructLayout(LayoutKind.Sequential)] public struct MSG { public IntPtr hwnd; public uint message; public UIntPtr wParam; public IntPtr lParam; public uint time; public POINT pt; }
        [StructLayout(LayoutKind.Sequential)] public struct KBD { public uint vk, scan, flags, time; public UIntPtr extra; }
        [StructLayout(LayoutKind.Sequential)] public struct MSLL { public POINT pt; public uint data, flags, time; public UIntPtr extra; }
        [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx, dy; public uint mouseData, dwFlags, time; public UIntPtr dwExtraInfo; }
        [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk, wScan; public uint dwFlags, time; public UIntPtr dwExtraInfo; }
        [StructLayout(LayoutKind.Explicit)] public struct UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
        [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public UNION u; }
        public delegate IntPtr HookProc(int code, IntPtr wParam, IntPtr lParam);
        public delegate bool EnumProc(IntPtr hwnd, IntPtr lParam);

        [DllImport("user32.dll", SetLastError = true)] public static extern IntPtr SetWindowsHookEx(int id, HookProc proc, IntPtr mod, uint thread);
        [DllImport("user32.dll")] public static extern bool UnhookWindowsHookEx(IntPtr h);
        [DllImport("user32.dll")] public static extern bool PostThreadMessage(uint thread, uint msg, UIntPtr w, IntPtr l);
        [DllImport("user32.dll")] public static extern IntPtr CallNextHookEx(IntPtr h, int code, IntPtr w, IntPtr l);
        [DllImport("user32.dll")] public static extern int GetMessage(out MSG msg, IntPtr hwnd, uint min, uint max);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr GetModuleHandle(string name);
        [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
        [DllImport("user32.dll", SetLastError = true)] public static extern uint SendInput(uint n, INPUT[] inputs, int size);
        [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr ctx);
        [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
        [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
        [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
        [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vk);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern short VkKeyScan(char c);
        [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint code, uint type);
        [DllImport("user32.dll")] public static extern short GetKeyState(int vk);
        [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
        [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
        [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
        [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr h, uint flags);
        [DllImport("kernel32.dll")] public static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
        [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
        [DllImport("kernel32.dll")] public static extern IntPtr GetCurrentProcess();
        [DllImport("advapi32.dll", SetLastError = true)] public static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
        [DllImport("advapi32.dll", SetLastError = true)] public static extern bool GetTokenInformation(IntPtr token, int cls, IntPtr info, int len, out int needed);
        [DllImport("advapi32.dll")] public static extern IntPtr GetSidSubAuthority(IntPtr sid, uint index);
        [DllImport("advapi32.dll")] public static extern IntPtr GetSidSubAuthorityCount(IntPtr sid);
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] public static extern bool QueryFullProcessImageName(IntPtr h, int flags, StringBuilder name, ref int size);
        [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
        [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
        [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid); [DllImport("user32.dll")] public static extern IntPtr GetKeyboardLayout(uint thread);
        [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
        [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
        [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
        [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a, uint b, bool attach);
        [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
        [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint flags);
        [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h, uint cmd);
        [DllImport("user32.dll")] public static extern bool IsHungAppWindow(IntPtr h);
        [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int i);
        [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
        [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int v, int size);
        [DllImport("dwmapi.dll", EntryPoint = "DwmGetWindowAttribute")] public static extern int DwmGetWindowRect(IntPtr h, int attr, out RECT v, int size);

        // Monitors: bounds in physical pixels (the helper is Per-Monitor-V2 aware), DPI and rotation.
        public delegate bool MonitorProc(IntPtr hMon, IntPtr hdc, ref RECT r, IntPtr data);
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        public struct MONITORINFOEX { public int cbSize; public RECT rcMonitor, rcWork; public uint dwFlags; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string szDevice; }
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        public struct DEVMODE
        {
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmDeviceName;
            public short dmSpecVersion, dmDriverVersion, dmSize, dmDriverExtra; public int dmFields;
            public int dmPositionX, dmPositionY, dmDisplayOrientation, dmDisplayFixedOutput;
            public short dmColor, dmDuplex, dmYResolution, dmTTOption, dmCollate;
            [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string dmFormName;
            public short dmLogPixels; public int dmBitsPerPel, dmPelsWidth, dmPelsHeight, dmDisplayFlags, dmDisplayFrequency;
            public int dmICMMethod, dmICMIntent, dmMediaType, dmDitherType, dmReserved1, dmReserved2, dmPanningWidth, dmPanningHeight;
        }
        [DllImport("user32.dll")] public static extern bool EnumDisplayMonitors(IntPtr hdc, IntPtr clip, MonitorProc proc, IntPtr data);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool GetMonitorInfo(IntPtr h, ref MONITORINFOEX mi);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool EnumDisplaySettings(string device, int mode, ref DEVMODE dm);
        [DllImport("shcore.dll")] public static extern int GetDpiForMonitor(IntPtr h, int type, out uint x, out uint y);
        // Tests only: move and close a window.
        [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
        [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint msg, UIntPtr w, IntPtr l);
    }

    // One monotonic clock for the whole helper (QueryPerformanceCounter underneath), in milliseconds since the helper started.
    // Stop latency is measured on it: when a cancel arrived, and when the last injected event went out.
    static class Timing
    {
        static readonly Stopwatch clock = Stopwatch.StartNew();
        public static double Now { get { return clock.ElapsedTicks * 1000.0 / Stopwatch.Frequency; } }
        static long lastInject = -1, lastRelease = -1, lastCancel = -1, injected;
        public static string CancelReason;
        static double Ms(long ticks) { return ticks < 0 ? -1 : ticks * 1000.0 / Stopwatch.Frequency; }
        public static void Injected(bool release) { long t = clock.ElapsedTicks; if (release) Interlocked.Exchange(ref lastRelease, t); else Interlocked.Exchange(ref lastInject, t); Interlocked.Increment(ref injected); }
        public static double Cancelled(string why) { long t = clock.ElapsedTicks; Interlocked.Exchange(ref lastCancel, t); CancelReason = why; return Ms(t); }
        public static double LastInjectAt { get { return Ms(Interlocked.Read(ref lastInject)); } }
        public static double LastReleaseAt { get { return Ms(Interlocked.Read(ref lastRelease)); } }
        public static double CancelAt { get { return Ms(Interlocked.Read(ref lastCancel)); } }
        public static long Count { get { return Interlocked.Read(ref injected); } }
    }

    // Shared cancellation state. The hook thread writes it; the action thread polls it between every injected event.
    static class Control
    {
        static readonly object gate = new object();
        static long epoch = 1;
        static volatile string reason;
        public static volatile bool Acting;
        public static volatile bool Takeover = true;
        public static readonly HashSet<string> HeldButtons = new HashSet<string>();
        public static readonly HashSet<ushort> HeldKeys = new HashSet<ushort>();

        public static long Epoch { get { lock (gate) return epoch; } }
        public static long Cancel(string why) { lock (gate) { epoch++; reason = why; Timing.Cancelled(why); return epoch; } }
        public static void Check(long planned)
        {
            lock (gate) if (planned != epoch) throw new HelperException("cancelled", "Stopped: " + (reason ?? "superseded"));
        }
        public static void Sleep(long planned, int ms)
        {
            var until = Stopwatch.StartNew();
            while (until.ElapsedMilliseconds < ms) { Check(planned); Thread.Sleep((int)Math.Min(8, Math.Max(1, ms - until.ElapsedMilliseconds))); }
            Check(planned);
        }
        public static bool Holding { get { lock (gate) return HeldButtons.Count + HeldKeys.Count > 0; } }
        public static void Hold(string button) { lock (gate) HeldButtons.Add(button); }
        public static void Unhold(string button) { lock (gate) HeldButtons.Remove(button); }
        public static void Hold(ushort vk) { lock (gate) HeldKeys.Add(vk); }
        public static bool IsHeld(ushort vk) { lock (gate) return HeldKeys.Contains(vk); }
        public static void Unhold(ushort vk) { lock (gate) HeldKeys.Remove(vk); }
        public static List<string> ReleaseAll()
        {
            string[] buttons; ushort[] keys;
            lock (gate) { buttons = HeldButtons.ToArray(); keys = HeldKeys.ToArray(); HeldButtons.Clear(); HeldKeys.Clear(); }
            var names = new List<string>();
            // Letting go is part of stopping, not more work: it is timed apart from the action's own input.
            Input.Releasing = true;
            try
            {
                foreach (var b in buttons) { Input.Button(b, false); names.Add("mouse " + b); }
                foreach (var k in keys) { Input.Key(k, false, false); names.Add("key " + k); }
            }
            finally { Input.Releasing = false; }
            return names;
        }
    }

    static class Hooks
    {
        static Native.HookProc kb, ms;
        static long lastEsc = -10000, lastReport = -10000;
        static Native.POINT anchor; static long anchorAt = -10000;
        static readonly Stopwatch clock = Stopwatch.StartNew();

        const uint ReinstallMsg = 0x8001; // WM_APP + 1, posted to the hook thread
        static IntPtr hookKb, hookMs; static uint hookThread;
        public static volatile bool Installed;

        static bool Install()
        {
            IntPtr mod = Native.GetModuleHandle(null);
            if (hookKb != IntPtr.Zero) Native.UnhookWindowsHookEx(hookKb);
            if (hookMs != IntPtr.Zero) Native.UnhookWindowsHookEx(hookMs);
            hookKb = Native.SetWindowsHookEx(13, kb, mod, 0); hookMs = Native.SetWindowsHookEx(14, ms, mod, 0);
            return Installed = hookKb != IntPtr.Zero && hookMs != IntPtr.Zero;
        }

        public static bool Start()
        {
            var ready = new ManualResetEvent(false); bool ok = false;
            var t = new Thread(delegate()
            {
                kb = Keyboard; ms = Mouse; hookThread = Native.GetCurrentThreadId();
                ok = Install();
                ready.Set();
                Native.MSG m;
                while (Native.GetMessage(out m, IntPtr.Zero, 0, 0) > 0)
                    if (m.hwnd == IntPtr.Zero && m.message == ReinstallMsg) Install();
                Installed = false;
                Control.Cancel("input hooks were lost");
                Program.Event("hooks_lost", new Dictionary<string, object> { { "reason", "hook thread ended" } });
            });
            t.IsBackground = true; t.Priority = ThreadPriority.Highest; t.Start();
            ready.WaitOne(3000);
            if (ok) StartWatchdog();
            return ok;
        }

        // Windows removes a low-level hook without telling anyone when it misses LowLevelHooksTimeout. Every event SPIDY
        // injects passes through its own hooks, so an injected event the hooks never saw means they are gone. No extra
        // input is ever sent for this check (that would keep the PC from locking): it only watches the action's own input.
        static long unseenSince = -1; // Stopwatch ticks of the oldest injected event not yet seen by a hook, or -1
        public static void BeforeInject() { Interlocked.CompareExchange(ref unseenSince, clock.ElapsedTicks, -1); }
        public static void InjectFailed() { Interlocked.Exchange(ref unseenSince, -1); }
        public static volatile bool TestDropAck; // tests only: behave as if the hooks never saw SPIDY's input
        static void SeenOwn() { if (TestDropAck) return; Interlocked.Exchange(ref unseenSince, -1); lock (ackLock) { ownSeen++; Monitor.PulseAll(ackLock); } }

        // GB-02: per-action acknowledgement. Every own event passes through these hooks; Send waits (at most 500 ms) until
        // the hooks have seen as many own events as were injected, so an action is only reported done once Windows
        // delivered its input.
        static readonly object ackLock = new object(); static long ownSeen;
        public static long OwnSeen { get { lock (ackLock) return ownSeen; } }
        public static bool WaitSeen(long target, int ms)
        {
            var sw = Stopwatch.StartNew();
            lock (ackLock)
            {
                while (ownSeen < target)
                {
                    int left = ms - (int)sw.ElapsedMilliseconds; if (left <= 0) return false;
                    Monitor.Wait(ackLock, left);
                }
                return true;
            }
        }
        public static void Reinstall() { Installed = false; Native.PostThreadMessage(hookThread, ReinstallMsg, UIntPtr.Zero, IntPtr.Zero); }
        static void StartWatchdog()
        {
            var t = new Thread(delegate()
            {
                long limit = Stopwatch.Frequency * 3 / 2; // 1.5 s
                while (true)
                {
                    Thread.Sleep(250);
                    long since = Interlocked.Read(ref unseenSince);
                    if (since < 0 || clock.ElapsedTicks - since < limit) continue;
                    Interlocked.Exchange(ref unseenSince, -1);
                    Installed = false;
                    Control.Cancel("input hooks were lost");
                    Program.Event("hooks_lost", new Dictionary<string, object> { { "reason", "injected input was not seen by the hooks" }, { "reinstalling", true } });
                    Native.PostThreadMessage(hookThread, ReinstallMsg, UIntPtr.Zero, IntPtr.Zero);
                }
            });
            t.IsBackground = true; t.Start();
        }

        static void Person(string kind)
        {
            long now = clock.ElapsedMilliseconds;
            // A takeover always reports at once: the event carries the new epoch, and a client that missed it would have its
            // next action refused as stale. Only plain input reports are throttled.
            if (Control.Takeover && (Control.Acting || Control.Holding)) { Control.Cancel("you took over"); lastReport = now; Program.EventAsync("user_input", new Dictionary<string, object> { { "kind", kind }, { "takeover", true } }); return; }
            if (now - lastReport > 120) { lastReport = now; Program.EventAsync("user_input", new Dictionary<string, object> { { "kind", kind } }); }
        }

        // Keep Focus: keys typed into SPIDY's own panel are instructions for SPIDY, not a takeover. Esc twice still stops.
        public static volatile bool KeepFocus; public static HashSet<uint> Own = new HashSet<uint>();
        static bool OwnForeground() { uint pid; Native.GetWindowThreadProcessId(Native.GetForegroundWindow(), out pid); lock (Own) return Own.Contains(pid); }
        static bool escDown;
        static IntPtr Keyboard(int code, IntPtr w, IntPtr l)
        {
            if (code >= 0)
            {
                var k = (Native.KBD)Marshal.PtrToStructure(l, typeof(Native.KBD));
                int msg = w.ToInt32();
                bool own = Tags.Claim(k.extra);
                if (own) SeenOwn();
                if (!own && k.vk == 0x1B && (msg == 0x101 || msg == 0x105)) escDown = false;
                if (!own && (msg == 0x100 || msg == 0x104))
                {
                    long now = clock.ElapsedMilliseconds;
                    if (k.vk == 0x1B && escDown) { } // the key is being held and repeats: that is one press
                    else if (k.vk == 0x1B)
                    {
                        escDown = true;
                        if (now - lastEsc < 1000)
                        {
                            lastEsc = -10000;
                            Control.Cancel("Esc pressed twice");
                            Program.EventAsync("esc_esc", null);
                        }
                        else lastEsc = now;
                    }
                    else lastEsc = -10000;
                    if (!(KeepFocus && OwnForeground())) Person("key");
                }
            }
            return Native.CallNextHookEx(IntPtr.Zero, code, w, l);
        }

        static IntPtr Mouse(int code, IntPtr w, IntPtr l)
        {
            if (code >= 0)
            {
                var m = (Native.MSLL)Marshal.PtrToStructure(l, typeof(Native.MSLL));
                if (Tags.Claim(m.extra)) SeenOwn();
                else
                {
                    int msg = w.ToInt32();
                    if (msg == 0x200)
                    {
                        // Ignore sensor jitter: count as takeover only past 8 px within half a second.
                        long now = clock.ElapsedMilliseconds;
                        if (now - anchorAt > 500) { Native.GetCursorPos(out anchor); anchorAt = now; }
                        if (Math.Abs(m.pt.X - anchor.X) + Math.Abs(m.pt.Y - anchor.Y) > 8) { anchorAt = -10000; Person("mouse"); }
                    }
                    else if (msg == 0x201 || msg == 0x204 || msg == 0x207 || msg == 0x20A || msg == 0x20B || msg == 0x20E) Person("mouse");
                }
            }
            return Native.CallNextHookEx(IntPtr.Zero, code, w, l);
        }
    }

    // SKD-EXT-005 as observed live in Skydive (L04, 30 Dec): a fresh random dwExtraInfo tag for every SendInput call, and the
    // hooks accept a tag only for as many events as it was issued for. A program that reads one of SPIDY's events cannot
    // reuse its tag to make its own input look like SPIDY's (with a fixed per-run tag it could, for the rest of the run).
    /// <summary>Anti-spoofing tags for dwExtraInfo (Deep Audit F9). Was System.Random seeded from 32 bits with a 24-bit tag
    /// space, so a process watching input could predict the next tag. Now 56 bits from the OS CSPRNG under a fixed 0x53 top byte.</summary>
    static class SecureTags
    {
        static readonly System.Security.Cryptography.RandomNumberGenerator rng = System.Security.Cryptography.RandomNumberGenerator.Create();
        static readonly byte[] buf = new byte[8];
        public static ulong Next()
        {
            lock (buf) { ulong v; do { rng.GetBytes(buf); v = BitConverter.ToUInt64(buf, 0) & 0x00FFFFFFFFFFFFFFUL; } while (v == 0); return 0x5300000000000000UL | v; }
        }
    }

    static class Tags
    {
        static readonly object gate = new object();
        static readonly Dictionary<ulong, int> live = new Dictionary<ulong, int>();
        static readonly Queue<KeyValuePair<ulong, long>> order = new Queue<KeyValuePair<ulong, long>>();
        static readonly Stopwatch clock = Stopwatch.StartNew();
        const long TTL = 2000; // a tag older than this is dead, used up or not
        public static UIntPtr Issue(int events)
        {
            lock (gate)
            {
                ulong t; do { t = SecureTags.Next(); } while (live.ContainsKey(t) || t == Native.Tag.ToUInt64());
                Expire(); live[t] = events; order.Enqueue(new KeyValuePair<ulong, long>(t, clock.ElapsedMilliseconds)); Last = t;
                return new UIntPtr(t);
            }
        }
        public static ulong Last; // tests only
        static void Expire() { long now = clock.ElapsedMilliseconds; while (order.Count > 0 && (now - order.Peek().Value > TTL || order.Count > 512)) live.Remove(order.Dequeue().Key); }
        public static void Revoke(UIntPtr t) { lock (gate) live.Remove(t.ToUInt64()); }
        public static bool Claim(UIntPtr extra)
        {
            ulong t = extra.ToUInt64(); if (t == 0) return false;
            lock (gate)
            {
                Expire(); int n; if (!live.TryGetValue(t, out n)) return false;
                if (n <= 1) live.Remove(t); else live[t] = n - 1;
                return true;
            }
        }
    }

    static class Input
    {
        static readonly Dictionary<string, ushort> Named = new Dictionary<string, ushort>(StringComparer.OrdinalIgnoreCase) {
            {"ctrl",0x11},{"control",0x11},{"shift",0x10},{"alt",0x12},{"win",0x5B},{"cmd",0x5B},{"super",0x5B},{"meta",0x5B},
            {"enter",0x0D},{"return",0x0D},{"tab",0x09},{"esc",0x1B},{"escape",0x1B},{"space",0x20},{"backspace",0x08},{"back",0x08},
            {"del",0x2E},{"delete",0x2E},{"insert",0x2D},{"ins",0x2D},{"home",0x24},{"end",0x23},{"pageup",0x21},{"pgup",0x21},{"pagedown",0x22},{"pgdn",0x22},
            {"left",0x25},{"up",0x26},{"right",0x27},{"down",0x28},{"capslock",0x14},{"printscreen",0x2C},{"menu",0x5D},{"apps",0x5D},
            {"plus",0xBB},{"minus",0xBD},{"volumeup",0xAF},{"volumedown",0xAE},{"volumemute",0xAD},{"playpause",0xB3}};
        static readonly HashSet<ushort> Extended = new HashSet<ushort> { 0x2E, 0x2D, 0x24, 0x23, 0x21, 0x22, 0x25, 0x26, 0x27, 0x28, 0x5B, 0x5D, 0x2C, 0xAF, 0xAE, 0xAD, 0xB3 };
        static readonly ushort[] Mods = { 0x10, 0x11, 0x12, 0x5B, 0x5C };

        [ThreadStatic] public static bool Releasing;
        static bool Ours(Native.INPUT i) { return (i.type == 0 ? i.u.mi.dwExtraInfo : i.u.ki.dwExtraInfo) == Native.Tag; }
        static void Send(params Native.INPUT[] list)
        {
            bool ours = list.Length > 0 && Ours(list[0]);
            UIntPtr tag = UIntPtr.Zero;
            if (ours)
            {
                int budget = 0;
                foreach (var it in list) budget += it.type == 0 && (it.u.mi.dwFlags & 0x0001) != 0 && (it.u.mi.dwFlags & 0x1FFE) != 0 ? 2 : 1;
                tag = Tags.Issue(budget);
                for (int j = 0; j < list.Length; j++) { if (list[j].type == 0) list[j].u.mi.dwExtraInfo = tag; else list[j].u.ki.dwExtraInfo = tag; }
            }
            bool confirm = ours && Hooks.Installed; long target = confirm ? Hooks.OwnSeen + list.Length : 0;
            if (ours) Hooks.BeforeInject();
            if (Native.SendInput((uint)list.Length, list, Marshal.SizeOf(typeof(Native.INPUT))) != list.Length)
            {
                if (ours) { Hooks.InjectFailed(); Tags.Revoke(tag); }
                throw new HelperException("input_blocked", "Windows refused the input. The window in front may be running as administrator, or the PC is locked.");
            }
            if (ours) Timing.Injected(Releasing);
            // GB-02: the hooks must see the input within 500 ms. Releasing never throws (it runs in finally blocks).
            if (confirm && !Hooks.WaitSeen(target, 500) && !Releasing)
            {
                // UIPI dropped it (a window above SPIDY's integrity level): the hooks are fine, so say why and do not reinstall.
                { string why = Program.HigherUnderInput(); if (why != null) throw new HelperException("elevated_window", "\"" + why + "\" runs as administrator, so Windows blocked SPIDY's input and the step was stopped."); }
                Hooks.Reinstall();
                Program.Event("hooks_lost", new Dictionary<string, object> { { "reason", "input not acknowledged within 500 ms" }, { "reinstalling", true } });
                throw new HelperException("not_acknowledged", "Windows did not confirm SPIDY's input, so the step was stopped.");
            }
        }
        static Native.INPUT M(uint flags, int dx, int dy, uint data, bool person)
        {
            var i = new Native.INPUT(); i.type = 0;
            i.u.mi.dx = dx; i.u.mi.dy = dy; i.u.mi.mouseData = data; i.u.mi.dwFlags = flags; i.u.mi.dwExtraInfo = person ? UIntPtr.Zero : Native.Tag; return i;
        }
        static Native.INPUT K(ushort vk, ushort scan, uint flags, bool person)
        {
            var i = new Native.INPUT(); i.type = 1;
            i.u.ki.wVk = vk; i.u.ki.wScan = scan; i.u.ki.dwFlags = flags; i.u.ki.dwExtraInfo = person ? UIntPtr.Zero : Native.Tag; return i;
        }
        public static void Key(ushort vk, bool down, bool person)
        {
            uint f = down ? 0u : 2u; if (Extended.Contains(vk)) f |= 1u;
            Send(K(vk, (ushort)Native.MapVirtualKey(vk, 0), f, person));
        }
        public static void MoveTo(int x, int y, bool person)
        {
            int vx = Native.GetSystemMetrics(76), vy = Native.GetSystemMetrics(77), vw = Native.GetSystemMetrics(78), vh = Native.GetSystemMetrics(79);
            // +half a pixel so the round trip through 0..65535 lands on the pixel asked for.
            int nx = (int)Math.Round(((x - vx) + 0.5) * 65536.0 / vw), ny = (int)Math.Round(((y - vy) + 0.5) * 65536.0 / vh);
            Send(M(0x8000 | 0x4000 | 0x2000 | 0x0001, nx, ny, 0, person)); // M4: MOVE_NOCOALESCE, as Skydive (every point reaches drawing apps)
        }
        // M1: SendInput button flags act on the PHYSICAL buttons. With "swap primary and secondary buttons" on (left-handed
        // setting) the physical right button is the logical left one, so SPIDY's "left" must be sent as the right button.
        public static volatile bool TestSwap; // tests only: behave as if the buttons were swapped
        static string Physical(string b) { bool sw = TestSwap || Native.GetSystemMetrics(23) != 0; return !sw ? b : b == "left" ? "right" : b == "right" ? "left" : b; }
        static uint Flag(string phys, bool down) { return phys == "right" ? (down ? 0x8u : 0x10u) : phys == "middle" ? (down ? 0x20u : 0x40u) : (down ? 0x2u : 0x4u); }
        static int Vk(string phys) { return phys == "right" ? 0x02 : phys == "middle" ? 0x04 : 0x01; }
        public static void Button(string b, bool down)
        {
            string ph = Physical(b);
            Send(M(Flag(ph, down), 0, 0, 0, false));
            Settle(ph, down);
        }
        // M2 (Skydive D-06): after a press the button must read as down; after a release it is polled every 2 ms until it is
        // up (500 ms), and the release is sent once more if it is still down. A press that never registers stops the step.
        static void Settle(string ph, bool down)
        {
            var sw = Stopwatch.StartNew();
            while (sw.ElapsedMilliseconds < 500) { if (((Native.GetAsyncKeyState(Vk(ph)) & 0x8000) != 0) == down) return; Thread.Sleep(2); }
            if (down) { if (!Releasing) throw new HelperException("button_not_down", "Windows did not register the mouse press, so the step was stopped."); return; }
            Send(M(Flag(ph, false), 0, 0, 0, false)); // still down: release again
        }
        // GB-01b: the press and release carry the target position in the same event (MOVE|ABSOLUTE|button), so nothing that
        // moves the cursor between the arrival check and the press can make the click land anywhere else.
        public static void ButtonAt(string b, bool down, int x, int y)
        {
            string ph = Physical(b); uint f = Flag(ph, down);
            int vx = Native.GetSystemMetrics(76), vy = Native.GetSystemMetrics(77), vw = Native.GetSystemMetrics(78), vh = Native.GetSystemMetrics(79);
            int nx = (int)Math.Round(((x - vx) + 0.5) * 65536.0 / vw), ny = (int)Math.Round(((y - vy) + 0.5) * 65536.0 / vh);
            Send(M(0x8000 | 0x4000 | 0x2000 | 0x0001 | f, nx, ny, 0, false));
            Settle(ph, down);
        }
        public static void Glide(long epoch, int x, int y, double speed)
        {
            Native.POINT p; Native.GetCursorPos(out p);
            double dist = Math.Sqrt(Math.Pow(x - p.X, 2) + Math.Pow(y - p.Y, 2));
            // Skydive L05b (balanced preset): logarithmic timing, measured 40 ms at 100 px, 108 ms at 600 px, 152 ms at
            // 1,500 px (fit 53·ln(1+d/90), rmse 8 ms). Its binary: "Ordinary moves … use logarithmic timing" (REA ev_f5b1659f).
            int ms = (int)Math.Min(650, 53.0 * Math.Log(1 + dist / 90.0) / Math.Max(0.2, speed));
            if (dist > 2)
            {
                var sw = Stopwatch.StartNew();
                while (true)
                {
                    double t = Math.Min(1.0, sw.ElapsedMilliseconds / (double)Math.Max(1, ms));
                    double e = t < 0.5 ? 4 * t * t * t : 1 - Math.Pow(-2 * t + 2, 3) / 2;
                    Control.Check(epoch);
                    MoveTo((int)Math.Round(p.X + (x - p.X) * e), (int)Math.Round(p.Y + (y - p.Y) * e), false);
                    if (t >= 1.0) break;
                    Thread.Sleep(8);
                }
            }
            else MoveTo(x, y, false);
        }
        // GB-01: before pressing, the physical cursor must be on the target. If it is not (a clamp, a DPI rounding, another
        // program moving it), the move is sent again with back-off 10, 20, 40… ms, 500 ms in all; then the step fails.
        public static void Arrive(long epoch, int x, int y)
        {
            int wait = 10, spent = 0;
            while (true)
            {
                Native.POINT q; Native.GetCursorPos(out q);
                if (Math.Abs(q.X - x) <= 1 && Math.Abs(q.Y - y) <= 1) return;
                if (spent >= 500) throw new HelperException("pointer_not_at_target", "The pointer did not reach (" + x + "," + y + "); it is at (" + q.X + "," + q.Y + "), so nothing was clicked.");
                Control.Check(epoch); MoveTo(x, y, false);
                int s = Math.Min(wait, 500 - spent); Control.Sleep(epoch, s); spent += s; wait *= 2;
            }
        }
        public static void Click(long epoch, string button, int count, int x, int y)
        {
            for (int i = 0; i < count; i++)
            {
                Control.Check(epoch);
                Control.Hold(button); ButtonAt(button, true, x, y);
                try { Control.Sleep(epoch, 34); } finally { ButtonAt(button, false, x, y); Control.Unhold(button); } // held 33–36 ms (L05b)
                if (i + 1 < count) Control.Sleep(epoch, 55);
            }
        }
        public static void Drag(long epoch, int x1, int y1, int x2, int y2, double speed)
        {
            Glide(epoch, x1, y1, speed); Control.Sleep(epoch, 33); Arrive(epoch, x1, y1); // M3: press only where the drag starts
            Control.Hold("left"); ButtonAt("left", true, x1, y1);
            bool arrived = false;
            try
            {
                // Skydive: "hold the mouse button, send one timed move to the destination …, then release. Skydive
                // interpolates the path" (REA ev_f5b1659f). Measured L05b: ≈4.8 px/ms, 11–139 ms per stroke. A straight,
                // evenly timed path; every point is sent (MOVE_NOCOALESCE), so drop targets still see the drag threshold pass.
                Control.Sleep(epoch, 15);
                double dist = Math.Sqrt(Math.Pow(x2 - x1, 2) + Math.Pow(y2 - y1, 2));
                int ms = (int)Math.Max(10, Math.Min(900, dist / (4.8 * Math.Max(0.2, speed))));
                var sw = Stopwatch.StartNew();
                while (true)
                {
                    Control.Check(epoch);
                    double t = Math.Min(1.0, sw.ElapsedMilliseconds / (double)ms);
                    MoveTo((int)Math.Round(x1 + (x2 - x1) * t), (int)Math.Round(y1 + (y2 - y1) * t), false);
                    if (t >= 1.0) break;
                    Thread.Sleep(5);
                }
                Arrive(epoch, x2, y2); arrived = true; Control.Sleep(epoch, 20);
            }
            finally
            {
                // M3: release exactly at the end point; after a failure, release where the pointer is (never drag further).
                bool was = Releasing; Releasing = true;
                try { if (arrived) ButtonAt("left", false, x2, y2); else Button("left", false); } finally { Releasing = was; Control.Unhold("left"); }
            }
        }
        public static void Scroll(long epoch, int dx, int dy)
        {
            int left = Math.Abs(dy), wheel = dy > 0 ? -120 : 120;
            while (left > 0) { Control.Check(epoch); int s = Math.Min(120, left); Send(M(0x800, 0, 0, unchecked((uint)(Math.Sign(wheel) * s)), false)); left -= s; Control.Sleep(epoch, 18); }
            left = Math.Abs(dx); wheel = dx > 0 ? 120 : -120;
            while (left > 0) { Control.Check(epoch); int s = Math.Min(120, left); Send(M(0x1000, 0, 0, unchecked((uint)(Math.Sign(wheel) * s)), false)); left -= s; Control.Sleep(epoch, 18); }
        }
        // Characters go one at a time with a pause: a single burst loses and repeats characters in Windows 11 Notepad.
        public static int Type(long epoch, string text, int delay, Func<string> moved)
        {
            NoPersonModifiers();
            int n = 0;
            // Every line break becomes one explicit Enter (Deep Audit F8): a lone \r, NEL and U+2028/2029 are not sent as raw
            // characters that some apps also treat as Enter. The gate judges all of them as Enter before they get here.
            text = text.Replace("\r\n", "\n").Replace('\r', '\n').Replace('\u0085', '\n').Replace('\u2028', '\n').Replace('\u2029', '\n');
            for (int i = 0; i < text.Length; i++)
            {
                Control.Check(epoch);
                { string why = moved(); if (why != null) throw new HelperException("focus_changed", why + " after " + n + " characters, so typing stopped."); }
                char c = text[i];
                if (c == '\n') Tap(0x0D);
                else if (c == '\t') Tap(0x09);
                else if (char.IsHighSurrogate(c) && i + 1 < text.Length)
                {
                    char d = text[++i];
                    Send(K(0, c, 4, false), K(0, d, 4, false), K(0, c, 6, false), K(0, d, 6, false));
                }
                else TypeChar(c);
                n++;
                Control.Sleep(epoch, delay);
            }
            return n;
        }
        static void Tap(ushort vk) { Key(vk, true, false); Key(vk, false, false); }
        // A character the keyboard layout has is sent as real key presses (with Shift when needed). Unicode packets
        // (VK_PACKET) are read by some apps (Windows 11 Notepad, WinUI) only when they process the message, so when the
        // app falls behind, later characters replace earlier ones ("Hello World" became "Hello rrrld"). A key press carries
        // its own key, and Shift state is checked in order with the messages, so it types the same however slow the app is.
        // Characters the layout lacks (Tamil, emoji, AltGr-only) still go as Unicode packets.
        static void TypeChar(char c)
        {
            short s = Native.VkKeyScan(c); int vk = s & 0xFF, mods = (s >> 8) & 0xFF;
            if (s == -1 || vk == 0xFF || (mods & ~1) != 0) { Send(K(0, c, 4, false), K(0, c, 6, false)); return; }
            bool shift = (mods & 1) != 0;
            if (char.IsLetter(c) && (Native.GetKeyState(0x14) & 1) != 0) shift = !shift; // Caps Lock is on: Shift gives the other case
            ushort v = (ushort)vk, sc = (ushort)Native.MapVirtualKey(v, 0), ss = (ushort)Native.MapVirtualKey(0x10, 0);
            // Shift gets its own moment before and after the key: sent in one batch, WinUI apps sometimes read the key before Shift.
            if (shift) { Send(K(0x10, ss, 0, false)); Thread.Sleep(8); Send(K(v, sc, 0, false), K(v, sc, 2, false)); Thread.Sleep(8); Send(K(0x10, ss, 2, false)); }
            else Send(K(v, sc, 0, false), K(v, sc, 2, false));
        }
        public static ushort Parse(string name)
        {
            ushort vk;
            if (Named.TryGetValue(name, out vk)) return vk;
            if (name.Length == 1)
            {
                char c = char.ToUpperInvariant(name[0]);
                if ((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')) return c;
                short s = Native.VkKeyScan(name[0]); if (s != -1) return (ushort)(s & 0xFF);
            }
            int f; if ((name[0] == 'f' || name[0] == 'F') && int.TryParse(name.Substring(1), out f) && f >= 1 && f <= 24) return (ushort)(0x6F + f);
            throw new HelperException("bad_key", "Unknown key: " + name);
        }
        static void NoPersonModifiers()
        {
            foreach (var m in Mods) if ((Native.GetAsyncKeyState(m) & 0x8000) != 0 && !Held(m))
                throw new HelperException("modifier_held", "A modifier key is being held down on the keyboard.");
            // GB-06: any other key held by the person (or stuck down) would mix into SPIDY's typing. Mouse buttons (1, 2, 4,
            // 5, 6) and keys SPIDY itself holds are skipped; 0x07 and 0xFF are not real keys.
            for (int vk = 0x08; vk < 0xFF; vk++)
            {
                if (Array.IndexOf(Mods, (ushort)vk) >= 0 || Held((ushort)vk)) continue;
                if ((Native.GetAsyncKeyState(vk) & 0x8000) != 0)
                    throw new HelperException("key_held", "A key (code 0x" + vk.ToString("X2") + ") is being held down on the keyboard, so nothing was typed.");
            }
        }
        static bool Held(ushort vk) { return Control.IsHeld(vk); }
        public static void Press(long epoch, IList<string> keys, bool person)
        {
            if (!person) NoPersonModifiers();
            var vks = keys.Select(k => Parse(k)).ToList();
            var down = new List<ushort>();
            try
            {
                foreach (var vk in vks) { if (!person) { Control.Check(epoch); Control.Hold(vk); } Key(vk, true, person); down.Add(vk); Thread.Sleep(12); }
            }
            finally { down.Reverse(); foreach (var vk in down) { Key(vk, false, person); Control.Unhold(vk); } }
        }
    }

    static class Windows
    {
        public static string Title(IntPtr h) { var s = new StringBuilder(512); Native.GetWindowText(h, s, 512); return s.ToString(); }
        public static string Class(IntPtr h) { var s = new StringBuilder(256); Native.GetClassName(h, s, 256); return s.ToString(); }
        public static string ProcessName(uint pid) { try { return Process.GetProcessById((int)pid).ProcessName; } catch { return ""; } }
        public static Native.RECT Rect(IntPtr h)
        {
            Native.RECT r; if (Native.DwmGetWindowRect(h, 9, out r, 16) != 0) Native.GetWindowRect(h, out r); return r;
        }
        public static IntPtr Root(IntPtr h) { return Native.GetAncestor(h, 2); }
        public static bool Listed(IntPtr h)
        {
            if (!Native.IsWindowVisible(h)) return false;
            int cloaked; if (Native.DwmGetWindowAttribute(h, 14, out cloaked, 4) == 0 && cloaked != 0) return false;
            // An open drop-down or context menu is its own untitled tool window: listed (marked "menu") so a menu opening can be seen.
            if (IsPopupMenu(h)) return true;
            int ex = Native.GetWindowLong(h, -20);
            if ((ex & 0x80) != 0 && (ex & 0x40000) == 0) return false;
            if (Title(h).Length == 0) return false;
            string c = Class(h); return c != "Progman" && c != "WorkerW" && c != "Shell_TrayWnd";
        }
        // Popup menus. Win32 menus (context menus, menu-bar drop-downs) are top-level windows of class #32768. XAML apps (Windows 11
        // Notepad's File menu: class Microsoft.UI.Content.PopupWindowSiteBridge, title "Pop-upHost") show menu flyouts in windowed popups of these classes, which also host tooltips and other
        // flyouts: such a popup counts as a menu only when UI Automation finds a Menu or MenuItem in it (asked once per window; a
        // "no" is asked again after 400 ms, as a flyout fills in after it is shown).
        static readonly HashSet<string> XamlPopupClasses = new HashSet<string> { "Xaml_WindowedPopupClass", "Microsoft.UI.Content.PopupWindowSiteBridge" };
        static readonly Dictionary<long, Tuple<bool, long>> PopupCache = new Dictionary<long, Tuple<bool, long>>();
        public static bool IsPopupMenu(IntPtr h)
        {
            string c = Class(h); if (c == "#32768") return true;
            if (!XamlPopupClasses.Contains(c)) return false; // titled "Pop-upHost" (Windows 11 Notepad) or untitled
            long now = Environment.TickCount, key = h.ToInt64(); Tuple<bool, long> hit;
            lock (PopupCache) if (PopupCache.TryGetValue(key, out hit) && (hit.Item1 || now - hit.Item2 < 400)) return hit.Item1;
            bool menu = false;
            try
            {
                var cond = new OrCondition(new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Menu), new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.MenuItem));
                menu = AutomationElement.FromHandle(h).FindFirst(TreeScope.Subtree, cond) != null;
            }
            catch (Exception) { }
            lock (PopupCache) { if (PopupCache.Count > 64) PopupCache.Clear(); PopupCache[key] = Tuple.Create(menu, now); }
            return menu;
        }
        /** The open popup menus (see IsPopupMenu), optionally only those of one process. */
        public static List<IntPtr> PopupMenus(int pid)
        {
            var res = new List<IntPtr>();
            Native.EnumWindows(delegate(IntPtr h, IntPtr l)
            {
                uint wp; Native.GetWindowThreadProcessId(h, out wp);
                if ((pid == 0 || (int)wp == pid) && Native.IsWindowVisible(h) && IsPopupMenu(h)) { var r = Rect(h); if (r.Right - r.Left > 2 && r.Bottom - r.Top > 2) res.Add(h); }
                return true;
            }, IntPtr.Zero);
            return res;
        }
        static readonly Dictionary<uint, string> ExeCache = new Dictionary<uint, string>();
        /** Full path of the process image (PROCESS_QUERY_LIMITED_INFORMATION works for most processes); "" when denied. */
        public static string ExePath(uint pid)
        {
            lock (ExeCache) { string c; if (ExeCache.TryGetValue(pid, out c)) return c; }
            string path = ""; IntPtr ph = Native.OpenProcess(0x1000, false, pid);
            if (ph != IntPtr.Zero) { try { var sb = new StringBuilder(1024); int n = sb.Capacity; if (Native.QueryFullProcessImageName(ph, 0, sb, ref n)) path = sb.ToString(); } finally { Native.CloseHandle(ph); } }
            lock (ExeCache) { if (ExeCache.Count > 512) ExeCache.Clear(); ExeCache[pid] = path; } return path;
        }
        // WDA_MONITOR / WDA_EXCLUDEFROMCAPTURE: the window shows black or is missing in any screen picture (Skydive imports
        // GetWindowDisplayAffinity; REA, 30 Dec).
        static bool CaptureHidden(IntPtr h) { uint a; return Native.GetWindowDisplayAffinity(h, out a) && a != 0; }
        public static Dictionary<string, object> Describe(IntPtr h)
        {
            uint pid; Native.GetWindowThreadProcessId(h, out pid);
            var r = Rect(h);
            // The monitor the window is mostly on (MONITOR_DEFAULTTONEAREST), and whether it covers that monitor completely.
            var mi = new Native.MONITORINFOEX(); mi.cbSize = Marshal.SizeOf(typeof(Native.MONITORINFOEX));
            bool hasMon = Native.GetMonitorInfo(Native.MonitorFromWindow(h, 2), ref mi); var m = mi.rcMonitor;
            bool iconic = Native.IsIconic(h), full = hasMon && !iconic && r.Left <= m.Left && r.Top <= m.Top && r.Right >= m.Right && r.Bottom >= m.Bottom;
            return new Dictionary<string, object> {
                {"hwnd", h.ToInt64()}, {"title", Title(h)}, {"process", ProcessName(pid)}, {"pid", (int)pid}, {"className", Class(h)},
                {"minimized", iconic}, {"foreground", h == Native.GetForegroundWindow()}, {"captureHidden", CaptureHidden(h)},
                {"rect", new int[] { r.Left, r.Top, r.Right - r.Left, r.Bottom - r.Top }},
                {"exe", ExePath(pid)}, {"maximized", Native.IsZoomed(h)}, {"fullscreen", full}, {"visible", Native.IsWindowVisible(h)},
                {"monitor", hasMon ? mi.szDevice : ""}, {"menu", IsPopupMenu(h)},
                // Owner window (GW_OWNER, 0 = none): a dialog or popup is owned by the window it belongs to. Hung: Windows'
                // own "not responding" test (no message processed for 5 s).
                {"owner", Native.GetWindow(h, 4).ToInt64()}, {"hung", Native.IsHungAppWindow(h)} };
        }
        public static List<object> List(HashSet<int> skip)
        {
            var res = new List<object>();
            Native.EnumWindows(delegate(IntPtr h, IntPtr l)
            {
                uint pid; Native.GetWindowThreadProcessId(h, out pid);
                if (Listed(h) && !skip.Contains((int)pid)) res.Add(Describe(h));
                return true;
            }, IntPtr.Zero);
            return res;
        }
        public static bool Focus(IntPtr h)
        {
            if (!Native.IsWindow(h)) throw new HelperException("no_window", "That window has closed.");
            if (Native.IsIconic(h)) Native.ShowWindow(h, 9);
            for (int i = 0; i < 4; i++)
            {
                IntPtr fg = Native.GetForegroundWindow(); if (Root(fg) == h) return true;
                uint pid, me = Native.GetCurrentThreadId(), other = Native.GetWindowThreadProcessId(fg, out pid);
                bool joined = other != 0 && other != me && Native.AttachThreadInput(me, other, true);
                try { Native.BringWindowToTop(h); Native.SetForegroundWindow(h); }
                finally { if (joined) Native.AttachThreadInput(me, other, false); }
                Thread.Sleep(60);
                if (Root(Native.GetForegroundWindow()) == h) return true;
            }
            try { AutomationElement.FromHandle(h).SetFocus(); } catch { }
            Thread.Sleep(80);
            return Root(Native.GetForegroundWindow()) == h;
        }
        // Every monitor: physical bounds and work area, effective DPI (scale = dpi / 96) and rotation in degrees.
        public static List<object> Monitors()
        {
            var res = new List<object>();
            Native.EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, delegate(IntPtr h, IntPtr hdc, ref Native.RECT r, IntPtr d)
            {
                var mi = new Native.MONITORINFOEX(); mi.cbSize = Marshal.SizeOf(typeof(Native.MONITORINFOEX));
                Native.GetMonitorInfo(h, ref mi);
                uint dx = 96, dy = 96; try { Native.GetDpiForMonitor(h, 0, out dx, out dy); } catch (Exception) { }
                var dm = new Native.DEVMODE(); dm.dmSize = (short)Marshal.SizeOf(typeof(Native.DEVMODE));
                int rotation = Native.EnumDisplaySettings(mi.szDevice, -1, ref dm) ? dm.dmDisplayOrientation * 90 : 0;
                var b = mi.rcMonitor; var w = mi.rcWork;
                res.Add(new Dictionary<string, object> {
                    { "device", mi.szDevice }, { "primary", (mi.dwFlags & 1) != 0 },
                    { "rect", new int[] { b.Left, b.Top, b.Right - b.Left, b.Bottom - b.Top } }, { "work", new int[] { w.Left, w.Top, w.Right - w.Left, w.Bottom - w.Top } },
                    { "dpi", (int)dx }, { "scale", dx / 96.0 }, { "rotation", rotation }, { "hz", dm.dmDisplayFrequency } });
                return true;
            }, IntPtr.Zero);
            return res;
        }
        public static List<object> Apps()
        {
            var res = new List<object>();
            Type t = Type.GetTypeFromProgID("Shell.Application");
            dynamic shell = Activator.CreateInstance(t);
            dynamic folder = shell.NameSpace("shell:AppsFolder");
            foreach (dynamic item in folder.Items()) res.Add(new Dictionary<string, object> { { "name", (string)item.Name }, { "id", (string)item.Path } });
            // GB-13: a browser installed without a Start-menu entry (seen on this PC: Chrome and Edge) is still registered
            // under App Paths. Only these well-known names are added, and only when the Start list lacks them.
            var names = new HashSet<string>(res.Select(r => ((string)((Dictionary<string, object>)r)["name"]).ToLowerInvariant()));
            foreach (var kv in AppPathBrowsers)
                if (!names.Contains(kv.Value.ToLowerInvariant()) && AppPath(kv.Key) != null) res.Add(new Dictionary<string, object> { { "name", kv.Value }, { "id", "apppath:" + kv.Key } });
            return res;
        }
        /** The browser Windows opens web links with (the https UserChoice ProgId), as an App Paths exe name; "" when unknown. */
        public static string DefaultBrowser()
        {
            using (var k = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\Shell\Associations\UrlAssociations\https\UserChoice"))
            {
                string id = k == null ? "" : (k.GetValue("ProgId") as string ?? "");
                return id.StartsWith("ChromeHTML") ? "chrome.exe" : id.StartsWith("MSEdgeHTM") ? "msedge.exe" : id.StartsWith("FirefoxURL") ? "firefox.exe" : id.StartsWith("BraveHTML") ? "brave.exe" : "";
            }
        }
        public static readonly Dictionary<string, string> AppPathBrowsers = new Dictionary<string, string> {
            { "chrome.exe", "Google Chrome" }, { "msedge.exe", "Microsoft Edge" }, { "firefox.exe", "Mozilla Firefox" }, { "brave.exe", "Brave" } };
        /** The executable Windows registered for `exe` under App Paths, only if it exists in Program Files or the user's local app folder. */
        public static string AppPath(string exe)
        {
            if (!AppPathBrowsers.ContainsKey(exe)) return null;
            foreach (var hive in new[] { Microsoft.Win32.Registry.CurrentUser, Microsoft.Win32.Registry.LocalMachine })
            {
                using (var k = hive.OpenSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\" + exe))
                {
                    var v = k == null ? null : (k.GetValue("") as string ?? "").Trim().Trim('"');
                    if (string.IsNullOrEmpty(v) || !File.Exists(v) || !string.Equals(Path.GetFileName(v), exe, StringComparison.OrdinalIgnoreCase)) continue;
                    string full = Path.GetFullPath(v);
                    var roots = new[] { Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData) }
                        .Where(r => !string.IsNullOrEmpty(r)).Select(r => r.TrimEnd('\\') + "\\");
                    if (roots.Any(r => full.StartsWith(r, StringComparison.OrdinalIgnoreCase))) return full;
                }
            }
            return null;
        }
    }

    static class Uia
    {
        // Element ids stay valid for the last few snapshots of EACH lane. Before, every snapshot replaced the ids of the one
        // before, so the observer's background reads would void the ids the running plan clicks by (and a drawing could
        // never be followed after the next look). An id from an older view still has to be on screen to be used (Get).
        class Gen { public int Id; public bool Background; public Dictionary<string, AutomationElement> Refs; }
        static readonly List<Gen> gens = new List<Gen>();
        const int KeepPerLane = 24; // a checked drawing plan runs up to 16 steps on one view (was 8: ids expired mid-plan)
        static int generation;
        public static int Generations { get { lock (gens) return gens.Count; } }

        // A snapshot being built. On its deadline the caller takes what has been read so far, and the walk is told to stop.
        public class SnapState
        {
            public readonly List<object> List = new List<object>(), Secure = new List<object>();
            public readonly Dictionary<string, AutomationElement> Refs = new Dictionary<string, AutomationElement>();
            public volatile bool Stop; public int Finished; public int Gen; public bool Background; public readonly Stopwatch Clock = Stopwatch.StartNew();
        }
        // Stores the ids and builds the reply, once: whichever of the walk or the deadline gets here first.
        public static Dictionary<string, object> Finish(SnapState st, bool cut, bool timedOut)
        {
            if (Interlocked.Exchange(ref st.Finished, 1) == 1) return null;
            List<object> list, secure; Dictionary<string, AutomationElement> refs;
            lock (st) { list = new List<object>(st.List); secure = new List<object>(st.Secure); refs = new Dictionary<string, AutomationElement>(st.Refs); }
            lock (gens)
            {
                gens.Add(new Gen { Id = st.Gen, Background = st.Background, Refs = refs });
                gens.Sort((a, b) => a.Id.CompareTo(b.Id));
                foreach (bool lane in new[] { false, true })
                {
                    var mine = gens.Where(g => g.Background == lane).ToList();
                    for (int i = 0; i < mine.Count - KeepPerLane; i++) gens.Remove(mine[i]);
                }
            }
            var r = new Dictionary<string, object> { { "elements", list }, { "secure", secure }, { "truncated", cut || timedOut }, { "ms", st.Clock.ElapsedMilliseconds } };
            if (timedOut) r["timedOut"] = true;
            return r;
        }
        static readonly HashSet<ControlType> Useful = new HashSet<ControlType> {
            ControlType.Button, ControlType.CheckBox, ControlType.ComboBox, ControlType.DataItem, ControlType.Document, ControlType.Edit, ControlType.Hyperlink,
            ControlType.ListItem, ControlType.MenuItem, ControlType.RadioButton, ControlType.Slider, ControlType.Spinner, ControlType.SplitButton, ControlType.TabItem,
            ControlType.TreeItem, ControlType.Text, ControlType.HeaderItem };

        static CacheRequest Cache()
        {
            var c = new CacheRequest(); c.TreeScope = TreeScope.Element; c.AutomationElementMode = AutomationElementMode.Full;
            c.Add(AutomationElement.NameProperty); c.Add(AutomationElement.ControlTypeProperty); c.Add(AutomationElement.BoundingRectangleProperty);
            c.Add(AutomationElement.IsEnabledProperty); c.Add(AutomationElement.IsPasswordProperty); c.Add(AutomationElement.IsOffscreenProperty);
            c.Add(AutomationElement.HasKeyboardFocusProperty); c.Add(AutomationElement.AutomationIdProperty);
            c.Add(AutomationElement.IsKeyboardFocusableProperty);
            c.Add(ValuePattern.Pattern); c.Add(TogglePattern.Pattern); c.Add(SelectionItemPattern.Pattern); c.Add(InvokePattern.Pattern); c.Add(ExpandCollapsePattern.Pattern);
            return c;
        }

        // ---- names Windows gives no source for ------------------------------------------------------------------------
        // Controls of supported apps with NO name in UI Automation, MSAA or a label (checked 28 Dec 2026), keyed by process
        // image and AutomationId. Kept to the minimum: each entry is one known, permanent control.
        static readonly Dictionary<string, string> KnownNames = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase) {
            { "excel.exe|13", "Name Box" }, { "excel.exe|1001", "Name Box" } };
        // ---- spreadsheet grids ------------------------------------------------------------------------------------------
        static readonly Regex CellName = new Regex(@"^([A-Z]{1,3})([1-9][0-9]{0,6})$", RegexOptions.Compiled);
        static int ColIndex(string c) { int n = 0; foreach (char ch in c) n = n * 26 + (ch - 'A' + 1); return n; }
        static string ColName(int n) { var s = ""; while (n > 0) { int m = (n - 1) % 26; s = (char)('A' + m) + s; n = (n - 1) / 26; } return s; }
        // A spreadsheet grid (A1-style cell names) exposes only the cells that hold something, so "type in B5" has nothing
        // to point at. The empty cells next to the data are added: one row below each column, one column right of each row,
        // and the corner, placed by the columns' and rows' own measured positions. The selected cell (the grid's selection)
        // is marked. Added cells are "inferred" (value "" means empty): acted on by place, never claimed as read.
        static void InferGridCells(SnapState st, AutomationElement grid, System.Windows.Rect gr, int gen, int max)
        {
            var cells = new List<Dictionary<string, object>>();
            lock (st) foreach (var o in st.List) { var d = o as Dictionary<string, object>; if (d == null || (string)d["role"] != "DataItem" || !CellName.IsMatch((string)d["name"])) continue; var r = (int[])d["rect"]; if (r[0] >= gr.Left - 2 && r[1] >= gr.Top - 2 && r[0] + r[2] <= gr.Right + 2 && r[1] + r[3] <= gr.Bottom + 2) cells.Add(d); }
            var selected = new HashSet<string>();
            try { foreach (AutomationElement s in ((SelectionPattern)grid.GetCurrentPattern(SelectionPattern.Pattern)).Current.GetSelection()) selected.Add(s.Current.Name); } catch (Exception) { }
            foreach (var d in cells) if (selected.Contains((string)d["name"])) d["state"] = "Selected";
            if (cells.Count == 0) return;
            var cols = new SortedDictionary<int, int[]>(); var rows = new SortedDictionary<int, int[]>(); var have = new HashSet<string>();
            foreach (var d in cells) { var m = CellName.Match((string)d["name"]); var r = (int[])d["rect"]; int c = ColIndex(m.Groups[1].Value), rw = int.Parse(m.Groups[2].Value); cols[c] = new[] { r[0], r[2] }; rows[rw] = new[] { r[1], r[3] }; have.Add((string)d["name"]); }
            int lastC = cols.Keys.Max(), lastR = rows.Keys.Max(); var lc = cols[lastC]; var lr = rows[lastR];
            var add = new List<Tuple<int, int, int[]>>();
            foreach (var c in cols) add.Add(Tuple.Create(c.Key, lastR + 1, new[] { c.Value[0], lr[0] + lr[1], c.Value[1], lr[1] }));
            foreach (var r in rows) add.Add(Tuple.Create(lastC + 1, r.Key, new[] { lc[0] + lc[1], r.Value[0], lc[1], r.Value[1] }));
            add.Add(Tuple.Create(lastC + 1, lastR + 1, new[] { lc[0] + lc[1], lr[0] + lr[1], lc[1], lr[1] }));
            foreach (var a in add)
            {
                string name = ColName(a.Item1) + a.Item2; var r = a.Item3; if (have.Contains(name) || r[0] + r[2] > gr.Right + 2 || r[1] + r[3] > gr.Bottom + 2) continue; have.Add(name);
                lock (st)
                {
                    if (st.List.Count >= max) return;
                    var d = new Dictionary<string, object> { { "id", gen + "." + st.List.Count }, { "role", "DataItem" }, { "name", name }, { "rect", r }, { "enabled", true }, { "value", "" }, { "inferred", true } };
                    if (selected.Contains(name)) d["state"] = "Selected";
                    st.List.Add(d);
                }
            }
        }

        public static SnapState Begin(bool background) { return new SnapState { Gen = Interlocked.Increment(ref generation), Background = background }; }

        // Only where the password fields of a window are, for masking a picture: one provider-side search for
        // IsPassword=true, caching the bounding rectangle alone. Far cheaper than the full walk (no names, roles or patterns),
        // so a window that just came to the front can be captured masked at once; the full read follows separately.
        public static Dictionary<string, object> Passwords(IntPtr hwnd)
        {
            var sw = Stopwatch.StartNew(); var secure = new List<object>();
            var root = AutomationElement.FromHandle(hwnd);
            var c = new CacheRequest(); c.TreeScope = TreeScope.Element; c.AutomationElementMode = AutomationElementMode.None; c.Add(AutomationElement.BoundingRectangleProperty);
            AutomationElementCollection found;
            using (c.Activate()) found = root.FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.IsPasswordProperty, true));
            foreach (AutomationElement e in found)
            {
                var r = (System.Windows.Rect)e.GetCachedPropertyValue(AutomationElement.BoundingRectangleProperty);
                if (!r.IsEmpty && r.Width > 0 && r.Height > 0) secure.Add(new int[] { (int)r.X, (int)r.Y, (int)r.Width, (int)r.Height });
            }
            return new Dictionary<string, object> { { "secure", secure }, { "ms", sw.ElapsedMilliseconds } };
        }
        // The open popup menus (all, or one process's) with their items, for seeing that a menu opened and what it offers.
        public static List<object> Menus(int pid)
        {
            var res = new List<object>();
            foreach (var h in Windows.PopupMenus(pid))
            {
                uint wp; Native.GetWindowThreadProcessId(h, out wp); var r = Windows.Rect(h); var items = new List<object>();
                try
                {
                    foreach (AutomationElement e in AutomationElement.FromHandle(h).FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.MenuItem)))
                        try
                        {
                            var c = e.Current; if (c.IsOffscreen) continue; var b = c.BoundingRectangle; if (b.IsEmpty) continue;
                            items.Add(new Dictionary<string, object> { { "name", Cut(c.Name, 120) }, { "rect", new int[] { (int)b.X, (int)b.Y, (int)b.Width, (int)b.Height } }, { "enabled", c.IsEnabled } });
                            if (items.Count >= 60) break;
                        }
                        catch (Exception) { }
                }
                catch (Exception) { }
                res.Add(new Dictionary<string, object> { { "hwnd", h.ToInt64() }, { "pid", (int)wp }, { "className", Windows.Class(h) }, { "rect", new int[] { r.Left, r.Top, r.Right - r.Left, r.Bottom - r.Top } }, { "items", items } });
            }
            return res;
        }
        public static Dictionary<string, object> Snapshot(IntPtr hwnd, int max, int budgetMs, SnapState st)
        {
            var list = st.List; var secure = st.Secure; var refs = st.Refs;
            bool cut = false; int gen = st.Gen;
            var sw = st.Clock;
            var bounds = Windows.Rect(hwnd);
            var queue = new Queue<AutomationElement>(); var grids = new List<Tuple<AutomationElement, System.Windows.Rect>>();
            uint wpid; Native.GetWindowThreadProcessId(hwnd, out wpid); string image = Path.GetFileName(Windows.ExePath(wpid) ?? "");
            using (Cache().Activate())
            {
                AutomationElement root;
                try { root = AutomationElement.FromHandle(hwnd); } catch (Exception) { throw new HelperException("no_window", "That window has closed."); }
                // An open popup menu of the same process (a drop-down from the menu bar, a context menu) is a separate top-level
                // window, outside this window's tree: it is read first, the menu then its items, as it is what the person is choosing
                // from. Its items are searched for directly: a XAML popup nests them under hidden, off-screen hosts.
                foreach (var m in Windows.PopupMenus((int)wpid))
                    try
                    {
                        var me = AutomationElement.FromHandle(m); var mr = Windows.Rect(m);
                        string mid = gen + "." + list.Count;
                        var md = new Dictionary<string, object> { {"id", mid}, {"role", "Menu"}, {"name", Cut(me.Cached.Name, 120)},
                            {"rect", new int[] { mr.Left, mr.Top, mr.Right - mr.Left, mr.Bottom - mr.Top }}, {"enabled", true}, {"popup", true} };
                        lock (st) { refs[mid] = me; list.Add(md); }
                        foreach (AutomationElement e in me.FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.MenuItem)))
                            try
                            {
                                var info = e.Cached; var r = info.BoundingRectangle; if (info.IsOffscreen || r.IsEmpty || r.Width < 2 || r.Height < 2) continue;
                                string id = gen + "." + list.Count; object pat;
                                var d = new Dictionary<string, object> { {"id", id}, {"role", "MenuItem"}, {"name", Cut(info.Name, 120)},
                                    {"rect", new int[] { (int)r.X, (int)r.Y, (int)r.Width, (int)r.Height }}, {"enabled", info.IsEnabled} };
                                if (info.AutomationId.Length > 0 && info.AutomationId.Length < 60) d["automationId"] = info.AutomationId;
                                if (e.TryGetCachedPattern(TogglePattern.Pattern, out pat)) try { d["state"] = ((TogglePattern)e.GetCurrentPattern(TogglePattern.Pattern)).Current.ToggleState.ToString(); } catch { }
                                lock (st) { refs[id] = e; list.Add(d); }
                                if (list.Count >= max) break;
                            }
                            catch (Exception) { }
                    }
                    catch (Exception) { }
                queue.Enqueue(root);
                // Breadth first by level: a deep tree that runs out of time still yields the window's main controls.
                while (queue.Count > 0)
                {
                    if (st.Stop || sw.ElapsedMilliseconds > budgetMs || list.Count >= max) { cut = true; break; }
                    AutomationElementCollection kids;
                    try { kids = queue.Dequeue().FindAll(TreeScope.Children, Condition.TrueCondition); } catch (Exception) { continue; }
                    foreach (AutomationElement e in kids)
                    {
                        if (st.Stop) break;
                        try
                        {
                            var info = e.Cached; var r = info.BoundingRectangle;
                            if (info.IsPassword && !r.IsEmpty)
                                lock (st) secure.Add(new int[] { (int)r.X, (int)r.Y, (int)r.Width, (int)r.Height });
                            // Off screen: skipped, except containers that hold visible items. A tree view's hidden root item (Explorer's
                            // navigation pane: an invisible "Desktop" item with Home, Downloads, This PC… under it) has no rectangle but
                            // visible children, so it is walked into without being listed.
                            if (info.IsOffscreen && info.ControlType != ControlType.Pane && info.ControlType != ControlType.Group) { if (info.ControlType == ControlType.TreeItem && r.IsEmpty) queue.Enqueue(e); continue; }
                            if (!info.IsPassword) queue.Enqueue(e);
                            if (r.IsEmpty || r.Width < 2 || r.Height < 2) continue;
                            if (r.Right <= bounds.Left || r.Bottom <= bounds.Top || r.Left >= bounds.Right || r.Top >= bounds.Bottom) continue;
                            var type = info.ControlType;
                            if (type == ControlType.DataGrid) grids.Add(Tuple.Create(e, r));
                            bool useful = Useful.Contains(type) || info.IsPassword;
                            object pat;
                            if (!useful && (type == ControlType.Group || type == ControlType.Custom || type == ControlType.Pane || type == ControlType.Image) && info.Name.Length > 0
                                && e.TryGetCachedPattern(InvokePattern.Pattern, out pat)) useful = true;
                            // A drawing surface (Paint: Group "Using Brush tool on Canvas") is where drags go: keep it although it has no pattern.
                            if (!useful && (type == ControlType.Group || type == ControlType.Custom || type == ControlType.Pane || type == ControlType.Image)
                                && info.Name.IndexOf("canvas", StringComparison.OrdinalIgnoreCase) >= 0 && r.Width >= 100 && r.Height >= 100) useful = true;
                            if (!useful) continue;
                            if (type == ControlType.Text && info.Name.Trim().Length == 0) continue;
                            string id = gen + "." + list.Count, name = info.Name;
                            // Unnamed in every source Windows offers: a known name (see KnownNames).
                            if (name.Trim().Length == 0) { string k; if (info.AutomationId.Length > 0 && KnownNames.TryGetValue(image + "|" + info.AutomationId, out k)) name = k; }
                            var d = new Dictionary<string, object> {
                                {"id", id}, {"role", type.ProgrammaticName.Replace("ControlType.", "")}, {"name", Cut(name, 120)},
                                {"rect", new int[] { (int)r.X, (int)r.Y, (int)r.Width, (int)r.Height }}, {"enabled", info.IsEnabled} };
                            if (info.AutomationId.Length > 0 && info.AutomationId.Length < 60) d["automationId"] = info.AutomationId;
                            if (info.HasKeyboardFocus) d["focused"] = true;
                            if (info.IsPassword) d["password"] = true;
                            // Hyperlink: browsers expose the link's address as its value (resolve.ts tells a video link from a channel link by it).
                            // DataItem: a spreadsheet cell (Excel's grid) or a data grid row: its value is the cell's content.
                            else if ((type == ControlType.Edit || type == ControlType.ComboBox || type == ControlType.Document || type == ControlType.Spinner || type == ControlType.Hyperlink || type == ControlType.DataItem) && e.TryGetCachedPattern(ValuePattern.Pattern, out pat))
                                try { d["value"] = Cut(((ValuePattern)e.GetCurrentPattern(ValuePattern.Pattern)).Current.Value, 300); } catch { }
                            // Editors that keep their text behind TextPattern only (Windows 11 Notepad's document, rich edits): without this,
                            // SPIDY saw an empty field, retyped the same text and could not confirm it on the screen (L04 comparison, 30 Dec).
                            if (!info.IsPassword && (type == ControlType.Document || type == ControlType.Edit) && !(d.ContainsKey("value") && ((string)d["value"]).Length > 0))
                                try { object tp; if (e.TryGetCurrentPattern(TextPattern.Pattern, out tp)) d["value"] = Cut(((TextPattern)tp).DocumentRange.GetText(300), 300); } catch { }
                            if (e.TryGetCachedPattern(TogglePattern.Pattern, out pat)) try { d["state"] = ((TogglePattern)e.GetCurrentPattern(TogglePattern.Pattern)).Current.ToggleState.ToString(); } catch { }
                            else if (e.TryGetCachedPattern(SelectionItemPattern.Pattern, out pat)) try { if (((SelectionItemPattern)e.GetCurrentPattern(SelectionItemPattern.Pattern)).Current.IsSelected) d["state"] = "Selected"; } catch { }
                            lock (st) { refs[id] = e; list.Add(d); }
                        }
                        catch (ElementNotAvailableException) { }
                        catch (COMException) { }
                        catch (InvalidOperationException) { }
                    }
                }
            }
            if (!st.Stop) foreach (var g in grids) try { InferGridCells(st, g.Item1, g.Item2, gen, max + 24); } catch (Exception) { }
            // The deadline may have taken the partial result already; then this late finish is dropped.
            return Finish(st, cut, false);
        }

        static string Cut(string s, int n) { if (s == null) return ""; s = s.Replace("\r", " ").Replace("\n", " "); return s.Length > n ? s.Substring(0, n) + "\u2026" : s; }

        static AutomationElement Get(string id)
        {
            AutomationElement e = null; int g; int dot = id.IndexOf('.');
            lock (gens)
            {
                var gen = dot > 0 && int.TryParse(id.Substring(0, dot), out g) ? gens.FirstOrDefault(x => x.Id == g) : null;
                if (gen == null || !gen.Refs.TryGetValue(id, out e)) throw new HelperException("stale_target", "That control is from an older view of the screen.");
            }
            try { var _ = e.Current.ControlType; } catch (ElementNotAvailableException) { throw new HelperException("stale_target", "That control is no longer there."); }
            return e;
        }
        public static int[] Rect(string id) { var r = Get(id).Current.BoundingRectangle; if (r.IsEmpty) throw new HelperException("stale_target", "That control is not on screen."); return new int[] { (int)r.X, (int)r.Y, (int)r.Width, (int)r.Height }; }

        public static string Invoke(string id)
        {
            var e = Get(id); object p;
            if (!e.Current.IsEnabled) throw new HelperException("disabled", "That control is disabled.");
            if (e.Current.IsPassword) throw new HelperException("secure_field", "That is a password field. Please fill it in yourself.");
            if (e.TryGetCurrentPattern(InvokePattern.Pattern, out p)) { ((InvokePattern)p).Invoke(); return "invoke"; }
            if (e.TryGetCurrentPattern(TogglePattern.Pattern, out p)) { ((TogglePattern)p).Toggle(); return "toggle"; }
            if (e.TryGetCurrentPattern(SelectionItemPattern.Pattern, out p)) { ((SelectionItemPattern)p).Select(); return "select"; }
            if (e.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out p))
            {
                var x = (ExpandCollapsePattern)p; if (x.Current.ExpandCollapseState == ExpandCollapseState.Expanded) x.Collapse(); else x.Expand(); return "expand";
            }
            throw new HelperException("no_pattern", "That control has no accessible action.");
        }
        public static string SetValue(string id, string text)
        {
            var e = Get(id); object p;
            if (e.Current.IsPassword) throw new HelperException("secure_field", "That is a password field. Please fill it in yourself.");
            if (!e.TryGetCurrentPattern(ValuePattern.Pattern, out p) || ((ValuePattern)p).Current.IsReadOnly) throw new HelperException("no_pattern", "That control does not accept text directly.");
            ((ValuePattern)p).SetValue(text);
            return ((ValuePattern)p).Current.Value;
        }
        public static void Focus(string id) { try { Get(id).SetFocus(); } catch (InvalidOperationException) { throw new HelperException("no_pattern", "That control cannot take the keyboard."); } }

        // The focused element, asked for right before typing. A password field, or one we cannot classify quickly, is reported as such.
        public static Dictionary<string, object> Focused()
        {
            Dictionary<string, object> res = null;
            var t = new Thread(delegate()
            {
                try
                {
                    var e = AutomationElement.FocusedElement; if (e == null) return; var c = e.Current; var r = c.BoundingRectangle; object p; string v = null;
                    if (!c.IsPassword && e.TryGetCurrentPattern(ValuePattern.Pattern, out p)) v = ((ValuePattern)p).Current.Value; if (v == null && !c.IsPassword && e.TryGetCurrentPattern(TextPattern.Pattern, out p)) v = ((TextPattern)p).DocumentRange.GetText(2001);
                    res = new Dictionary<string, object> { { "role", c.ControlType.ProgrammaticName.Replace("ControlType.", "") }, { "name", Cut(c.Name, 120) }, { "password", c.IsPassword }, { "value", v == null ? null : Cut(v, 2000) },
                        { "rect", r.IsEmpty ? null : new int[] { (int)r.X, (int)r.Y, (int)r.Width, (int)r.Height } } };
                }
                catch (Exception) { }
            });
            t.IsBackground = true; t.Start(); t.Join(900);
            return res ?? new Dictionary<string, object> { { "role", "Unknown" }, { "name", "" }, { "password", false }, { "unknown", true } };
        }
    }

    /// <summary>
    /// The SPIDY link pipe (Deep Audit F5). Node cannot give a named pipe an explicit DACL, so the helper owns it:
    /// - the DACL is protected and grants GENERIC_ALL to this Windows user's SID only (no Everyone, no other users);
    /// - the first instance uses FILE_FLAG_FIRST_PIPE_INSTANCE, so a pipe someone squatted makes start fail instead of
    ///   letting SPIDY serve (or talk to) a stranger's pipe; PIPE_REJECT_REMOTE_CLIENTS keeps it local;
    /// - the name is random per session (chosen by the main process and kept in a file only this user can read);
    /// - at most MaxConnections clients at once (one extra instance stays listening so the name is never free, and a
    ///   client over the limit is told "busy" and dropped); each line is capped; an idle client is disconnected.
    /// Lines are relayed to the main process as "link" events; the main process checks the token and answers with link.send.
    /// </summary>
    static class Link
    {
        [StructLayout(LayoutKind.Sequential)] struct SECURITY_ATTRIBUTES { public int nLength; public IntPtr lpSecurityDescriptor; public int bInheritHandle; }
        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern Microsoft.Win32.SafeHandles.SafePipeHandle CreateNamedPipe(string name, uint openMode, uint pipeMode, uint maxInstances, uint outBuf, uint inBuf, uint timeout, ref SECURITY_ATTRIBUTES sa);
        [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool ConvertStringSecurityDescriptorToSecurityDescriptor(string sddl, uint revision, out IntPtr sd, IntPtr size);
        [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr p);
        [DllImport("kernel32.dll", SetLastError = true)] static extern bool GetNamedPipeClientProcessId(Microsoft.Win32.SafeHandles.SafePipeHandle pipe, out uint pid);
        const uint PIPE_ACCESS_DUPLEX = 0x3, FILE_FLAG_OVERLAPPED = 0x40000000, FILE_FLAG_FIRST_PIPE_INSTANCE = 0x00080000, PIPE_REJECT_REMOTE_CLIENTS = 0x8;
        public const int MaxConnections = 4, MaxLine = 64000;
        static readonly object gate = new object();
        static readonly ConcurrentDictionary<int, System.IO.Pipes.NamedPipeServerStream> conns = new ConcurrentDictionary<int, System.IO.Pipes.NamedPipeServerStream>();
        static ManualResetEvent stopping; static Thread acceptor; static string current; static int next, idleMs = 30000;
        public static int Busy, Idle, TooLong;

        public static string Sddl { get { string sid = System.Security.Principal.WindowsIdentity.GetCurrent().User.Value; return "O:" + sid + "G:" + sid + "D:P(A;;GA;;;" + sid + ")"; } }

        static Microsoft.Win32.SafeHandles.SafePipeHandle Create(string path, bool first)
        {
            IntPtr sd; if (!ConvertStringSecurityDescriptorToSecurityDescriptor(Sddl, 1, out sd, IntPtr.Zero)) throw new HelperException("link", "Could not build the pipe's permissions (error " + Marshal.GetLastWin32Error() + ").");
            try
            {
                var sa = new SECURITY_ATTRIBUTES { nLength = Marshal.SizeOf(typeof(SECURITY_ATTRIBUTES)), lpSecurityDescriptor = sd, bInheritHandle = 0 };
                return CreateNamedPipe(path, PIPE_ACCESS_DUPLEX | FILE_FLAG_OVERLAPPED | (first ? FILE_FLAG_FIRST_PIPE_INSTANCE : 0), PIPE_REJECT_REMOTE_CLIENTS, (uint)(MaxConnections + 1), 65536, 65536, 0, ref sa);
            }
            finally { LocalFree(sd); }
        }

        public static object Start(string name, int idle)
        {
            if (!Regex.IsMatch(name ?? "", "^spidy-computer-[0-9a-f]{32}$")) throw new HelperException("bad_request", "The link name must be spidy-computer- and 32 random hex digits.");
            lock (gate)
            {
                Stop();
                idleMs = Math.Max(500, Math.Min(idle, 600000));
                string path = @"\\.\pipe\" + name;
                var h = Create(path, true);
                if (h.IsInvalid) { int e = Marshal.GetLastWin32Error(); h.Dispose(); throw new HelperException("link_taken", "The SPIDY link could not start: another program already holds that pipe name (error " + e + ")."); }
                current = name; stopping = new ManualResetEvent(false); Busy = Idle = TooLong = 0;
                var stop = stopping; acceptor = new Thread(delegate() { Accept(path, h, stop); }); acceptor.IsBackground = true; acceptor.Start();
                return new Dictionary<string, object> { { "pipe", path }, { "sddl", Sddl }, { "maxConnections", MaxConnections }, { "idleMs", idleMs }, { "maxLine", MaxLine } };
            }
        }

        static void Accept(string path, Microsoft.Win32.SafeHandles.SafePipeHandle first, ManualResetEvent stop)
        {
            var h = first;
            while (!stop.WaitOne(0))
            {
                if (h == null) { h = Create(path, false); if (h.IsInvalid) { h.Dispose(); h = null; if (stop.WaitOne(100)) return; continue; } }
                var s = new System.IO.Pipes.NamedPipeServerStream(System.IO.Pipes.PipeDirection.InOut, true, false, h); h = null;
                try
                {
                    var ar = s.BeginWaitForConnection(null, null);
                    if (WaitHandle.WaitAny(new WaitHandle[] { ar.AsyncWaitHandle, stop }) == 1) { s.Dispose(); return; }
                    s.EndWaitForConnection(ar);
                }
                catch (Exception) { s.Dispose(); continue; }
                if (conns.Count >= MaxConnections)
                {
                    Interlocked.Increment(ref Busy);
                    try { var b = Encoding.UTF8.GetBytes("{\"id\":null,\"ok\":false,\"error\":\"busy\"}\n"); s.Write(b, 0, b.Length); s.Flush(); } catch (Exception) { }
                    s.Dispose(); continue; // close without DisconnectNamedPipe: that would discard the unread "busy" reply
                }
                int id = Interlocked.Increment(ref next); conns[id] = s;
                var t = new Thread(delegate() { Serve(id, s, stop); }); t.IsBackground = true; t.Start();
            }
            if (h != null) h.Dispose();
        }

        static void Serve(int id, System.IO.Pipes.NamedPipeServerStream s, ManualResetEvent stop)
        {
            uint pid = 0; try { GetNamedPipeClientProcessId(s.SafePipeHandle, out pid); } catch (Exception) { }
            Program.Event("link", new Dictionary<string, object> { { "conn", id }, { "open", true }, { "pid", (long)pid } });
            var buf = new byte[8192]; var line = new MemoryStream();
            try
            {
                while (!stop.WaitOne(0) && s.IsConnected)
                {
                    var task = s.ReadAsync(buf, 0, buf.Length);
                    if (WaitHandle.WaitAny(new WaitHandle[] { ((IAsyncResult)task).AsyncWaitHandle, stop }, idleMs) != 0)
                    { if (!stop.WaitOne(0)) Interlocked.Increment(ref Idle); break; }
                    int n = task.Result; if (n <= 0) break;
                    for (int k = 0; k < n; k++)
                    {
                        if (buf[k] == (byte)'\n')
                        {
                            string l = Encoding.UTF8.GetString(line.ToArray()).Trim(); line.SetLength(0);
                            if (l.Length > 0) Program.Event("link", new Dictionary<string, object> { { "conn", id }, { "line", l } });
                        }
                        else if (line.Length >= MaxLine) { Interlocked.Increment(ref TooLong); throw new IOException("line too long"); }
                        else line.WriteByte(buf[k]);
                    }
                }
            }
            catch (Exception) { }
            finally { Close(id); }
        }

        public static bool Send(int id, string text)
        {
            System.IO.Pipes.NamedPipeServerStream s; if (!conns.TryGetValue(id, out s)) return false;
            var b = Encoding.UTF8.GetBytes((text ?? "").Replace("\n", " ") + "\n");
            lock (s) { try { s.Write(b, 0, b.Length); s.Flush(); return true; } catch (Exception) { Close(id); return false; } }
        }

        public static bool Close(int id)
        {
            System.IO.Pipes.NamedPipeServerStream s; if (!conns.TryRemove(id, out s)) return false;
            // CloseHandle, not DisconnectNamedPipe: a reply already written stays readable, and a blocked read on this handle ends.
            s.Dispose(); Program.Event("link", new Dictionary<string, object> { { "conn", id }, { "closed", true } }); return true;
        }

        public static bool Stop()
        {
            lock (gate)
            {
                if (stopping == null) return false;
                stopping.Set(); foreach (var id in conns.Keys.ToArray()) Close(id);
                if (acceptor != null) acceptor.Join(2000);
                stopping = null; acceptor = null; current = null; return true;
            }
        }

        public static object Info() { return new Dictionary<string, object> { { "running", current != null }, { "name", current ?? "" }, { "connections", conns.Count }, { "busy", Busy }, { "idle", Idle }, { "tooLong", TooLong } }; }
    }

    static class Program
    {
        static readonly BlockingCollection<string> outbox = new BlockingCollection<string>();
        static readonly BlockingCollection<Dictionary<string, object>> actions = new BlockingCollection<Dictionary<string, object>>(), reads = new BlockingCollection<Dictionary<string, object>>(), background = new BlockingCollection<Dictionary<string, object>>();
#if SPIDY_TEST_HOOKS
        // Development and test builds only (scripts/build-native.mjs without --release defines SPIDY_TEST_HOOKS).
        static readonly bool testMode = Environment.GetEnvironmentVariable("SPIDY_TEST_INPUT") == "1";
#else
        // Release builds: the test.* commands are compiled out of reach; no environment variable can turn them on.
        const bool testMode = false;
#endif
        [ThreadStatic] static JavaScriptSerializer js;
        static JavaScriptSerializer Json { get { if (js == null) { js = new JavaScriptSerializer(); js.MaxJsonLength = int.MaxValue; js.RecursionLimit = 200; } return js; } }

        public static void Event(string name, Dictionary<string, object> data)
        {
            var d = data ?? new Dictionary<string, object>(); d["event"] = name; d["epoch"] = Control.Epoch; outbox.Add(Json.Serialize(d));
        }
        // From a hook, serialising must not delay the person's own input.
        public static void EventAsync(string name, Dictionary<string, object> data) { ThreadPool.QueueUserWorkItem(delegate { Event(name, data); }); }

        [MTAThread]
        static int Main(string[] args)
        {
            Native.SetProcessDpiAwarenessContext(new IntPtr(-4));
            Console.OutputEncoding = new UTF8Encoding(false);
            var stdin = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
            var stdout = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)); stdout.AutoFlush = true; stdout.NewLine = "\n";
            var writer = new Thread(delegate() { foreach (var s in outbox.GetConsumingEnumerable()) try { stdout.WriteLine(s); } catch (IOException) { return; } }); writer.IsBackground = true; writer.Start();
            bool hooks = Hooks.Start();
            // Actions run strictly one after another; reads (UIA, windows) have their own lane so observing never waits for an action.
            // Background reads (the observer's periodic UIA snapshots) have a third, low-priority lane, so a slow snapshot never
            // delays a read the executor is waiting on (elementRect, focused).
            // The two read lanes are watched: one held past its limit gets a fresh worker (the old one exits when it returns).
            // The action lane is never restarted (two actions must never run at once); its waits all end on Stop instead.
            StartLane(new Lane { Name = "actions", Q = actions });
            StartLane(new Lane { Name = "reads", Q = reads, Watch = true });
            StartLane(new Lane { Name = "background", Q = background, Watch = true, Priority = ThreadPriority.BelowNormal });
            StartLaneWatchdog();
            // Warm-up: the first cancel used to pay for JIT and serializer set-up on this thread (73-180 ms measured). Parse a
            // request and build the cancel and timing replies once, here, so the first real Stop runs on warm code.
            try
            {
                var warm = Json.Deserialize<Dictionary<string, object>>("{\"id\":0,\"method\":\"cancel\",\"params\":{\"reason\":\"warm\"}}");
                Json.Serialize(new Dictionary<string, object> { { "id", warm["id"] }, { "ok", true }, { "result", new Dictionary<string, object> { { "epoch", Control.Epoch }, { "released", new List<string>() }, { "cancelAt", Timing.CancelAt }, { "lastInjectAt", Timing.LastInjectAt }, { "now", Timing.Now } } }, { "epoch", Control.Epoch } });
                Json.Serialize(TimingInfo()); Str(warm, "method"); Control.Check(Control.Epoch);
                Handle("ping", new Dictionary<string, object>()); Control.ReleaseAll(); // JITs the request switch and the Input class
            }
            catch (Exception) { }
            Event("ready", new Dictionary<string, object> { { "hooks", hooks }, { "version", 2 } });
            string line;
            while ((line = stdin.ReadLine()) != null)
            {
                Dictionary<string, object> req;
                try { req = Json.Deserialize<Dictionary<string, object>>(line); } catch (Exception) { continue; }
                string m = Str(req, "method");
                if (m == "cancel" || m == "takeover" || m == "input.keepFocus" || m == "timing" || m == "foreground" || m == "desktop") Run(req); // never queued
                else if (m.StartsWith("act.")) actions.Add(req);
                else if (Str(req, "lane") == "background") { object po; if (req.TryGetValue("params", out po) && po is Dictionary<string, object>) ((Dictionary<string, object>)po)["_background"] = true; background.Add(req); }
                else reads.Add(req);
            }
            Control.Cancel("the app closed"); Control.ReleaseAll();
            return 0;
        }

        class LaneWorker { public long BusySince = -1; public string Method = ""; }
        class Lane
        {
            public string Name; public BlockingCollection<Dictionary<string, object>> Q; public bool Watch; public ThreadPriority Priority = ThreadPriority.Normal;
            public volatile LaneWorker Current; public int Restarts;
        }
        static readonly List<Lane> lanes = new List<Lane>();
        static readonly Stopwatch laneClock = Stopwatch.StartNew();
        // A read lane held this long by one request is restarted. Reads have their own limits (Bounded, at most 12 s), so
        // this only fires when something outside them blocks. Tests may shorten it.
        static readonly int laneLimitMs = testMode && Environment.GetEnvironmentVariable("SPIDY_TEST_LANE_LIMIT_MS") != null ? int.Parse(Environment.GetEnvironmentVariable("SPIDY_TEST_LANE_LIMIT_MS")) : 15000;
        static void StartLane(Lane l)
        {
            lock (lanes) if (!lanes.Contains(l)) lanes.Add(l);
            var me = new LaneWorker(); l.Current = me;
            var t = new Thread(delegate()
            {
                while (l.Current == me)
                {
                    Dictionary<string, object> r;
                    if (!l.Q.TryTake(out r, 250)) continue;
                    me.Method = Str(r, "method"); Interlocked.Exchange(ref me.BusySince, laneClock.ElapsedMilliseconds);
                    try { Run(r); } finally { Interlocked.Exchange(ref me.BusySince, -1); }
                }
            });
            t.IsBackground = true; t.Priority = l.Priority; t.SetApartmentState(ApartmentState.MTA); t.Start();
        }
        static void StartLaneWatchdog()
        {
            var t = new Thread(delegate()
            {
                while (true)
                {
                    Thread.Sleep(200);
                    Lane[] all; lock (lanes) all = lanes.ToArray();
                    foreach (var l in all)
                    {
                        var w = l.Current; long since = Interlocked.Read(ref w.BusySince);
                        if (!l.Watch || since < 0 || laneClock.ElapsedMilliseconds - since < laneLimitMs) continue;
                        Interlocked.Increment(ref l.Restarts);
                        // Reported before the new worker starts, so the event is always ahead of the replies it sends.
                        Event("lane_restarted", new Dictionary<string, object> { { "lane", l.Name }, { "method", w.Method }, { "stuckMs", laneClock.ElapsedMilliseconds - since } });
                        StartLane(l); // the stuck worker sees it is no longer current and exits once its request returns
                    }
                }
            });
            t.IsBackground = true; t.Start();
        }
        // Accessibility calls given up on (their thread is left behind), and how many of those are still stuck right now.
        static int uiaAbandoned, uiaStuck;
        const int MaxStuck = 16;
        class Job { public volatile bool Abandoned; }
        static void Run(Dictionary<string, object> req)
        {
            object id; req.TryGetValue("id", out id);
            var reply = new Dictionary<string, object> { { "id", id } };
            try { object po; req.TryGetValue("params", out po); reply["result"] = Handle(Str(req, "method"), po as Dictionary<string, object> ?? new Dictionary<string, object>()); reply["ok"] = true; }
            catch (HelperException e) { reply["ok"] = false; reply["error"] = new Dictionary<string, object> { { "code", e.Code }, { "message", e.Message } }; }
            catch (ElementNotAvailableException) { reply["ok"] = false; reply["error"] = new Dictionary<string, object> { { "code", "stale_target" }, { "message", "That control is no longer there." } }; }
            catch (Exception e) { reply["ok"] = false; reply["error"] = new Dictionary<string, object> { { "code", "failed" }, { "message", e.GetType().Name + ": " + e.Message } }; }
            reply["epoch"] = Control.Epoch;
            if (id != null) outbox.Add(Json.Serialize(reply));
        }

        // Runs accessibility or shell work that a hung app can block forever on its own thread, and gives up after `ms`
        // with error "timeout", so neither lane can be held by one app. With an epoch, a stop ends the wait at once
        // ("cancelled"). The call itself cannot be torn down: it is abandoned, and its result, if it ever comes, is dropped.
        static Dictionary<string, object> VisiblePasswords(Dictionary<string, object> p)
        {
            var sw = Stopwatch.StartNew(); int perWindow = Math.Min(2000, Math.Max(100, Int(p, "perWindowMs", 600))), total = Math.Min(8000, Math.Max(200, Int(p, "timeoutMs", 3000)));
            object o; var skip = new HashSet<int>(); if (p.TryGetValue("skipPids", out o) && o is System.Collections.IEnumerable) foreach (var x in (System.Collections.IEnumerable)o) skip.Add(Convert.ToInt32(x));
            int[] region = null; if (p.TryGetValue("region", out o) && o is System.Collections.ArrayList && ((System.Collections.ArrayList)o).Count == 4) region = ((System.Collections.ArrayList)o).Cast<object>().Select(v => Convert.ToInt32(v)).ToArray();
            var handles = new List<IntPtr>(); Native.EnumWindows(delegate(IntPtr h, IntPtr l) { handles.Add(h); return true; }, IntPtr.Zero);
            var secure = new List<object>(); var blind = new List<object>(); int read = 0;
            foreach (var h in handles)
            {
                if (!Native.IsWindowVisible(h) || Native.IsIconic(h)) continue;
                int cloaked; if (Native.DwmGetWindowAttribute(h, 14, out cloaked, 4) == 0 && cloaked != 0) continue;
                uint pid; Native.GetWindowThreadProcessId(h, out pid); if (skip.Contains((int)pid)) continue;
                string cls = Windows.Class(h); if (cls == "Progman" || cls == "WorkerW" || cls == "Shell_TrayWnd" || cls == "Shell_SecondaryTrayWnd") continue;
                var r = Windows.Rect(h); int w = r.Right - r.Left, ht = r.Bottom - r.Top; if (w < 8 || ht < 8) continue;
                if (region != null && (r.Right <= region[0] || r.Left >= region[0] + region[2] || r.Bottom <= region[1] || r.Top >= region[1] + region[3])) continue;
                var whole = new int[] { r.Left, r.Top, w, ht }; int left = total - (int)sw.ElapsedMilliseconds;
                if (left < 50) { blind.Add(whole); continue; }
                try
                {
                    var res = Bounded("passwords", Math.Min(perWindow, left), 0, () => Uia.Passwords(h));
                    foreach (var s in (List<object>)res["secure"]) secure.Add(s); read++;
                }
                catch (Exception) { blind.Add(whole); }
            }
            return new Dictionary<string, object> { { "secure", secure }, { "blind", blind }, { "windows", read + blind.Count }, { "ms", sw.ElapsedMilliseconds } };
        }
        static T Bounded<T>(string what, int ms, long epoch, Func<T> f) { return Bounded(what, ms, epoch, f, null); }
        // `partial`: called instead of failing when the time is up (a snapshot returns what it has read so far).
        static T Bounded<T>(string what, int ms, long epoch, Func<T> f, Func<T> partial)
        {
            ms = Math.Min(12000, Math.Max(100, ms));
            if (Volatile.Read(ref uiaStuck) >= MaxStuck) throw new HelperException("uia_busy", "Too many apps stopped answering accessibility requests; SPIDY is waiting for them to recover.");
            T result = default(T); Exception err = null; var done = new ManualResetEvent(false); var job = new Job();
            var t = new Thread(delegate()
            {
                try { result = f(); } catch (Exception e) { err = e; }
                finally { done.Set(); if (job.Abandoned) Interlocked.Decrement(ref uiaStuck); }
            });
            t.IsBackground = true; t.SetApartmentState(ApartmentState.MTA); t.Start();
            var sw = Stopwatch.StartNew();
            Action abandon = delegate()
            {
                lock (job) { if (job.Abandoned || done.WaitOne(0)) return; job.Abandoned = true; Interlocked.Increment(ref uiaStuck); }
                Interlocked.Increment(ref uiaAbandoned);
                Event("uia_hung", new Dictionary<string, object> { { "what", what }, { "ms", sw.ElapsedMilliseconds }, { "stuck", Volatile.Read(ref uiaStuck) } });
            };
            while (!done.WaitOne(epoch > 0 ? 8 : Math.Max(1, ms - (int)sw.ElapsedMilliseconds)))
            {
                if (epoch > 0) { try { Control.Check(epoch); } catch (HelperException) { abandon(); throw; } }
                if (sw.ElapsedMilliseconds >= ms)
                {
                    abandon();
                    if (partial != null) return partial();
                    throw new HelperException("timeout", "The app did not answer within " + ms + " ms (" + what + "), so SPIDY stopped waiting for it.");
                }
            }
            if (err != null) throw err;
            return result;
        }
        static Dictionary<string, object> TimingInfo()
        {
            return new Dictionary<string, object> {
                { "now", Timing.Now }, { "lastInjectAt", Timing.LastInjectAt }, { "lastReleaseAt", Timing.LastReleaseAt },
                { "cancelAt", Timing.CancelAt }, { "cancelReason", Timing.CancelReason }, { "injected", Timing.Count },
                { "epoch", Control.Epoch }, { "acting", Control.Acting }, { "hooks", Hooks.Installed },
                { "uiaAbandoned", Volatile.Read(ref uiaAbandoned) }, { "uiaStuck", Volatile.Read(ref uiaStuck) }, { "uiaGenerations", Uia.Generations },
                { "laneRestarts", LaneRestarts() } };
        }
        static Dictionary<string, object> LaneRestarts() { var d = new Dictionary<string, object>(); lock (lanes) foreach (var l in lanes) d[l.Name] = Volatile.Read(ref l.Restarts); return d; }

        static string Str(Dictionary<string, object> p, string k) { object v; return p.TryGetValue(k, out v) && v != null ? Convert.ToString(v, CultureInfo.InvariantCulture) : ""; }
        static int Int(Dictionary<string, object> p, string k, int d) { object v; return p.TryGetValue(k, out v) && v != null ? (int)Math.Round(Convert.ToDouble(v, CultureInfo.InvariantCulture)) : d; }
        static long Long(Dictionary<string, object> p, string k) { object v; return p.TryGetValue(k, out v) && v != null ? Convert.ToInt64(v, CultureInfo.InvariantCulture) : 0; }
        static double Dbl(Dictionary<string, object> p, string k, double d) { object v; return p.TryGetValue(k, out v) && v != null ? Convert.ToDouble(v, CultureInfo.InvariantCulture) : d; }

        // When an action is bound to a window, nothing may land anywhere else.
        static void RequirePoint(long hwnd, int x, int y)
        {
            if (hwnd == 0) return;
            IntPtr at = Windows.Root(Native.WindowFromPoint(new Native.POINT { X = x, Y = y })), want = new IntPtr(hwnd);
            if (at == want) return;
            uint a, b; Native.GetWindowThreadProcessId(at, out a); Native.GetWindowThreadProcessId(want, out b);
            if (a != b) throw new HelperException("off_target", "\"" + Windows.Title(at) + "\" is covering that spot, so nothing was clicked.");
        }
        // GB-04: SPIDY's own windows (panel, overlay, workspace) are never a target of SPIDY's injected input, so the agent
        // can never press its own confirmation. The set of own processes comes from main (input.keepFocus pids).
        static bool OwnWindow(IntPtr w)
        {
            if (w == IntPtr.Zero) return false;
            uint pid; Native.GetWindowThreadProcessId(Windows.Root(w), out pid);
            lock (Hooks.Own) return Hooks.Own.Contains(pid);
        }
        static void NotOwnPoint(int x, int y)
        {
            IntPtr w = Native.WindowFromPoint(new Native.POINT { X = x, Y = y });
            if (OwnWindow(w)) throw new HelperException("own_window", "That spot is on SPIDY's own window, so nothing was clicked.");
        }
        static void NotHigherPoint(int x, int y) { NotHigher(Native.WindowFromPoint(new Native.POINT { X = x, Y = y }), "clicked"); }
        static void NotOwnFront()
        {
            IntPtr w = Native.GetForegroundWindow();
            if (OwnWindow(w)) throw new HelperException("own_window", "SPIDY's own window is in front, so nothing was typed.");
            NotHigher(w, "typed");
        }
        // GB-12 (Skydive SKD-EXT-009 "elevated window" check): Windows silently drops input sent to a window of a process that
        // runs at a higher integrity level (UIPI). Refuse up front with a clear reason instead of "clicking" into nothing.
        // After unconfirmed input: was it dropped by UIPI (the window under the cursor or in front runs above SPIDY)?
        public static string HigherUnderInput()
        {
            Native.POINT c; Native.GetCursorPos(out c);
            foreach (IntPtr w in new[] { Native.WindowFromPoint(c), Native.GetForegroundWindow() })
            {
                if (w == IntPtr.Zero) continue; IntPtr r = Windows.Root(w); uint pid; Native.GetWindowThreadProcessId(r, out pid);
                if (OwnIntegrity >= 0 && Integrity(pid) > OwnIntegrity) return Windows.Title(r);
            }
            return null;
        }
        static void NotHigher(IntPtr w, string what)
        {
            if (w == IntPtr.Zero) return;
            uint pid; Native.GetWindowThreadProcessId(Windows.Root(w), out pid);
            int them = Integrity(pid), me = OwnIntegrity;
            if (them > me && me >= 0) throw new HelperException("elevated_window", "\"" + Windows.Title(Windows.Root(w)) + "\" runs as administrator, so Windows does not let SPIDY use it and nothing was " + what + ".");
        }
        static readonly int OwnIntegrity = TokenIntegrity(Native.GetCurrentProcess());
        // Mandatory integrity RID (0x1000 low, 0x2000 medium, 0x3000 high, 0x4000 system), or -1 when it cannot be read.
        public static int Integrity(uint pid)
        {
            IntPtr ph = Native.OpenProcess(0x1000, false, pid); // PROCESS_QUERY_LIMITED_INFORMATION
            if (ph == IntPtr.Zero) return -1;
            try { return TokenIntegrity(ph); } finally { Native.CloseHandle(ph); }
        }
        static int TokenIntegrity(IntPtr process)
        {
            IntPtr tok; if (!Native.OpenProcessToken(process, 0x0008, out tok)) return -1; // TOKEN_QUERY
            try
            {
                int need; Native.GetTokenInformation(tok, 25, IntPtr.Zero, 0, out need); // TokenIntegrityLevel
                if (need <= 0) return -1;
                IntPtr buf = Marshal.AllocHGlobal(need);
                try
                {
                    if (!Native.GetTokenInformation(tok, 25, buf, need, out need)) return -1;
                    IntPtr sid = Marshal.ReadIntPtr(buf); int n = Marshal.ReadByte(Native.GetSidSubAuthorityCount(sid));
                    return n > 0 ? Marshal.ReadInt32(Native.GetSidSubAuthority(sid, (uint)(n - 1))) : -1;
                }
                finally { Marshal.FreeHGlobal(buf); }
            }
            finally { Native.CloseHandle(tok); }
        }
        static bool InFront(long hwnd)
        {
            if (hwnd == 0) return true;
            uint a, b; Native.GetWindowThreadProcessId(Native.GetForegroundWindow(), out a); Native.GetWindowThreadProcessId(new IntPtr(hwnd), out b); return a == b;
        }

        static object Handle(string method, Dictionary<string, object> p)
        {
            switch (method)
            {
                case "ping": return Control.Epoch;
                case "link.start": return Link.Start(Str(p, "name"), Int(p, "idleMs", 30000));
                case "link.send": return Link.Send(Int(p, "conn", 0), Str(p, "line"));
                case "link.close": return Link.Close(Int(p, "conn", 0));
                case "link.stop": return Link.Stop();
                case "link.info": return Link.Info();
                case "cancel":
                    {
                        long e = Control.Cancel(Str(p, "reason")); double at = Timing.CancelAt, last = Timing.LastInjectAt;
                        var r = new Dictionary<string, object> { { "epoch", e }, { "released", Control.ReleaseAll() } };
                        // Stop latency (helper clock, ms): when this cancel took effect, and the last injected event so far.
                        r["cancelAt"] = at; r["lastInjectAt"] = last; r["now"] = Timing.Now; return r;
                    }
                case "timing": return TimingInfo();
                case "input.keepFocus": { var list = p.ContainsKey("pids") ? ((System.Collections.ArrayList)p["pids"]).Cast<object>().Select(o => Convert.ToUInt32(o)).ToList() : new List<uint>(); lock (Hooks.Own) { Hooks.Own.Clear(); foreach (var x in list) Hooks.Own.Add(x); } Hooks.KeepFocus = Str(p, "on") == "True"; return Hooks.KeepFocus; }
                case "takeover": Control.Takeover = Str(p, "enabled") != "False"; return Control.Takeover;
                case "windows":
                    {
                        object s; var skip = new HashSet<int>(); if (p.TryGetValue("skipPids", out s) && s is System.Collections.IEnumerable) foreach (var x in (System.Collections.IEnumerable)s) skip.Add(Convert.ToInt32(x));
                        return Windows.List(skip);
                    }
                // One window by handle, listed or not: null when the handle no longer names a window (closed, or never was).
                case "menus": return Bounded("menus", Int(p, "timeoutMs", 1500), 0, () => Uia.Menus(Int(p, "pid", 0)));
                case "window": { var wh = new IntPtr(Convert.ToInt64(p["hwnd"])); return Native.IsWindow(wh) ? Windows.Describe(wh) : null; }
                case "cursor": { Native.POINT q; Native.GetCursorPos(out q); return new int[] { q.X, q.Y }; }
                case "apps": return Bounded("apps", Int(p, "timeoutMs", 10000), 0, () => Windows.Apps());
                case "monitors": return Windows.Monitors();
                case "elements":
                    {
                        // The walk stops itself at `budgetMs`; a single call that blocks past the deadline (a hung app, a huge
                        // Chromium page) no longer loses everything: what was read by then is returned, marked timedOut.
                        int budget = Int(p, "budgetMs", 1500); var st = Uia.Begin(p.ContainsKey("_background"));
                        return Bounded<Dictionary<string, object>>("elements", Int(p, "timeoutMs", budget + 700), 0,
                            () => Uia.Snapshot(new IntPtr(Long(p, "hwnd")), Int(p, "max", 220), budget, st),
                            () => { st.Stop = true; return Uia.Finish(st, true, true) ?? new Dictionary<string, object> { { "elements", new List<object>() }, { "secure", new List<object>() }, { "truncated", true }, { "timedOut", true }, { "ms", st.Clock.ElapsedMilliseconds } }; });
                    }
                // The handle of the window in front, at once (one user32 call; never queued behind a slow read).
                case "foreground": return Native.GetForegroundWindow().ToInt64();
                case "desktop": return InputDesktop();
                case "defaultBrowser": { string exe = Windows.DefaultBrowser(); return exe == "" ? null : new Dictionary<string, object> { { "exe", exe }, { "name", Windows.AppPathBrowsers[exe] } }; }
                case "passwords": return Bounded("passwords", Int(p, "timeoutMs", 1500), 0, () => Uia.Passwords(new IntPtr(Long(p, "hwnd"))));
                // Every window visible on the captured region, not only the one in front (Deep Audit #8): the password-field
                // rectangles of each, and the whole rectangle of any window that could not be read in time ("blind": the caller
                // blacks it out completely rather than show it unmasked). SPIDY's own windows (skipPids) are left out.
                case "passwords.visible": return VisiblePasswords(p);
                case "elementRect": return Bounded("elementRect", Int(p, "timeoutMs", 1500), 0, () => Uia.Rect(Str(p, "element")));
                case "focused": return Bounded("focused", Int(p, "timeoutMs", 1500), 0, () => Uia.Focused());
                case "test.person":
                    if (!testMode) throw new HelperException("refused", "Only available in tests.");
                    if (Str(p, "kind") == "move") { Native.POINT q; Native.GetCursorPos(out q); for (int i = 1; i <= 6; i++) { Input.MoveTo(q.X + i * 5, q.Y, true); Thread.Sleep(8); } }
                    else if (Str(p, "kind") == "holdKey") { var vk = Input.Parse(Str(p, "keys")); for (int i = 0; i < 6; i++) { Input.Key(vk, true, true); Thread.Sleep(90); } Input.Key(vk, false, true); }
                    else Input.Press(0, Str(p, "keys").Split('+'), true);
                    return true;
                // Tests only. test.slow: an accessibility call that takes `ms` (it goes through Bounded like a real one).
                // test.hang: blocks its lane worker directly, outside Bounded, to exercise the lane watchdog.
                // Tests only. test.pin: another program keeps the cursor at (x,y) for ms (SetCursorPos, which is not input).
                // test.dropAck: the hooks stop acknowledging SPIDY's own events (GB-02 fault injection).
                case "test.pin":
                    {
                        if (!testMode) throw new HelperException("refused", "Only available in tests.");
                        int px = Int(p, "x", 0), py = Int(p, "y", 0), pms = Int(p, "ms", 1000);
                        var pin = new Thread(delegate() { var sw = Stopwatch.StartNew(); while (sw.ElapsedMilliseconds < pms) { Native.SetCursorPos(px, py); Thread.Sleep(1); } });
                        pin.IsBackground = true; pin.Start(); return true;
                    }
                case "test.integrity": { var r = new Dictionary<string, object>(); r["own"] = OwnIntegrity; r["pid"] = Integrity((uint)Long(p, "pid")); return r; }
                // test.forge: another program sends a mouse move carrying a tag SPIDY already used (replay); test.lastTag gives it.
                case "test.lastTag": if (!testMode) throw new HelperException("refused", "Only available in tests."); return Tags.Last.ToString("x16"); // hex: a 64-bit tag does not fit a JavaScript number
                // test.tags: issues n real tags (no input is sent), revokes them, and returns them in hex for the F9 randomness check.
                case "test.tags": { if (!testMode) throw new HelperException("refused", "Only available in tests."); int n = Math.Min(Int(p, "n", 100), 5000); var list = new List<string>(n); for (int k = 0; k < n; k++) { var t = Tags.Issue(1); list.Add(t.ToUInt64().ToString("x16")); Tags.Revoke(t); } return list; }
                case "test.forge":
                    {
                        if (!testMode) throw new HelperException("refused", "Only available in tests.");
                        var i = new Native.INPUT(); i.type = 0; i.u.mi.dx = Int(p, "dx", 30); i.u.mi.dy = Int(p, "dy", 0); i.u.mi.dwFlags = 0x0001; i.u.mi.dwExtraInfo = new UIntPtr(Convert.ToUInt64(Str(p, "extra"), 16));
                        return Native.SendInput(1, new[] { i }, Marshal.SizeOf(typeof(Native.INPUT))) == 1;
                    }
                case "test.swap": if (!testMode) throw new HelperException("refused", "Only available in tests."); Input.TestSwap = Str(p, "on") == "True"; return Input.TestSwap;
                case "test.dropAck": if (!testMode) throw new HelperException("refused", "Only available in tests."); Hooks.TestDropAck = Str(p, "on") == "True"; return Hooks.TestDropAck;
                case "test.slow": if (!testMode) throw new HelperException("refused", "Only available in tests."); return Bounded("test.slow", Int(p, "timeoutMs", 1500), 0, () => { Thread.Sleep(Int(p, "ms", 5000)); return true; });
                case "test.hang": if (!testMode) throw new HelperException("refused", "Only available in tests."); Thread.Sleep(Int(p, "ms", 5000)); return true;
                case "test.moveWindow": if (!testMode) throw new HelperException("refused", "Only available in tests."); return Native.SetWindowPos(new IntPtr(Long(p, "hwnd")), IntPtr.Zero, Int(p, "x", 0), Int(p, "y", 0), 0, 0, 0x1 | 0x4 | 0x10);
                case "test.desktop": if (!testMode) throw new HelperException("refused", "Only available in tests."); TestDesktop = Str(p, "name") == "" ? null : Str(p, "name"); return InputDesktop();
                case "test.closeWindow": if (!testMode) throw new HelperException("refused", "Only available in tests."); return Native.PostMessage(new IntPtr(Long(p, "hwnd")), 0x10, UIntPtr.Zero, IntPtr.Zero);
            }
            if (method.StartsWith("act."))
            {
                long epoch = Long(p, "epoch"); Control.Check(epoch);
                // Skydive: "Input desktop unavailable ... Waiting for the desktop to return." Nothing is sent to the lock screen or a
                // secure prompt; a release always goes (it only lets go of what SPIDY holds).
                if (method != "act.release") { string desk = InputDesktop(); if (desk != "Default") throw new HelperException("desktop_unavailable", "Windows is showing " + (desk == "Winlogon" || desk == null ? "the lock screen or a secure prompt (UAC or Ctrl+Alt+Del)" : "another desktop (" + desk + ")") + ", so SPIDY sent no input. It goes on when that is gone."); }
                Control.Acting = true;
                try { return Act(method.Substring(4), epoch, p); }
                catch (HelperException) { Control.ReleaseAll(); throw; }
                finally { Control.Acting = false; }
            }
            throw new HelperException("unknown_method", method);
        }

        /** The desktop that receives input: "Default" normally, "Winlogon" (or none readable) on the lock screen or a UAC prompt. */
        public static string TestDesktop = null;
        public static string InputDesktop()
        {
            if (TestDesktop != null) return TestDesktop;
            IntPtr d = Native.OpenInputDesktop(0, false, 0x0001 /* DESKTOP_READOBJECTS */); if (d == IntPtr.Zero) return null;
            try { var sb = new StringBuilder(256); int need; return Native.GetUserObjectInformationW(d, 2 /* UOI_NAME */, sb, sb.Capacity * 2, out need) ? sb.ToString() : null; }
            finally { Native.CloseDesktop(d); }
        }
        /** The control with keyboard focus in the thread of a window (GetGUIThreadInfo), as Skydive checks it while typing. */
        public static IntPtr FocusOf(IntPtr w) { uint pid; uint t = Native.GetWindowThreadProcessId(w, out pid); var gi = new Native.GUITHREADINFO(); gi.cbSize = Marshal.SizeOf(typeof(Native.GUITHREADINFO)); return t != 0 && Native.GetGUIThreadInfo(t, ref gi) ? gi.hwndFocus : IntPtr.Zero; }
        static object Act(string kind, long epoch, Dictionary<string, object> p)
        {
            long bound = Long(p, "bound"); double speed = Dbl(p, "speed", 1.0);
            int x = Int(p, "x", 0), y = Int(p, "y", 0);
            switch (kind)
            {
                case "move": Input.Glide(epoch, x, y, speed); return true;
                case "click":
                    NotOwnPoint(x, y); RequirePoint(bound, x, y); NotHigherPoint(x, y); Input.Glide(epoch, x, y, speed); Control.Sleep(epoch, 33); Input.Arrive(epoch, x, y); NotOwnPoint(x, y); RequirePoint(bound, x, y); NotHigherPoint(x, y);
                    Input.Click(epoch, Str(p, "button") == "" ? "left" : Str(p, "button"), Int(p, "count", 1), x, y); return true;
                case "drag":
                    NotOwnPoint(x, y); NotOwnPoint(Int(p, "x2", 0), Int(p, "y2", 0)); NotHigherPoint(x, y); NotHigherPoint(Int(p, "x2", 0), Int(p, "y2", 0));
                    RequirePoint(bound, x, y); RequirePoint(bound, Int(p, "x2", 0), Int(p, "y2", 0));
                    Input.Drag(epoch, x, y, Int(p, "x2", 0), Int(p, "y2", 0), speed); return true;
                case "scroll": NotOwnPoint(x, y); RequirePoint(bound, x, y); NotHigherPoint(x, y); Input.Glide(epoch, x, y, speed); Input.Scroll(epoch, Int(p, "dx", 0), Int(p, "dy", 0)); return true;
                case "type":
                    {
                        NotOwnFront();
                        if (!InFront(bound)) throw new HelperException("focus_changed", "The target window is not in front, so nothing was typed.");
                        // Bounded with the epoch: a Stop during this check ends the wait at once.
                        var f = Bounded("focused", 1500, epoch, () => Uia.Focused()); if ((bool)f["password"]) throw new HelperException("secure_field", "The cursor is in a password field. Please type it yourself.");
                        IntPtr front = Windows.Root(Native.GetForegroundWindow());
                        // The field must stay the same. In the first 3 characters a change only moves the baseline: Excel and data
                        // grids open their editor on the first key (seen in the apps suite, 30 Dec).
                        IntPtr field = FocusOf(Native.GetForegroundWindow()); int checks = 0; uint fgPid; IntPtr layout = Native.GetKeyboardLayout(Native.GetWindowThreadProcessId(Native.GetForegroundWindow(), out fgPid));
                        int n = Input.Type(epoch, Str(p, "text"), Int(p, "delayMs", 14), () => { if (Windows.Root(Native.GetForegroundWindow()) != front) return "Another window came to the front"; uint lp; if (Native.GetKeyboardLayout(Native.GetWindowThreadProcessId(Native.GetForegroundWindow(), out lp)) != layout) return "The keyboard layout changed (characters would come out wrong)"; IntPtr now = FocusOf(Native.GetForegroundWindow()); if (++checks <= 4) { if (now != IntPtr.Zero) field = now; return null; } return field != IntPtr.Zero && now != field ? "The cursor moved to another field" : null; });
                        return new Dictionary<string, object> { { "typed", n } };
                    }
                case "press":
                    NotOwnFront();
                    if (!InFront(bound)) throw new HelperException("focus_changed", "The target window is not in front, so no key was pressed.");
                    Input.Press(epoch, Str(p, "keys").Split(new[] { '+' }, StringSplitOptions.RemoveEmptyEntries), false); return true;
                case "hold":
                    if (Str(p, "key") == "mouse") { NotOwnPoint(Cursor().X, Cursor().Y); RequirePoint(bound, Cursor().X, Cursor().Y); NotHigherPoint(Cursor().X, Cursor().Y); Control.Hold("left"); Input.Button("left", true); }
                    else { ushort vk = Input.Parse(Str(p, "key")); Control.Hold(vk); Input.Key(vk, true, false); } return true;
                case "release": return Control.ReleaseAll();
                case "invoke": return Bounded("invoke", Int(p, "timeoutMs", 1500), epoch, () => Uia.Invoke(Str(p, "element")));
                case "setValue": return Bounded("setValue", Int(p, "timeoutMs", 1500), epoch, () => Uia.SetValue(Str(p, "element"), Str(p, "text")));
                case "focusElement": return Bounded("focusElement", Int(p, "timeoutMs", 1500), epoch, () => { Uia.Focus(Str(p, "element")); return true; });
                case "testSlow": if (!testMode) throw new HelperException("refused", "Only available in tests."); return Bounded("testSlow", Int(p, "timeoutMs", 10000), epoch, () => { Thread.Sleep(Int(p, "ms", 5000)); return true; });
                case "focusWindow": return Bounded("focusWindow", Int(p, "timeoutMs", 3000), epoch, () => Windows.Focus(new IntPtr(Long(p, "hwnd"))));
                case "launch":
                    {
                        // Only an installed app's id from shell:AppsFolder, or a web/mail/settings address. Never a command line.
                        string app = Str(p, "appId"), url = Str(p, "url");
                        if (url != "")
                        {
                            Uri u; if (!Uri.TryCreate(url, UriKind.Absolute, out u) || !new[] { "http", "https", "mailto", "ms-settings" }.Contains(u.Scheme)) throw new HelperException("refused", "Only web, mail and Windows Settings addresses can be opened.");
                            Process.Start(new ProcessStartInfo(u.AbsoluteUri) { UseShellExecute = true });
                        }
                        else
                        {
                            if (app == "" || app.IndexOf('"') >= 0) throw new HelperException("refused", "No such app.");
                            if (app.StartsWith("apppath:"))
                            {
                                // GB-13: the path is looked up again here (never taken from the caller) and started with no arguments.
                                string exe = Windows.AppPath(app.Substring(8)); if (exe == null) throw new HelperException("refused", "No such app.");
                                Process.Start(new ProcessStartInfo(exe) { UseShellExecute = false, WorkingDirectory = Path.GetDirectoryName(exe) });
                                return true;
                            }
                            Process.Start(new ProcessStartInfo("explorer.exe", "\"shell:AppsFolder\\" + app + "\"") { UseShellExecute = false });
                        }
                        return true;
                    }
            }
            throw new HelperException("unknown_method", kind);
        }
        static Native.POINT Cursor() { Native.POINT q; Native.GetCursorPos(out q); return q; }
    }
}
