# Compares every finished game (ESPN's scoreboards) with the Real polls that were collected, and says for each game whether something is missing and why.
# The number of games comes from ESPN and from Real's own day pages, never from what a reader opened: that is what the older audit could not see.
#
#   pwsh -File tools/coverage.ps1 [-From 2026-12-01] [-To 2026-12-28]     writes data/coverage/<month>.json and index.json (coverage.html shows them)
#   powershell -File tools\coverage.ps1 -Queue [-WaitHours 5] [-OutFile C:\path\q.json]  writes nothing in data; lists the pages to open again (the morning task). -WaitHours 5: also games that finished only hours ago
#
# Reads:  data/coverage/config.json        what Real normally posts, and the retry limits
#         data/coverage/scans-<month>.json what the readers saw (tools/save_scans.ps1): lists (Real's day pages) and games (their Polls windows)
#         data/polls/<day>.json, data/dstats_X.json   the saved polls
# A game's state:
#   ok        every poll Real normally posts is saved, and its Polls window was not left half read
#   none      its Polls window was read to the end: Real posted no player poll. Not a gap
#   notusual  not opened. Real does not post player polls for this kind of game, and that day's count adds up. Not checked one by one
#   nolist    finished, but Real's day page does not have the game: there is no page to read
#   question  only when config.json says midgame: a player poll posted during the game is saved without its results
#   part      fewer pre-game polls than usual        missing   none of the usual polls
#   failed    the page was opened but not read to the end
#   wait      finished less than waitHours ago: the next read has not been
# Nothing is ever filled in: a poll that was not read stays missing.
param([string]$From = "", [string]$To = "", [switch]$Queue, [string]$OutFile = "", [string]$Root = "", [string]$Now = "", [switch]$Offline, [string]$Cache = "", [int]$WaitHours = -1)
$ErrorActionPreference = "Stop"; $ProgressPreference = "SilentlyContinue"
if (-not $Root) { $Root = Split-Path -Parent $PSScriptRoot }
. (Join-Path $PSScriptRoot "coverage_rules.ps1")
$utf8 = New-Object System.Text.UTF8Encoding($false); $dir = Join-Path $Root "data/coverage"
$pt = try { [TimeZoneInfo]::FindSystemTimeZoneById("Pacific Standard Time") } catch { [TimeZoneInfo]::FindSystemTimeZoneById("America/Los_Angeles") }
$nowU = if ($Now) { ([DateTimeOffset]::Parse($Now)).UtcDateTime } else { [DateTime]::UtcNow }
$today = [TimeZoneInfo]::ConvertTimeFromUtc($nowU, $pt).ToString("yyyy-MM-dd")
if (-not $To) { $To = $today }; if (-not $From) { $From = ([DateTime]$To).AddDays(-14).ToString("yyyy-MM-dd") }
function Read-Json([string]$f) { if (Test-Path $f) { [IO.File]::ReadAllText($f, $utf8) | ConvertFrom-Json } }
function Save-Json([string]$f, $o) { $t = "$f.tmp"; [IO.File]::WriteAllText($t, (ConvertTo-Json $o -Depth 8 -Compress), $utf8); Move-Item -Force $t $f }
$cfg = Read-Json (Join-Path $dir "config.json")
if ($WaitHours -ge 0) { $cfg.waitHours = $WaitHours }
$days = @(for ($d = [DateTime]$From; $d -le [DateTime]$To; $d = $d.AddDays(1)) { $d.ToString("yyyy-MM-dd") }); $months = @($days | ForEach-Object { $_.Substring(0, 7) } | Select-Object -Unique)

# ---- finished games, from ESPN (eight addresses at a time)
Add-Type -AssemblyName System.Net.Http
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12; [Net.ServicePointManager]::DefaultConnectionLimit = 8
$hd = New-Object System.Net.Http.HttpClientHandler; $hd.AutomaticDecompression = "GZip,Deflate"; $cl = New-Object System.Net.Http.HttpClient($hd); $cl.Timeout = [TimeSpan]::FromSeconds(40)
$urls = [ordered]@{}
# the day after too: a late game can be on ESPN's next day
foreach ($sp in $CovPath.Keys) { foreach ($d in @($days) + ([DateTime]$To).AddDays(1).ToString("yyyy-MM-dd")) { $urls["$sp|$d"] = "https://site.api.espn.com/apis/site/v2/sports/$($CovPath[$sp])/scoreboard?dates=$($d -replace '-','')&limit=400$($CovQuery[$sp])" } }
$text = @{}; $keys = @($urls.Keys)
if ($Cache) { New-Item -ItemType Directory -Force $Cache | Out-Null; foreach ($k in $keys) { $f = Join-Path $Cache "$($k -replace "\|", "_").json"; if (Test-Path $f) { $text[$k] = [IO.File]::ReadAllText($f, $utf8) } } }   # only for tests: answers are kept and used again
if (-not $Offline) { foreach ($try in 1, 2, 3) { $todo = @($keys | Where-Object { -not $text[$_] }); if (-not $todo.Count) { break }; if ($try -gt 1) { Start-Sleep -Seconds 2 }
  for ($i = 0; $i -lt $todo.Count; $i += 8) { $p = @($todo[$i..([Math]::Min($i + 7, $todo.Count - 1))]); $t = @($p | ForEach-Object { $cl.GetByteArrayAsync($urls[$_]) })
    for ($k = 0; $k -lt $p.Count; $k++) { try { $text[$p[$k]] = $utf8.GetString($t[$k].GetAwaiter().GetResult()) } catch { } } } } }
if ($Cache) { foreach ($k in $keys) { if ($text[$k]) { [IO.File]::WriteAllText((Join-Path $Cache "$($k -replace "\|", "_").json"), $text[$k], $utf8) } } }
$noEspn = @($keys | Where-Object { -not $text[$_] }); $games = @{}
foreach ($k in $keys) { if (-not $text[$k]) { continue }; $sp = $k.Split("|")[0]
  foreach ($g in (Get-EspnGames $sp $text[$k] $pt)) { if ($g.day -ge $From -and $g.day -le $To) { $games["$sp|$($g.id)"] = $g } } }
if ($noEspn.Count) { Write-Host "ESPN did not answer for: $($noEspn -join ', ')" }

# ---- what the readers saw, and what is saved
$lists = @{}; $seen = @{}; $polls = @{}; $daily = @{}
foreach ($m in $months) { $s = Read-Json (Join-Path $dir "scans-$m.json"); if (-not $s) { continue }
  foreach ($x in $s.lists.PSObject.Properties) { $lists[$x.Name] = $x.Value }
  foreach ($x in $s.games) { $k = "$($x.sp)|$($x.d)"; if (-not $seen[$k]) { $seen[$k] = New-Object Collections.ArrayList }; [void]$seen[$k].Add($x) } }
foreach ($d in $days) { $f = Read-Json (Join-Path $Root "data/polls/$d.json"); if (-not $f) { continue }
  foreach ($p in $f.polls) { $sp = Get-CovSport $p.s $p.l; if (-not $sp) { continue }
    if ($p.t -eq "day") { $daily["$sp|$d"] = 1 + $daily["$sp|$d"]; continue }; if ($p.t -notin "pre", "mid") { continue }
    $k = "$sp|$d"; if (-not $polls[$k]) { $polls[$k] = New-Object Collections.ArrayList }; [void]$polls[$k].Add($p) } }
$suf = @{ nba = "_n"; nhl = "_h"; nfl = "_l"; cfb = "_c"; cbb = ""; wcbb = "_w"; fc = "_f" }; $dst = @{}
foreach ($sp in $suf.Keys) { $j = Read-Json (Join-Path $Root "data/dstats$($suf[$sp]).json"); if ($j) { foreach ($x in $j.days.PSObject.Properties) { $dst["$sp|$($x.Name)"] = @($x.Value.polls).Count } } }

# ---- game by game
$rows = New-Object Collections.ArrayList; $dayRows = New-Object Collections.ArrayList; $pages = New-Object Collections.ArrayList; $alerts = New-Object Collections.ArrayList; $skipped = @{}
foreach ($k in $noEspn) { $a = $k.Split("|"); if ($a[1] -le $To) { $skipped[$k] = 1; [void]$alerts.Add([ordered]@{ d = $a[1]; sp = $a[0]; w = "ESPN's scoreboard did not answer, so this day was not checked" }) } }
foreach ($sp in $CovPath.Keys) { foreach ($d in $days) { $k = "$sp|$d"; if ($skipped[$k]) { continue }
  $dayGames = @($games.Values | Where-Object { $_.sp -eq $sp -and $_.day -eq $d } | Sort-Object start, id); if (-not $dayGames.Count -and -not $lists[$k]) { continue }
  $r = Get-DayCoverage $sp $d $dayGames @($seen[$k]) $lists[$k] @($polls[$k]) $cfg $nowU
  # the daily post: Real's day page says whether there was one
  $n = [Math]::Max([int]$dst[$k], [int]$daily[$k]); $onReal = $lists[$k]
  $r.day.daily = $n; $r.day.dstate = if ($n) { "ok" } elseif ($onReal -and $onReal.post) { "missing" } elseif ($onReal) { "none" } elseif ($r.day.fin) { if ($r.day.state -eq "wait") { "wait" } else { "unread" } } else { "" }
  foreach ($x in $r.rows) { [void]$rows.Add($x) }; [void]$dayRows.Add($r.day); foreach ($q in $r.queue) { [void]$pages.Add($q) }; foreach ($a in $r.alerts) { [void]$alerts.Add($a) }
  if ($r.day.dstate -eq "missing") { [void]$alerts.Add([ordered]@{ d = $d; sp = $sp; w = "Real had a daily Player stat picks post, but its results are not saved" }); [void]$pages.Add([ordered]@{ sp = $sp; d = $d; page = "daily"; why = "daily results not saved" }) }
} }
$q = @($pages | Sort-Object @{ e = { $CovRank[[string]$_.why] } }, @{ e = { $_.d }; Descending = $true } | Select-Object -First ([int]$cfg.queueMax))
if ($Queue) {
  if ($OutFile) { Save-Json $OutFile @($q) }
  foreach ($x in $q) { Write-Host "OPEN $($x.sp)|$($x.d) $($x.page)$(if ($x.code) { " /$($x.code)" }) $($x.game): $($x.why)$(if ($x.tries) { " (tried $($x.tries) times)" })" }
  foreach ($a in $alerts) { Write-Host "ALERT $($a.sp)|$($a.d) $($a.w)" }
  Write-Host "QUEUE $($q.Count) pages to open$(if ($pages.Count -gt $q.Count) { ", $($pages.Count - $q.Count) more later" }), $($alerts.Count) alerts, $From to $To"; exit 0 }

# ---- save: a run over two weeks replaces only those days
foreach ($m in $months) { $f = Join-Path $dir "$m.json"; $old = Read-Json $f; $keepR = @(); $keepD = @()
  $gone = { param($x) $x.d -lt $From -or $x.d -gt $To -or $skipped["$($x.sp)|$($x.d)"] }
  if ($old) { $keepR = @($old.rows | Where-Object { & $gone $_ }); $keepD = @($old.days | Where-Object { & $gone $_ }) }
  Save-Json $f ([ordered]@{ month = $m; rows = @(@($keepR) + @($rows | Where-Object { $_.d.StartsWith($m) }) | Sort-Object d, sp, e); days = @(@($keepD) + @($dayRows | Where-Object { $_.d.StartsWith($m) }) | Sort-Object d, sp) }) }
$ixf = Join-Path $dir "index.json"; $ix = Read-Json $ixf; $all = @(Get-ChildItem $dir -Filter "????-??.json" | ForEach-Object { $_.BaseName } | Sort-Object)
$was = @{}; if ($ix) { foreach ($a in $ix.alerts) { $was["$($a.sp)|$($a.d)|$($a.w)"] = $a.since } }
foreach ($a in $alerts) { $s = $was["$($a.sp)|$($a.d)|$($a.w)"]; $a.since = if ($s) { $s } else { $today } }
Save-Json $ixf ([ordered]@{ updated = $nowU.ToString("yyyy-MM-ddTHH:mmZ"); checked = @($From, $To); months = $all; alerts = @($alerts); queue = @($q); queued = $pages.Count })
foreach ($g in ($rows | Group-Object { "$($_.sp) $($_.s)" } | Sort-Object Name)) { Write-Host "$($g.Name): $($g.Count)" }
foreach ($a in $alerts) { Write-Host "$(if ($env:GITHUB_ACTIONS) { '::warning title=Poll coverage::' } else { 'ALERT ' })$($a.sp) $($a.d): $($a.w)" }
Write-Host "COVERAGE $From to ${To}: $($rows.Count) finished games, $($pages.Count) pages to open again, $($alerts.Count) alerts"
