# Saves NBA and NHL players' recent games from ESPN's public box scores into data/form_n.json and data/form_h.json.
# The page works out hit chances from them when the sportsbooks have no price, and checks who has been playing.
#
#   pwsh -File tools/fetch_form.ps1            (or: powershell -ExecutionPolicy Bypass -File tools\fetch_form.ps1)
#
# Output: {updated, teams:{"<espn id>":{n:full name, m:[{e:event id, d:day, v:opponent id, h:1 at home, p:[player, ...]}]}}}, newest game first.
#   NBA player:  [name, position, started 1/0, minutes, points, rebounds, assists, threes]
#   NHL skater:  [name, position, 1, minutes, goals, assists, shots on goal, hits]     NHL goalie: [name, "G", 1, minutes, saves, shots against, 0, 0]
# 34 games (it was 20): on unseen December days that made the NHL's chances closer on 16 of 16 days and in all 6 stats, and the NBA's on 11 of 17 days
param([int]$Keep = 34)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$utf8 = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Net.Http
[Net.ServicePointManager]::DefaultConnectionLimit = 8
$hd = New-Object System.Net.Http.HttpClientHandler; $hd.AutomaticDecompression = "GZip,Deflate"
$cl = New-Object System.Net.Http.HttpClient($hd); $cl.Timeout = [TimeSpan]::FromSeconds(45)
# downloads a list of addresses, 8 at a time; returns a table address -> parsed answer ($null when it failed twice)
function Get-Many([string[]]$urls) {
  $res = @{}
  foreach ($try in 1, 2) {
    $todo = @($urls | Where-Object { $_ -and -not $res[$_] })
    for ($i = 0; $i -lt $todo.Count; $i += 8) {
      $b = @($todo[$i..([Math]::Min($i + 7, $todo.Count - 1))]); $t = @($b | ForEach-Object { $cl.GetByteArrayAsync($_) })
      for ($k = 0; $k -lt $b.Count; $k++) { try { $res[$b[$k]] = $utf8.GetString($t[$k].GetAwaiter().GetResult()) | ConvertFrom-Json } catch { $res[$b[$k]] = $null } }
    }
  }
  return $res
}
$et = [TimeZoneInfo]::FindSystemTimeZoneById($(if ($IsLinux -or $IsMacOS) { "America/New_York" } else { "Eastern Standard Time" }))
$today = [TimeZoneInfo]::ConvertTimeFromUtc([DateTime]::UtcNow, $et).Date
function Num($s) { $x = 0.0; if ([double]::TryParse([string]$s, [Globalization.NumberStyles]::Float, [Globalization.CultureInfo]::InvariantCulture, [ref]$x)) { $x } else { 0 } }
function Mins($s) { $a = ([string]$s).Split(":"); if ($a.Count -eq 2) { [Math]::Round((Num $a[0]) + (Num $a[1]) / 60, 1) } else { Num $s } }
foreach ($L in @(@{ path = "basketball/nba"; sfx = "_n" }, @{ path = "hockey/nhl"; sfx = "_h" })) {
  $base = "https://site.api.espn.com/apis/site/v2/sports/$($L.path)/"; $file = Join-Path $root "data/form$($L.sfx).json"
  $have = @{}   # games already saved: event id -> team id -> game
  if (Test-Path $file) { try { ([IO.File]::ReadAllText($file) | ConvertFrom-Json).teams.PSObject.Properties | ForEach-Object { $id = $_.Name
        foreach ($m in @($_.Value.m)) { if (-not $have.ContainsKey([string]$m.e)) { $have[[string]$m.e] = @{} }; $have[[string]$m.e][$id] = $m } } } catch { Write-Host "could not read the old file: $_" } }
  $evs = @(); $names = @{}
  $mu = @(0, 1, 2 | ForEach-Object { $base + "scoreboard?limit=500&dates=" + $today.AddDays(1 - $today.Day).AddMonths(-$_).ToString("yyyyMM") })
  $mr = Get-Many $mu
  foreach ($u in $mu) { foreach ($ev in @($mr[$u].events)) { if (-not $ev -or -not $ev.status.type.completed -or $ev.season.type -eq 1) { continue }
      $c = @($ev.competitions[0].competitors); $h = $c | Where-Object { $_.homeAway -eq "home" }; $a = $c | Where-Object { $_.homeAway -eq "away" }
      foreach ($t in $c) { $names[[string]$t.team.id] = [string]$t.team.displayName }
      $utc = ([DateTimeOffset]::Parse([string]$ev.date, [Globalization.CultureInfo]::InvariantCulture)).UtcDateTime
      $evs += [pscustomobject]@{ id = [string]$ev.id; t = $utc; d = [TimeZoneInfo]::ConvertTimeFromUtc($utc, $et).ToString("yyyy-MM-dd"); h = [string]$h.team.id; a = [string]$a.team.id } } }
  $evs = @($evs | Sort-Object t -Descending)
  # each team's last games, then download the ones not saved yet
  $cnt = @{}; $pick = @()
  foreach ($ev in $evs) { $nh = [int]$cnt[$ev.h]; $na = [int]$cnt[$ev.a]; if ($nh -ge $Keep -and $na -ge $Keep) { continue }
    $cnt[$ev.h] = $nh + 1; $cnt[$ev.a] = $na + 1; $pick += [pscustomobject]@{ ev = $ev; nh = $nh -lt $Keep; na = $na -lt $Keep } }
  $need = @($pick | Where-Object { $g = $have[$_.ev.id]; -not $g -or ($_.nh -and -not $g[$_.ev.h]) -or ($_.na -and -not $g[$_.ev.a]) })
  Write-Host "$($L.path): $($evs.Count) finished games, $($pick.Count) kept, $($need.Count) to download"
  for ($i = 0; $i -lt $need.Count; $i += 40) {   # in parts, so the answers do not pile up in memory
    $part = @($need[$i..([Math]::Min($i + 39, $need.Count - 1))]); $sr = Get-Many @($part | ForEach-Object { $base + "summary?event=" + $_.ev.id })
    foreach ($x in $part) { $ev = $x.ev; $sm = $sr[$base + "summary?event=" + $ev.id]; if (-not $sm -or @($sm.boxscore.players).Count -lt 2) { Write-Host "no box score: $($ev.id)"; continue }
      $g = @{}
      foreach ($t in $sm.boxscore.players) { $pl = @()
        foreach ($grp in @($t.statistics)) { $ix = @{}; for ($k = 0; $k -lt @($grp.keys).Count; $k++) { $ix[[string]$grp.keys[$k]] = $k }
          foreach ($a in @($grp.athletes)) { $s = @($a.stats); if (-not $a.athlete.displayName -or $a.didNotPlay -or $s.Count -lt 5) { continue }
            $n = [string]$a.athlete.displayName; $pos = [string]$a.athlete.position.abbreviation
            if ($L.sfx -eq "_n") { $mn = Num $s[$ix["minutes"]]; if ($mn -le 0) { continue }
              $pl += , @($n, $pos, [int][bool]$a.starter, $mn, (Num $s[$ix["points"]]), (Num $s[$ix["rebounds"]]), (Num $s[$ix["assists"]]), (Num ([string]$s[$ix["threePointFieldGoalsMade-threePointFieldGoalsAttempted"]]).Split("-")[0])) }
            else { $mn = Mins $s[$ix["timeOnIce"]]; if ($mn -le 0) { continue }
              if ($ix.ContainsKey("saves")) { $pl += , @($n, "G", 1, $mn, (Num $s[$ix["saves"]]), (Num $s[$ix["shotsAgainst"]]), 0, 0) }
              else { $pl += , @($n, $pos, 1, $mn, (Num $s[$ix["goals"]]), (Num $s[$ix["assists"]]), (Num $s[$ix["shotsTotal"]]), (Num $s[$ix["hits"]])) } } } }
        $id = [string]$t.team.id; $g[$id] = [ordered]@{ e = $ev.id; d = $ev.d; v = $(if ($id -eq $ev.h) { $ev.a } else { $ev.h }); h = [int]($id -eq $ev.h); p = $pl } }
      $have[$ev.id] = $g } }
  $teams = @{}
  foreach ($x in $pick) { foreach ($y in @(@($x.nh, $x.ev.h), @($x.na, $x.ev.a))) { if ($y[0] -and $have[$x.ev.id] -and $have[$x.ev.id][$y[1]]) { if (-not $teams.ContainsKey($y[1])) { $teams[$y[1]] = @() }; $teams[$y[1]] += $have[$x.ev.id][$y[1]] } } }
  if ($teams.Count -lt 28) { Write-Host "$($L.path): only $($teams.Count) teams read, file not changed"; continue }
  $to = [ordered]@{}; foreach ($id in ($teams.Keys | Sort-Object)) { $to[$id] = [ordered]@{ n = $names[$id]; m = @($teams[$id]) } }
  [IO.File]::WriteAllText($file, ([ordered]@{ updated = [DateTime]::UtcNow.ToString("o"); teams = $to } | ConvertTo-Json -Depth 9 -Compress), $utf8)
  Write-Host "$($L.path): $($teams.Count) teams saved, $([math]::Round((Get-Item $file).Length/1kb)) KB"
}
