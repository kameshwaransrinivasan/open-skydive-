# Input-origin recorder (Stage 1 forensic tool).
# Global low-level hooks log, per mouse/keyboard event, whether Windows flagged it as INJECTED (SendInput/software)
# or hardware, plus dwExtraInfo (senders may tag their events). Keyboard events log ONLY down/up + flags: no key codes.
# Mouse moves are coalesced to at most one row per 20 ms per origin class.
# Usage: powershell -NoProfile -File scripts\qa\input-origin-recorder.ps1 -Out <file.csv> [-Seconds 600]
param([Parameter(Mandatory = $true)][string]$Out, [int]$Seconds = 600)
Add-Type -ReferencedAssemblies System.Windows.Forms @"
using System;
using System.IO;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Windows.Forms;
public static class InputOrigin {
  delegate IntPtr Proc(int code, IntPtr w, IntPtr l);
  [StructLayout(LayoutKind.Sequential)] struct MSLL { public int x, y; public uint mouseData, flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct KBLL { public uint vk, scan, flags, time; public IntPtr extra; }
  [DllImport("user32.dll")] static extern IntPtr SetWindowsHookEx(int id, Proc p, IntPtr h, uint t);
  [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr h, int c, IntPtr w, IntPtr l);
  [DllImport("kernel32.dll")] static extern IntPtr GetModuleHandle(string n);
  static StreamWriter sw; static Proc mp, kp; static IntPtr mh, kh;
  static long lastMoveInj = 0, lastMoveHw = 0; static Stopwatch clock = Stopwatch.StartNew();
  static string Name(int m) {
    switch (m) { case 0x200: return "move"; case 0x201: return "ldown"; case 0x202: return "lup"; case 0x204: return "rdown";
      case 0x205: return "rup"; case 0x207: return "mdown"; case 0x208: return "mup"; case 0x20A: return "wheel"; case 0x20E: return "hwheel";
      case 0x100: case 0x104: return "keydown"; case 0x101: case 0x105: return "keyup"; default: return "0x" + m.ToString("X"); }
  }
  static void Row(string kind, int x, int y, uint flags, IntPtr extra, bool injected, bool lowIL) {
    sw.WriteLine(DateTime.Now.ToString("o") + "," + kind + "," + x + "," + y + "," + (injected ? 1 : 0) + "," + (lowIL ? 1 : 0) + ",0x" + flags.ToString("X") + ",0x" + extra.ToInt64().ToString("X"));
  }
  static IntPtr Mouse(int c, IntPtr w, IntPtr l) {
    if (c >= 0) {
      var m = (MSLL)Marshal.PtrToStructure(l, typeof(MSLL)); int msg = w.ToInt32();
      bool inj = (m.flags & 1) != 0, low = (m.flags & 2) != 0;
      bool write = true;
      if (msg == 0x200) { long now = clock.ElapsedMilliseconds; if (inj) { if (now - lastMoveInj < 20) write = false; else lastMoveInj = now; } else { if (now - lastMoveHw < 20) write = false; else lastMoveHw = now; } }
      if (write) Row(Name(msg), m.x, m.y, m.flags, m.extra, inj, low);
    }
    return CallNextHookEx(mh, c, w, l);
  }
  static IntPtr Key(int c, IntPtr w, IntPtr l) {
    if (c >= 0) { var k = (KBLL)Marshal.PtrToStructure(l, typeof(KBLL)); Row(Name(w.ToInt32()), -1, -1, k.flags, k.extra, (k.flags & 0x10) != 0, (k.flags & 0x2) != 0); }
    return CallNextHookEx(kh, c, w, l);
  }
  public static void Run(string path, int seconds) {
    sw = new StreamWriter(path, true); sw.AutoFlush = true; sw.WriteLine("t,event,x,y,injected,lower_il_injected,flags,extra_info");
    mp = Mouse; kp = Key; IntPtr mod = GetModuleHandle(null);
    mh = SetWindowsHookEx(14, mp, mod, 0); kh = SetWindowsHookEx(13, kp, mod, 0);
    var t = new Timer(); t.Interval = seconds * 1000; t.Tick += (s, e) => Application.ExitThread(); t.Start();
    Application.Run();
    UnhookWindowsHookEx(mh); UnhookWindowsHookEx(kh); sw.Close();
  }
}
"@
[InputOrigin]::Run($Out, $Seconds)
