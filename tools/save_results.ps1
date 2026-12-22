# Saves Real player-poll results (read from Real's "View results" lists) into data/results_X.json,
# one file per sport, then commits and pushes them. The page turns them into each player's usual place.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\save_results.ps1 -In C:\path\results.json [-NoPush]
#
# Input JSON:
#   {"date":"2026-12-20","polls":[{"sport":"nhl","pid":417706,"title":"Player to get 2+ shots",
#     "rows":[{"n":"Hwang Hee-Chan","p":1},{"n":"Kenan Karaman","p":2}]}]}
# sport is one of nba, nfl, cfb, nhl, cbb, wcbb, fc. "p" is the place Real shows (ties share a place).
# Leave out the "No one" row but keep the other players' places as Real shows them.
param([Parameter(Mandatory = $true)][string]$In, [switch]$NoPush)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$suffix = @{ nba = "_n"; nfl = "_l"; cfb = "_c"; ncaaf = "_c"; nhl = "_h"; cbb = ""; ncaam = ""; wcbb = "_w"; ncaaw = "_w"; fc = "_f"; soccer = "_f" }
$utf8 = New-Object System.Text.UTF8Encoding($false)
$src = [IO.File]::ReadAllText($In, $utf8) | ConvertFrom-Json
$day = if ($src.date) { [string]$src.date } else { (Get-Date).ToString("yyyy-MM-dd") }
$byFile = @{}
$added = 0; $skipped = 0
foreach ($p in @($src.polls)) {
  $sp = [string]$p.sport
  if (-not $suffix.ContainsKey($sp.ToLower())) { Write-Host "skip poll $($p.pid): unknown sport '$sp'"; $skipped++; continue }
  $rows = @($p.rows | Where-Object { $_.n -and $_.n -notmatch '^(no ?one|nobody|none)$' -and [int]$_.p -ge 1 })
  if (-not $p.pid -or $rows.Count -eq 0) { $skipped++; continue }
  $f = Join-Path $root ("data\results" + $suffix[$sp.ToLower()] + ".json")
  if (-not $byFile.ContainsKey($f)) {
    $db = $null
    if (Test-Path $f) { try { $db = [IO.File]::ReadAllText($f, $utf8) | ConvertFrom-Json } catch { $db = $null } }
    $polls = [ordered]@{}
    if ($db -and $db.polls) { foreach ($pr in $db.polls.PSObject.Properties) { $polls[$pr.Name] = $pr.Value } }
    $byFile[$f] = $polls
  }
  $byFile[$f][[string]$p.pid] = [ordered]@{ d = $day; t = [string]$p.title; r = @($rows | ForEach-Object { [ordered]@{ n = [string]$_.n; p = [int]$_.p } }) }
  $added++
}
foreach ($f in $byFile.Keys) {
  $polls = $byFile[$f]
  $keys = @($polls.Keys)
  if ($keys.Count -gt 3000) { foreach ($k in $keys[0..($keys.Count - 3001)]) { $polls.Remove($k) } }
  $out = [ordered]@{ updated = (Get-Date).ToUniversalTime().ToString("o"); polls = $polls }
  [IO.File]::WriteAllText($f, ($out | ConvertTo-Json -Depth 8 -Compress), $utf8)
  Write-Host "$([IO.Path]::GetFileName($f)): $($polls.Count) polls"
}
Write-Host "RESULTS saved $added polls, skipped $skipped"
if ($NoPush -or $byFile.Count -eq 0) { exit 0 }
Push-Location $root
try {
  git add -- $byFile.Keys
  git diff --cached --quiet
  if ($LASTEXITCODE -eq 0) { Write-Host "nothing new to commit"; exit 0 }
  git commit -q -m "Save Real poll results ($day)"
  for ($i = 0; $i -lt 5; $i++) {
    git pull --rebase --autostash -q
    if ($LASTEXITCODE -eq 0) { git push -q; if ($LASTEXITCODE -eq 0) { Write-Host "pushed"; exit 0 } }
    Start-Sleep 5
  }
  Write-Host "PUSH FAILED: the commit is saved locally; it will go up with the next push"
  exit 1
} finally { Pop-Location }
