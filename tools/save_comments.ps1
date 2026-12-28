# Saves the comments under Real's daily "Player stat picks" posts (read about once an hour while the polls are open) into
# data/leaks_X.json, one file per sport, then commits and pushes. The page finds the players named in them and lowers the karma of
# the ones being given away. Only the text and its upvotes are kept, never who wrote it.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\save_comments.ps1 -In C:\path\comments.json [-NoPush]
#
# Input JSON: an object keyed "sport|YYYY-MM-DD", with what tools\read_comments.js returned:
#   {"nba|2026-12-29":{"total":15,"read":10,"c":["Acuff / Sabonis / Lavine~1 || karma farm~2"]}}
# sport is one of nba, nfl, cfb, nhl, cbb, wcbb, fc. Each read replaces the last one for that sport and day, unless it came back empty or far shorter.
param([Parameter(Mandatory = $true)][string]$In, [switch]$NoPush)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$suffix = @{ nba = "_n"; nfl = "_l"; cfb = "_c"; nhl = "_h"; cbb = ""; wcbb = "_w"; fc = "_f" }
$utf8 = New-Object System.Text.UTF8Encoding($false)
if (-not $NoPush) {
  $branch = git -C $root branch --show-current
  if ($branch -ne "main") { Write-Host "NOT SAVED: the repo is on '$branch', not main"; exit 1 }
}
$src = [IO.File]::ReadAllText($In, $utf8) | ConvertFrom-Json
$byFile = @{}; $saved = 0
foreach ($prop in $src.PSObject.Properties) {
  $sp, $day = $prop.Name.Split("|"); $rec = $prop.Value
  if (-not $suffix.ContainsKey($sp) -or $day -notmatch '^\d{4}-\d{2}-\d{2}$' -or $rec.fail) { Write-Host "skip $($prop.Name)"; continue }
  $list = @($rec.c | Where-Object { $_ } | ForEach-Object { ([string]$_) -split ' \|\| ' } | Where-Object { $_ -match '~\d+$' } | Select-Object -First 150)
  $f = Join-Path $root ("data\leaks" + $suffix[$sp] + ".json")
  if (-not $byFile.ContainsKey($f)) {
    $days = @{}
    if (Test-Path $f) { $db = [IO.File]::ReadAllText($f, $utf8) | ConvertFrom-Json; foreach ($d in $db.days.PSObject.Properties) { $days[$d.Name] = $d.Value } }
    $byFile[$f] = $days
  }
  $old = $byFile[$f][$day]
  if ($old -and $list.Count -lt 0.5 * @($old.c).Count) { Write-Host "skip $($prop.Name): only $($list.Count) comments, $(@($old.c).Count) were saved before"; continue }
  $byFile[$f][$day] = [ordered]@{ at = (Get-Date).ToUniversalTime().ToString("o"); total = [int]$rec.total; c = $list }
  $saved++; Write-Host "$($prop.Name): $($list.Count) comments"
  # the page's own saved picks for that day, so the run can say whether one of them is being given away
  $pf = Join-Path $root ("data\plog" + $suffix[$sp] + ".json")
  if (Test-Path $pf) {
    $pl = [IO.File]::ReadAllText($pf, $utf8) | ConvertFrom-Json
    $mine = @($pl.PSObject.Properties | Where-Object { $_.Name.StartsWith("ds|$day|") } | ForEach-Object { "$($_.Value.stat): $($_.Value.name)" })
    if ($mine.Count) { Write-Host "  OUR PICKS $($mine -join '; ')" }
  }
}
if ($saved -eq 0) { Write-Host "nothing to save"; exit 0 }
$now = (Get-Date).ToUniversalTime().ToString("o")
foreach ($f in $byFile.Keys) {
  $keep = [ordered]@{}
  foreach ($k in (@($byFile[$f].Keys) | Sort-Object | Select-Object -Last 21)) { $keep[$k] = $byFile[$f][$k] }
  [IO.File]::WriteAllText($f, ([ordered]@{ updated = $now; days = $keep } | ConvertTo-Json -Depth 6 -Compress), $utf8)
}
if ($NoPush) { exit 0 }
Push-Location $root
try {
  git add -- $byFile.Keys
  git diff --cached --quiet
  if ($LASTEXITCODE -eq 0) { Write-Host "nothing new to commit"; exit 0 }
  git commit -q -m "Save Real daily poll comments" -- $byFile.Keys
  for ($i = 0; $i -lt 5; $i++) {
    git pull --rebase --autostash -q
    if ($LASTEXITCODE -eq 0) { git push -q; if ($LASTEXITCODE -eq 0) { Write-Host "pushed"; exit 0 } }
    Start-Sleep 5
  }
  Write-Host "PUSH FAILED: the commit is saved locally; it will go up with the next push"
  exit 1
} finally { Pop-Location }
