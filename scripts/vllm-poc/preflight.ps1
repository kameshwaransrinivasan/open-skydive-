# SPIDY vLLM proof of concept: Windows-side preflight. Read-only: installs nothing, changes nothing.
# Reports whether WSL2 is present, GPU memory in use, free RAM and whether Ollama holds the GPU.
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\vllm-poc\preflight.ps1
$ErrorActionPreference = 'Continue'
$out = [ordered]@{}
$wsl = Get-Command wsl.exe -ErrorAction SilentlyContinue
$out.wslExe = [bool]$wsl
if ($wsl) { $s = (cmd.exe /c "wsl.exe --status 2>&1" | Out-String) -replace "`0", ''; $out.wslStatus = $s.Trim(); $out.wslInstalled = $s -notmatch 'not installed' }
$g = (& nvidia-smi --query-gpu=name,memory.used,memory.total,compute_cap,driver_version --format=csv,noheader,nounits 2>$null)
if ($g) { $p = $g.Split(',') | % { $_.Trim() }; $out.gpu = [ordered]@{ name = $p[0]; usedMiB = [int]$p[1]; totalMiB = [int]$p[2]; computeCap = $p[3]; driver = $p[4] } }
$os = Get-CimInstance Win32_OperatingSystem
$out.ramTotalMB = [int]($os.TotalVisibleMemorySize / 1024); $out.ramFreeMB = [int]($os.FreePhysicalMemory / 1024)
try { $ps = Invoke-RestMethod -TimeoutSec 3 http://127.0.0.1:11434/api/ps; $out.ollamaLoaded = @($ps.models | % { $_.name }) } catch { $out.ollamaLoaded = 'ollama not reachable' }
$out.verdict = if (-not $out.wslInstalled) { 'WSL2 is not installed: the vLLM PoC cannot run. Owner steps are in docs/LIVE_VIDEO_REPORT.md section 2.' } elseif ($out.ollamaLoaded -is [array] -and $out.ollamaLoaded.Count) { 'Unload Ollama models first (4 GB VRAM cannot hold both).' } else { 'Ready to try scripts/vllm-poc/setup.sh inside WSL.' }
$out | ConvertTo-Json -Depth 4
