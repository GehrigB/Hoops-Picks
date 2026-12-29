# Used by save_results.ps1 and save_daily.ps1: adds the player polls they save to data/polls/<day>.json and index.json, which polls.html ("All Real polls") shows.
# Add-PollDays takes the polls and returns the files it changed. A poll is:
#   @{ d = "2026-12-29"; sp = "nba"; t = "pre" (in a game), "mid" (posted during the game) or "day" (daily post); q = title; id = poll id or $null; e = the game page's title; u = the page's code; a = rows }
# with rows (, @(player, place, votes or $null [, hit 1/0])), the "No one" row left in when it is known.
# A poll that is there already is only replaced by a longer list, so the December 1-28 scan stays as it is.
$PollSport = @{ nba = @("Basketball", "NBA"); nhl = @("Hockey", "NHL"); nfl = @("Football", "NFL"); cfb = @("Football", "College football"); ncaaf = @("Football", "College football")
  cbb = @("Basketball", "Men's college basketball"); ncaam = @("Basketball", "Men's college basketball"); wcbb = @("Basketball", "Women's college basketball"); ncaaw = @("Basketball", "Women's college basketball")
  fc = @("Soccer", "All soccer"); soccer = @("Soccer", "All soccer") }
# ESPN's league numbers. A league that is not here, or a match that is not found for certain, is shown as "League not known"
$EspnLeague = @{ "700" = "Premier League"; "3914" = "English Championship"; "3918" = "FA Cup"; "710" = "Ligue 1"; "720" = "Bundesliga"; "730" = "Serie A"; "740" = "LaLiga"; "760" = "Liga MX"; "770" = "MLS"; "775" = "Champions League"; "776" = "Europa League" }
$PollEspn = @{}
function Get-PollWords([string]$s) {
  $x = ($s.ToLower().Normalize([Text.NormalizationForm]::FormD) -replace '\p{M}', '') -replace '[^a-z0-9 ]', ' '
  @($x -split '\s+' | Where-Object { $_.Length -gt 2 -and $_ -notin "afc", "the", "club", "real" })
}
function Test-PollTeam([string]$name, $team) {
  if ($team.abbreviation -and $team.abbreviation -eq $name) { return $true }
  $w = @(Get-PollWords "$($team.displayName) $($team.shortDisplayName)")
  foreach ($x in (Get-PollWords $name)) { foreach ($y in $w) { if ($y.StartsWith($x) -or $x.StartsWith($y)) { return $true } } }
  $false
}
function Get-PollLeague([string]$day, [string]$game) {
  $none = "League not known"
  if ($game -notmatch '^(.+?) (\d+)-(\d+) (.+)$') { return $none }
  $t1 = $Matches[1]; $s1 = $Matches[2]; $s2 = $Matches[3]; $t2 = $Matches[4]; $both = @{}; $one = @{}
  foreach ($k in 0, 1) {   # ESPN's days are not Pacific days: a late match can be on the next one
    $d = ([DateTime]$day).AddDays($k).ToString("yyyyMMdd")
    if (-not $PollEspn.ContainsKey($d)) { try { $PollEspn[$d] = @((Invoke-RestMethod "https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard?dates=$d&limit=300" -TimeoutSec 20).events) } catch { $PollEspn[$d] = @() } }
    foreach ($ev in $PollEspn[$d]) {
      $c = @($ev.competitions[0].competitors); if ($c.Count -ne 2 -or "$($ev.uid)" -notmatch 'l:(\d+)') { continue }; $lg = $Matches[1]
      foreach ($o in @(0, 1), @(1, 0)) {
        if ("$($c[$o[0]].score)" -ne $s1 -or "$($c[$o[1]].score)" -ne $s2) { continue }
        $n = [int](Test-PollTeam $t1 $c[$o[0]].team) + [int](Test-PollTeam $t2 $c[$o[1]].team)
        if ($n -eq 2) { $both[$lg] = 1 } elseif ($n -eq 1) { $one[$lg] = 1 }
      }
    }
  }
  $hit = if ($both.Count) { $both } else { $one }
  if ($hit.Count -eq 1 -and $EspnLeague.ContainsKey([string]@($hit.Keys)[0])) { $EspnLeague[[string]@($hit.Keys)[0]] } else { $none }
}
function Add-PollDays([object[]]$New, [string]$Root) {
  $u8 = New-Object System.Text.UTF8Encoding($false); $dir = Join-Path $Root "data\polls"; $ixf = Join-Path $dir "index.json"; $changed = @()
  if (-not (Test-Path $ixf)) { return @() }
  $lgs = @{}
  foreach ($g in ($New | Group-Object { $_.d })) {
    if ($g.Name -notmatch '^\d{4}-\d{2}-\d{2}$') { continue }
    $f = Join-Path $dir "$($g.Name).json"; $list = New-Object Collections.ArrayList; $n = 0
    if (Test-Path $f) { foreach ($p in ([IO.File]::ReadAllText($f, $u8) | ConvertFrom-Json).polls) { [void]$list.Add($p) } }
    foreach ($p in $g.Group) {
      $sp = $PollSport[[string]$p.sp]; if (-not $sp -or -not @($p.a).Count) { continue }
      $u = ([string]$p.u) -replace '^https?://[^/]+', '' -replace '^/', ''; $at = -1
      for ($i = 0; $i -lt $list.Count; $i++) { $o = $list[$i]; if ($(if ($p.id) { "$($o.id)" -eq "$($p.id)" } else { $o.t -eq $p.t -and $o.u -ceq $u -and $o.q -ceq $p.q })) { $at = $i; break } }
      # a poll posted during the game that was saved as a question only has no number yet: the same question in the same game is that poll
      if ($at -lt 0 -and $p.t -eq "mid") { for ($i = 0; $i -lt $list.Count; $i++) { $o = $list[$i]; if ($o.t -eq "mid" -and -not $o.id -and -not @($o.a).Count -and $o.u -ceq $u -and $o.q -ceq $p.q) { $at = $i; if ($o.e) { $p.e = $o.e }; break } } }
      if ($at -ge 0 -and @($list[$at].a).Count -ge @($p.a).Count) { continue }
      $e = if ($p.t -eq "day") { "Daily player stat picks" } else { ([string]$p.e) -replace ' (Final Score|Box Score|Match Stats).*$', '' }
      if (-not $e) { $e = "Game not recorded" }
      $l = $sp[1]; if ($sp[0] -eq "Soccer" -and $p.t -ne "day") { if (-not $lgs["$($p.d)|$e"]) { $lgs["$($p.d)|$e"] = Get-PollLeague $p.d $e }; $l = $lgs["$($p.d)|$e"] }
      $r = [ordered]@{ s = $sp[0]; l = $l; e = $e; t = $p.t; q = [string]$p.q; u = $u; a = $p.a }
      if ($p.id) { $r.id = [int]$p.id }
      $nv = @($p.a | Where-Object { $null -eq $_[2] }).Count; $r.n = if ($nv) { 0 } else { [int]($p.a | ForEach-Object { $_[2] } | Measure-Object -Sum).Sum }
      if ($at -ge 0) { $list[$at] = [pscustomobject]$r } else { [void]$list.Add([pscustomobject]$r) }
      $n++
    }
    if (-not $n) { continue }
    $all = @($list | Sort-Object s, l, e, t, @{ e = { [int]$_.id } }, q)
    $tmp = "$f.tmp"; [IO.File]::WriteAllText($tmp, (ConvertTo-Json ([ordered]@{ d = $g.Name; polls = $all }) -Depth 8 -Compress), $u8); Move-Item -Force $tmp $f
    $ix = [IO.File]::ReadAllText($ixf, $u8) | ConvertFrom-Json
    $row = [pscustomobject][ordered]@{ d = $g.Name; polls = $all.Count; full = @($all | Where-Object { $null -ne $_.n }).Count; part = @($all | Where-Object { $_.x }).Count }
    $days = @(@($ix.days | Where-Object { $_.d -ne $g.Name }) + $row | Sort-Object d)
    [IO.File]::WriteAllText($ixf, (ConvertTo-Json ([ordered]@{ collected = $ix.collected; days = $days }) -Depth 5 -Compress), $u8)
    $changed += $f; Write-Host "POLL PAGE $($g.Name): $n polls added, $($all.Count) that day"
  }
  if ($changed.Count) { $changed += $ixf }
  $changed
}

# Notes polls that were collected late, for the recovery page (coverage.html): data/coverage/recovered.json, one line per run, days and kind of poll
function Add-Recovered([object[]]$Late, [string]$Root, [string]$What, [string]$Why) {
  $f = Join-Path $Root "data/coverage/recovered.json"; if (-not $Late.Count -or -not (Test-Path $f)) { return }
  $u8 = New-Object System.Text.UTF8Encoding($false); $L = New-Object Collections.ArrayList; foreach ($x in ([IO.File]::ReadAllText($f, $u8) | ConvertFrom-Json)) { [void]$L.Add($x) }
  $ds = @($Late | Sort-Object -Unique); $inv = [Globalization.CultureInfo]::InvariantCulture; $a = ([DateTime]$ds[0]).ToString("MMM d", $inv); $b = ([DateTime]$ds[-1]).ToString("MMM d", $inv)
  [void]$L.Add([pscustomobject][ordered]@{ at = (Get-Date).ToString("yyyy-MM-dd"); days = $(if ($a -eq $b) { $a } else { "$a to $b" }); n = $Late.Count; what = $What; why = $Why })
  [IO.File]::WriteAllText($f, "[`n" + (@($L | ForEach-Object { $_ | ConvertTo-Json -Compress }) -join ",`n") + "`n]`n", $u8); $f }
