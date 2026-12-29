# Saves what the readers saw on Real, so tools/coverage.ps1 can tell which finished games were read, which were not, and why.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\save_scans.ps1 -In C:\path\scans.json [-NoPush]
#
# Input: {"days":{...},"games":[{"k":"nfl|2026-12-28|<code>",...}]}: localStorage.__mday and __mgame of tools/read_many.js, the games as a list, because page
# codes that differ only by capitals would be one and the same name in an object here. In the page:
#   JSON.stringify({days:JSON.parse(localStorage.__mday||"{}"),games:Object.entries(JSON.parse(localStorage.__mgame||"{}")).map(([k,v])=>({k,...v}))})
# It writes data/coverage/scans-<month>.json:
#   lists  "cbb|2026-12-29": {n: games on Real's day page, s, post: the page has a "Player stat picks" post, at}
#   games  {sp, d, c: page code, t: name and score, s: listed (never opened) | ok | none | partial | failed, p, m, o: pre-game, mid-game and other polls seen, n: times opened, at, w: what went wrong}
# and the results of player polls posted during a game (kind midgame) go to data/polls/<day>.json. They are never put in data/results_X.json: a player's
# usual place comes from pre-game polls only. Pre-game polls that are not saved yet are listed at the end; -NewPre C:\path\pre writes them to C:\path\pre-<day>.json for save_results.ps1.
param([Parameter(Mandatory = $true)][string]$In, [switch]$NoPush, [string]$Root = "", [string]$NewPre = "")
$ErrorActionPreference = "Stop"; if (-not $Root) { $Root = Split-Path -Parent $PSScriptRoot }
. (Join-Path $PSScriptRoot "poll_days.ps1"); $utf8 = New-Object System.Text.UTF8Encoding($false); $dir = Join-Path $Root "data/coverage"
$src = [IO.File]::ReadAllText($In, $utf8) | ConvertFrom-Json; $byM = @{}; $changed = @(); $newS = 0; $bad = 0
$sports = "nba", "nhl", "nfl", "cfb", "cbb", "wcbb", "fc"
function Open-Month([string]$m) {
  if ($byM[$m]) { return $byM[$m] }; $f = Join-Path $dir "scans-$m.json"; $L = [ordered]@{}; $G = New-Object 'Collections.Generic.Dictionary[string,object]' ([StringComparer]::Ordinal)   # page codes differ by capitals only
  if (Test-Path $f) { $j = [IO.File]::ReadAllText($f, $utf8) | ConvertFrom-Json; foreach ($x in $j.lists.PSObject.Properties) { $L[$x.Name] = $x.Value }; foreach ($x in $j.games) { $G["$($x.sp)|$($x.d)|$($x.c)"] = $x } }
  $byM[$m] = @{ f = $f; L = $L; G = $G }; $byM[$m] }
function Get-GameName([string]$t) { ($t -replace ' (Final Score|Box Score|Match Stats|Stats, Box Scores).*$', '') -replace ' \| Real Sports App$', '' }
foreach ($x in @($src.days.PSObject.Properties)) { if (-not $x) { continue }; $sp, $d = $x.Name.Split("|"); $v = $x.Value; if ($sp -notin $sports -or $d -notmatch '^\d{4}-\d\d-\d\d$') { Write-Host "left out: day $($x.Name)"; continue }
  $M = Open-Month $d.Substring(0, 7); $real = @($v.games | Where-Object { $_ -and $_[2] -ne "?" })   # "?" is a tile that is not clearly a game, such as a player with his statistics
  foreach ($g in @($v.games | Where-Object { $_ -and $_[2] -eq "?" })) { Write-Host "NOT A GAME? $($x.Name) /$($g[0]) $($g[1])" }
  $M.L[$x.Name] = [ordered]@{ n = $real.Count; s = $v.s; post = [bool]$v.post; at = $v.at }
  foreach ($g in $real) { $k = "$sp|$d|$($g[0])"; if (-not $M.G.ContainsKey($k)) { $M.G[$k] = [pscustomobject][ordered]@{ sp = $sp; d = $d; c = $g[0]; t = $g[1]; s = "listed"; p = 0; m = 0; o = 0; n = 0; at = $v.at; w = "" } } elseif ($M.G[$k].t -notmatch '\d+-\d+') { $M.G[$k].t = $g[1] } } }
$show = @(); $pre = @()
# the days of those that are saved as a question only until now
function Get-MidOpen($new) { foreach ($g in ($new | Group-Object { $_.d })) { $f = Join-Path $Root "data/polls/$($g.Name).json"; if (-not (Test-Path $f)) { continue }; $open = New-Object "Collections.Generic.HashSet[string]"; foreach ($p in ([IO.File]::ReadAllText($f, $utf8) | ConvertFrom-Json).polls) { if ($p.t -eq "mid" -and -not @($p.a).Count) { [void]$open.Add("$($p.u)|$($p.q)") } }; foreach ($p in $g.Group) { if ($open.Contains("$($p.u)|$($p.q)")) { $g.Name } } } }
foreach ($v in @($src.games)) { if (-not $v) { continue }; $sp, $d, $c = ([string]$v.k).Split("|"); if ($sp -notin $sports -or $d -notmatch '^\d{4}-\d\d-\d\d$' -or -not $c) { Write-Host "left out: game $($v.k)"; continue }
  $M = Open-Month $d.Substring(0, 7); $k = "$sp|$d|$c"; $o = if ($M.G.ContainsKey($k)) { $M.G[$k] }; if ($o -and $o.at -eq $v.at -and $o.n) { continue }   # the same reading twice
  $t = Get-GameName ([string]$v.t); if ($t -notmatch '\d+-\d+' -and $o) { $t = $o.t }; $s = [string]$v.s; if ($s -notin "ok", "none", "partial") { $s = "failed" }
  # a failed look never wipes out what a complete one found
  if ($o -and $o.s -in "ok", "none" -and $s -notin "ok", "none") { $o.n = [int]$o.n + 1; continue }
  $M.G[$k] = [pscustomobject][ordered]@{ sp = $sp; d = $d; c = $c; t = $t; s = $s; p = [int]$v.p; m = [int]$v.m; o = [int]$v.o; n = 1 + [int]$o.n; at = $v.at; w = $(if ($s -in "ok", "none") { "" } else { [string]$v.w }) }; $newS++
  foreach ($p in @($v.polls)) { if (-not $p) { continue }; $rows = @($p.r); $why = if (-not $p.id) { "no poll id" } elseif (-not $rows.Count) { "no rows" } else { "" }
    foreach ($r in $rows) { if (-not $why -and [int]$r[0] -ne 1 + @($rows | Where-Object { [int]$_[2] -gt [int]$r[2] }).Count) { $why = "place $($r[0]) ($($r[1])) does not add up" } }
    if ($why) { Write-Host "NOT SAVED $k $($p.id) $($p.t): $why"; $bad++; continue }
    if ($p.kind -eq "midgame") { $show += @{ d = $d; sp = $sp; t = "mid"; q = [string]$p.t; id = [int]$p.id; e = $t; u = $c; a = @($rows | ForEach-Object { , @([string]$_[1], [int]$_[0], [int]$_[2]) }) } }
    else { $pre += [ordered]@{ sport = $sp; date = $d; kind = $p.kind; pid = [int]$p.id; title = [string]$p.t; game = [string]$v.t; code = $c; n = $rows.Count; v = ($rows | ForEach-Object { [int]$_[2] } | Measure-Object -Sum).Sum; rows = @($rows | ForEach-Object { [ordered]@{ n = [string]$_[1]; p = [int]$_[0]; v = [int]$_[2] } }) } } } }
foreach ($m in $byM.Keys) { $M = $byM[$m]; $tmp = "$($M.f).tmp"; [IO.File]::WriteAllText($tmp, (ConvertTo-Json ([ordered]@{ lists = $M.L; games = @($M.G.Values | Sort-Object d, sp, c) }) -Depth 6 -Compress), $utf8); Move-Item -Force $tmp $M.f; $changed += $M.f }
$before = Get-MidOpen $show
$changed += @(Add-PollDays $show $Root)
$changed += @(Add-Recovered $before $Root "results of polls posted during a game" "Only the question had been saved: the results were not opened before.")
# pre-game polls that are not in data/results_X.json yet
$suf = @{ nba = "_n"; nhl = "_h"; nfl = "_l"; cfb = "_c"; cbb = ""; wcbb = "_w"; fc = "_f" }; $new = @()
foreach ($g in ($pre | Group-Object { $_.sport })) { $f = Join-Path $Root "data/results$($suf[$g.Name]).json"; $have = if (Test-Path $f) { ([IO.File]::ReadAllText($f, $utf8) | ConvertFrom-Json).polls }; $new += @($g.Group | Where-Object { -not $have -or -not $have.([string]$_.pid) }) }
foreach ($p in $new) { Write-Host "PRE-GAME POLL NOT SAVED YET $($p.sport)|$($p.date) $($p.pid) $($p.title) ($($p.kind)), $($p.game)" }
# one file per day, ready for save_results.ps1. Titles the reader did not know (kind verify) are only listed: look at them first
if ($NewPre) { foreach ($g in ($new | Where-Object { $_.kind -eq "player" } | Group-Object { $_.date })) { $f = "$NewPre-$($g.Name).json"; [IO.File]::WriteAllText($f, (ConvertTo-Json ([ordered]@{ date = $g.Name; polls = @($g.Group) }) -Depth 6), $utf8); Write-Host "READY $f" } }
Write-Host "SCANS $newS game pages, $(@($src.days.PSObject.Properties).Count) day pages, $($show.Count) mid-game polls with results, $bad not saved, $($new.Count) new pre-game polls"
if ($NoPush) { exit 0 }
Push-Location $Root
try { git add -- $changed; git diff --cached --quiet; if ($LASTEXITCODE -eq 0) { Write-Host "nothing new to commit"; exit 0 }
  git commit -q -m "Save poll scans"
  for ($i = 0; $i -lt 5; $i++) { git pull --rebase --autostash -q; if ($LASTEXITCODE -eq 0) { git push -q; if ($LASTEXITCODE -eq 0) { Write-Host "pushed"; exit 0 } }; Start-Sleep 5 }
  Write-Host "PUSH FAILED: the commit is saved locally; it will go up with the next push"; exit 1 } finally { Pop-Location }
