# Head-to-head comparison: closes the windows the comparison tasks open (Notepad with "Don't save", Calculator, File
# Explorer folder windows, Chrome, Paint with "Don't save"). Run only when they were not open before the comparison
# (h2h-verify.ps1 -What windows shows that). Prints what it closed.
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$A = [Windows.Automation.AutomationElement]
function Dont-Save($proc) {
  foreach ($p in @(Get-Process $proc | Where-Object MainWindowHandle -ne 0)) {
    [void]$p.CloseMainWindow(); Start-Sleep -Milliseconds 900
    for ($i = 0; $i -lt 12; $i++) {
      $p.Refresh(); if ($p.HasExited) { break }
      $w = $A::FromHandle($p.MainWindowHandle); if (!$w) { Start-Sleep -Milliseconds 500; continue }
      # Paint writes "Don’t save" with a typographic apostrophe, Notepad with a plain one: match either.
      $b = @($w.FindAll('Descendants', (New-Object Windows.Automation.PropertyCondition($A::ControlTypeProperty, [Windows.Automation.ControlType]::Button))) | Where-Object { $_.Current.Name -match "^Don.t save$" })[0]
      if ($b) { $b.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke(); Start-Sleep -Milliseconds 700 } else { Start-Sleep -Milliseconds 500 }
    }
    $p.Refresh(); "$(if ($p.HasExited) { 'closed' } else { 'COULD NOT CLOSE' }) $proc $($p.Id)"
  }
}
Dont-Save notepad; Dont-Save mspaint
foreach ($p in @(Get-Process chrome | Where-Object MainWindowHandle -ne 0)) { [void]$p.CloseMainWindow(); "closed $($p.Name) $($p.Id)" }
# Calculator is a Store app: its window belongs to ApplicationFrameHost, so its own process has no main window to close.
foreach ($p in @(Get-Process CalculatorApp)) { Stop-Process -Id $p.Id -Force; "closed CalculatorApp $($p.Id)" }
foreach ($w in @((New-Object -ComObject Shell.Application).Windows())) { "closed explorer '$($w.LocationName)'"; $w.Quit() }
