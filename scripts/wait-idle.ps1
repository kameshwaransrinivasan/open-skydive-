# Waits until nobody has touched the mouse or keyboard for a while. The desktop tests use the real ones.
param([int]$Seconds = 12, [int]$Limit = 60)
Add-Type 'using System;using System.Runtime.InteropServices;public class Idle{[StructLayout(LayoutKind.Sequential)]struct L{public uint s;public uint t;}[DllImport("user32.dll")]static extern bool GetLastInputInfo(ref L l);public static double Get(){L l=new L();l.s=8;GetLastInputInfo(ref l);return unchecked((uint)Environment.TickCount-l.t)/1000.0;}}'
$end = (Get-Date).AddSeconds($Limit)
while ([Idle]::Get() -lt $Seconds) { if ((Get-Date) -gt $end) { 'busy'; exit 2 }; Start-Sleep -Milliseconds 400 }
'idle'
