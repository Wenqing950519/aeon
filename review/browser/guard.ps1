# Watches one beginner's run: the graphics driver, and how much memory the run takes. At the first sign of trouble with
# the driver it closes the browser of this run, and of no other: that browser keeps its files in the folder $Mine.
# Ends when the stop file appears, and leaves nothing of the browser open. If the run itself dies, Windows ends this program
# with it; the browser then closes by itself, because nobody uses it any more (AGENT_BROWSER_IDLE_TIMEOUT_MS).
param([string]$Mine, [int]$Parent, [string]$StopFile, [string]$Log, [int]$MaxSeconds = 7200)
$start = Get-Date
$smi = (Get-Command nvidia-smi.exe -ErrorAction SilentlyContinue).Source
$keeper = 0 # The program that keeps the browser open. Once the browser is closed nothing else tells whose it was.
function Get-Everything { @(Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, Name, CommandLine, PrivatePageCount, CreationDate) }
function Get-MyBrowser($all) {
  $own = @($all | Where-Object { $_.Name -like 'chrome*' -and $_.CommandLine -and $_.CommandLine.IndexOf($Mine, [StringComparison]::OrdinalIgnoreCase) -ge 0 })
  $behind = @($all | Where-Object { $_.Name -like 'agent-browser*' -and ($_.ProcessId -in $own.ParentProcessId -or $_.ProcessId -eq $script:keeper) })
  if ($behind.Count) { $script:keeper = $behind[0].ProcessId }
  # The parts of a browser do not all name its folder, but each has the browser as its parent.
  $own + $behind + @($all | Where-Object { $_.ParentProcessId -in $own.ProcessId -and $_.ProcessId -notin $own.ProcessId })
}
function Get-MyRun($all) {
  $run = @(Get-MyBrowser $all)
  $next = @($all | Where-Object { $_.ProcessId -eq $Parent })
  while ($next.Count) {
    $run += @($next | Where-Object { $_.ProcessId -notin $run.ProcessId })
    $next = @($all | Where-Object { $_.ParentProcessId -in $next.ProcessId -and $_.ProcessId -notin $run.ProcessId })
  }
  $run
}
function Stop-MyBrowser { Get-MyBrowser (Get-Everything) | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue } }

"$($start.ToString('HH:mm:ss')) watching" | Set-Content $Log
$checks = 0; $card = 0; $most = 0; $parts = ''; $others = @{}; $trouble = $null
while (((Get-Date) - $start).TotalSeconds -lt $MaxSeconds -and -not (Test-Path $StopFile) -and -not $trouble) {
  $errors = @(Get-WinEvent -FilterHashtable @{ LogName = 'System'; ProviderName = 'nvlddmkm'; StartTime = $start } -ErrorAction SilentlyContinue)
  if ($errors.Count) { $trouble = "driver error id $($errors[0].Id)" }
  $all = $null
  if ($checks % 4 -eq 0) {
    $all = Get-Everything
    $others = @{}
    $run = Get-MyRun $all
    $now = [int](($run | Measure-Object PrivatePageCount -Sum).Sum / 1MB)
    if ($now -gt $most) {
      $most = $now
      $parts = ($run | Group-Object Name | ForEach-Object { "$($_.Name -replace '\.exe$', '') $([int](($_.Group | Measure-Object PrivatePageCount -Sum).Sum / 1MB))" }) -join ', '
    }
  }
  if ($smi) {
    $used = [int]((& $smi --query-gpu=memory.used --format=csv,noheader,nounits 2>$null) | Select-Object -First 1)
    if ($used -gt $card) { $card = $used }
    $there = @(& $smi --query-compute-apps=pid --format=csv,noheader 2>$null) | ForEach-Object { "$_".Trim() } | Where-Object { $_ -and -not $others[$_] }
    if ($there) {
      if (-not $all) { $all = Get-Everything }
      $caught = @(Get-MyBrowser $all | Where-Object { "$($_.ProcessId)" -in $there })
      # Name the process, so that a later look can tell which part of the browser went there.
      if ($caught.Count) { $trouble = "my browser is on the NVIDIA card: $($caught[0].CommandLine -replace '^.*?(--type=)', '$1')" }
      $there | ForEach-Object { $others[$_] = $true }
    }
  }
  $checks++
  if (-not $trouble) { Start-Sleep -Milliseconds 1500 }
}
Stop-MyBrowser
$result = if ($trouble) { "STOPPED THE BROWSER: $trouble" } else { "done, $checks checks, no driver errors, NVIDIA memory peak $card MiB" }
"$((Get-Date).ToString('HH:mm:ss')) $result, this run took at most $most MB ($parts)" | Add-Content $Log
