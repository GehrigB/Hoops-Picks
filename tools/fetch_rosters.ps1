# Saves every NBA, NHL and NFL team's roster from ESPN's public JSON feed (one request per team), with each
# player's injury status, into data/rosters_X.json. The page uses it on days the sportsbooks have no player
# prices yet: it then picks from the players in that day's games, by their record in Real's past daily polls.
#
#   pwsh -File tools/fetch_rosters.ps1            (or: powershell -ExecutionPolicy Bypass -File tools\fetch_rosters.ps1)
#
# Output: {"updated":"...","teams":{"WAS":{"name":"Wizards","full":"Washington Wizards","players":[["Alex Sarr","Out","ESPN id"],["Bub Carrington","","ESPN id"]]}}}
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$utf8 = New-Object System.Text.UTF8Encoding($false)
$ua = @{ "User-Agent" = "personal-hoops-picks/1.0 (once a day, small)" }
$leagues = @(
  @{ path = "basketball/nba"; sfx = "_n" },
  @{ path = "hockey/nhl"; sfx = "_h" },
  @{ path = "football/nfl"; sfx = "_l" }
)
function Get-Json([string]$url) {
  for ($i = 0; $i -lt 3; $i++) {
    try { return Invoke-RestMethod -Uri $url -Headers $ua -TimeoutSec 45 } catch { if ($i -eq 2) { Write-Host "FAIL $url : $($_.Exception.Message)"; return $null }; Start-Sleep -Seconds (2 * ($i + 1)) }
  }
}
foreach ($lg in $leagues) {
  $tj = Get-Json "https://site.api.espn.com/apis/site/v2/sports/$($lg.path)/teams"
  if (-not $tj) { continue }
  $teams = [ordered]@{}; $np = 0
  foreach ($t in $tj.sports[0].leagues[0].teams) {
    $tm = $t.team
    $rj = Get-Json "https://site.api.espn.com/apis/site/v2/sports/$($lg.path)/teams/$($tm.id)/roster"
    Start-Sleep -Milliseconds 300
    if (-not $rj) { continue }
    # NBA lists athletes directly; NHL and NFL group them by position ({position, items:[...]})
    $ath = @(); foreach ($a in $rj.athletes) { if ($a.items) { $ath += $a.items } else { $ath += $a } }
    $pl = @($ath | Where-Object { $_.fullName } | ForEach-Object {
        $inj = ""; if ($_.injuries -and @($_.injuries).Count -gt 0) { $inj = [string]@($_.injuries)[0].status }
        , @([string]$_.fullName, $inj, [string]$_.id) })
    $teams[[string]$tm.abbreviation] = [ordered]@{ name = [string]$tm.name; full = [string]$tm.displayName; players = $pl }
    $np += $pl.Count
  }
  if ($teams.Count -lt 10) { Write-Host "$($lg.path): only $($teams.Count) teams read, file not changed"; continue }
  $f = Join-Path $root ("data\rosters" + $lg.sfx + ".json")
  $out = [ordered]@{ updated = (Get-Date).ToUniversalTime().ToString("o"); teams = $teams }
  [IO.File]::WriteAllText($f, ($out | ConvertTo-Json -Depth 6 -Compress), $utf8)
  Write-Host "$($lg.path): $($teams.Count) teams, $np players -> $([IO.Path]::GetFileName($f))"
}
