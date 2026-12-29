# Checks every saved Real player poll against official game records: which game it belongs to, on what day that game was played, and whether each player took part.
# The saved polls (data/results_X.json, data/dstats_X.json, data/polls) are never changed. The outcome goes next to them, and the page uses only what was verified here:
#   data/participation/X.json      {updated, polls:{"<poll id>":{d:day of the game, e:ESPN game id, ok, f:finished checking, n:players, p:played, x:{name:[status, why]}}}, daily:{"<day>|<poll>":{...}}}
#                                  x lists everyone who is NOT a verified participant. A poll or player that was never checked counts as UNKNOWN.
#   data/participation/log_X.json  every correction ever made, newest last: [when, kind, day, poll, player, was, now, why]
#   data/participation/report.json the counts and the records a person should look at (checks.html shows it)
#
#   pwsh -File tools/verify_polls.ps1 [-Sports n,h,m,l,c,f] [-From 2026-12-01] [-Cache folder] [-ReportOnly] [-NoReport] [-All]
#   -Warm -From -To only fills the cache folder for those days, so a big first run can be split over several windows
#
# Finished polls are not checked again (-All does). X is n NBA, h NHL, m men's college basketball, l NFL, c college football, f soccer.
param([string]$Sports = "n,h,m,l,c,f", [string]$From = "", [string]$To = "", [switch]$Warm, [string]$Cache = "", [switch]$ReportOnly, [switch]$NoReport, [switch]$All, [string]$Out = "")
$ErrorActionPreference = "Stop"; $ProgressPreference = "SilentlyContinue"
$root = Split-Path -Parent $PSScriptRoot
. (Join-Path $PSScriptRoot "participation_rules.ps1")
$utf8 = New-Object System.Text.UTF8Encoding($false); $inv = [Globalization.CultureInfo]::InvariantCulture
if (-not $Out) { $Out = Join-Path $root "data/participation" }; New-Item -ItemType Directory -Force $Out | Out-Null
Add-Type -AssemblyName System.Net.Http
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
[Net.ServicePointManager]::DefaultConnectionLimit = 8
$hd = New-Object System.Net.Http.HttpClientHandler; $hd.AutomaticDecompression = "GZip,Deflate"
$cl = New-Object System.Net.Http.HttpClient($hd); $cl.Timeout = [TimeSpan]::FromSeconds(40)
$B = "https://site.api.espn.com/apis/site/v2/sports/"; $Core = "https://sports.core.api.espn.com/v2/sports/"
$Path = @{ n = "basketball/nba"; h = "hockey/nhl"; m = "basketball/mens-college-basketball"; l = "football/nfl"; c = "football/college-football"; f = "soccer/all" }
$Query = @{ m = "&groups=50"; c = "&groups=80" }; $Sfx = @{ n = "_n"; h = "_h"; m = ""; l = "_l"; c = "_c"; f = "_f" }
$League = @{ n = "NBA"; h = "NHL"; m = "Men's college basketball"; l = "NFL"; c = "College football"; f = "Soccer" }
# the soccer leagues Real has polls for (ESPN's number -> its short name)
$Soc = @{ "700" = "eng.1"; "3914" = "eng.2"; "3918" = "eng.fa"; "3920" = "eng.league_cup"; "710" = "fra.1"; "720" = "ger.1"; "730" = "ita.1"; "740" = "esp.1"; "760" = "mex.1"; "770" = "usa.1"; "775" = "uefa.champions"; "776" = "uefa.europa" }

# texts of a list of addresses, 8 at a time ($null when an address failed three times)
function Get-Texts([string[]]$urls) {
  $res = @{}
  foreach ($try in 1, 2, 3) { $todo = @($urls | Where-Object { $_ -and -not $res[$_] } | Select-Object -Unique); if (-not $todo.Count) { break }; if ($try -gt 1) { Start-Sleep -Seconds 1 }
    for ($i = 0; $i -lt $todo.Count; $i += 8) { $p = @($todo[$i..([Math]::Min($i + 7, $todo.Count - 1))]); $t = @($p | ForEach-Object { $cl.GetByteArrayAsync($_) })
      for ($k = 0; $k -lt $p.Count; $k++) { try { $res[$p[$k]] = $utf8.GetString($t[$k].GetAwaiter().GetResult()) } catch { $res[$p[$k]] = $null } } } }
  $res
}
# the same for squads and game-day lists: read once per run, and kept in the cache folder when there is one
$Kept = @{}; function Get-Kept([string[]]$urls) {
  $f = { param($u) Join-Path $Cache ("x_" + ($u -replace '^https://[^/]+/', '' -replace '[^A-Za-z0-9]+', '_') + ".txt") }
  $need = @(foreach ($u in ($urls | Select-Object -Unique)) { if (-not $u -or $Kept[$u]) { continue }; if ($Cache -and (Test-Path (& $f $u))) { $Kept[$u] = [IO.File]::ReadAllText((& $f $u), $utf8) } else { $u } })
  if ($need.Count) { $r = Get-Texts $need; foreach ($u in $need) { $Kept[$u] = $r[$u]; if ($Cache -and $r[$u]) { [IO.File]::WriteAllText((& $f $u), $r[$u], $utf8) } } }
  $Kept }
function Read-Json([string]$f) { if (Test-Path $f) { [IO.File]::ReadAllText($f, $utf8) | ConvertFrom-Json } }
function Save-Json([string]$f, $o) { $t = "$f.tmp"; [IO.File]::WriteAllText($t, (ConvertTo-Json $o -Depth 8 -Compress), $utf8); Move-Item -Force $t $f }
function ConvertTo-Utc($s) { ([DateTimeOffset]::Parse($(if ($s -is [DateTime]) { $s.ToUniversalTime().ToString("o") } else { [string]$s }), $inv, [Globalization.DateTimeStyles]::AssumeUniversal)).UtcDateTime }
# one top-level part of an answer, without reading the rest (the play-by-play is most of it)
function Get-Part([string]$t, [string]$name) {
  $at = if ($t.StartsWith("{`"$name`":")) { 0 } else { $t.IndexOf(",`"$name`":[") }; if ($at -lt 0) { return $null }
  $i = $t.IndexOf(":", $at) + 1
  # nearly always the part ends where one of these begins; when it does not read as JSON, look for the matching bracket
  foreach ($nx in @{ boxscore = @(',"format":'); injuries = @(',"broadcasts":'); rosters = @(',"article":', ',"videos":', ',"header":') }[$name]) { $e = $t.IndexOf($nx, $i); if ($e -gt 0) { try { return ($t.Substring($i, $e - $i) | ConvertFrom-Json) } catch {} } }
  $open = $t[$i]; $close = if ($open -eq "[") { "]" } else { "}" }; $d = 0; $q = $false; $n = $t.Length
  $rx = [regex]'["\[\]{}]'; $p = $i
  while ($p -lt $n) { $m = $rx.Match($t, $p); if (-not $m.Success) { break }; $c = $m.Value
    if ($c -eq '"') { $p = $m.Index + 1; while ($true) { $e = $t.IndexOf('"', $p); $z = $e - 1; while ($t[$z] -eq '\') { $z-- }; $p = $e + 1; if ((($e - 1 - $z) % 2) -eq 0) { break } }; continue }
    if ($c -eq "[" -or $c -eq "{") { $d++ } else { $d--; if ($d -eq 0) { return ($t.Substring($i, $m.Index - $i + 1) | ConvertFrom-Json) } }
    $p = $m.Index + 1 }
  $null
}
function Num($s) { if ([Convert]::ToString($s, $inv) -match '^\s*(-?\d+(?:\.\d+)?)') { [double]::Parse($Matches[1], $inv) } else { 0 } }   # "3-7": 3 made

$Ev = @{}; $DayEv = @{}; $Loc = @{}   # games by id, the game ids of each ESPN day, school name -> team ids
function Add-Boards([string]$sp, [string[]]$days) {   # days as yyyy-MM-dd
  $need = @($days | Where-Object { -not $DayEv.ContainsKey("$sp|$_") } | Select-Object -Unique); if (-not $need.Count) { return }
  if ($Cache) { foreach ($d in $need) { $j = Read-Json (Join-Path $Cache "day_$sp$d.json"); if (-not $j) { continue }
      $DayEv["$sp|$d"] = @(foreach ($e in $j.g) { $id = "$sp$($e.id)"; $id; if ($Ev.ContainsKey($id)) { continue }
          $g = @{ id = $e.id; sp = $sp; lg = $e.lg; start = ConvertTo-Utc $e.start; state = $e.state; box = $null; inj = @(); k = $null; teams = @(foreach ($x in $e.teams) { @{ id = $x.id; n = @($x.n); s = $x.s; full = $false; loc = $x.loc } }) }
          foreach ($x in $g.teams) { if (-not $Loc[$x.loc]) { $Loc[$x.loc] = @{} }; $Loc[$x.loc][$x.id] = 1 }; $Ev[$id] = $g }) }
    $need = @($need | Where-Object { -not $DayEv.ContainsKey("$sp|$_") }); if (-not $need.Count) { return } }
  # soccer league by league: the list of every match in the world is far too long
  $u = @{}; foreach ($d in $need) { $u[$d] = @(foreach ($p in $(if ($sp -eq "f") { $Soc.Values | ForEach-Object { "soccer/$_" } } else { $Path[$sp] })) { "$B$p/scoreboard?limit=500$($Query[$sp])&dates=$($d -replace '-', '')" }) }
  $r = Get-Texts @($u.Values | ForEach-Object { $_ })
  foreach ($d in $need) { $ids = @(); if (@($u[$d] | Where-Object { -not $r[$_] }).Count) { Write-Host "$sp ${d}: no list of games"; continue }   # not kept: polls of that day stay unverified
    foreach ($e in @($u[$d] | ForEach-Object { ($r[$_] | ConvertFrom-Json).events })) { if (-not $e) { continue }; $id = "$sp$($e.id)"; $ids += $id; if ($Ev.ContainsKey($id)) { continue }
      $lg = if ("$($e.uid)" -match 'l:(\d+)') { $Matches[1] } else { "" }; $c = @($e.competitions[0].competitors); if ($c.Count -ne 2) { continue }
      $st = $e.status.type; $state = if ("$($st.name)" -match 'POSTPONED|CANCELED|ABANDONED') { "off" } elseif ($st.completed) { "final" } else { "open" }
      $g = @{ id = [string]$e.id; sp = $sp; lg = $lg; start = ConvertTo-Utc $e.date; state = $state; box = $null; inj = @(); k = $null
        teams = @(foreach ($x in $c) { @{ id = [string]$x.team.id; n = @(@($x.team.displayName, $x.team.shortDisplayName, $x.team.location, $x.team.name, $x.team.abbreviation) | Where-Object { $_ } | Select-Object -Unique); s = [string]$x.score; full = $false; loc = [string]$x.team.location } }) }
      foreach ($x in $g.teams) { if (-not $Loc[$x.loc]) { $Loc[$x.loc] = @{} }; $Loc[$x.loc][$x.id] = 1 }
      $Ev[$id] = $g }
    $DayEv["$sp|$d"] = $ids
    if ($Cache -and -not @($ids | Where-Object { $Ev[$_] -and $Ev[$_].state -eq "open" }).Count) { Save-Json (Join-Path $Cache "day_$sp$d.json") @{ g = @($ids | Where-Object { $Ev[$_] } | ForEach-Object { $g = $Ev[$_]; @{ id = $g.id; lg = $g.lg; start = $g.start.ToString("o"); state = $g.state; teams = $g.teams } }) } } }
}
# reads the box scores (or squads) of these games
function Add-Boxes([string]$sp, [string[]]$ids) {
  $need = @(); foreach ($id in ($ids | Select-Object -Unique)) { $g = $Ev[$id]; if (-not $g -or $null -ne $g.box) { continue }; if ($g.state -ne "final") { $g.box = @(); continue }
    $f = if ($Cache) { Join-Path $Cache "$id.json" }
    if ($f -and (Test-Path $f)) { $j = Read-Json $f; $g.box = @($j.box | ForEach-Object { $s = @{}; if ($_[4]) { $_[4].PSObject.Properties | ForEach-Object { $s[$_.Name] = $_.Value } }; , @($_[0], $_[1], $_[2], $_[3], $s) }); $g.inj = @($j.inj | ForEach-Object { , @($_[0], $_[1], (ConvertTo-Utc $_[2])) }); 0, 1 | ForEach-Object { $g.teams[$_].full = [bool]$j.full[$_] }; Complete-Game $g; continue }
    $need += $id }
  for ($o = 0; $o -lt $need.Count; $o += 40) { $part = @($need[$o..([Math]::Min($o + 39, $need.Count - 1))]); $url = @{}; foreach ($id in $part) { $url[$id] = "$B$($Path[$sp])/summary?event=$($Ev[$id].id)" }
    $r = Get-Texts @($url.Values)
    foreach ($id in $part) { $g = $Ev[$id]; $t = $r[$url[$id]]; if (-not $t) { $g.box = @(); $g.state = "open"; Write-Host "$sp $($g.id): the box score could not be read"; continue }
      Read-Box $g $t; if ($Cache) { Save-Json (Join-Path $Cache "$id.json") @{ box = $g.box; inj = @($g.inj | ForEach-Object { , @($_[0], $_[1], $_[2].ToString("o")) }); full = @($g.teams | ForEach-Object { $_.full }) } }
      Complete-Game $g } }
}
function Read-Box($g, [string]$t) {
  $sp = $g.sp; $box = New-Object Collections.ArrayList; $ix = @{ $g.teams[0].id = 0; $g.teams[1].id = 1 }
  if ($sp -eq "f") { foreach ($r in @(Get-Part $t "rosters")) { $k = $ix[[string]$r.team.id]; if ($null -eq $k) { continue }; $l = @($r.roster | Where-Object { $_ })
      foreach ($p in $l) { $s = @{}; foreach ($z in @($p.stats)) { if ($z.name -eq "totalGoals") { $s.Goals = Num $z.value } elseif ($z.name -eq "goalAssists") { $s.Assists = Num $z.value } elseif ($z.name -eq "saves") { $s.Saves = Num $z.value } }
        $on = $p.starter -or $p.subbedIn; $s.st = [int][bool]$p.starter; [void]$box.Add(@([string]$p.athlete.displayName, $k, $(if ($on) { "PLAYED" } else { "DNP" }), $(if ($on) { "" } else { "on the bench, did not come on" }), $s)) }
      $g.teams[$k].full = @($l | Where-Object { $_.starter }).Count -eq 11 -and $l.Count -ge 14 }
  } else { $bx = Get-Part $t "boxscore"
    foreach ($tm in @($bx.players)) { if (-not $tm) { continue }; $k = $ix[[string]$tm.team.id]; if ($null -eq $k) { continue }; $P = [ordered]@{}; $min = 0; $pts = 0; $sk = 0; $gk = 0
      foreach ($grp in @($tm.statistics)) { $kx = @{}; for ($i = 0; $i -lt @($grp.keys).Count; $i++) { $kx[[string]$grp.keys[$i]] = $i }; $gn = [string]$grp.name
        foreach ($a in @($grp.athletes)) { if (-not $a) { continue }; $n = [string]$a.athlete.displayName; $v = @($a.stats); if (-not $n -or $n -match '^\s*-?\s*Team\s*$') { continue }
          $id = "$($a.athlete.id)|$n"; $has = -not $a.didNotPlay -and $v.Count -gt 0
          if (-not $P.Contains($id)) { $P[$id] = @($n, $k, $(if ($has) { "PLAYED" } else { "DNP" }), $(if ($has) { "" } else { [string]$a.reason }), @{}) }; $row = $P[$id]; if (-not $has) { continue }; $s = $row[4]
          $q = { param($key) if ($kx.ContainsKey($key)) { Num $v[$kx[$key]] } else { 0 } }
          if ($sp -in "n", "m") { $m1 = & $q "minutes"; $min += $m1; $s.Points = & $q "points"; $s.Rebounds = & $q "rebounds"; $s.Assists = & $q "assists"; $s["3-pointers made"] = & $q "threePointFieldGoalsMade-threePointFieldGoalsAttempted"; $pts += $s.Points
            if (-not $m1 -and -not @($v | Where-Object { (Num $_) -ne 0 }).Count) { $row[2] = "UNKNOWN"; $row[3] = "in the box score with no minutes and no statistics" } }
          elseif ($sp -eq "h") { $toi = if ($kx.ContainsKey("timeOnIce")) { [string]$v[$kx["timeOnIce"]] } else { "" }
            if ($toi -match '^0*:?0*$') { $row[2] = "DNP"; $row[3] = "dressed, never came on" } elseif ($gn -match "goal") { $gk++; $s.Saves = & $q "saves" } else { $sk++ }
            if ($gn -notmatch "goal") { $s.Goals = & $q "goals"; $s.Assists = & $q "assists"; $s.Points = $s.Goals + $s.Assists; $s["Shots on goal"] = & $q "shotsTotal"; $s.Hits = & $q "hits" } }
          else { foreach ($z in "Rush+Rec yards", "Receptions", "Anytime TD") { if (-not $s.ContainsKey($z)) { $s[$z] = 0 } }
            if ($gn -eq "rushing") { $s["Rush+Rec yards"] += & $q "rushingYards"; $s["Anytime TD"] += & $q "rushingTouchdowns" }
            elseif ($gn -eq "receiving") { $s["Rush+Rec yards"] += & $q "receivingYards"; $s["Anytime TD"] += & $q "receivingTouchdowns"; $s.Receptions += & $q "receptions" }
            elseif ($gn -match "Returns$") { $s["Anytime TD"] += & $q (($gn -replace "s$", "") + "Touchdowns") } } } }
      foreach ($r in $P.Values) { [void]$box.Add($r) }
      $g.teams[$k].full = $(if ($sp -in "n", "m") { $min -ge $(if ($sp -eq "n") { 230 } else { 190 }) -and $pts -eq (Num $g.teams[$k].s) } elseif ($sp -eq "h") { $sk -ge 18 -and $gk -ge 1 } else { $false }) }
    $g.inj = @(foreach ($x in @(Get-Part $t "injuries")) { foreach ($i in @($x.injuries)) { if ($i.athlete.displayName -and $i.date) { , @([string]$i.athlete.displayName, [string]$i.status, (ConvertTo-Utc $i.date)) } } }) }
  $g.box = $box.ToArray()
}
$Names = @{}; $Seen = @{}   # Names: "sp|team id" -> name -> last day seen; Seen: "sp|key" -> team id -> last day
function Add-Name([string]$sp, [string]$team, [string]$n, [string]$day) { $q = "$sp|$team"; if (-not $Names[$q]) { $Names[$q] = @{} }; if ([string]$Names[$q][$n] -lt $day) { $Names[$q][$n] = $day }
  $k = "$sp|$(Get-PartKey $n)"; if (-not $Seen[$k]) { $Seen[$k] = @{} }; if ([string]$Seen[$k][$team] -lt $day) { $Seen[$k][$team] = $day } }
$TeamIx = @{}   # made once a team's names are complete (after all games are read)
function Get-TeamIndex([string]$q) { if (-not $TeamIx.ContainsKey($q)) { $TeamIx[$q] = Get-PartIndex @($Names[$q].Keys) }; $TeamIx[$q] }
function Complete-Game($g) { $g.k = @{}; $day = Get-PartDay $g.start
  foreach ($b in $g.box) { $k = Get-PartKey $b[0]; $g.k[$k] = @(@($g.k[$k]) + $b[0] | Where-Object { $_ } | Select-Object -Unique); Add-Name $g.sp $g.teams[$b[1]].id $b[0] $day }
  $g.w = Get-PartIndex @($g.box | ForEach-Object { $_[0] })
  if ($g.sp -eq "m") { foreach ($t in $g.teams) { if (-not $t.loc) { continue }; foreach ($o in @($CollegeOut[$t.loc])) { if ($o) { $g.inj += , $o } } } } }
# men's college injuries as saved from Covers (an entry with a reason that is no injury is left out)
$CollegeOut = @{}; $co = Read-Json (Join-Path $root "data/outs_m.json"); if ($co) { foreach ($r in $co.rows) { if ($r.s -eq "O" -and $r.d -and $r.w -notmatch 'eligib|personal|suspen|redshirt|transfer|team|disciplin') { $t = [string]$r.t; $CollegeOut[$t] = @(@($CollegeOut[$t]) + , @([string]$r.n, "out", [DateTime]$r.d) | Where-Object { $_ }) } } }

# teams' current squads, only for teams with a player nothing else knows
$Squads = @{}; $SquadIx = @{}
function Add-Squad([string]$sp, $g, [string]$team) { $q = "$sp|$team"; if ($Squads.ContainsKey($q)) { return }; $Squads[$q] = @{}
  $p = if ($sp -eq "f") { $s = $Soc[$g.lg]; if (-not $s) { return }; "soccer/$s" } else { $Path[$sp] }
  $t = (Get-Kept @("$B$p/teams/$team/roster"))["$B$p/teams/$team/roster"]; if (-not $t) { return }
  $a = @(($t | ConvertFrom-Json).athletes); if ($a.Count -and $a[0].items) { $a = @($a | ForEach-Object { $_.items }) }
  foreach ($x in $a) { if ($x.displayName) { $Squads[$q][[string]$x.displayName] = [string]$x.id } }; $SquadIx[$q] = Get-PartIndex @($Squads[$q].Keys) }
function Find-Squad([string]$sp, $g, [string]$team, [string]$n, [switch]$Strict) { Add-Squad $sp $g $team; $i = $SquadIx["$sp|$team"]; if ($i) { Find-PartName $n $i -Strict:$Strict } }
function Test-Known([string]$sp, $g, [string]$n) {
  $k = Get-PartKey $n; if ($Seen["$sp|$k"] -and @($g.teams | Where-Object { $Seen["$sp|$k"][$_.id] }).Count) { return $n }
  $c = @(foreach ($t in $g.teams) { if ($Names["$sp|$($t.id)"]) { Find-PartName $n (Get-TeamIndex "$sp|$($t.id)") -Strict } }); if ($c.Count) { return $c[0] }
  $c = @(foreach ($t in $g.teams) { Find-Squad $sp $g $t.id $n -Strict }); if ($c.Count) { return $c[0] }
  # a short first name or a one-word name, when exactly one man of the two teams fits
  $c = @(@(foreach ($t in $g.teams) { if ($Names["$sp|$($t.id)"]) { Find-PartName $n (Get-TeamIndex "$sp|$($t.id)") }; Find-Squad $sp $g $t.id $n }) | Select-Object -Unique); if ($c.Count -eq 1) { return $c[0] }
  "" }
# ESPN's game-day list (NFL, NHL and college football): who was dressed, scratched or inactive. Its names are short, so a player is confirmed by his ESPN number.
$GameList = @{}; $AthName = @{}
function Get-SquadLine([string]$sp, $g, [string]$n) {
  if ($sp -notin "l", "h", "c") { return $null }
  $q = "$sp$($g.id)"; $pp = $Path[$sp].Split("/")
  if (-not $GameList.ContainsKey($q)) { $u = @($g.teams | ForEach-Object { "$Core$($pp[0])/leagues/$($pp[1])/events/$($g.id)/competitions/$($g.id)/competitors/$($_.id)/roster" }); $r = Get-Kept $u
    $GameList[$q] = $(if (@($u | Where-Object { -not $r[$_] }).Count) { $null } else { @($u | ForEach-Object { ($r[$_] | ConvertFrom-Json).entries }) }) }
  $L = $GameList[$q]; if (-not $L -or @($L).Count -lt 30) { return $null }
  $last = (Get-PartWords $n)[-1]; $c = @($L | Where-Object { $_ -and (Get-PartWords ([string]$_.displayName)) -contains $last }); if (-not $c.Count) { return "" }
  $ask = @($c | Where-Object { -not $AthName.ContainsKey("$sp$($_.playerId)") }); if ($ask.Count) { $u = @{}; foreach ($e in $ask) { $u["$sp$($e.playerId)"] = ([string]$e.athlete.'$ref') -replace '^http:', 'https:' }; $r = Get-Kept @($u.Values); foreach ($k in $u.Keys) { $AthName[$k] = $(if ($r[$u[$k]]) { [string]($r[$u[$k]] | ConvertFrom-Json).displayName }) } }
  $m = @($c | Where-Object { $x = $AthName["$sp$($_.playerId)"]; $x -and (Test-PartName $n $x) -ge 1 }); if ($m.Count -ne 1) { return $(if ($m.Count) { $null } else { "" }) }; $m = $m[0]
  if ($m.scratched) { "scratched" } elseif ($m.didNotPlay) { "inactive" } elseif (($sp -ne "h" -and $m.statistics) -or ($sp -eq "c" -and $m.starter)) { "entered" } else { "active" }   # football lists have statistics only for men who entered the game; college lists also name the starters
}
# soccer players ESPN lists under another name (data/fc/aliases.json, each with its evidence). Used only when his club or that ESPN name is in the match, and never when the match or the poll has both names
$FcAlias = @{}; $fa = Read-Json (Join-Path $root "data/fc/aliases.json"); if ($fa) { foreach ($x in $fa.players) { $FcAlias[(Get-PartKey $x.real)] = $x } }
function Get-Alias([string]$sp, $gs, [string]$n, $names) { if ($sp -ne "f") { return $n }; $a = $FcAlias[(Get-PartKey $n)]; if (-not $a) { return $n }; $k = Get-PartKey $a.espn
  if (@($names | Where-Object { (Get-PartKey $_) -eq $k }).Count -or @($gs | Where-Object { $_.k -and $_.k[(Get-PartKey $n)] }).Count) { return $n }
  if (@($gs | Where-Object { ($_.k -and $_.k[$k]) -or ($a.team -and @($_.teams | ForEach-Object { [string]$_.id }) -contains [string]$a.team) }).Count) { [string]$a.espn } else { $n } }
# Real's name -> the name ESPN has him under, for the page (which sets saved polls next to ESPN's matches). A name that stood for two different men is left out
$Aka = @{}; function Add-Aka([string]$sp, $g, [string]$n, [string]$as) { if ($sp -ne "f" -or -not $g.k -or $g.k[(Get-PartKey $n)]) { return }
  $m = @(if ($g.k[(Get-PartKey $as)]) { $g.k[(Get-PartKey $as)] } else { Find-PartName $as $g.w }); if ($m.Count -ne 1) { return }
  if ($Aka[$n] -and (Get-PartKey $Aka[$n]) -ne (Get-PartKey $m[0])) { $Aka[$n] = "?" } elseif (-not $Aka[$n]) { $Aka[$n] = [string]$m[0] } }
function Get-Row([string]$sp, $g, [string]$n, [string]$day, [string]$team = "") {
  if ($g.k -and $g.k[(Get-PartKey $n)]) { return (Get-PartStatus $n $g $true $null (Get-Note $n $day) $team) }
  $s = Get-PartStatus $n $g $false $null "" $team; if ($s[0] -ne "UNKNOWN" -or $g.state -ne "final") { if (-not (Test-KnownExact $sp $g $n)) { return $s } }
  $who = Test-Known $sp $g $n; $as = $(if ($who) { $who } else { $n }); $nt = Get-Note $n $day; if (-not $nt) { $nt = Get-Note $as $day }
  Get-PartStatus $as $g ([bool]$who) (Get-SquadLine $sp $g $as) $nt $team }
function Test-KnownExact([string]$sp, $g, [string]$n) { $l = $Seen["$sp|$(Get-PartKey $n)"]; [bool]($l -and @($g.teams | Where-Object { $l[$_.id] }).Count) }
# a daily poll's player under another ending (Bobby Portis Jr., Bobby Portis) in one of the day's games. Not when the poll's own spelling was in use around that day: then there are two men (Anthony Robinson and Anthony Robinson II)
function Get-DayMatch([string]$sp, $gs, [string]$n, [string]$day) {
  $l = $Seen["$sp|$(Get-PartKey $n)"]; if ($l -and @($l.Values | Where-Object { $_ -ge (& $near $day -10) }).Count) { return }
  foreach ($g in $gs) { if ($g.w) { foreach ($m in @(Find-PartName $n $g.w -Strict)) { @{ g = $g; n = $m } } } } }
function Get-Note([string]$n, [string]$day) { $x = $Note["$day|$(Get-PartKey $n)"]; if ($x) { $x } else { "" } }
function Get-StatKey([string]$t, [string]$sp) { $t = $t.ToLower(); if ($t -notmatch '^(\d+)\+') { return $null }; $k = [int]$Matches[1]
  $s = if ($sp -eq "h") { if ($t -match "shot") { "Shots on goal" } elseif ($t -match "point") { "Points" } elseif ($t -match "hit") { "Hits" } elseif ($t -match "save") { "Saves" } elseif ($t -match "goal") { "Goals" } elseif ($t -match "assist") { "Assists" } }
    elseif ($sp -in "l", "c") { if ($t -match "total yards|rushing \+ receiving") { "Rush+Rec yards" } elseif ($t -match "reception") { "Receptions" } }
    elseif ($sp -eq "f") { if ($t -match "goal") { "Goals" } elseif ($t -match "assist") { "Assists" } elseif ($t -match "save") { "Saves" } }
    elseif ($t -match "point") { "Points" } elseif ($t -match "rebound") { "Rebounds" } elseif ($t -match "assist") { "Assists" } elseif ($t -match "three") { "3-pointers made" }
  if ($s) { @($s, $k) } }
$near = { param($d, $k) ([DateTime]$d).AddDays($k).ToString("yyyy-MM-dd") }
$now = [DateTime]::UtcNow; $stamp = $now.ToString("yyyy-MM-ddTHH:mmZ")

if (-not $ReportOnly) { foreach ($sp in $Sports.Split(",")) {
  $clock = [Diagnostics.Stopwatch]::StartNew(); $sx = $Sfx[$sp]
  $res = Read-Json (Join-Path $root "data/results$sx.json"); $dst = Read-Json (Join-Path $root "data/dstats$sx.json")
  $old = Read-Json (Join-Path $Out "$sp.json"); $op = @{}; $od = @{}
  if ($old) { $old.polls.PSObject.Properties | ForEach-Object { $op[$_.Name] = $_.Value }; $old.daily.PSObject.Properties | ForEach-Object { $od[$_.Name] = $_.Value }; if ($sp -eq "f" -and $old.aka) { $old.aka.PSObject.Properties | ForEach-Object { $Aka[$_.Name] = [string]$_.Value } } }
  $log = New-Object Collections.ArrayList; $ol = Read-Json (Join-Path $Out "log_$sp.json"); if ($ol) { foreach ($x in $ol.rows) { [void]$log.Add($x) } }
  $was0 = $log.Count
  # what the page did with these players before (data/played_X.json), so the log can say what really changed; its reasons are also notes made at the time
  $Note = @{}; $gone = @{}; $pl = Read-Json (Join-Path $root "data/played$sx.json")
  if ($pl) { $anyDay = @{}; $pd = @{}; $pl.days.PSObject.Properties | ForEach-Object { $h = @{}; foreach ($n in @($_.Value.p)) { $k = Get-PartKey $n; $h[$k] = 1; $anyDay[$k] = 1 }; $pd[$_.Name] = @{ p = $h; done = $_.Value.done -and $_.Value.g }
      foreach ($o in $_.Value.o.PSObject.Properties) { $k = "$($_.Name)|$(Get-PartKey $o.Name)"; $gone[$k] = 1; if ($o.Value -notmatch "coach|did not play") { $Note[$k] = [string]$o.Value } } } }
  # who belongs to which team, from the game histories already saved
  $fm = if ($sp -eq "f") { $pl } else { Read-Json (Join-Path $root "data/form$sx.json") }
  if ($sp -ne "m" -and $fm -and $fm.teams) { foreach ($t in $fm.teams.PSObject.Properties) { foreach ($m in @($t.Value.m)) { foreach ($p in @($m.p)) { Add-Name $sp $t.Name ([string]$p[0]) ([string]$m.d) } } } }
  $title = @{}; foreach ($f in Get-ChildItem (Join-Path $root "data/polls") -Filter "20*.json") { if (($From -and $f.BaseName -lt $From) -or ($To -and $f.BaseName -gt $To)) { continue }; foreach ($p in (Read-Json $f.FullName).polls) { if ($p.t -eq "pre" -and $p.id) { $title[[string]$p.id] = [string]$p.e } } }

  # a list that is the same as an older poll's was carried forward: it is not a result of its own
  $copy = @{}; $sig = @{}; if ($res) { foreach ($q in ($res.polls.PSObject.Properties | Sort-Object { [int]$_.Name })) { if (@($q.Value.r).Count -lt 6) { continue }; $k = (@($q.Value.r | ForEach-Object { "$($_.p)$($_.n)" }) -join "|"); if ($sig[$k]) { $copy[$q.Name] = $sig[$k] } else { $sig[$k] = $q.Name } } }
  $sig = @{}; if ($dst) { foreach ($d in ($dst.days.PSObject.Properties | Sort-Object Name)) { foreach ($q in @($d.Value.polls)) { if (@($q.r).Count -lt 6) { continue }; $k = (@($q.r | ForEach-Object { "$($_[0])$($_[1])$($_[2])" }) -join "|"); if ($sig[$k]) { $copy["$($d.Name)|$($q.t)"] = $sig[$k] } else { $sig[$k] = "$($d.Name)|$($q.t)" } } } }
  # the polls to check
  $todo = @(); $days = @{}
  if ($res) { foreach ($q in $res.polls.PSObject.Properties) { if (($From -and $q.Value.d -lt $From) -or ($To -and $q.Value.d -gt $To) -or (-not $All -and $op[$q.Name] -and $op[$q.Name].f)) { continue }; $todo += [pscustomobject]@{ id = $q.Name; d = [string]$q.Value.d; t = [string]$q.Value.t; r = @($q.Value.r | ForEach-Object { [string]$_.n }) } } }
  $dtodo = @(); if ($dst) { foreach ($d in $dst.days.PSObject.Properties) { if (($From -and $d.Name -lt $From) -or ($To -and $d.Name -gt $To)) { continue }; foreach ($q in @($d.Value.polls)) { $k = "$($d.Name)|$($q.t)"; if (-not $All -and $od[$k] -and $od[$k].f) { continue }; $dtodo += [pscustomobject]@{ k = $k; d = $d.Name; t = [string]$q.t; r = @($q.r) } } } }
  if (-not $todo.Count -and -not $dtodo.Count) { Write-Host "${sp}: nothing new to check"; continue }
  foreach ($x in $todo + $dtodo) { foreach ($k in 0, 1) { $days[(& $near $x.d $k)] = 1 } }
  Add-Boards $sp @($days.Keys); $lost = @($days.Keys | Where-Object { -not $DayEv.ContainsKey("$sp|$_") })
  # a game belongs to a day by its own start time, in Real's days (Pacific) or the league's (Eastern); ESPN files late games under the next day
  $byDay = @{}; foreach ($g in $Ev.Values) { if ($g.sp -ne $sp) { continue }; $g.pt = Get-PartDay $g.start; $g.et = Get-PartDay $g.start "ET"; foreach ($d in @($g.pt, $g.et | Select-Object -Unique)) { $byDay[$d] = @($byDay[$d]) + $g } }
  $boxes = @()
  foreach ($x in $todo) { $T = Get-PartTitle ([string]$title[$x.id]); $x | Add-Member c @(@($DayEv["$sp|$($x.d)"]) + @($DayEv["$sp|$(& $near $x.d 1)"]) | Where-Object { $_ -and $Ev[$_] } | Select-Object -Unique)
    $fit = @($x.c | Where-Object { Test-PartGame $T $Ev[$_] }); if (-not $fit.Count) { Add-Boards $sp @((& $near $x.d -1), (& $near $x.d -2), (& $near $x.d 2)); foreach ($k in -2, -1, 2) { $x.c += @($DayEv["$sp|$(& $near $x.d $k)"] | Where-Object { $_ -and $Ev[$_] }) }; $fit = @($x.c | Where-Object { Test-PartGame $T $Ev[$_] }) }
    if (-not $T) { $fit = @($x.c | Where-Object { $sp -ne "f" -or $Soc[$Ev[$_].lg] }) }; if (-not $fit.Count) { $fit = @($x.c | Where-Object { (Test-PartGame $T $Ev[$_] -NoScore) -ge 2 }) }; $x | Add-Member fit $fit; $boxes += $fit }
  $daily = @{}; foreach ($d in @($dtodo | ForEach-Object { $_.d } | Select-Object -Unique)) { $daily[$d] = @($byDay[$d] | Where-Object { $_ -and $_.pt -eq $d -and ($sp -ne "f" -or $Soc[$_.lg]) }); $boxes += @($daily[$d] | ForEach-Object { "$sp$($_.id)" }) }
  Add-Boxes $sp $boxes
  # game-day lists and squads, all at once: nearly every game has a player who needs them
  $gl = @($boxes | Select-Object -Unique | ForEach-Object { $Ev[$_] } | Where-Object { $_.state -eq "final" }); $pp = $Path[$sp].Split("/")
  if ($sp -in "l", "h", "c") { [void](Get-Kept @($gl | ForEach-Object { $g = $_; $g.teams | ForEach-Object { "$Core$($pp[0])/leagues/$($pp[1])/events/$($g.id)/competitions/$($g.id)/competitors/$($_.id)/roster" } })) }
  if ($sp -ne "m") { [void](Get-Kept @($gl | Where-Object { $sp -ne "f" -or $Soc[$_.lg] } | ForEach-Object { $g = $_; $g.teams | ForEach-Object { "$B$(if ($sp -eq "f") { "soccer/$($Soc[$g.lg])" } else { $Path[$sp] })/teams/$($_.id)/roster" } })) }
  if ($Warm) { Write-Host "${sp}: $(@($boxes | Select-Object -Unique).Count) games ready ($([int]$clock.Elapsed.TotalSeconds) s)"; continue }
  if ($sp -eq "m") { $want = @{}; foreach ($g in $Ev.Values) { foreach ($t in $g.teams) { $want[$t.loc] = $t.id } }   # college players' schools from the saved game logs
    foreach ($p in (Read-Json (Join-Path $root "data/player_games.json"))) { $id = $want[[string]$p.team]; if ($id) { Add-Name "m" $id ([string]$p.player) ([string]$p.date) } } }
  Write-Host "${sp}: $($todo.Count) game polls and $($dtodo.Count) daily polls to check, $(@($boxes | Select-Object -Unique).Count) games read ($([int]$clock.Elapsed.TotalSeconds) s)"
  $add = { param($kind, $d, $poll, $who, $was, $nw, $why) [void]$log.Add(@($stamp, $kind, $d, $poll, $who, $was, $nw, $why)) }

  # polls inside one game
  foreach ($x in $todo) {
    $f = if ($title[$x.id]) { Find-PartGame $title[$x.id] $x.r @($x.fit | ForEach-Object { $Ev[$_] }) } else {   # the poll does not name its game: its players do, when most of them are in one game's record and no other game comes near
        $c = @($x.fit | ForEach-Object { $g = $Ev[$_]; [pscustomobject]@{ g = $g; n = @($x.r | Where-Object { $g.k -and $g.k[(Get-PartKey $_)] }).Count } } | Sort-Object n -Descending)
        if ($c.Count -and $c[0].n -ge .6 * $x.r.Count -and ($c.Count -eq 1 -or $c[1].n -le .2 * $c[0].n)) { @{ g = $c[0].g; ok = $true } } else { @{ g = $null; ok = $false; why = "the poll does not name its game, and its players do not settle it" } } }
    $o = $op[$x.id]; $g = $f.g; $e = [ordered]@{ d = $x.d; ok = 0; f = 0; n = $x.r.Count; p = 0; x = [ordered]@{} }
    if (-not $g) { $e.w = $f.why; if (-not $o -or $o.w -ne $f.why) { & $add "poll" $x.d $x.id "" "used" "not used" $f.why }; if (([DateTime]$x.d).AddDays(5) -lt $now -and -not $lost.Count) { $e.f = 1 }; $op[$x.id] = $e; continue }
    $e.e = $g.id; $e.ok = 1
    if ($copy[$x.id]) { $e.ok = 0; $e.f = 1; $e.w = "the same list as poll $($copy[$x.id]): carried forward"; if (-not $o -or $o.w -ne $e.w) { & $add "copy" $x.d $x.id "" "used" "not used" $e.w }; $op[$x.id] = $e; continue }
    if ($x.d -ne $g.pt -and $x.d -ne $g.et) { $e.d = $g.pt; $e.from = $x.d; if (-not $o -or $o.from -ne $x.d) { & $add "date" $x.d $x.id "" $x.d $g.pt "the game was played that day" } }
    $dup = @($x.r | Group-Object { Get-PartKey $_ } | Where-Object { $_.Count -gt 1 } | ForEach-Object { $_.Name }); $unk = 0
    foreach ($n in $x.r) { $as = $null; $s = if ($dup -contains (Get-PartKey $n)) { @("UNKNOWN", "this name is in the poll twice") } else { $as = Get-Alias $sp @($g) $n $x.r; Get-Row $sp $g $as $e.d }; if ($s[0] -ne "UNKNOWN" -and $as) { Add-Aka $sp $g $n $as }
      if ($s[0] -eq "PLAYED") { $e.p++; $ox = if ($o -and $o.x) { $o.x.PSObject.Properties[$n] }; if ($ox) { & $add "player" $e.d $x.id $n $ox.Value[0] "PLAYED" "found in the game's record" }; continue }
      if ($s[0] -eq "UNKNOWN") { $unk++ }; $e.x[$n] = @($s[0], $s[1])
      $w = if ($o -and $o.x -and $o.x.PSObject.Properties[$n]) { [string]$o.x.PSObject.Properties[$n].Value[0] } elseif ($o -and $o.ok) { "PLAYED" } elseif ($sp -eq "f") { "left out (not a starter)" } else { "counted as played" }
      if ($w -ne $s[0]) { & $add "player" $e.d $x.id $n $w $s[0] $s[1] } }
    if ($g.state -eq "off" -or ($g.state -eq "final" -and (-not $unk -or $g.start.AddDays(4) -lt $now))) { $e.f = 1 }
    $op[$x.id] = $e }

  # daily polls: any player of any game that day
  $dk = @{}; foreach ($d in $daily.Keys) { $h = @{}; foreach ($g in $daily[$d]) { if ($g.k) { foreach ($k in $g.k.Keys) { $h[$k] = @($h[$k]) + $g | Where-Object { $_ } } } }; $dk[$d] = $h }
  $memo = @{}
  foreach ($x in $dtodo) { $gs = $daily[$x.d]; $e = [ordered]@{ d = $x.d; ok = 1; f = 0; n = $x.r.Count; p = 0; x = [ordered]@{} }; $o = $od[$x.k]; $unk = 0; $sk = Get-StatKey $x.t $sp; $agree = 0; $chk = 0; $odd = @()
    $openDay = -not $gs.Count -or $lost -contains $x.d -or @($gs | Where-Object { $_.state -eq "open" }).Count
    $dup = @($x.r | Group-Object { Get-PartKey ([string]$_[1]) } | Where-Object { $_.Count -gt 1 } | ForEach-Object { $_.Name })
    foreach ($r in $x.r) { $own = [string]$r[1]; $n = Get-Alias $sp $gs $own @($x.r | ForEach-Object { [string]$_[1] }); $key = Get-PartKey $n; $mk = "$($x.d)|$key"; $s = $memo[$mk]
      if (-not $s) { $in = @($dk[$x.d][$key] | Where-Object { $_ })
        if ($in.Count -eq 1) { $s = Get-Row $sp $in[0] $n $x.d }
        elseif ($in.Count -gt 1) { $a = @($in | ForEach-Object { , @(Get-Row $sp $_ $n $x.d) }); $s = if (@($a | Where-Object { $_[0] -ne "PLAYED" }).Count) { @("UNKNOWN", "players with this name were in two games that day") } else { @("PLAYED", "", $null) } }
        elseif (($alt = @(Get-DayMatch $sp $gs $n $x.d)).Count -eq 1) { $s = Get-Row $sp $alt[0].g $alt[0].n $x.d }
        else {
          $tm = $Seen["$sp|$key"]; if (-not $tm) { foreach ($v in @(foreach ($z in "", "Jr.", "Sr.", "II", "III", "IV") { if ($z) { "$n $z" } }) + ($n -replace $PartSfx, "")) { $y = $Seen["$sp|$(Get-PartKey $v)"]; if ($y -and (Test-PartName $n $v) -ge 2) { if ($tm) { $tm = $null; break }; $tm = $y } } }
          if ($tm) { $lastDay = @($tm.Values | Sort-Object)[-1]; $ids = @($tm.Keys | Where-Object { $tm[$_] -eq $lastDay }); $hit = @($gs | Where-Object { $g = $_; @($g.teams | Where-Object { $ids -contains $_.id }).Count })
            if ($hit.Count -eq 1) { $s = Get-Row $sp $hit[0] $n $x.d } elseif ($hit.Count) { $s = @("UNKNOWN", "his team had two games that day") } elseif ($openDay) { $s = @("UNKNOWN", "not every game of the day has a final record yet") } else { $s = @("NOT SCHEDULED", "his team had no game that day") } }
          else { $c = @(foreach ($g in $gs) { if ($g.box) { foreach ($m in @(Find-PartName $n $g.w)) { , @($g, $m) } } })
            if (-not $c.Count -and $sp -ne "m") { $c = @(foreach ($g in $gs) { foreach ($t in $g.teams) { foreach ($m in @(Find-Squad $sp $g $t.id $n -Strict)) { , @($g, $m) } } }) }
            $s = if ($c.Count -eq 1) { Get-Row $sp $c[0][0] ([string]$c[0][1]) $x.d } else { @("UNKNOWN", $(if ($c.Count) { "several players of that day fit the name" } else { "his name is not in ESPN's records" })) } } }
        $memo[$mk] = $s }
      $n = $own; $key = Get-PartKey $n; if ($dup -contains $key) { $s = @("UNKNOWN", "this name is in the poll twice") }
      # Real graded him a hit, so he did something in a game: a record that says otherwise is about someone else, or wrong
      if ([int]$r[3] -eq 1 -and $s[0] -ne "PLAYED") { $s = @("UNKNOWN", "Real counted a hit, but the game records say: $($s[0].ToLower()) ($($s[1]))") }
      if ($s[0] -eq "PLAYED") { $e.p++
        if ($sk -and $s[2] -and $s[2].ContainsKey($sk[0])) { $chk++; if (($s[2][$sk[0]] -ge $sk[1]) -eq ([int]$r[3] -eq 1)) { $agree++ } else { $odd += "$n ($($s[2][$sk[0]]) in the box score, Real says $(if ([int]$r[3]) { 'hit' } else { 'miss' }))" } }
        $ox = if ($o -and $o.x) { $o.x.PSObject.Properties[$n] }; if ($ox) { & $add "player" $x.d $x.t $n $ox.Value[0] "PLAYED" "found in the game's record" }; continue }
      if ($s[0] -eq "UNKNOWN") { $unk++ }; $e.x[$n] = @($s[0], $s[1])
      $w = if ($o -and $o.x -and $o.x.PSObject.Properties[$n]) { [string]$o.x.PSObject.Properties[$n].Value[0] } elseif ($o) { "PLAYED" } elseif ($pl -and ($gone["$($x.d)|$key"] -or ($pd[$x.d] -and $pd[$x.d].done -and -not $pd[$x.d].p[$key] -and $anyDay[$key]))) { "left out" } else { "counted as played" }
      if ($w -ne $s[0]) { & $add "player" $x.d $x.t $n $w $s[0] $s[1] } }
    if ($chk) { $e.c = @($chk, $agree) }; if ($odd.Count) { $e.odd = $odd }
    # the poll as a whole: its players must be that day's players, and the box scores must agree with Real's hits. If not, the list is from another day
    $ns = @($e.x.Values | Where-Object { $_[0] -eq "NOT SCHEDULED" }).Count
    if (-not $openDay -and ($ns -gt .5 * $e.n -or ($chk -ge 10 -and $agree -lt .8 * $chk))) { $e.ok = 0; $e.w = $(if ($ns -gt .5 * $e.n) { "most of its players had no game that day" } else { "the hits do not match that day's box scores" }); if (-not $o -or $o.w -ne $e.w) { & $add "poll" $x.d $x.t "" "used" "not used" $e.w } }
    if ($copy[$x.k]) { $e.ok = 0; $e.w = "the same list as $($copy[$x.k]): carried forward"; if (-not $o -or $o.w -ne $e.w) { & $add "copy" $x.d $x.t "" "used" "not used" $e.w } }
    if (-not $openDay -and (-not $unk -or ([DateTime]$x.d).AddDays(5) -lt $now)) { $e.f = 1 }
    $od[$x.k] = $e }

  $po = [ordered]@{}; foreach ($k in ($op.Keys | Sort-Object { [int]$_ })) { $po[$k] = $op[$k] }; $do = [ordered]@{}; foreach ($k in ($od.Keys | Sort-Object)) { $do[$k] = $od[$k] }
  Save-Json (Join-Path $Out "$sp.json") $(if ($sp -eq "f") { $ak = [ordered]@{}; foreach ($k in ($Aka.Keys | Sort-Object)) { $ak[$k] = $Aka[$k] }; [ordered]@{ updated = $stamp; polls = $po; daily = $do; aka = $ak } } else { [ordered]@{ updated = $stamp; polls = $po; daily = $do } }); Save-Json (Join-Path $Out "log_$sp.json") ([ordered]@{ updated = $stamp; rows = $log.ToArray() })
  Write-Host "${sp}: saved, $($log.Count - $was0) log lines ($([int]$clock.Elapsed.TotalSeconds) s)"
} }
if ($NoReport) { exit 0 }
. (Join-Path $PSScriptRoot "participation_report.ps1")
