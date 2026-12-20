<#
.SYNOPSIS
  Times the IT Profile endpoint script of v1.3.0 against the current one on this Windows device.

.DESCRIPTION
  Run it locally in an elevated Windows PowerShell 5.1 prompt (the agent runs the scan as SYSTEM; an elevated prompt is the
  closest you can get by hand). Close other programs first and use the same device for every comparison.

    .\tools\benchmark.ps1 -Runs 5

  Both scripts are started the same way the agent starts PowerShell and their wall-clock time is measured, including
  PowerShell start-up. The first run of each is reported separately because Windows caches WMI and module data: the
  first scan after a reboot is the slow one users notice. The new script also prints the per-section times of its last run.

  Output (the JSON with the Windows product key) is discarded; nothing is written except two temporary files that are
  deleted afterwards.

.PARAMETER Runs
  Number of timed runs per script (default 5).
#>
param([int]$Runs = 5)

$root = Split-Path -Parent $PSScriptRoot
$baseline = Join-Path $PSScriptRoot 'baseline-v1.3.0.ps1'
$current = Join-Path $root 'itprofile-debug.ps1'
foreach ($f in @($baseline, $current)) { if (-not (Test-Path $f)) { throw ('Missing file: ' + $f) } }

# itprofile-debug.ps1 is the plugin script plus a "debug" switch on its first lines. Remove the switch so that the
# script behaves exactly as when the plugin sends it (it then exits itself when done).
$plain = Join-Path ([IO.Path]::GetTempPath()) ('itp-current-' + [guid]::NewGuid().ToString('N') + '.ps1');
(Get-Content -Raw $current) -replace '(?m)^\$Global:ItpDebug = \$true;\r?\n', '' | Set-Content -Encoding UTF8 $plain

function Measure-Script([string]$Path) {
    $sw = [Diagnostics.Stopwatch]::StartNew()
    & "$env:windir\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $Path | Out-Null
    $sw.Stop()
    return [math]::Round($sw.Elapsed.TotalSeconds, 1)
}

try {
    $result = @{}
    foreach ($pair in @(@('v1.3.0', $baseline), @('current', $plain))) {
        $times = @()
        for ($i = 1; $i -le $Runs; $i++) { $times += (Measure-Script $pair[1]); Write-Host ('{0,-8} run {1}: {2,6} s' -f $pair[0], $i, $times[-1]) }
        $result[$pair[0]] = $times
    }
    Write-Host ''
    foreach ($k in @('v1.3.0', 'current')) {
        $t = @($result[$k] | Sort-Object)
        Write-Host ('{0,-8} first {1,6} s   median {2,6} s   min {3,6} s   max {4,6} s' -f $k, $result[$k][0], $t[[int][math]::Floor(($t.Count - 1) / 2)], $t[0], $t[-1])
    }
    Write-Host ''
    Write-Host 'Where the current script spends its time (one extra run):'
    $Global:ItpDebug = $true
    & $current | Out-Null
} finally {
    Remove-Item $plain -ErrorAction SilentlyContinue
}
