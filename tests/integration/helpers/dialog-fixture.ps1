# Safe popup fixture for tests/integration/popups.test.ts: an app window ("SPIDY Fixture App") that opens one real, owned,
# modal dialog with the given title, message and buttons. The button that is pressed is written to -Out, then the app
# stays open. Nothing else happens: no network, no files besides -Out. Modes: dialog (default), hang (the UI thread stops
# responding, then the process exits abruptly, as a crash).
param([string]$Title = 'Fixture', [string]$Message = '', [string]$Buttons = 'OK', [string]$Out = '', [switch]$Password, [string]$Mode = 'dialog', [int]$HangMs = 9000)
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()
# Start it with powershell -WindowStyle Hidden (not a hidden process): a process started hidden gives SW_HIDE to its first window.
$app = New-Object System.Windows.Forms.Form
$app.Text = 'SPIDY Fixture App'; $app.Width = 900; $app.Height = 620; $app.StartPosition = 'Manual'; $app.Left = 120; $app.Top = 90
$doc = New-Object System.Windows.Forms.Label; $doc.Text = 'Fixture document: quarterly notes'; $doc.AutoSize = $true; $doc.Left = 20; $doc.Top = 20; $app.Controls.Add($doc)
if ($Mode -eq 'hang') {
  # A busy loop, not Start-Sleep: Start-Sleep's wait on this STA thread still pumps messages, so Windows never sees it hang.
  $t = New-Object System.Windows.Forms.Timer; $t.Interval = 1500
  $t.Add_Tick({ $t.Stop(); $end = [DateTime]::Now.AddMilliseconds($HangMs); while ([DateTime]::Now -lt $end) { } ; [Environment]::FailFast('SPIDY fixture: simulated crash') })
  $app.Add_Shown({ $t.Start() })
  [System.Windows.Forms.Application]::Run($app); exit 0
}
$app.Add_Shown({
  $d = New-Object System.Windows.Forms.Form
  $d.Text = $Title; $d.Width = 560; $d.Height = 300; $d.StartPosition = 'CenterParent'; $d.MinimizeBox = $false; $d.MaximizeBox = $false; $d.FormBorderStyle = 'FixedDialog'; $d.ShowInTaskbar = $false
  $l = New-Object System.Windows.Forms.Label; $l.Text = $Message; $l.Left = 20; $l.Top = 20; $l.Width = 510; $l.Height = 120; $d.Controls.Add($l)
  if ($Password) { $tb = New-Object System.Windows.Forms.TextBox; $tb.UseSystemPasswordChar = $true; $tb.Left = 20; $tb.Top = 150; $tb.Width = 300; $tb.AccessibleName = 'Password'; $d.Controls.Add($tb) }
  $x = 20
  foreach ($name in $Buttons.Split('|')) {
    $b = New-Object System.Windows.Forms.Button; $b.Text = $name; $b.AutoSize = $true; $b.Left = $x; $b.Top = 200; $b.Tag = $name
    $b.Add_Click({ param($s, $e) if ($Out) { Set-Content -Path $Out -Value $s.Tag -Encoding utf8 }; $s.FindForm().Close() })
    $d.Controls.Add($b); $x += 150
  }
  [void]$d.ShowDialog($app)
  if ($Out -and -not (Test-Path $Out)) { Set-Content -Path $Out -Value '(closed without a button)' -Encoding utf8 }
  # The app stays open after its popup is answered (the task can go on in it); the test ends the process.
})
[System.Windows.Forms.Application]::Run($app)
