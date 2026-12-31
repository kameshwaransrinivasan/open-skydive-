# Head-to-head comparison (Skydive vs SPIDY COMPUTER): reads the result of a task from Windows UI Automation, independently
# of both agents. Read only: window titles, Notepad's text, Calculator's display, Chrome's tab names. Prints one JSON line.
# Usage: powershell -NoProfile -File scripts\qa\h2h-verify.ps1 -What notepad|calc|explorer|chrome|youtube|tabs|paint|windows
param([Parameter(Mandatory = $true)][string]$What, [string]$Save = '', [string]$Tab = '')
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$A = [Windows.Automation.AutomationElement]
function Find-All($el, $type) { $el.FindAll('Descendants', (New-Object Windows.Automation.PropertyCondition($A::ControlTypeProperty, $type))) }
function Wins($proc) { @(Get-Process $proc -ErrorAction SilentlyContinue | Where-Object MainWindowHandle -ne 0) }
$out = @{ what = $What }
switch ($What) {
  'notepad' {
    $texts = @(); foreach ($p in (Wins notepad)) { $e = $A::FromHandle($p.MainWindowHandle)
      foreach ($d in @(Find-All $e ([Windows.Automation.ControlType]::Document)) + @(Find-All $e ([Windows.Automation.ControlType]::Edit))) {
        $v = $null; if ($d.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern, [ref]$v)) { $texts += $v.Current.Value } else { $t = $null; if ($d.TryGetCurrentPattern([Windows.Automation.TextPattern]::Pattern, [ref]$t)) { $texts += $t.DocumentRange.GetText(2000) } } } }
    $out.titles = @((Wins notepad).MainWindowTitle); $out.texts = $texts }
  'calc' {
    $p = (Wins CalculatorApp | Select-Object -First 1); if (!$p) { $w = $A::RootElement.FindFirst('Children', (New-Object Windows.Automation.PropertyCondition($A::NameProperty, 'Calculator'))) } else { $w = $A::FromHandle($p.MainWindowHandle) }
    if ($w) { $r = $w.FindFirst('Descendants', (New-Object Windows.Automation.PropertyCondition($A::AutomationIdProperty, 'CalculatorResults'))); $out.display = $r.Current.Name } }
  'explorer' { $out.titles = @((New-Object -ComObject Shell.Application).Windows() | ForEach-Object { $_.LocationName }) }
  'chrome' { $out.titles = @((Wins chrome).MainWindowTitle) }
  'notepadtabs' {
    # Only the Notepad tab under test (-Tab, a name pattern such as '^\*?spelling\.txt'), read by name. Windows 11 Notepad
    # reopens earlier tabs, which can include the owner's own files: no other tab is selected or read, ever.
    if (!$Tab) { $out.error = 'give -Tab'; break }
    $tabs = @(); foreach ($p in (Wins notepad)) { $e = $A::FromHandle($p.MainWindowHandle)
      foreach ($t in (Find-All $e ([Windows.Automation.ControlType]::TabItem))) { if ($t.Current.Name -notmatch $Tab) { continue }
        $t.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern).Select(); Start-Sleep -Milliseconds 300
        $d = $e.FindFirst('Descendants', (New-Object Windows.Automation.PropertyCondition($A::ControlTypeProperty, [Windows.Automation.ControlType]::Document)))
        $txt = ''; if ($d) { try { $txt = $d.GetCurrentPattern([Windows.Automation.TextPattern]::Pattern).DocumentRange.GetText(-1) } catch { try { $txt = $d.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value } catch {} } }
        $tabs += [pscustomobject]@{ name = $t.Current.Name; text = $txt } } }
    $out.tabs = $tabs }
  'youtube' {
    # The video in front: the window title and the address (a watch page is /watch?v=…); the channel is read from the page.
    $p = (Wins chrome | Select-Object -First 1); if ($p) { $e = $A::FromHandle($p.MainWindowHandle); $out.titles = @($p.MainWindowTitle)
      $bar = $e.FindFirst('Descendants', (New-Object Windows.Automation.PropertyCondition($A::NameProperty, 'Address and search bar')))
      if ($bar) { try { $out.url = $bar.GetCurrentPattern([Windows.Automation.ValuePattern]::Pattern).Current.Value } catch {} } } }
  'tabs' {
    $p = (Wins chrome | Select-Object -First 1); if ($p) { $e = $A::FromHandle($p.MainWindowHandle)
      $out.tabs = @(Find-All $e ([Windows.Automation.ControlType]::TabItem) | ForEach-Object { $s = $_.GetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern).Current.IsSelected; ($(if ($s) { '*' } else { '' }) + ($_.Current.Name -replace '\s+-\s+(Memory usage|Audio playing).*$', '')) }) } }
  'paint' {
    # The canvas area of Paint (the window minus toolbars and status bar), saved as a picture; drawn = dark or coloured
    # pixels, coloured = saturated pixels, both per thousand. -Save gives the file.
    Add-Type -AssemblyName System.Drawing
    Add-Type -MemberDefinition '[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r); public struct RECT { public int L, T, R, B; }' -Name P -Namespace H2
    $p = (Wins mspaint | Select-Object -First 1); if ($p) { $rc = New-Object H2.P+RECT; [void][H2.P]::GetWindowRect($p.MainWindowHandle, [ref]$rc)
      $x = $rc.L + 20; $y = $rc.T + 200; $w = ($rc.R - $rc.L) - 60; $h = ($rc.B - $rc.T) - 280
      $bm = New-Object Drawing.Bitmap $w, $h; $g = [Drawing.Graphics]::FromImage($bm); $g.CopyFromScreen($x, $y, 0, 0, $bm.Size)
      $d = 0; $c = 0; for ($j = 0; $j -lt $h; $j += 3) { for ($i = 0; $i -lt $w; $i += 3) { $q = $bm.GetPixel($i, $j); $mx = [Math]::Max($q.R, [Math]::Max($q.G, $q.B)); $mn = [Math]::Min($q.R, [Math]::Min($q.G, $q.B)); if ($mx - $mn -gt 40) { $c++ } elseif ($mx -lt 200) { $d++ } } }
      $n = [Math]::Ceiling($w / 3) * [Math]::Ceiling($h / 3); $out.colourPermille = [int](1000 * $c / $n); $out.darkPermille = [int](1000 * $d / $n)
      if ($Save) { $bm.Save($Save) } } }
  'windows' { $out.windows = @(Get-Process notepad, CalculatorApp, chrome, msedge, mspaint -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -or $_.Name -eq 'CalculatorApp' } | ForEach-Object { "$($_.Name)|$($_.Id)|$($_.MainWindowTitle)" }); $out.explorer = @((New-Object -ComObject Shell.Application).Windows() | ForEach-Object { $_.LocationName }) }
}
$out | ConvertTo-Json -Compress -Depth 4
