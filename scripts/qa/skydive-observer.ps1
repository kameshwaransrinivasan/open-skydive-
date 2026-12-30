# Passive black-box observer for the reference Skydive app (Stage 1 forensic work).
# Records metadata only: no screen pixels, no audio, no window text beyond window titles/classes.
# Usage: powershell -NoProfile -File scripts\qa\skydive-observer.ps1 -Out <file.jsonl> [-Seconds 600] [-IntervalMs 250]
param(
  [Parameter(Mandatory = $true)][string]$Out,
  [int]$Seconds = 600,
  [int]$IntervalMs = 250
)
$ErrorActionPreference = 'SilentlyContinue'
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class SkObs {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [StructLayout(LayoutKind.Sequential)] public struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref LASTINPUTINFO i);
  public static string Title(IntPtr h) { var s = new StringBuilder(256); GetWindowText(h, s, 256); return s.ToString(); }
  public static string Cls(IntPtr h) { var s = new StringBuilder(256); GetClassName(h, s, 256); return s.ToString(); }
  public static uint IdleMs() { var i = new LASTINPUTINFO(); i.cbSize = 8; GetLastInputInfo(ref i); return (uint)Environment.TickCount - i.dwTime; }
}
"@
$end = (Get-Date).AddSeconds($Seconds)
$w = New-Object System.IO.StreamWriter($Out, $true, (New-Object System.Text.UTF8Encoding($false)))
$prevCpu = $null; $prevT = $null
try {
  while ((Get-Date) -lt $end) {
    $now = Get-Date
    $p = New-Object SkObs+POINT; [void][SkObs]::GetCursorPos([ref]$p)
    $fg = [SkObs]::GetForegroundWindow(); $fpid = 0; [void][SkObs]::GetWindowThreadProcessId($fg, [ref]$fpid)
    $fproc = (Get-Process -Id $fpid).ProcessName
    $sk = Get-Process Skydive | Select-Object -First 1
    $cpuPct = $null
    if ($sk) {
      if ($prevCpu -ne $null) { $cpuPct = [math]::Round((($sk.CPU - $prevCpu) / (($now - $prevT).TotalSeconds)) * 100 / [Environment]::ProcessorCount, 1) }
      $prevCpu = $sk.CPU; $prevT = $now
      $udp = @(Get-NetUDPEndpoint -OwningProcess $sk.Id).Count
      $tcp = @(Get-NetTCPConnection -OwningProcess $sk.Id -State Established | ForEach-Object { "$($_.RemoteAddress):$($_.RemotePort)" })
    }
    $rec = [ordered]@{
      t = $now.ToString('o'); cursor = @($p.X, $p.Y); idleMs = [SkObs]::IdleMs()
      fg = @{ proc = $fproc; title = [SkObs]::Title($fg); cls = [SkObs]::Cls($fg) }
      skydive = if ($sk) { @{ pid = $sk.Id; cpuPct = $cpuPct; wsMB = [math]::Round($sk.WorkingSet64 / 1MB, 1); privMB = [math]::Round($sk.PrivateMemorySize64 / 1MB, 1); threads = $sk.Threads.Count; udp = $udp; tcpEst = $tcp } } else { $null }
    }
    $w.WriteLine(($rec | ConvertTo-Json -Compress -Depth 4)); $w.Flush()
    Start-Sleep -Milliseconds $IntervalMs
  }
} finally { $w.Close() }
