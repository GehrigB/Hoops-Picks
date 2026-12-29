# Saves Real player-poll results (read from Real's "View results" lists) into data/results_X.json,
# one file per sport, then commits and pushes them. The page turns them into each player's usual place.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\save_results.ps1 -In C:\path\results.json [-NoPush]
#
# Input JSON:
#   {"date":"2026-12-20","polls":[{"sport":"nhl","pid":417706,"title":"Player to get 2+ shots",
#     "rows":[{"n":"Hwang Hee-Chan","p":1},{"n":"Kenan Karaman","p":2}]}]}
# A poll may also name its game ("game", the page title) and its page ("code", the address after realapp.com/): polls.html shows both.
# sport is one of nba, nfl, cfb, nhl, cbb, wcbb, fc. "p" is the place Real shows (ties share a place).
# A row may also carry its votes ("v") and a poll the reader's counts ("n" rows, "v" votes): then the places and the counts are checked before
# saving, and the "No one" row must be left in for that (it is never saved). Without votes, leave out the "No one" row but keep the other players' places as Real shows them.
param([Parameter(Mandatory = $true)][string]$In, [switch]$NoPush)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$suffix = @{ nba = "_n"; nfl = "_l"; cfb = "_c"; ncaaf = "_c"; nhl = "_h"; cbb = ""; ncaam = ""; wcbb = "_w"; ncaaw = "_w"; fc = "_f"; soccer = "_f" }
$utf8 = New-Object System.Text.UTF8Encoding($false)
$src = [IO.File]::ReadAllText($In, $utf8) | ConvertFrom-Json
$day = if ($src.date) { [string]$src.date } else { (Get-Date).ToString("yyyy-MM-dd") }
$byFile = @{}
$added = 0; $skipped = 0
. (Join-Path $PSScriptRoot "poll_days.ps1"); $show = @()   # the polls for polls.html
. (Join-Path $PSScriptRoot "fc_rules.ps1"); . (Join-Path $PSScriptRoot "fc_store.ps1"); $fcErr = @(); $fcTime = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")   # soccer polls are checked once more, and every one that is not saved is logged with its reason
$late = @()   # polls of a day that should have been read before
foreach ($p in @($src.polls)) {
  $sp = [string]$p.sport
  if (-not $suffix.ContainsKey($sp.ToLower())) { Write-Host "skip poll $($p.pid): unknown sport '$sp'"; $skipped++; continue }
  $rows = @($p.rows | Where-Object { $_.n -and $_.n -notmatch '^(no ?one|nobody|none)$' -and [int]$_.p -ge 1 })
  $full = @($p.rows); $why = if (-not $p.pid) { "no poll id" } elseif ($rows.Count -eq 0) { "no rows" } else { "" }
  if (-not $why -and $null -ne $p.n -and [int]$p.n -ne $full.Count) { $why = "$($full.Count) rows, the reader saw $($p.n)" }
  if (-not $why -and @($full | Where-Object { $null -eq $_.v }).Count -eq 0) {
    foreach ($x in $full) { if ([int]$x.p -ne 1 + @($full | Where-Object { [int]$_.v -gt [int]$x.v }).Count) { $why = "place $($x.p) ($($x.n)) does not add up" } }
    if ($null -ne $p.v -and [int]$p.v -ne ($full | ForEach-Object { [int]$_.v } | Measure-Object -Sum).Sum) { $why = "the votes do not match the reader" }
  }
  if ($sp -in "fc", "soccer") {
    $v = if ($why) { @("bad|saving|$why") } else { @(Test-FcPoll @{ id = $p.pid; q = [string]$p.title; d = $day; e = [string]$p.game -replace ' (Final Score|Box Score|Match Stats).*$', ''; u = ([string]$p.code) -replace '^https?://[^/]+', ''; t = "pre"; noone = $full.Count -ne $rows.Count; rows = @($rows | ForEach-Object { , @([string]$_.n, [int]$_.p, $_.v) }) } (Get-Date).AddDays(1).ToString("yyyy-MM-dd")) }
    foreach ($x in $v) { $l, $k, $m = $x.Split("|", 3); if ($l -eq "bad") { $why = $m } elseif ($k -eq "incomplete") { continue }; $fcErr += [ordered]@{ ts = $fcTime; src = "poll saver"; id = [string]$p.pid; why = $(if ($l -eq "bad") { "not saved: $m" } else { "saved, but look at it: $m" }); poll = "$day $($p.title) $($p.game)".Trim() } } }
  if ($why) { Write-Host "NOT SAVED $sp $($p.pid) $($p.title): $why"; $skipped++; continue }
  $f = Join-Path $root ("data\results" + $suffix[$sp.ToLower()] + ".json")
  if (-not $byFile.ContainsKey($f)) {
    $db = $null
    if (Test-Path $f) { try { $db = [IO.File]::ReadAllText($f, $utf8) | ConvertFrom-Json } catch { throw "$f cannot be read: nothing was saved, so its older polls are not lost ($_)" } }
    $polls = [ordered]@{}
    if ($db -and $db.polls) { foreach ($pr in $db.polls.PSObject.Properties) { $polls[$pr.Name] = $pr.Value } }
    $byFile[$f] = $polls
  }
  $was = if ($byFile[$f].Contains([string]$p.pid)) { $byFile[$f][[string]$p.pid] }
  if ($was -and @($was.r).Count -gt $rows.Count) { Write-Host "KEPT $sp $($p.pid): the saved list is longer ($(@($was.r).Count) against $($rows.Count))"; continue }
  $byFile[$f][[string]$p.pid] = [ordered]@{ d = $day; t = [string]$p.title; r = @($rows | ForEach-Object { [ordered]@{ n = [string]$_.n; p = [int]$_.p } }) }
  $show += @{ d = $day; sp = $sp.ToLower(); t = "pre"; q = [string]$p.title; id = $p.pid; e = [string]$p.game; u = [string]$p.code; a = @($full | ForEach-Object { , @([string]$_.n, [int]$_.p, $(if ($null -ne $_.v) { [int]$_.v } else { $null })) }) }
  if (-not $was -and $day -lt (Get-Date).AddDays(-2).ToString("yyyy-MM-dd")) { $late += $day }
  $added++
}
$fcLog = @(); if ($fcErr.Count) { try { Add-FcLog (Join-Path $root "data/fc/errors.json") "errors" $fcErr 500; $fcLog = @((Join-Path $root "data/fc/errors.json")) } catch { Write-Host "ERROR LOG not updated: $_" } }
foreach ($f in $byFile.Keys) {
  $polls = $byFile[$f]
  $keys = @($polls.Keys)
  if ($keys.Count -gt 3000) { foreach ($k in $keys[0..($keys.Count - 3001)]) { $polls.Remove($k) } }
  $out = [ordered]@{ updated = (Get-Date).ToUniversalTime().ToString("o"); polls = $polls }
  [IO.File]::WriteAllText($f, ($out | ConvertTo-Json -Depth 8 -Compress), $utf8)
  Write-Host "$([IO.Path]::GetFileName($f)): $($polls.Count) polls"
}
# the page with all polls: when this fails, the results above are saved and pushed all the same
$pages = @(); try { $pages = @(Add-PollDays $show $root) } catch { Write-Host "POLL PAGE not updated: $_" }
try { $pages += @(Add-Recovered $late $root "pre-game polls" "Found when the morning task looked at the day again.") } catch { Write-Host "RECOVERY LOG not updated: $_" }
Write-Host "RESULTS saved $added polls, skipped $skipped"
if ($NoPush -or $byFile.Count -eq 0) { exit 0 }
Push-Location $root
try {
  git add -- (@($byFile.Keys) + $pages + $fcLog)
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
