# Saves the results of Real's daily "Player stat picks" polls (one post per sport per day, read from each
# poll's "View results" list) into data/dstats_X.json, one file per sport, then commits and pushes them.
# The page uses them to estimate how popular each player will be (which sets the karma) and to grade its picks.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\save_daily.ps1 -In C:\path\daily.json [-NoPush]
#
# Input JSON: an object keyed "sport|YYYY-MM-DD":
#   {"nba|2026-12-20":{"post":"/3aiEHWFj2v3","polls":[{"t":"21+ points","r":[[1,"Victor Wembanyama",766,1],[2,"Shai Gilgeous-Alexander",508,1]]}]}}
# Each row is [place, player, votes, hit (1 or 0)], places as Real shows them (ties share a place).
# sport is one of nba, nfl, cfb, nhl, cbb, wcbb, fc.
param([Parameter(Mandatory = $true)][string]$In, [switch]$NoPush)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$suffix = @{ nba = "_n"; nfl = "_l"; cfb = "_c"; ncaaf = "_c"; nhl = "_h"; cbb = ""; ncaam = ""; wcbb = "_w"; ncaaw = "_w"; fc = "_f"; soccer = "_f" }
$utf8 = New-Object System.Text.UTF8Encoding($false)
$src = [IO.File]::ReadAllText($In, $utf8) | ConvertFrom-Json
$byFile = @{}
$added = 0; $skipped = 0
foreach ($prop in $src.PSObject.Properties) {
  $sp, $day = $prop.Name.Split("|")
  $rec = $prop.Value
  if (-not $suffix.ContainsKey($sp.ToLower()) -or $day -notmatch '^\d{4}-\d{2}-\d{2}$') { Write-Host "skip $($prop.Name)"; $skipped++; continue }
  $polls = @($rec.polls | Where-Object { $_.t -and $_.r -and @($_.r).Count -gt 0 })
  if ($polls.Count -eq 0) { $skipped++; continue }
  $f = Join-Path $root ("data\dstats" + $suffix[$sp.ToLower()] + ".json")
  if (-not $byFile.ContainsKey($f)) {
    $days = [ordered]@{}
    if (Test-Path $f) {
      try { $db = [IO.File]::ReadAllText($f, $utf8) | ConvertFrom-Json; foreach ($d in $db.days.PSObject.Properties) { $days[$d.Name] = $d.Value } } catch {}
    }
    $byFile[$f] = $days
  }
  $byFile[$f][$day] = [ordered]@{ post = [string]$rec.post; polls = @($polls | ForEach-Object {
        [ordered]@{ t = [string]$_.t; r = @($_.r | Where-Object { $_[1] -notmatch '^(no ?one|nobody|none)$' } | ForEach-Object { , @([int]$_[0], [string]$_[1], [int]$_[2], [int]$_[3]) }) } }) }
  $added++
}
foreach ($f in $byFile.Keys) {
  $days = $byFile[$f]
  $keep = [ordered]@{}
  foreach ($k in (@($days.Keys) | Sort-Object | Select-Object -Last 60)) { $keep[$k] = $days[$k] }
  $out = [ordered]@{ updated = (Get-Date).ToUniversalTime().ToString("o"); days = $keep }
  [IO.File]::WriteAllText($f, ($out | ConvertTo-Json -Depth 8 -Compress), $utf8)
  Write-Host "$([IO.Path]::GetFileName($f)): $($keep.Count) days"
}
Write-Host "DAILY saved $added days, skipped $skipped"
if ($NoPush -or $byFile.Count -eq 0) { exit 0 }
Push-Location $root
try {
  git add -- $byFile.Keys
  git diff --cached --quiet
  if ($LASTEXITCODE -eq 0) { Write-Host "nothing new to commit"; exit 0 }
  git commit -q -m "Save Real daily stat poll results"
  for ($i = 0; $i -lt 5; $i++) {
    git pull --rebase --autostash -q
    if ($LASTEXITCODE -eq 0) { git push -q; if ($LASTEXITCODE -eq 0) { Write-Host "pushed"; exit 0 } }
    Start-Sleep 5
  }
  Write-Host "PUSH FAILED: the commit is saved locally; it will go up with the next push"
  exit 1
} finally { Pop-Location }
