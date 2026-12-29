# Keeps the results task's scan log and lists what may still be missing, so no poll is skipped without a word.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\audit_polls.ps1 [-Add C:\path\scan.json] [-From 2026-12-14] [-To 2026-12-27]
#
# -Add takes a JSON array with one entry per page the task opened and adds it to the log (a page opened again replaces its older entry):
#   {"page":"day","sport":"cfb","day":"2026-12-19","status":"ok","games":3,"statPost":true,"verify":[]}                   read_day.js
#   {"page":"daily","sport":"cfb","day":"2026-12-19","status":"ok","polls":3,"why":""}                                   read_daily_results.js (status ok, none, unsure or held)
#   {"page":"game","sport":"cfb","day":"2026-12-19","code":"XWyTmIDFPoG","status":"ok","seen":13,"player":3,"midgame":6,"other":4,"fallback":0,"why":"","verify":[]}   read_game_polls.js
# Then it reads the log and the saved data and prints one line for everything that needs another look:
#   NO DAILY   the sport played that day (in-game polls are saved, or the day page had the post) but no daily results are saved, and no scan found "no post"
#   DAILY PART a daily poll whose line was posted has no results
#   ID HOLE    Real numbers a day's pre-game polls in even steps: a hole means a poll or a game was passed over. Only a hint where to look: never save an id from it
#   GAMES      fewer games were opened than the day page listed
#   SCAN       a page that failed, or was read only in part
#   CHECK      a possible poll the readers did not know: look at it by hand
# -To defaults to yesterday (Pacific), -From to 13 days before that. It changes nothing but its own log.
param([string]$Add = "", [string]$From = "", [string]$To = "", [string]$Log = "$env:USERPROFILE\.claude\scheduled-tasks\real-poll-results\scan-log.jsonl")
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot; $utf8 = New-Object System.Text.UTF8Encoding($false)
if (-not $To) { $To = [TimeZoneInfo]::ConvertTimeBySystemTimeZoneId([DateTime]::UtcNow, "Pacific Standard Time").AddDays(-1).ToString("yyyy-MM-dd") }
if (-not $From) { $From = ([DateTime]$To).AddDays(-13).ToString("yyyy-MM-dd") }
$scan = [ordered]@{}
function Get-Key($e) { "$($e.page)|$($e.sport)|$($e.day)|$($e.code)" }
if (Test-Path $Log) { foreach ($l in [IO.File]::ReadAllLines($Log, $utf8)) { if ($l.Trim()) { try { $e = $l | ConvertFrom-Json; $scan[(Get-Key $e)] = $e } catch { Write-Host "log line not readable, left out: $($l.Substring(0, [Math]::Min(60, $l.Length)))" } } } }
if ($Add) {
  $new = [IO.File]::ReadAllText($Add, $utf8) | ConvertFrom-Json; $n = 0
  foreach ($e in $new) {
    if ($e.page -notin "day", "daily", "game" -or $e.day -notmatch '^\d{4}-\d{2}-\d{2}$' -or -not $e.sport -or -not $e.status) { Write-Host "NOT LOGGED (page, sport, day or status is missing): $($e | ConvertTo-Json -Compress)"; continue }
    $e | Add-Member at (Get-Date).ToUniversalTime().ToString("s") -Force; $k = Get-Key $e; if ($scan.Contains($k)) { $scan.Remove($k) }; $scan[$k] = $e; $n++
  }
  $old = ([DateTime]$To).AddDays(-60).ToString("yyyy-MM-dd")
  [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($Log)) | Out-Null
  [IO.File]::WriteAllLines($Log, [string[]]@($scan.Values | Where-Object { $_.day -ge $old } | ForEach-Object { $_ | ConvertTo-Json -Compress -Depth 5 }), $utf8)
  Write-Host "LOG $n pages added"
}
function Read-Data($f) { $p = Join-Path $root "data\$f"; if (Test-Path $p) { [IO.File]::ReadAllText($p, $utf8) | ConvertFrom-Json } }
$out = New-Object Collections.Generic.List[string]; $ids = @{}
$S = [ordered]@{ nba = "_n"; nhl = "_h"; cbb = ""; nfl = "_l"; cfb = "_c"; fc = "_f"; wcbb = "_w" }
foreach ($sp in $S.Keys) {
  $res = Read-Data "results$($S[$sp]).json"; $ds = Read-Data "dstats$($S[$sp]).json"; $dl = Read-Data "dlines$($S[$sp]).json"
  $days = @{}; if ($res) { foreach ($p in $res.polls.PSObject.Properties) { $d = $p.Value.d; if ($d -ge $From -and $d -le $To) { if (-not $days[$d]) { $days[$d] = @() }; $days[$d] += [int]$p.Name } } }
  $ids[$sp] = $days; $have = @{}; if ($ds) { foreach ($d in $ds.days.PSObject.Properties) { $have[$d.Name] = @($d.Value.polls | ForEach-Object { [string]$_.t }) } }
  $line = @{}; if ($dl) { foreach ($d in $dl.days.PSObject.Properties) { $line[$d.Name] = @($d.Value.polls) } }
  $posted = @($scan.Values | Where-Object { $_.page -eq "day" -and $_.sport -eq $sp -and $_.statPost } | ForEach-Object { $_.day })
  foreach ($d in (@($days.Keys) + @($line.Keys) + $posted | Sort-Object -Unique)) {
    if ($d -lt $From -or $d -gt $To) { continue }
    $sc = $scan["daily|$sp|$d|"]
    if (-not $have.ContainsKey($d)) { if (-not ($sc -and $sc.status -eq "none")) { $why = if ($line.ContainsKey($d)) { "its lines were posted: $($line[$d] -join ', ')" } elseif ($d -in $posted) { "the day page had the post" } else { "$($days[$d].Count) in-game polls that day" }; $out.Add("NO DAILY   $sp|$d ($why)") } }
    elseif ($line.ContainsKey($d)) { $m = @($line[$d] | Where-Object { $_ -notin $have[$d] }); if ($m.Count) { $out.Add("DAILY PART $sp|$d no results for: $($m -join ', ')") } }
  }
}
# ids: NBA, NHL and CBB share one row of numbers, two apart; NFL, CFB and FC get a small run per game (2 of 3, 3 of 4, 2 of 4)
$all = @("nba", "nhl", "cbb" | ForEach-Object { $ids[$_].Keys } | Sort-Object -Unique)
foreach ($d in $all) {
  $own = @{}; foreach ($sp in "nba", "nhl", "cbb") { foreach ($i in @($ids[$sp][$d])) { if ($i) { $own[$i] = $sp } } }
  $L = @($own.Keys | Sort-Object); $lone = { param($x) -not ($own.ContainsKey($x - 2) -or $own.ContainsKey($x + 2)) }   # the extra "Game of the day" polls stand alone, far above the rest
  for ($i = 1; $i -lt $L.Count; $i++) { $g = $L[$i] - $L[$i - 1]; if ($g -gt 2 -and $g -le 24 -and $g % 2 -eq 0 -and -not ((& $lone $L[$i]) -and (& $lone $L[$i - 1]))) { $out.Add("ID HOLE    $($own[$L[$i-1]])|$d $($g/2-1) between $($L[$i-1]) and $($L[$i])$(if ($own[$L[$i]] -ne $own[$L[$i-1]]) { " (or $($own[$L[$i]]))" })") } }
}
foreach ($q in @("nfl", 2, 3), @("cfb", 3, 4), @("fc", 2, 4)) {
  $sp, $size, $step = $q
  foreach ($d in ($ids[$sp].Keys | Sort-Object)) {
    $L = @($ids[$sp][$d] | Sort-Object); $runs = @(); foreach ($i in $L) { if ($runs.Count -and $i -eq $runs[-1][-1] + 1) { $runs[-1] += $i } else { $runs += , @($i) } }
    $main = @($runs | Where-Object { [Math]::Abs($_[0] - $runs[0][0]) -lt 400 })
    if ($main.Count -ge 1) { foreach ($r in $main) { if ($r.Count -lt $size) { $out.Add("ID HOLE    $sp|$d a game with $($r.Count) of the usual $size polls: $($r -join ', ')") } } }
    for ($i = 1; $i -lt $main.Count; $i++) { $g = $main[$i][0] - $main[$i - 1][0]; if ($g -ge 2 * $step -and $g -le 12 * $step) { $out.Add("ID HOLE    $sp|$d about $([Math]::Floor($g / $step) - 1) games between $($main[$i-1][-1]) and $($main[$i][0])") } }
  }
}
$in = @($scan.Values | Where-Object { $_.day -ge $From -and $_.day -le $To })
foreach ($e in $in) {
  $who = "$($e.sport)|$($e.day)$(if ($e.code) { " game /$($e.code)" })"
  if ($e.page -eq "day" -and $e.games -gt 0) { $n = @($in | Where-Object { $_.page -eq "game" -and $_.sport -eq $e.sport -and $_.day -eq $e.day }).Count; if ($n -gt 0 -and $n -lt $e.games) { $out.Add("GAMES      $who $n of $($e.games) games opened") } }
  if ($e.status -notin "ok", "none", "not found") { $out.Add("SCAN       $who $($e.page) page: $($e.status)$(if ($e.why) { ", $($e.why)" })") }
  foreach ($v in @($e.verify)) { if ($v) { $out.Add("CHECK      $who $(if ($v -is [string]) { $v } else { $v.t })") } }
}
foreach ($x in $out) { Write-Host $x }
$g = @($in | Where-Object { $_.page -eq "game" })
Write-Host "SCANNED $From to ${To}: $(@($in | Where-Object { $_.status -in 'ok','none','not found' }).Count) of $($in.Count) logged pages complete, $($g.Count) games, $(($g | Measure-Object player -Sum).Sum + 0) player polls, $(($g | Measure-Object fallback -Sum).Sum + 0) found by a fallback"
Write-Host "AUDIT $($out.Count) to look at"
