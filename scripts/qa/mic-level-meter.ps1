# Loudness-only microphone meter for timing speech in black-box experiments.
# Stores one RMS dBFS value per 50 ms window with a timestamp. No audio samples are kept or written.
# Usage: powershell -NoProfile -File scripts\qa\mic-level-meter.ps1 -Out <file.csv> [-Seconds 600]
param([Parameter(Mandatory = $true)][string]$Out, [int]$Seconds = 600)
Add-Type @"
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
public static class MicMeter {
  [StructLayout(LayoutKind.Sequential)] struct WAVEFORMATEX { public ushort wFormatTag, nChannels; public uint nSamplesPerSec, nAvgBytesPerSec; public ushort nBlockAlign, wBitsPerSample, cbSize; }
  [StructLayout(LayoutKind.Sequential)] struct WAVEHDR { public IntPtr lpData; public uint dwBufferLength, dwBytesRecorded; public IntPtr dwUser; public uint dwFlags, dwLoops; public IntPtr lpNext, reserved; }
  [DllImport("winmm.dll")] static extern int waveInOpen(out IntPtr h, int dev, ref WAVEFORMATEX f, IntPtr cb, IntPtr inst, int flags);
  [DllImport("winmm.dll")] static extern int waveInPrepareHeader(IntPtr h, IntPtr hdr, int size);
  [DllImport("winmm.dll")] static extern int waveInUnprepareHeader(IntPtr h, IntPtr hdr, int size);
  [DllImport("winmm.dll")] static extern int waveInAddBuffer(IntPtr h, IntPtr hdr, int size);
  [DllImport("winmm.dll")] static extern int waveInStart(IntPtr h);
  [DllImport("winmm.dll")] static extern int waveInReset(IntPtr h);
  [DllImport("winmm.dll")] static extern int waveInClose(IntPtr h);
  public static string Run(string path, int seconds) {
    const int RATE = 16000, WIN = 800; // 50 ms of 16-bit mono
    var f = new WAVEFORMATEX { wFormatTag = 1, nChannels = 1, nSamplesPerSec = RATE, wBitsPerSample = 16, nBlockAlign = 2, nAvgBytesPerSec = RATE * 2 };
    IntPtr h; int r = waveInOpen(out h, -1, ref f, IntPtr.Zero, IntPtr.Zero, 0);
    if (r != 0) return "waveInOpen failed " + r;
    int hs = Marshal.SizeOf(typeof(WAVEHDR)); const int N = 8;
    var hdrs = new IntPtr[N];
    for (int i = 0; i < N; i++) {
      var w = new WAVEHDR { lpData = Marshal.AllocHGlobal(WIN * 2), dwBufferLength = WIN * 2 };
      hdrs[i] = Marshal.AllocHGlobal(hs); Marshal.StructureToPtr(w, hdrs[i], false);
      waveInPrepareHeader(h, hdrs[i], hs); waveInAddBuffer(h, hdrs[i], hs);
    }
    waveInStart(h);
    var sw = new StreamWriter(path, true); sw.WriteLine("t,dbfs");
    var end = DateTime.Now.AddSeconds(seconds); var buf = new short[WIN]; int next = 0;
    while (DateTime.Now < end) {
      var w = (WAVEHDR)Marshal.PtrToStructure(hdrs[next], typeof(WAVEHDR));
      if ((w.dwFlags & 1) == 0) { Thread.Sleep(5); continue; } // WHDR_DONE
      int n = (int)w.dwBytesRecorded / 2; Marshal.Copy(w.lpData, buf, 0, n);
      double s = 0; for (int i = 0; i < n; i++) s += (double)buf[i] * buf[i];
      double db = n > 0 ? 10 * Math.Log10(s / n / (32768.0 * 32768.0) + 1e-12) : -120;
      sw.WriteLine(DateTime.Now.ToString("o") + "," + db.ToString("F1")); sw.Flush();
      waveInUnprepareHeader(h, hdrs[next], hs);
      w.dwFlags = 0; w.dwBytesRecorded = 0; Marshal.StructureToPtr(w, hdrs[next], false);
      waveInPrepareHeader(h, hdrs[next], hs); waveInAddBuffer(h, hdrs[next], hs);
      next = (next + 1) % N;
    }
    waveInReset(h); sw.Close(); waveInClose(h);
    return "done";
  }
}
"@
[MicMeter]::Run($Out, $Seconds)
