# Saves who played and who sat out each day, from ESPN box scores, so Real's past daily polls
# can leave out the days a player was ruled out (a sure miss and few votes that say nothing about him).
# Writes data/played_X.json: {updated, days:{"YYYY-MM-DD":{g:games read, done:every game final, f:kept only Real's players,
#   p:[names who played], o:{name:reason}}}}. Once Real's results for a day are saved, only the players in them are kept.
param([int]$Days = 60)   # as many days as the page learns from (PLWIN in index.html)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$leagues = @(
  @{sf="_n"; path="basketball/nba"; q=""},
  @{sf="_h"; path="hockey/nhl"; q=""},
  @{sf="";   path="basketball/mens-college-basketball"; q="&groups=50&limit=400"},
  @{sf="_w"; path="basketball/womens-college-basketball"; q="&groups=50&limit=400"}
)
function Get-Json([string]$u) {
  for ($i = 0; $i -lt 3; $i++) { try { return Invoke-RestMethod -Uri $u -TimeoutSec 30 } catch { Start-Sleep -Seconds 2 } }
  return $null
}
# same as the page's dsK: accents off, lower case, letters only
function Get-Key([string]$n) { (($n.Normalize([Text.NormalizationForm]::FormD) -replace '\p{Mn}', '').ToLower() -replace '[^a-z]', '') }
function Keep-Real($o, $h) {
  $o.p = @($o.p | Where-Object { $h.Contains((Get-Key $_)) })
  foreach ($n in @($o.o.Keys)) { if (-not $h.Contains((Get-Key $n))) { $o.o.Remove($n) } }
  $o.f = 1
}
$et = [TimeZoneInfo]::FindSystemTimeZoneById($(if ($IsLinux -or $IsMacOS) { "America/New_York" } else { "Eastern Standard Time" }))
$today = [TimeZoneInfo]::ConvertTimeFromUtc([DateTime]::UtcNow, $et).Date
foreach ($L in $leagues) {
  $file = Join-Path $root ("data/played" + $L.sf + ".json")
  $old = @{}
  if (Test-Path $file) { try { $j = Get-Content $file -Raw -Encoding UTF8 | ConvertFrom-Json; $j.days.PSObject.Properties | ForEach-Object { $old[$_.Name] = $_.Value } } catch {} }
  $real = @{}   # day -> keys of the players in Real's daily polls that day
  $ds = Join-Path $root ("data/dstats" + $L.sf + ".json")
  if (Test-Path $ds) { try { (Get-Content $ds -Raw -Encoding UTF8 | ConvertFrom-Json).days.PSObject.Properties | ForEach-Object {
    $h = New-Object System.Collections.Generic.HashSet[string]
    foreach ($po in @($_.Value.polls)) { foreach ($r in @($po.r)) { [void]$h.Add((Get-Key ([string]$r[1]))) } }
    $real[$_.Name] = $h } } catch {} }
  # nothing to compare with until Real's results for this league are saved; days before the first one are not needed
  if ($real.Count -eq 0) { Write-Host ("{0}: no Real results saved yet, skipped" -f $L.path); continue }
  $first = ($real.Keys | Sort-Object)[0]
  $out = [ordered]@{}
  for ($d = $Days; $d -ge 1; $d--) {
    $day = $today.AddDays(-$d); $key = $day.ToString("yyyy-MM-dd")
    if ($key -lt $first) { continue }
    # days already saved with every game final stay as they are (trimmed to Real's players once those are saved);
    # the last 2 days are read again, and so are days up to a week old with a game that was not final (later than that it was called off)
    if ($old.ContainsKey($key) -and ($d -gt 7 -or ($d -gt 2 -and $old[$key].done))) {
      $x = $old[$key]
      if (-not $x.f -and $real.ContainsKey($key)) {
        $sat = [ordered]@{}; $x.o.PSObject.Properties | ForEach-Object { $sat[$_.Name] = $_.Value }
        $x = [ordered]@{ g = $x.g; done = $true; f = 0; p = @($x.p); o = $sat }; Keep-Real $x $real[$key]
      }
      $out[$key] = $x; continue
    }
    $sb = Get-Json ("https://site.api.espn.com/apis/site/v2/sports/" + $L.path + "/scoreboard?dates=" + $day.ToString("yyyyMMdd") + $L.q)
    if (-not $sb) { if ($old.ContainsKey($key)) { $out[$key] = $old[$key] }; continue }
    $played = New-Object System.Collections.Generic.HashSet[string]; $sat = [ordered]@{}; $g = 0; $all = $true
    foreach ($ev in @($sb.events)) {
      if (-not $ev.status.type.completed) { $all = $false; continue }
      $sm = Get-Json ("https://site.api.espn.com/apis/site/v2/sports/" + $L.path + "/summary?event=" + $ev.id)
      if (-not $sm -or -not $sm.boxscore.players) { $all = $false; continue }
      $g++
      foreach ($t in @($sm.boxscore.players)) { foreach ($grp in @($t.statistics)) { foreach ($a in @($grp.athletes)) {
        $n = $a.athlete.displayName; if (-not $n) { continue }
        if ($a.didNotPlay -or -not $a.stats -or @($a.stats).Count -eq 0) { $sat[$n] = $(if ($a.reason) { ([string]$a.reason).ToLower() } else { "did not play" }) }
        else { [void]$played.Add($n) }
      } } }
      foreach ($t in @($sm.injuries)) { foreach ($x in @($t.injuries)) {
        $n = $x.athlete.displayName
        if ($n -and -not $played.Contains($n) -and ([string]$x.status) -match "^(out|doubtful)") { $sat[$n] = ("injured: " + ([string]$x.status).ToLower()) }
      } }
    }
    foreach ($n in @($played)) { $sat.Remove($n) }
    $o = [ordered]@{ g = $g; done = $all; f = 0; p = @($played | Sort-Object); o = $sat }
    if ($real.ContainsKey($key)) { Keep-Real $o $real[$key] }
    $out[$key] = $o
    Write-Host ("{0} {1}: {2} games, {3} played, {4} sat (kept {5}/{6})" -f $L.path, $key, $g, $played.Count, $sat.Count, @($o.p).Count, $o.o.Count)
  }
  $obj = [ordered]@{ updated = [DateTime]::UtcNow.ToString("o"); days = $out }
  [IO.File]::WriteAllText($file, ($obj | ConvertTo-Json -Depth 6 -Compress), (New-Object System.Text.UTF8Encoding($false)))
}
