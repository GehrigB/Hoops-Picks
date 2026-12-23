# Saves the NBA's own daily lineup file (expected or confirmed starting fives, and who is inactive) into data/lineups_n.json.
# The page can't read it itself (the NBA only lets its own site do that).
#
#   pwsh -File tools/fetch_lineups.ps1            (or: powershell -ExecutionPolicy Bypass -File tools\fetch_lineups.ps1)
#
# Output: {updated, days:{"2026-12-23":{"Hawks":{c: 1 when confirmed, t: the NBA's time stamp, five:[names], out:[inactive names]}}}}
param([string]$Out = "")
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
if (-not $Out) { $Out = Join-Path $root "data/lineups_n.json" }
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
$nick = @{ ATL = "Hawks"; BOS = "Celtics"; BKN = "Nets"; CHA = "Hornets"; CHI = "Bulls"; CLE = "Cavaliers"; DAL = "Mavericks"; DEN = "Nuggets"; DET = "Pistons"; GSW = "Warriors"; HOU = "Rockets"; IND = "Pacers"; LAC = "Clippers"; LAL = "Lakers"; MEM = "Grizzlies"; MIA = "Heat"; MIL = "Bucks"; MIN = "Timberwolves"; NOP = "Pelicans"; NYK = "Knicks"; OKC = "Thunder"; ORL = "Magic"; PHI = "76ers"; PHX = "Suns"; POR = "Trail Blazers"; SAC = "Kings"; SAS = "Spurs"; TOR = "Raptors"; UTA = "Jazz"; WAS = "Wizards" }
$et = [TimeZoneInfo]::FindSystemTimeZoneById($(if ($IsLinux -or $IsMacOS) { "America/New_York" } else { "Eastern Standard Time" }))
$today = [TimeZoneInfo]::ConvertTimeFromUtc([DateTime]::UtcNow, $et).Date
$days = [ordered]@{}
foreach ($d in $today, $today.AddDays(1)) {
  $url = "https://stats.nba.com/js/data/leaders/00_daily_lineups_" + $d.ToString("yyyyMMdd") + ".json"
  try { $r = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 30; $txt = $(if ($r.Content -is [byte[]]) { [Text.Encoding]::UTF8.GetString($r.Content) } else { [Text.Encoding]::UTF8.GetString($r.RawContentStream.ToArray()) }); $j = $txt.TrimStart([char]0xFEFF) | ConvertFrom-Json }
  catch { Write-Host "$($d.ToString('yyyy-MM-dd')): not available ($($_.Exception.Message))"; continue }
  $teams = [ordered]@{}
  foreach ($g in @($j.games)) { foreach ($s in $g.homeTeam, $g.awayTeam) { $n = $nick[[string]$s.teamAbbreviation]; if (-not $n) { continue }
      $pl = @($s.players | Where-Object { $_ }); $five = @($pl | Where-Object { $_.position } | ForEach-Object { [string]$_.playerName }); if ($five.Count -ne 5) { continue }
      $teams[$n] = [ordered]@{ c = [int](@($pl | Where-Object { $_.position -and $_.lineupStatus -ne "Confirmed" }).Count -eq 0); t = [string]$pl[0].timestamp; five = $five; out = @($pl | Where-Object { $_.rosterStatus -and $_.rosterStatus -ne "Active" } | ForEach-Object { [string]$_.playerName }) } } }
  if ($teams.Count) { $days[$d.ToString("yyyy-MM-dd")] = $teams }
  Write-Host "$($d.ToString('yyyy-MM-dd')): $($teams.Count) teams, $(@($teams.Values | Where-Object { $_.c }).Count) confirmed"
}
if (-not $days.Count) { Write-Host "no lineups read, file not changed"; exit 0 }
$body = $days | ConvertTo-Json -Depth 6 -Compress
# leave the file alone when only the clock changed
if (Test-Path $Out) { try { if (([IO.File]::ReadAllText($Out)).EndsWith('"days":' + $body + "}")) { Write-Host "nothing new"; exit 0 } } catch {} }
[IO.File]::WriteAllText($Out, '{"updated":"' + [DateTime]::UtcNow.ToString("o") + '","days":' + $body + "}", (New-Object System.Text.UTF8Encoding($false)))
