# QA sampler (developer tool, not part of the app). Every -Interval seconds, for the SPIDY COMPUTER process tree
# (roots read from -Roots, a file with one PID per line that the driver keeps current) plus every ollama* process:
#   - every TCP connection and UDP endpoint owned by those processes (local/remote address, port, state, process)
#   - system load: free RAM, committed bytes / commit limit, CPU %, VRAM used, GPU %
# Writes one JSON object per line to -Out. Stops when -Stop exists or after -Seconds.
param([string]$Roots, [string]$Out, [string]$Stop, [int]$Seconds = 900, [double]$Interval = 1.0)
$ErrorActionPreference = 'SilentlyContinue'
$end = (Get-Date).AddSeconds($Seconds)
$cpu = New-Object System.Diagnostics.PerformanceCounter('Processor', '% Processor Time', '_Total'); [void]$cpu.NextValue()
$commit = New-Object System.Diagnostics.PerformanceCounter('Memory', 'Committed Bytes')
$limit = New-Object System.Diagnostics.PerformanceCounter('Memory', 'Commit Limit')
$avail = New-Object System.Diagnostics.PerformanceCounter('Memory', 'Available MBytes')
$pf = New-Object System.Diagnostics.PerformanceCounter('Paging File', '% Usage', '_Total')
while ((Get-Date) -lt $end -and -not (Test-Path $Stop)) {
  $t0 = Get-Date
  $all = Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, Name, WorkingSetSize, PrivatePageCount, CreationDate
  $byParent = @{}; foreach ($p in $all) { if (-not $byParent.ContainsKey([int]$p.ParentProcessId)) { $byParent[[int]$p.ParentProcessId] = @() }; $byParent[[int]$p.ParentProcessId] += $p }
  $names = @{}; foreach ($p in $all) { $names[[int]$p.ProcessId] = $p }
  $tree = @{}
  $queue = New-Object System.Collections.Queue
  if (Test-Path $Roots) { foreach ($l in Get-Content $Roots) { if ($l -match '^\d+$') { $queue.Enqueue([int]$l) } } }
  while ($queue.Count) { $id = $queue.Dequeue(); if ($tree.ContainsKey($id) -or -not $names.ContainsKey($id)) { continue }; $tree[$id] = 'spidy'; foreach ($c in $byParent[$id]) { if ($c.CreationDate -ge $names[$id].CreationDate) { $queue.Enqueue([int]$c.ProcessId) } } } # a child must be younger than its parent (Windows reuses PIDs)
  foreach ($p in $all) { if ($p.Name -like 'ollama*') { $tree[[int]$p.ProcessId] = 'ollama' } }
  $ids = @($tree.Keys)
  $tcp = Get-NetTCPConnection | Where-Object { $ids -contains [int]$_.OwningProcess } | ForEach-Object { [ordered]@{ p = 'tcp'; pid = [int]$_.OwningProcess; name = $names[[int]$_.OwningProcess].Name; group = $tree[[int]$_.OwningProcess]; local = "$($_.LocalAddress):$($_.LocalPort)"; remote = "$($_.RemoteAddress):$($_.RemotePort)"; state = "$($_.State)" } }
  $udp = Get-NetUDPEndpoint | Where-Object { $ids -contains [int]$_.OwningProcess } | ForEach-Object { [ordered]@{ p = 'udp'; pid = [int]$_.OwningProcess; name = $names[[int]$_.OwningProcess].Name; group = $tree[[int]$_.OwningProcess]; local = "$($_.LocalAddress):$($_.LocalPort)" } }
  $procs = foreach ($id in $ids) { $q = $names[$id]; [ordered]@{ pid = $id; name = $q.Name; group = $tree[$id]; wsMb = [math]::Round($q.WorkingSetSize / 1MB); privMb = [math]::Round($q.PrivatePageCount / 1MB) } }
  $g = (nvidia-smi --query-gpu=memory.used,utilization.gpu --format=csv,noheader,nounits) -split ','
  $row = [ordered]@{
    at = [DateTimeOffset]::Now.ToUnixTimeMilliseconds(); cpu = [math]::Round($cpu.NextValue(), 1); availMb = [int]$avail.NextValue()
    commitMb = [math]::Round($commit.NextValue() / 1MB); commitLimitMb = [math]::Round($limit.NextValue() / 1MB); pagefilePct = [math]::Round($pf.NextValue(), 1)
    vramMb = [int]$g[0]; gpuPct = [int]$g[1]; procs = @($procs); conns = @($tcp) + @($udp)
  }
  Add-Content -Path $Out -Value ($row | ConvertTo-Json -Depth 5 -Compress) -Encoding utf8
  $left = $Interval - ((Get-Date) - $t0).TotalSeconds; if ($left -gt 0) { Start-Sleep -Milliseconds ([int]($left * 1000)) }
}
