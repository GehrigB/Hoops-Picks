# The rules of tools/coverage.ps1, apart from the downloads, so tools/test_coverage.ps1 can test them.
$CovPath = [ordered]@{ nba = "basketball/nba"; nhl = "hockey/nhl"; nfl = "football/nfl"; cfb = "football/college-football"; cbb = "basketball/mens-college-basketball"; wcbb = "basketball/womens-college-basketball"; fc = "soccer/all" }
$CovQuery = @{ cfb = "&groups=80"; cbb = "&groups=50"; wcbb = "&groups=50" }
# the soccer leagues Real has on its day pages (ESPN's number)
$CovSoccer = @{ "700" = "Premier League"; "3914" = "English Championship"; "3918" = "FA Cup"; "3920" = "League Cup"; "710" = "Ligue 1"; "720" = "Bundesliga"; "730" = "Serie A"; "740" = "LaLiga"; "760" = "Liga MX"; "770" = "MLS"; "775" = "Champions League"; "776" = "Europa League" }
$CovLeague = @{ nba = "NBA"; nhl = "NHL"; nfl = "NFL"; cfb = "College football"; cbb = "Men's college basketball"; wcbb = "Women's college basketball" }
# what to open first
$CovRank = @{ "daily results not saved" = 0; "usual polls missing" = 1; "fewer polls than usual" = 1; "page not read to the end" = 2; "never opened" = 2; "the day's extra poll was not found" = 3; "results of polls posted during the game" = 5 }
# a reading's time, written as UTC without a zone (PowerShell 7 reads it as a date by itself)
function ConvertTo-CovTime($t) { if ($t -is [DateTime]) { return [DateTime]::SpecifyKind($t, "Utc") }; $r = [DateTimeOffset]::MinValue; if ([DateTimeOffset]::TryParse([string]$t, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]"AssumeUniversal,AdjustToUniversal", [ref]$r)) { $r.UtcDateTime } else { [DateTime]::MinValue } }
function Get-CovSport([string]$s, [string]$l) { if ($s -eq "Soccer") { return "fc" }; foreach ($k in $CovLeague.Keys) { if ($CovLeague[$k] -eq $l) { return $k } }; "" }
function Get-CovWords([string]$s) { $x = ($s.ToLower().Normalize([Text.NormalizationForm]::FormD) -replace '\p{M}', '') -replace '[^a-z0-9 ]', ' '; @($x -split '\s+' | Where-Object { $_.Length -gt 1 -and $_ -notin "afc", "fc", "the", "club", "state", "university" }) }
# how well Real's short name fits an ESPN team: 3 the same name or abbreviation, 1 a shared word or beginning, 0 nothing
function Get-CovFit([string]$name, $team) {
  $n = $name.Trim() -replace '\s*\(\d+\)$', ''; if (-not $n) { return 0 }
  foreach ($x in $team.ab, $team.short, $team.full, $team.loc) { if ($x -and $x -eq $n) { return 3 } }
  $w = @(Get-CovWords "$($team.full) $($team.short) $($team.loc)")
  foreach ($x in (Get-CovWords $n)) { foreach ($y in $w) { if ($y.StartsWith($x) -or $x.StartsWith($y)) { return 1 } } }
  0 }
function Get-EspnGames([string]$sp, [string]$text, $tz) {
  foreach ($e in ($text | ConvertFrom-Json).events) { $c = $e.competitions[0]; $st = [string]$e.status.type.name
    if (-not $e.status.type.completed -or $st -match 'POSTPONED|CANCEL|SUSPENDED|ABANDONED|FORFEIT') { continue }
    $lg = if ("$($e.uid)" -match 'l:(\d+)') { $Matches[1] } else { "" }; if ($sp -eq "fc" -and -not $CovSoccer[$lg]) { continue }
    $t = @{}; foreach ($x in $c.competitors) { $t[[string]$x.homeAway] = @{ full = [string]$x.team.displayName; short = [string]$x.team.shortDisplayName; loc = [string]$x.team.location; ab = [string]$x.team.abbreviation; conf = [string]$x.team.conferenceId; score = [string]$x.score } }
    if (-not $t.home -or -not $t.away) { continue }
    $u = if ($e.date -is [DateTime]) { $e.date.ToUniversalTime() } else { ([DateTimeOffset]::Parse([string]$e.date, [Globalization.CultureInfo]::InvariantCulture)).UtcDateTime }
    [pscustomobject]@{ sp = $sp; id = [string]$e.id; day = [TimeZoneInfo]::ConvertTimeFromUtc($u, $tz).ToString("yyyy-MM-dd"); start = $u; lg = $lg; home = $t.home; away = $t.away } } }
function Get-CovUsual($g, $cfg) { $s = $cfg.sports.($g.sp); if (-not $s) { return 0 }; $n = [int]$s.usual
  if ($s.leagues -and $null -ne $s.leagues.($g.lg)) { return [int]$s.leagues.($g.lg) }
  if ($s.conf) { foreach ($t in $g.home, $g.away) { if ($t.conf -and $null -ne $s.conf.($t.conf)) { $n = [Math]::Max($n, [int]$s.conf.($t.conf)) } } }; $n }
# Pairs Real's pages with ESPN's games: the score must be the same, then the names decide. Two games that fit equally well are left unpaired and never guessed
function Join-CovGames($Games, $Seen) {
  $pair = @{}; $cand = @()
  foreach ($x in $Seen) { if ($x.t -notmatch '^(.+?) (\d+)-(\d+) (.+)$') { continue }; $a, $s1, $s2, $b = $Matches[1], $Matches[2], $Matches[3], $Matches[4]
    foreach ($g in $Games) { foreach ($o in @($g.away, $g.home), @($g.home, $g.away)) { if ($o[0].score -ne $s1 -or $o[1].score -ne $s2) { continue }; $cand += [pscustomobject]@{ g = $g.id; c = $x.c; fit = (Get-CovFit $a $o[0]) + (Get-CovFit $b $o[1]) } } } }
  $gUsed = @{}; $cUsed = New-Object 'Collections.Generic.HashSet[string]'
  for ($go = $true; $go; ) { $go = $false
    foreach ($q in ($cand | Sort-Object fit -Descending)) { if ($gUsed[$q.g] -or $cUsed.Contains($q.c)) { continue }
      $rival = @($cand | Where-Object { ($_.g -eq $q.g -xor $_.c -ceq $q.c) -and -not $gUsed[$_.g] -and -not $cUsed.Contains($_.c) -and $_.fit -ge $q.fit })
      if ($rival.Count) { continue }
      $pair[$q.g] = $q.c; $gUsed[$q.g] = 1; [void]$cUsed.Add($q.c); $go = $true } }
  # ESPN and Real sometimes differ by a basket: what is left is paired by both names, when only one game fits
  $left = @(foreach ($x in $Seen) { if ($cUsed.Contains($x.c) -or $x.t -notmatch '^(.+?) (\d+)-(\d+) (.+)$') { continue }; $a, $s1, $s2, $b = $Matches[1], [int]$Matches[2], [int]$Matches[3], $Matches[4]
    foreach ($g in $Games) { if ($gUsed[$g.id]) { continue }
      foreach ($o in @($g.away, $g.home), @($g.home, $g.away)) { if ((Get-CovFit $a $o[0]) -and (Get-CovFit $b $o[1]) -and [Math]::Abs([int]$o[0].score - $s1) + [Math]::Abs([int]$o[1].score - $s2) -le 6) { [pscustomobject]@{ g = $g.id; c = $x.c } } } } })
  foreach ($q in $left) { if (@($left | Where-Object { $_.g -eq $q.g -or $_.c -ceq $q.c }).Count -eq 1) { $pair[$q.g] = $q.c } }
  $pair }
function Get-DayCoverage([string]$sp, [string]$d, $Games, $Seen, $List, $Saved, $cfg, [DateTime]$now) {
  $Seen = @($Seen | Where-Object { $_ }); $Saved = @($Saved | Where-Object { $_ }); $rule = $cfg.sports.$sp; $rows = @(); $queue = @(); $alerts = @(); $pair = Join-CovGames $Games $Seen
  $by = New-Object 'Collections.Generic.Dictionary[string,object]' ([StringComparer]::Ordinal); foreach ($x in $Seen) { $by[$x.c] = $x }   # page codes differ by capitals only
  $pol = New-Object 'Collections.Generic.Dictionary[string,object]' ([StringComparer]::Ordinal); foreach ($p in $Saved) { $u = [string]$p.u; if (-not $u) { continue }; if (-not $pol.ContainsKey($u)) { $pol[$u] = @() }; $pol[$u] += $p }
  $old = ([DateTime]$now - [DateTime]$d).TotalDays -gt [int]$cfg.giveUpDays + 1; $want = 0; $got = @($Saved | Where-Object { $_.t -eq "pre" }).Count; $wait = 0; $usualGames = 0; $full = 0; $ours = @{}
  foreach ($g in $Games) { $u = Get-CovUsual $g $cfg; $c = $pair[$g.id]; $x = if ($c) { $by[$c] }; $mine = @(if ($c -and $pol.ContainsKey($c)) { $pol[$c] }); if ($c) { $ours[$g.id] = $c }
    $pre = @($mine | Where-Object { $_.t -eq "pre" }).Count; $mid = @($mine | Where-Object { $_.t -eq "mid" }); $open = @($mid | Where-Object { -not @($_.a).Count }).Count; $midN = [Math]::Max($mid.Count, [int]$x.m); $open += [Math]::Max(0, $midN - $mid.Count)
    $isOld = ($now - $g.start).TotalHours -ge [int]$cfg.waitHours; $tries = [int]$x.n; $read = $x -and $x.s -in "ok", "none"; $why = ""
    $st = if ($pre -lt $u) {
        if (-not $isOld -and -not $tries) { "wait" } elseif ($List -and -not $c) { $why = "Real's day page does not have this game"; "nolist" } elseif ($read) { $why = "its Polls window was read to the end and has $(if ($pre) { "only $pre" } else { 'no' }) pre-game player poll$(if ($pre -ne 1) { 's' }), where this kind of game normally has $u"; if ($pre) { "part" } else { "missing" } }
        elseif ($tries) { $why = "the page was opened but not read to the end$(if ($x.w) { ": $($x.w)" })"; if ($pre) { "part" } else { "failed" } } else { $why = if ($List) { "the reader never opened this game" } else { "Real's day page was not read" }; if ($pre) { "part" } else { "missing" } } }
      elseif ($x -and $tries -and -not $read) { $why = "the page was opened but not read to the end$(if ($x.w) { ": $($x.w)" })"; "failed" }
      elseif ($open -and $cfg.midgame) { $why = "$open of $midN player polls posted during the game have no results yet"; "question" }
      elseif ($pre -or $midN) { "ok" } elseif ($read) { "none" }
      elseif ($List -and -not $c) { $why = "Real's day page does not have this game"; "nolist" } elseif (-not $isOld -and -not $List) { "wait" } else { "notusual" }
    if ($u -and $st -ne "nolist") { $want += $u; $usualGames++; if ($pre -ge $u) { $full++ } elseif ($st -eq "wait") { $wait++ } }
    $nm = if ($x) { $x.t } else { "$($g.away.short) $($g.away.score)-$($g.home.score) $($g.home.short)" }
    $rows += [pscustomobject]@{ g = $g; x = $x; row = [ordered]@{ d = $d; sp = $sp; l = $(if ($sp -eq "fc") { $CovSoccer[$g.lg] } else { $CovLeague[$sp] }); e = $nm; id = $g.id; s = $st; u = $u; p = $pre; m = $midN; r = $midN - $open; n = $tries; c = $(if ($c) { $c } else { "" }); a = "$($g.away.full)|$($g.home.full)"; w = $why } } }
  # pages of Real that fit no finished ESPN game, or two equally well: shown, never paired by guess
  $lost = @($Seen | Where-Object { $c = $_.c; -not @($ours.Values | Where-Object { $_ -ceq $c }).Count })
  # the day's sum: the usual polls and the extra one. It adds up only when nothing was passed over, also in games that were not opened
  $need = if ($want -or ($sp -eq "cbb" -and $Games.Count)) { $want + [int]$rule.extra } else { 0 }; $short = [Math]::Max(0, $need - $got)
  $state = if ($wait -and $short) { "wait" } elseif ($need -and $short) { "short" } else { "ok" }
  $lone = $state -eq "short" -and $full -eq $usualGames   # every usual poll is there: only the extra one was not found
  $rec = $List -and $Games.Count -and @($rows | Where-Object { $_.x }).Count
  foreach ($z in $rows) { $r = $z.row; $why = switch ($r.s) { "missing" { "usual polls missing" } "part" { "fewer polls than usual" } "failed" { "page not read to the end" } "question" { "results of polls posted during the game" } default { "" } }
    if ($r.s -eq "missing" -and -not $r.n) { $why = "never opened" }; if (-not $why -and $lone -and $r.s -eq "notusual") { $why = "the day's extra poll was not found" }; if (-not $why) { continue }
    if ($r.n -ge [int]$cfg.maxTries) { $r.w += "$(if ($r.w) { '. ' })Tried $($r.n) times: no more automatic tries"; $r.stop = 1; continue }
    if ($old) { $r.stop = 1; continue }
    if ($r.n -and $z.x.at) { $h = @($cfg.retryHours); $gap = [double]$h[[Math]::Min($r.n, $h.Count - 1)]; if (($now - (ConvertTo-CovTime $z.x.at)).TotalHours -lt $gap) { continue } }
    if (-not $r.c) { continue }   # no address yet: the day page comes first
    $queue += [ordered]@{ sp = $sp; d = $d; page = "game"; code = $r.c; game = $r.e; why = $why; tries = $r.n } }
  if ($state -eq "short") { $share = if ($usualGames) { $full / $usualGames } else { 1 }
    if ($usualGames -and -not $full) { $alerts += [ordered]@{ d = $d; sp = $sp; w = "no game has its usual polls ($usualGames games)" } }
    elseif ($share -lt [double]$cfg.dropBelow) { $alerts += [ordered]@{ d = $d; sp = $sp; w = "only $full of $usualGames games have their usual polls" } }
    else { $alerts += [ordered]@{ d = $d; sp = $sp; w = "$short poll$(if ($short -gt 1) { 's' }) fewer than the day's games add up to ($got of $need)" } } }
  if ($Games.Count -and -not $List -and ($now - ($Games | ForEach-Object { $_.start } | Sort-Object | Select-Object -Last 1)).TotalHours -ge [int]$cfg.waitHours) { $alerts += [ordered]@{ d = $d; sp = $sp; w = "Real's day page was not read ($($Games.Count) finished games)" }; $queue += [ordered]@{ sp = $sp; d = $d; page = "day"; code = ""; game = ""; why = "never opened"; tries = 0 } }
  elseif ($List -and $sp -in "nba", "nhl", "nfl" -and [int]$List.n -lt $Games.Count) { $alerts += [ordered]@{ d = $d; sp = $sp; w = "Real's day page showed $($List.n) games, ESPN has $($Games.Count)" } }
  @{ rows = @($rows | ForEach-Object { $_.row }); queue = $queue; alerts = $alerts
    day = [ordered]@{ d = $d; sp = $sp; fin = $Games.Count; real = $(if ($List) { [int]$List.n } else { $null }); opened = @($rows | Where-Object { $_.row.n }).Count; need = $need; got = $got; state = $state; lost = @($lost | Where-Object { $_.n } | ForEach-Object { $_.t }) } } }
