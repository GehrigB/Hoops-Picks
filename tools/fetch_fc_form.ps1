# Saves soccer players' recent matches from ESPN's public match pages into data/played_f.json, for the FC daily stat polls.
# Per team, its last matches with every player who came on: goals, assists, chances created and saves.
# Chances created = shots he set up: ESPN's text commentary names the passer of each attempt ("Assisted by ...").
# Also keeps, per day, who played, so a day a player sat out does not count against him (same shape as the other played_X.json).
#
#   pwsh -File tools/fetch_fc_form.ps1            (or: powershell -ExecutionPolicy Bypass -File tools\fetch_fc_form.ps1)
#
# Output: {updated, days:{"YYYY-MM-DD":{g,done,p:[names],o:{}}},
#   teams:{"<espn id>":{n:name, m:[{e:event id, d:day, v:opponent id, p:[[name, position, started 1/0, goals, assists, chances, saves]]}]}}}
param([int]$Keep = 10, [int]$Days = 21, [int]$MaxNew = 1500)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$file = Join-Path $root "data/played_f.json"
$utf8 = New-Object System.Text.UTF8Encoding($false)
$leagues = "eng.1","esp.1","ita.1","ger.1","fra.1","eng.2","uefa.champions","uefa.europa","mex.1","usa.1"
$base = "https://site.api.espn.com/apis/site/v2/sports/soccer/"
function Get-Json([string]$u) {
  # read the bytes ourselves: Windows PowerShell gets the accents wrong otherwise
  for ($i = 0; $i -lt 3; $i++) { try {
    $w = Invoke-WebRequest -Uri $u -UseBasicParsing -TimeoutSec 45
    return ($utf8.GetString($w.RawContentStream.ToArray()) | ConvertFrom-Json) } catch { Start-Sleep -Seconds (1 + $i) } }
  Write-Host "FAIL $u"; return $null
}
$et = [TimeZoneInfo]::FindSystemTimeZoneById($(if ($IsLinux -or $IsMacOS) { "America/New_York" } else { "Eastern Standard Time" }))
function Get-Day($s) { [TimeZoneInfo]::ConvertTimeFromUtc(([DateTimeOffset]::Parse([string]$s, [Globalization.CultureInfo]::InvariantCulture)).UtcDateTime, $et).ToString("yyyy-MM-dd") }
$today = [TimeZoneInfo]::ConvertTimeFromUtc([DateTime]::UtcNow, $et).Date

# matches already saved: event id -> team id -> match
$have = @{}
if (Test-Path $file) { try {
  ([IO.File]::ReadAllText($file) | ConvertFrom-Json).teams.PSObject.Properties | ForEach-Object { $id = $_.Name
    foreach ($m in @($_.Value.m)) { if (-not $have.ContainsKey([string]$m.e)) { $have[[string]$m.e] = @{} }; $have[[string]$m.e][$id] = $m } }
} catch { Write-Host "could not read the old file: $_" } }

# every match of the last three months, newest first
$evs = @(); $names = @{}; $open = @{}
foreach ($l in $leagues) { foreach ($b in 0, 1, 2) {
  $sb = Get-Json ($base + $l + "/scoreboard?limit=500&dates=" + $today.AddDays(1 - $today.Day).AddMonths(-$b).ToString("yyyyMM"))
  foreach ($ev in @($sb.events)) { if (-not $ev) { continue }
    $c = @($ev.competitions[0].competitors); $day = Get-Day $ev.date
    foreach ($t in $c) { $names[[string]$t.team.id] = [string]$t.team.displayName }
    if ($ev.status.type.completed) { $evs += [pscustomobject]@{ l = $l; id = [string]$ev.id; t = [string]$ev.date; d = $day; a = [string]$c[0].team.id; b = [string]$c[1].team.id } }
    elseif ($day -le $today.ToString("yyyy-MM-dd") -and $ev.status.type.name -notmatch "POSTPONED|CANCELED") { $open[$day] = $true }
  } } }
$evs = @($evs | Sort-Object t -Descending)
Write-Host "$($evs.Count) finished matches listed, $($names.Count) teams, $($have.Count) matches saved before"
$first = $today.AddDays(-$Days).ToString("yyyy-MM-dd")
$teams = @{}; $byDay = @{}; $new = 0; $noCom = 0
foreach ($ev in $evs) {
  $na = $(if ($teams.ContainsKey($ev.a)) { $teams[$ev.a].Count } else { 0 }); $nb = $(if ($teams.ContainsKey($ev.b)) { $teams[$ev.b].Count } else { 0 })
  if ($na -ge $Keep -and $nb -ge $Keep) { continue }
  $got = $have[$ev.id]
  # read it again only when a team that still needs this match does not have it saved
  if (-not $got -or ($na -lt $Keep -and -not $got[$ev.a]) -or ($nb -lt $Keep -and -not $got[$ev.b])) {
    if ($new -ge $MaxNew) { $open[$ev.d] = $true; continue }
    $sm = Get-Json ($base + $ev.l + "/summary?event=" + $ev.id); $new++
    if (-not $sm -or @($sm.rosters | Where-Object { $_.roster }).Count -lt 2) { $open[$ev.d] = $true; continue }
    $cc = @{}; $lines = @($sm.commentary | ForEach-Object { [string]$_.text })
    foreach ($x in $lines) { if ($x -match "^(Attempt|Goal!)" -and $x -match "Assisted by (.+?)(?: with | following |\.(?:\s|$)|$)") { $k = $Matches[1].Trim(); $cc[$k] = 1 + [int]$cc[$k] } }
    if ($lines.Count -lt 20) { $noCom++ }
    $got = @{}
    foreach ($r in $sm.rosters) { $id = [string]$r.team.id; $pl = @()
      foreach ($p in @($r.roster)) { if (-not $p.starter -and -not $p.subbedIn) { continue }
        $s = @{}; foreach ($z in @($p.stats)) { $s[[string]$z.name] = [int]$z.value }
        $n = [string]$p.athlete.displayName
        $pl += , @($n, [string]$p.position.abbreviation, [int][bool]$p.starter, [int]$s.totalGoals, [int]$s.goalAssists, $(if ($lines.Count -lt 20) { -1 } else { [int]$cc[$n] }), [int]$s.saves) }
      $got[$id] = [ordered]@{ e = $ev.id; d = $ev.d; v = $(if ($id -eq $ev.a) { $ev.b } else { $ev.a }); p = $pl } }
    if ($new % 100 -eq 0) { Write-Host "  $new matches read" }
    Start-Sleep -Milliseconds 60
  }
  foreach ($id in $ev.a, $ev.b) { if (-not $got[$id]) { continue }
    if (-not $teams.ContainsKey($id)) { $teams[$id] = @() }
    if ($teams[$id].Count -lt $Keep) { $teams[$id] += $got[$id] }
    if ($ev.d -ge $first) { if (-not $byDay.ContainsKey($ev.d)) { $byDay[$ev.d] = @{ g = 0; p = @{} } }; foreach ($p in $got[$id].p) { $byDay[$ev.d].p[[string]$p[0]] = 1 } } }
  if ($byDay.ContainsKey($ev.d)) { $byDay[$ev.d].g++ }
}
if ($teams.Count -lt 40) { Write-Host "only $($teams.Count) teams read, file not changed"; exit 0 }
$do = [ordered]@{}; foreach ($d in ($byDay.Keys | Sort-Object)) { $do[$d] = [ordered]@{ g = $byDay[$d].g; done = -not $open.ContainsKey($d); p = @($byDay[$d].p.Keys | Sort-Object); o = @{} } }
$to = [ordered]@{}; foreach ($id in ($teams.Keys | Sort-Object)) { $to[$id] = [ordered]@{ n = $names[$id]; m = @($teams[$id]) } }
[IO.File]::WriteAllText($file, ([ordered]@{ updated = [DateTime]::UtcNow.ToString("o"); days = $do; teams = $to } | ConvertTo-Json -Depth 9 -Compress), $utf8)
Write-Host "$($teams.Count) teams saved, $new matches downloaded ($noCom without commentary), $([math]::Round((Get-Item $file).Length/1kb)) KB"
