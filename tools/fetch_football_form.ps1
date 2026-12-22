# Saves NFL and college football players' recent games from ESPN's public box scores into data/form_l.json and data/form_c.json.
# The page works out hit chances from them when the sportsbooks have no price (same idea as fetch_form.ps1 for the NBA and NHL).
#
#   pwsh -File tools/fetch_football_form.ps1            (or: powershell -ExecutionPolicy Bypass -File tools\fetch_football_form.ps1)
#
# Output: {updated, teams:{"<espn id>":{n:full name, l:school or city, m:[{e:event id, d:day, s:season, v:opponent id, h:1 at home, p:[player, ...]}]}}}, newest game first.
#   player: [name, 1 if he threw a pass attempt as a quarterback would (5+), carries, catches, rushing yards, receiving yards, non-passing touchdowns, targets (-1: ESPN has none for college)]
# Only players with a carry, a catch, a target or a kick return are listed. Early in a season last season's games fill up the list.
param([int]$Keep = 20, [int]$Seasons = 2, [string]$Out = "")
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
if (-not $Out) { $Out = Join-Path $root "data" }
$utf8 = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Net.Http
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
[Net.ServicePointManager]::DefaultConnectionLimit = 8
$hd = New-Object System.Net.Http.HttpClientHandler; $hd.AutomaticDecompression = "GZip,Deflate"
$cl = New-Object System.Net.Http.HttpClient($hd); $cl.Timeout = [TimeSpan]::FromSeconds(45)
# downloads a list of addresses, 8 at a time; returns a table address -> parsed answer ($null when it failed three times)
function Get-Many([string[]]$urls) {
  $res = @{}
  foreach ($try in 1, 2, 3) {
    $todo = @($urls | Where-Object { $_ -and -not $res[$_] })
    if ($try -gt 1 -and $todo.Count) { Start-Sleep -Seconds 2 }
    for ($i = 0; $i -lt $todo.Count; $i += 8) {
      $b = @($todo[$i..([Math]::Min($i + 7, $todo.Count - 1))]); $t = @($b | ForEach-Object { $cl.GetByteArrayAsync($_) })
      for ($k = 0; $k -lt $b.Count; $k++) { try { $res[$b[$k]] = $utf8.GetString($t[$k].GetAwaiter().GetResult()) | ConvertFrom-Json } catch { $res[$b[$k]] = $null } }
    }
  }
  return $res
}
$et = [TimeZoneInfo]::FindSystemTimeZoneById($(if ($IsLinux -or $IsMacOS) { "America/New_York" } else { "Eastern Standard Time" }))
$today = [TimeZoneInfo]::ConvertTimeFromUtc([DateTime]::UtcNow, $et).Date
$season = $(if ($today.Month -ge 8) { $today.Year } else { $today.Year - 1 })   # a season is named after the year it starts in
function Num($s) { $x = 0.0; if ([double]::TryParse([string]$s, [Globalization.NumberStyles]::Float, [Globalization.CultureInfo]::InvariantCulture, [ref]$x)) { $x } else { 0 } }
foreach ($L in @(@{ path = "football/nfl"; sfx = "_l"; q = ""; weeks = 18; post = 5; min = 32 }, @{ path = "football/college-football"; sfx = "_c"; q = "&groups=80"; weeks = 16; post = 1; min = 120 })) {
  $base = "https://site.api.espn.com/apis/site/v2/sports/$($L.path)/"; $file = Join-Path $Out "form$($L.sfx).json"
  $have = @{}   # games already saved: event id -> team id -> game
  if (Test-Path $file) { try { ([IO.File]::ReadAllText($file) | ConvertFrom-Json).teams.PSObject.Properties | ForEach-Object { $id = $_.Name
        foreach ($m in @($_.Value.m)) { if (-not $have.ContainsKey([string]$m.e)) { $have[[string]$m.e] = @{} }; $have[[string]$m.e][$id] = $m } } } catch { Write-Host "could not read the old file: $_" } }
  # the schedule, week by week: ESPN's month lists leave out most of the current college season
  $mu = @(); for ($y = $season; $y -gt $season - $Seasons; $y--) {
    $mu += @(1..$L.weeks | ForEach-Object { $base + "scoreboard?limit=400$($L.q)&dates=$y&seasontype=2&week=$_" }); $mu += @(1..$L.post | ForEach-Object { $base + "scoreboard?limit=400$($L.q)&dates=$y&seasontype=3&week=$_" }) }
  $mr = Get-Many $mu; $evs = @(); $names = @{}; $seen = @{}
  foreach ($u in $mu) { foreach ($ev in @($mr[$u].events)) { if (-not $ev -or $seen[[string]$ev.id] -or -not $ev.status.type.completed) { continue }
      $c = @($ev.competitions[0].competitors); $h = $c | Where-Object { $_.homeAway -eq "home" }; $a = $c | Where-Object { $_.homeAway -eq "away" }
      if ([string]$h.team.id -like "-*" -or [string]$a.team.id -like "-*" -or @("31", "32") -contains [string]$h.team.id -and $L.sfx -eq "_l") { continue }   # the Pro Bowl is not a team's game
      $seen[[string]$ev.id] = $true
      foreach ($t in $c) { if (-not $names[[string]$t.team.id]) { $names[[string]$t.team.id] = @([string]$t.team.displayName, [string]$t.team.location) } }
      $utc = ([DateTimeOffset]::Parse([string]$ev.date, [Globalization.CultureInfo]::InvariantCulture)).UtcDateTime
      $evs += [pscustomobject]@{ id = [string]$ev.id; t = $utc; s = [int]$ev.season.year; d = [TimeZoneInfo]::ConvertTimeFromUtc($utc, $et).ToString("yyyy-MM-dd"); h = [string]$h.team.id; a = [string]$a.team.id } } }
  $evs = @($evs | Sort-Object t -Descending)
  # each team's last games, then download the ones not saved yet
  $cnt = @{}; $pick = @()
  foreach ($ev in $evs) { $nh = [int]$cnt[$ev.h]; $na = [int]$cnt[$ev.a]; if ($nh -ge $Keep -and $na -ge $Keep) { continue }
    $cnt[$ev.h] = $nh + 1; $cnt[$ev.a] = $na + 1; $pick += [pscustomobject]@{ ev = $ev; nh = $nh -lt $Keep; na = $na -lt $Keep } }
  # schools with under 4 games are lower-division visitors: not kept
  $need = @($pick | Where-Object { $g = $have[$_.ev.id]; ($_.nh -and $cnt[$_.ev.h] -ge 4 -and -not ($g -and $g[$_.ev.h])) -or ($_.na -and $cnt[$_.ev.a] -ge 4 -and -not ($g -and $g[$_.ev.a])) })
  Write-Host "$($L.path): $($evs.Count) finished games, $($pick.Count) kept, $($need.Count) to download"
  $bad = 0
  for ($i = 0; $i -lt $need.Count; $i += 40) {   # in parts, so the answers do not pile up in memory
    $part = @($need[$i..([Math]::Min($i + 39, $need.Count - 1))]); $sr = Get-Many @($part | ForEach-Object { $base + "summary?event=" + $_.ev.id })
    foreach ($x in $part) { $ev = $x.ev; $sm = $sr[$base + "summary?event=" + $ev.id]; if (-not $sm -or @($sm.boxscore.players | Where-Object { @($_.statistics).Count }).Count -lt 2) { $bad++; continue }
      $g = @{}
      foreach ($t in $sm.boxscore.players) { $P = [ordered]@{}
        foreach ($grp in @($t.statistics)) { $kind = [string]$grp.name; if (@("passing", "rushing", "receiving", "kickReturns", "puntReturns") -notcontains $kind) { continue }
          $ix = @{}; for ($k = 0; $k -lt @($grp.keys).Count; $k++) { $ix[[string]$grp.keys[$k]] = $k }
          foreach ($a in @($grp.athletes)) { $s = @($a.stats); $n = [string]$a.athlete.displayName; if (-not $n -or $s.Count -lt 4 -or $n -match "^\s*-?\s*Team\s*$") { continue }
            if (-not $P.Contains($n)) { $P[$n] = @($n, 0, 0, 0, 0, 0, 0, $(if ($L.sfx -eq "_l") { 0 } else { -1 }), 0) }; $r = $P[$n]
            if ($kind -eq "passing") { if ((Num ([string]$s[$ix["completions/passingAttempts"]]).Split("/")[-1]) -ge 5) { $r[1] = 1 } }
            elseif ($kind -eq "rushing") { $r[2] += Num $s[$ix["rushingAttempts"]]; $r[4] += Num $s[$ix["rushingYards"]]; $r[6] += Num $s[$ix["rushingTouchdowns"]]; $r[8] = 1 }
            elseif ($kind -eq "receiving") { $r[3] += Num $s[$ix["receptions"]]; $r[5] += Num $s[$ix["receivingYards"]]; $r[6] += Num $s[$ix["receivingTouchdowns"]]; $r[8] = 1
              if ($ix.ContainsKey("receivingTargets")) { $r[7] = Num $s[$ix["receivingTargets"]] } }
            else { $tk = $(if ($kind -eq "kickReturns") { "kickReturnTouchdowns" } else { "puntReturnTouchdowns" }); if ($ix.ContainsKey($tk)) { $r[6] += Num $s[$ix[$tk]] }; $r[8] = 1 } } }
        $pl = @(); foreach ($r in $P.Values) { if ($r[8]) { $pl += , @(@($r[0]) + @($r[1..7] | ForEach-Object { [int]$_ })) } }
        $id = [string]$t.team.id; $g[$id] = [ordered]@{ e = $ev.id; d = $ev.d; s = $ev.s; v = $(if ($id -eq $ev.h) { $ev.a } else { $ev.h }); h = [int]($id -eq $ev.h); p = $pl } }
      $have[$ev.id] = $g } }
  if ($bad) { Write-Host "  $bad games without a box score" }
  $teams = @{}
  foreach ($x in $pick) { foreach ($y in @(@($x.nh, $x.ev.h), @($x.na, $x.ev.a))) { if ($y[0] -and $cnt[$y[1]] -ge 4 -and $have[$x.ev.id] -and $have[$x.ev.id][$y[1]]) { if (-not $teams.ContainsKey($y[1])) { $teams[$y[1]] = @() }; $teams[$y[1]] += $have[$x.ev.id][$y[1]] } } }
  if ($teams.Count -lt $L.min) { Write-Host "$($L.path): only $($teams.Count) teams read, file not changed"; continue }
  $to = [ordered]@{}; foreach ($id in ($teams.Keys | Sort-Object)) { $to[$id] = [ordered]@{ n = $names[$id][0]; l = $names[$id][1]; m = @($teams[$id]) } }
  [IO.File]::WriteAllText($file, ([ordered]@{ updated = [DateTime]::UtcNow.ToString("o"); teams = $to } | ConvertTo-Json -Depth 9 -Compress), $utf8)
  Write-Host "$($L.path): $($teams.Count) teams saved, $([math]::Round((Get-Item $file).Length/1kb)) KB"
}
