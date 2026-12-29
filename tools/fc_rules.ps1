# The rules for soccer (FC) match lists and polls, apart from downloads and files, so tools/test_fc.ps1 can test them.
# Used by tools/fetch_fc_games.ps1 (the match finder), tools/save_results.ps1 (before a poll is saved) and tools/fc_health.ps1 (the audit of what is saved).

# ---- match ids. Real numbers its soccer matches; the list itself needs a login, so ids are asked one by one
# ranges of ids as text, "60000-60010,60020": finished matches are kept like this
function ConvertFrom-FcRanges([string]$s) { $h = New-Object 'Collections.Generic.HashSet[long]'; foreach ($x in ($s -split ",")) { if ($x -match '^(\d+)-(\d+)$') { for ($i = [long]$Matches[1]; $i -le [long]$Matches[2]; $i++) { [void]$h.Add($i) } } elseif ($x -match '^\d+$') { [void]$h.Add([long]$x) } }; , $h }
function ConvertTo-FcRanges($ids) { $o = @(); $a = $null; $p = $null; foreach ($i in ($ids | Sort-Object)) { if ($null -ne $p -and $i -eq $p + 1) { $p = $i; continue }; if ($null -ne $a) { $o += $(if ($a -eq $p) { "$a" } else { "$a-$p" }) }; $a = $i; $p = $i }; if ($null -ne $a) { $o += $(if ($a -eq $p) { "$a" } else { "$a-$p" }) }; $o -join "," }
# The ids to ask next, best first. An id that was empty once is not empty for good: Real adds matches later (the MLS final of December 18 and a whole Liga MX season
# were never found, because every id was asked only once). First the ids right behind known matches, where new ones appear, then all other empty ones in turn.
#   $known: ids with a match (HashSet), $blocks: @(@(first, last), ...), $empty: id -> hour (since 1970) it was last seen empty
function Get-FcWalk($known, $blocks, $empty, [long]$hour, [int]$max, [int]$near = 12, [int]$nearHours = 6, [int]$farHours = 24) {
  $a = New-Object Collections.ArrayList; $b = New-Object Collections.ArrayList
  foreach ($r in $blocks) { $since = 0
    for ($i = [long]$r[0]; $i -le [long]$r[1]; $i++) { if ($known.Contains($i)) { $since = 0; continue }; $since++; $t = $empty["$i"]; $age = if ($null -eq $t) { 1e6 } else { $hour - [long]$t }
      if ($since -le $near) { if ($age -ge $nearHours) { [void]$a.Add([pscustomobject]@{ i = $i; g = $age }) } } elseif ($age -ge $farHours) { [void]$b.Add([pscustomobject]@{ i = $i; g = $age }) } } }
  @(@($a | Sort-Object @{ e = "g"; Descending = $true }, i) + @($b | Sort-Object @{ e = "g"; Descending = $true }, i) | Select-Object -First $max | ForEach-Object { $_.i })
}
# Known matches whose time has to be read again: Real first fills in a date and moves the match later
function Get-FcRecheck($seen, $read, [DateTime]$now, [int]$max) { $h = [long]($now - [DateTime]"1970-01-01").TotalHours
  @($seen.Keys | ForEach-Object { $d = ($seen[$_] - $now).TotalDays; if ($d -gt 3) { $age = $h - [long]$read[$_]; $due = if ($d -lt 14) { 12 } elseif ($d -lt 45) { 48 } else { 240 }; if ($age -ge $due) { [pscustomobject]@{ i = $_; k = $d } } } } | Sort-Object k | Select-Object -First $max | ForEach-Object { $_.i })
}
# One answer of Real's match feed as the page needs it. $null: the id has no match (yet)
function ConvertTo-FcGame($j, [string]$stamp) {
  $g = $j.game; if (-not $g -or -not $g.dateTime -or -not $g.homeTeam.name -or -not $g.awayTeam.name) { return $null }
  $num = { param($x) if ($null -ne $x -and "$x" -match '^-?\d+(\.\d+)?$') { [double]"$x" } else { $null } }
  $iso = { param($x) if ($x -is [DateTime]) { $x.ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ss.fffZ") } else { [string]$x } }
  $st = $g.status; if ($st -and $st -isnot [string]) { $st = if ($st.name) { $st.name } else { $st.type } }
  $polls = [ordered]@{}; $heads = @()
  foreach ($p in @($j.posts)) { if (-not $p) { continue }; $a = $p.additionalInfo; $t = ([string]$a.type).ToLower(); $heads += $(if ($p.header) { [string]$p.header } elseif ($a.type) { [string]$a.type } else { "?" }); $id = $(if ($a.pollId) { $a.pollId } else { 1 })
    if ($t -eq "gamewinner") { $polls.win = $id } elseif (($t -eq "totaloverunder" -or $a.isOverUnder) -and -not $a.period) { $polls.tot = $id } elseif ($t -eq "bothteamsscore") { $polls.btts = $id }
    elseif ($t -eq "player" -and $a.isAnytimePlay) { $w = "$($a.playType) $($p.header)".ToLower(); if ($w -match "assist") { $polls.assist = $id } elseif ($w -match "goal") { $polls.goal = $id } } }
  $ml = @((& $num $g.homeMoneyline), (& $num $g.drawMoneyline), (& $num $g.awayMoneyline)); $ou = & $num $g.overUnder; $pl = @($j.players | Where-Object { $_ -and $_.position })
  $inj = { param($p) if ("$($p.injuryStatus)" -match "out") { "O" } elseif ("$($p.injuryStatus)" -match "quest|doubt") { "Q" } else { "" } }
  $home1 = { param($p) $p.teamId -eq $g.homeTeamId }
  $o = [ordered]@{ id = [string]$g.id; conf = ([string]$(if ($g.conference) { $g.conference } elseif ($g.homeTeam.conference) { $g.homeTeam.conference } else { "?" })).ToUpper(); h = [string]$g.homeTeam.name; a = [string]$g.awayTeam.name
    hk = $(if ($g.homeTeamKey) { $g.homeTeamKey } else { $g.homeTeam.key }); ak = $(if ($g.awayTeamKey) { $g.awayTeamKey } else { $g.awayTeam.key }); dt = (& $iso $g.dateTime); st = [string]$st; ou = $ou; ml = $ml; hs = $g.homeTeamScore; as = $g.awayTeamScore }
  # the polls and squads, in the shape of the page's own fcParseFeed (v 5): the page can show them at once, and asks Real itself only for newer ones
  $o.f = [ordered]@{ v = 5; at = $stamp; hd = ($heads -join ", "); polls = $polls; n = @($j.posts | Where-Object { $_ }).Count; out = @(@($j.players | Where-Object { $_ -and (& $inj $_) -eq "O" -and (& $home1 $_) }).Count, @($j.players | Where-Object { $_ -and (& $inj $_) -eq "O" -and -not (& $home1 $_) }).Count)
    roster = @($pl | ForEach-Object { , @("$($_.firstName) $($_.lastName)".Trim(), [string]$_.position, (& $inj $_), $(if (& $home1 $_) { "H" } else { "A" }), $_.id, $_.jersey) }) }
  $o }

# ---- one saved player poll. Returns the reasons against it, as "level|code|text". "bad": never save or use it. "ask": saved, but a person should look.
# $p: @{ id; q = question; d = day; e = "Home 2-1 Away"; u = page code; t = pre|day; rows = @(@(name, place, votes), ...); noone = $true when the "No one" row was dropped }
$FcQuestion = '^Player to (get|score) an? (goal|assist)( in this (game|match))?$'; $FcDaily = '^\d+\+ (goals?|assists?|saves?|chances created|shots on (goal|target))$'
function Test-FcPoll($p, [string]$today) {
  $w = @(); $r = @($p.rows)
  if ($p.t -eq "pre" -and "$($p.id)" -notmatch '^\d{4,}$') { $w += "bad|id|no poll id" }
  if (-not $p.q) { $w += "bad|question|no question" } elseif ("$($p.q)".Trim() -notmatch $(if ($p.t -eq "day") { $FcDaily } else { $FcQuestion })) { $w += "ask|question|question not seen before: $($p.q)" }
  $dt = [DateTime]::MinValue; if (-not [DateTime]::TryParseExact([string]$p.d, "yyyy-MM-dd", [Globalization.CultureInfo]::InvariantCulture, "None", [ref]$dt)) { $w += "bad|date|no valid date" } elseif ($today -and $p.d -gt $today) { $w += "bad|date|dated in the future: $($p.d)" }
  if ($p.t -eq "pre" -and "$($p.e)" -notmatch '^.+ \d+-\d+ .+$') { $w += "ask|event|the match is not named" }
  if ("$($p.u)" -notmatch '^/?[A-Za-z0-9]{8,16}$') { $w += "ask|source|no page address" }
  if (-not $r.Count) { $w += "bad|answers|no answers"; return $w }
  $names = @($r | ForEach-Object { ([string]$_[0]).Trim() }); if (@($names | Where-Object { -not $_ }).Count) { $w += "bad|answers|an answer without a name" }
  $dup = @($names | Group-Object | Where-Object { $_.Count -gt 1 } | ForEach-Object { $_.Name }); if ($dup.Count) { $w += "ask|answers|listed twice: $($dup -join ', ')" }
  if (@($r | Where-Object { $null -eq $_[2] }).Count) { $w += "ask|votes|votes are missing" }
  else { if (@($r | Where-Object { [int]$_[2] -lt 1 }).Count) { $w += "bad|votes|an answer with no votes" }
    # a place is 1 + the number of rows with more votes. All off by one from some point on: that is the "No one" row, which some polls were saved without
    $first = @{}; $i = 0; foreach ($v in @($r | ForEach-Object { [int]$_[2] } | Sort-Object -Descending)) { $i++; if (-not $first.ContainsKey($v)) { $first[$v] = $i } }
    $off = @($r | ForEach-Object { [int]$_[1] - $first[[int]$_[2]] } | Select-Object -Unique)
    if (@($off | Where-Object { $_ -ne 0 }).Count) { if ($p.noone -and -not @($off | Where-Object { $_ -notin 0, 1 }).Count) { $w += 'ask|incomplete|the votes for "No one" were not kept, so its place is missing from the list' } else { $w += "bad|places|the places do not add up: a row is missing" } } }
  $w }
# the same list under two polls was carried forward from the older one
function Get-FcSignature($rows) { if (@($rows).Count -lt 6) { "" } else { @($rows | ForEach-Object { "$($_[1])$($_[0])$($_[2])" }) -join "|" } }
