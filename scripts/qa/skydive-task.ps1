# Head-to-head comparison, owner-approved (30 Dec): gives the reference Skydive one typed task, as the owner would, and
# times it. The task text goes into Skydive's composer (AutomationId TaskText) through UI Automation, then Enter. Nothing
# else in Skydive is touched; nothing is read beyond its own window's control names. Prints one JSON line:
# { task, submitted, started (s after submit, the Stop button appeared), ended (s, it went away), timedOut, texts }
# Usage: powershell -NoProfile -File scripts\qa\skydive-task.ps1 -Task "Open Notepad and type: hi" [-TimeoutS 300]
param([Parameter(Mandatory = $true)][string]$Task, [int]$TimeoutS = 300)
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms
Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h); [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y); [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, UIntPtr e);' -Name F -Namespace Sk
$A = [Windows.Automation.AutomationElement]
function Sky-Windows { $p = Get-Process Skydive -ErrorAction SilentlyContinue | Select-Object -First 1; if (!$p) { return @() }
  @($A::RootElement.FindAll('Children', (New-Object Windows.Automation.PropertyCondition($A::ProcessIdProperty, [int]$p.Id)))) }
function Sky-Find($pred) { foreach ($w in Sky-Windows) { foreach ($e in $w.FindAll('Descendants', [Windows.Automation.Condition]::TrueCondition)) { if (& $pred $e.Current) { return $e } } }; $null }
function Stop-Shown { $null -ne (Sky-Find { param($c) $c.ControlType -eq [Windows.Automation.ControlType]::Button -and $c.Name -match '^Stop' -and -not $c.IsOffscreen }) }

# Skydive's composer rests as a pill (Button "Rest") and keeps an unsent task as SavedDraft; invoking it opens the field.
function Open-Composer { $b = Sky-Find { param($c) $c.AutomationId -eq 'TaskText' }; if ($b) { return $b }
  $rest = Sky-Find { param($c) $c.AutomationId -eq 'Rest' }; if ($rest) { $rest.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke(); Start-Sleep -Milliseconds 600 }
  Sky-Find { param($c) $c.AutomationId -eq 'TaskText' } }
$idle = & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot '..\wait-idle.ps1') -Seconds 6 -Limit 120
if ($idle -notmatch 'idle') { @{ task = $Task; error = 'the computer is in use' } | ConvertTo-Json -Compress; exit 1 }
$box = Open-Composer
if (!$box) { @{ task = $Task; error = 'Skydive composer (TaskText) not found' } | ConvertTo-Json -Compress; exit 1 }
$box.SetFocus(); Start-Sleep -Milliseconds 150
$box.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).SetValue($Task); Start-Sleep -Milliseconds 250
# Enter goes to the foreground window, so Skydive's composer window is brought to the front first (L04 worked that way;
# a run where another window was in front left the text unsent). If nothing starts within 4 s, Enter is pressed once more.
function Submit { $script:box = Open-Composer; $h = [IntPtr]([int](Sky-Windows | Where-Object { $_.Current.ClassName -eq 'WinUIDesktopWin32WindowClass' } | Select-Object -First 1).Current.NativeWindowHandle)
  [void][Sk.F]::SetForegroundWindow($h); Start-Sleep -Milliseconds 200
  # A background process cannot take the foreground, so the field is clicked once, as a person would (end of the text).
  $r = $box.Current.BoundingRectangle; [void][Sk.F]::SetCursorPos([int]($r.X + $r.Width - 6), [int]($r.Y + $r.Height / 2)); Start-Sleep -Milliseconds 60
  [Sk.F]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 35; [Sk.F]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 250
  [System.Windows.Forms.SendKeys]::SendWait('{ENTER}') }
# Round 11 (31 Dec): Skydive must be idle before a new task is typed. In the first round-11 run the Stop button flickered
# off for a moment mid-drawing; the task counted as ended at 1.7 s and the next task text went into a busy Skydive. So:
# wait until Stop has been gone for 4 s in a row before submitting, and count a task as ended only after the same 4 s.
$QUIET = 4
$w0 = Get-Date; $offSince = $null
while (((Get-Date) - $w0).TotalSeconds -lt 600) { if (Stop-Shown) { $offSince = $null } elseif ($null -eq $offSince) { $offSince = Get-Date } elseif (((Get-Date) - $offSince).TotalSeconds -ge $QUIET) { break }; Start-Sleep -Milliseconds 200 }
$waitedIdle = [math]::Round(((Get-Date) - $w0).TotalSeconds - $QUIET, 1)
Submit
$t0 = Get-Date; $started = $null; $ended = $null; $retried = $false; $offAt = $null; $flickers = 0
while (((Get-Date) - $t0).TotalSeconds -lt $TimeoutS) {
  $on = Stop-Shown; $s = ((Get-Date) - $t0).TotalSeconds
  if ($on -and $null -eq $started) { $started = [math]::Round($s, 2) }
  if ($on -and $null -ne $offAt) { $offAt = $null; $flickers++ }
  if (-not $on -and $null -ne $started) { if ($null -eq $offAt) { $offAt = $s } elseif ($s - $offAt -ge $QUIET) { $ended = [math]::Round($offAt, 2); break } }
  # Only while the task text is still unsent in the composer: a second Enter must never reach the app Skydive works in.
  if ($null -eq $started -and $s -gt 4 -and -not $retried -and $box.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value -eq $Task) { $retried = $true; Submit }
  if ($null -eq $started -and $s -gt 20) { break }
  Start-Sleep -Milliseconds 200
}
# Skydive's own visible text afterwards (its reply or a question), control names only.
$texts = @(foreach ($w in Sky-Windows) { foreach ($e in $w.FindAll('Descendants', [Windows.Automation.Condition]::TrueCondition)) { $c = $e.Current; if ($c.ControlType -eq [Windows.Automation.ControlType]::Text -and $c.Name) { $c.Name } } }) | Select-Object -First 12
@{ task = $Task; submitted = $t0.ToString('HH:mm:ss.fff'); started = $started; ended = $ended; timedOut = ($null -eq $ended); retried = $retried; flickers = $flickers; waitedIdle = $waitedIdle; texts = $texts } | ConvertTo-Json -Compress
