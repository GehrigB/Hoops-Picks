# Saves the lines of Real's daily "Player stat picks" polls (the poll titles, such as "24+ points") as soon as
# Real posts them, usually a day ahead, into data/dlines_X.json, one file per sport, then commits and pushes.
# The page uses them so its daily picks are made for the line Real actually set, for today and tomorrow.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\save_lines.ps1 -In C:\path\lines.json [-NoPush]
#
# Input JSON: an object keyed "sport|YYYY-MM-DD":
#   {"nba|2026-12-22":{"post":"/abi6HRFJN3q","polls":["24+ points","4+ assists","6+ rebounds","4+ threes"]}}
# sport is one of nba, nfl, cfb, nhl, cbb, wcbb, fc. Days without a post (no "polls") are skipped.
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
  $polls = @($rec.polls | Where-Object { $_ -match '^\d+\+ ' } | ForEach-Object { [string]$_ })
  foreach ($t in @($rec.polls) + @($rec.odd)) { if ($t -and $t -notmatch '^\d+\+ ') { Write-Host "CHECK $($prop.Name): the page cannot use the poll '$t' yet" } }
  if ($polls.Count -eq 0) { $skipped++; continue }
  $f = Join-Path $root ("data\dlines" + $suffix[$sp.ToLower()] + ".json")
  if (-not $byFile.ContainsKey($f)) {
    $days = [ordered]@{}
    if (Test-Path $f) {
      try { $db = [IO.File]::ReadAllText($f, $utf8) | ConvertFrom-Json; foreach ($d in $db.days.PSObject.Properties) { $days[$d.Name] = $d.Value } } catch { throw "$f cannot be read: nothing was saved, so its older days are not lost ($_)" }
    }
    $byFile[$f] = $days
  }
  $was = if ($byFile[$f].Contains($day)) { $byFile[$f][$day] }
  if ($was -and [string]$was.post -eq [string]$rec.post -and @($was.polls).Count -gt $polls.Count) { Write-Host "KEPT $($prop.Name): $(@($was.polls).Count) lines are saved, only $($polls.Count) were read this time"; continue }
  $byFile[$f][$day] = [ordered]@{ post = [string]$rec.post; polls = $polls; seen = (Get-Date).ToUniversalTime().ToString("o") }
  $added++
}
foreach ($f in $byFile.Keys) {
  $days = $byFile[$f]
  $keep = [ordered]@{}
  foreach ($k in (@($days.Keys) | Sort-Object | Select-Object -Last 21)) { $keep[$k] = $days[$k] }
  $out = [ordered]@{ updated = (Get-Date).ToUniversalTime().ToString("o"); days = $keep }
  [IO.File]::WriteAllText($f, ($out | ConvertTo-Json -Depth 6 -Compress), $utf8)
  Write-Host "$([IO.Path]::GetFileName($f)): $($keep.Count) days"
}
Write-Host "LINES saved $added days, skipped $skipped"
if ($NoPush -or $byFile.Count -eq 0) { exit 0 }
Push-Location $root
try {
  git add -- $byFile.Keys
  git diff --cached --quiet
  if ($LASTEXITCODE -eq 0) { Write-Host "nothing new to commit"; exit 0 }
  git commit -q -m "Save Real daily poll lines"
  for ($i = 0; $i -lt 5; $i++) {
    git pull --rebase --autostash -q
    if ($LASTEXITCODE -eq 0) { git push -q; if ($LASTEXITCODE -eq 0) { Write-Host "pushed"; exit 0 } }
    Start-Sleep 5
  }
  Write-Host "PUSH FAILED: the commit is saved locally; it will go up with the next push"
  exit 1
} finally { Pop-Location }
