# The rules of the popularity tracker: pure functions, no files and no network (tools/test_popularity.ps1 checks them, tools/popularity.ps1 uses them).
# A board is one poll on Real: a question, the players people could pick, and how often each was picked. "entries" is the number of picks in it.
#   entries   every pick counted, "No one" included: the only correct total for a player's share of that poll. Empty when it is not known
#   at_least  what the saved picks add up to when some are known to be missing
#   users     always empty: Real does not show how many different people took part, and picks are never passed off as people
# Status of a board, and of every snapshot:
#   ok              every pick is there and the places add up
#   no_one_missing  the votes for "No one" were not saved: shares are not calculated
#   rounded         Real itself shows rounded numbers (1.2k) on this kind of poll; the share is the one Real shows
#   inconsistent    the places and the votes contradict each other: shares are not calculated
#   open            posted, still open: Real shows no votes yet
#   missing         was posted and has closed, but its votes were never read (a failed collection)
#   not_collected   posted during a game; the owner chose not to read these
# A player who is not on a board: 0 picks when the board is ok (Real lists everybody with a vote), unknown in every other case. Never written as 0 by itself.
$PopSport = @{ "NBA" = "n"; "NHL" = "h"; "NFL" = "l"; "College football" = "c"; "Men's college basketball" = "m"; "Women's college basketball" = "w" }
$PopLet = @{ [char]0xF8 = "o"; [char]0x142 = "l"; [char]0x111 = "d"; [char]0xF0 = "d"; [char]0x131 = "i"; [char]0xDF = "ss"; [char]0xE6 = "ae"; [char]0x153 = "oe"; [char]0xFE = "th" }
$PopKeys = New-Object 'Collections.Generic.Dictionary[string,string]'
# the same key the rest of the site uses for a player (dsK in index.html)
function Get-PopKey([string]$Name) {
  $k = $null; if ($PopKeys.TryGetValue($Name, [ref]$k)) { return $k }
  $s = $Name.ToLowerInvariant(); foreach ($c in $PopLet.Keys) { $s = $s.Replace([string]$c, $PopLet[$c]) }
  $k = [regex]::Replace($s.Normalize([Text.NormalizationForm]::FormKD).ToLowerInvariant(), '[^a-z]', ''); $PopKeys[$Name] = $k; $k
}
function Test-PopNoOne([string]$Name) { $Name -match '^(no ?one|nobody|none)$' }
# 1.9k -> 1900. Empty when it is not a number
function ConvertTo-PopCount($V) {
  if ($null -eq $V) { return $null }
  $m = [regex]::Match([string]$V, '^\s*([\d,]*\.?\d+)\s*([kKmM]?)\s*$'); if (-not $m.Success) { return $null }
  $x = [double]::Parse($m.Groups[1].Value.Replace(",", ""), [Globalization.CultureInfo]::InvariantCulture)
  switch ($m.Groups[2].Value.ToLower()) { "k" { $x *= 1e3 } "m" { $x *= 1e6 } }
  [int][Math]::Round($x)
}
# the question taken apart: kind of stat, line, direction and, on over/unders, the player it is about
function Get-PopProp([string]$T, [string]$Q) {
  $inv = [Globalization.CultureInfo]::InvariantCulture; $o = @{ stat = $null; line = $null; dir = $null; who = $null }
  if ($T -eq "stat" -and $Q -match '^(.+?) \S (\d+(?:\.\d+)?) (.+)$') { $o.who = $Matches[1]; $o.line = [double]::Parse($Matches[2], $inv); $o.stat = $Matches[3]; $o.dir = "over_under" }
  elseif ($T -eq "tot" -and $Q -match '^Total (\w+) (\d+(?:\.\d+)?)$') { $o.stat = "total $($Matches[1])"; $o.line = [double]::Parse($Matches[2], $inv); $o.dir = "over_under" }
  elseif ($T -in "pre", "day", "mid" -and $Q -match '(\d+)\+ (.+)$') { $o.line = [double]$Matches[1]; $o.stat = $Matches[2]; $o.dir = "at_least" }
  elseif ($T -in "pre", "mid" -and $Q -match '(?:get|score) an? (.+?)(?: (?:in|after|before|by) .*)?$') { $o.line = 1.0; $o.stat = $Matches[1]; $o.dir = "at_least" }
  elseif ($T -eq "spr") { $o.stat = "spread"; $o.dir = "side"; if ($Q -match ' by (\d+(?:\.\d+)?)$') { $o.line = [double]::Parse($Matches[1], $inv) } }
  elseif ($T -eq "win") { $o.stat = "winner"; $o.dir = "side" }
  else { $o.stat = $Q; $o.dir = "other" }
  if ($o.stat) { $o.stat = ($o.stat.ToLower() -replace '^goal$', 'goals' -replace '^assist$', 'assists' -replace '^td$', 'touchdowns' -replace '^non-passing td$', 'touchdowns' -replace '^three pointers made$', 'threes' -replace '^three$', 'threes') }
  $o
}
# One player poll checked. $A: rows (name, place, votes, ...). -> status, entries, at_least, listed, flags, rows (key, name, votes, share in percent or empty)
function Test-PopList($A, [bool]$NoOneDropped) {
  $flags = New-Object Collections.ArrayList; $n = @($A).Count; $sum = 0; $bad = $false; $by = @{}; $seen = @{}; $no = $false
  $list = foreach ($x in $A) {
    $v = ConvertTo-PopCount $x[2]; $p = $x[1] -as [int]; $k = Get-PopKey ([string]$x[0])
    if ($null -eq $v) { $bad = $true; [void]$flags.Add("no votes for $($x[0])") } else { $sum += $v; $by[$v] = 1 + [int]$by[$v]; if ($v -eq 0) { [void]$flags.Add("listed with 0 votes: $($x[0])") } }
    if (Test-PopNoOne ([string]$x[0])) { $no = $true; $k = "_noone" }
    if (-not $k) { $k = "_" + [string]$x[0]; [void]$flags.Add("name cannot be read: $($x[0])") }
    if ($seen.ContainsKey($k)) { [void]$flags.Add("name twice: $($x[0])"); $seen[$k]++; $k = "$k#$($seen[$k])" } else { $seen[$k] = 1 }
    , @($k, [string]$x[0], $v, $p)
  }
  # a place is 1 + the number of picks with more votes: places that are too high mean rows are missing, too low is a contradiction
  $gap = 0; if (-not $bad) { $exp = @{}; $ab = 0; foreach ($v in ($by.Keys | Sort-Object -Descending)) { $exp[$v] = 1 + $ab; $ab += $by[$v] }
    foreach ($r in $list) { if ($null -eq $r[3]) { $bad = $true; [void]$flags.Add("no place for $($r[1])"); continue } $d = $r[3] - $exp[$r[2]]; if ($d -lt 0) { $bad = $true; [void]$flags.Add("place $($r[3]) of $($r[1]) is too high for $($r[2]) votes") } elseif ($d -gt $gap) { $gap = $d } } }
  $st = if ($n -eq 0) { "missing" } elseif ($bad) { "inconsistent" } elseif ($no -and $gap -eq 0) { "ok" } elseif ($NoOneDropped -and -not $no -and $gap -le 1) { "no_one_missing" } elseif ($gap) { "inconsistent" } else { "ok" }
  if ($gap) { [void]$flags.Add("$gap row$(if ($gap -gt 1) {'s'}) missing in the places") }
  $ok = $st -eq "ok"
  @{ status = $st; entries = $(if ($ok) { $sum } else { $null }); at_least = $(if (-not $ok -and $n) { $sum } else { $null }); listed = @($list | Where-Object { $_[0] -ne "_noone" }).Count; flags = @($flags)
    rows = @(foreach ($r in $list) { , @($r[0], $r[1], $r[2], $(if ($ok -and $sum) { [Math]::Round(100.0 * $r[2] / $sum, 2) } else { $null })) }) }
}
# A poll with sides (over/under, spread, winner): Real shows a share and a rounded count for each. Sides stay apart and are never added to a player's popularity
function Test-PopSides($A) {
  $flags = New-Object Collections.ArrayList; $sum = 0; $pc = 0.0; $bad = $false
  $list = foreach ($x in $A) { $v = ConvertTo-PopCount $x[2]; $s = [regex]::Match([string]$x[1], '^(\d+(?:\.\d+)?)%$'); $p = if ($s.Success) { [double]::Parse($s.Groups[1].Value, [Globalization.CultureInfo]::InvariantCulture) } else { $null }
    if ($null -eq $v) { $bad = $true; [void]$flags.Add("no votes for $($x[0])") } else { $sum += $v }; if ($null -eq $p) { [void]$flags.Add("no share for $($x[0])") } else { $pc += $p; if ($p -gt 100) { $bad = $true; [void]$flags.Add("share over 100%: $($x[0])") } }
    $m = [regex]::Match([string]$x[0], '^(.*?)\s+([+-]\d{3,})$'); $name = if ($m.Success) { $m.Groups[1].Value } else { [string]$x[0] }; , @($name.ToLower(), $name, $v, $p) }
  if ($pc -gt 102 -or ($pc -gt 0 -and $pc -lt 98)) { $bad = $true; [void]$flags.Add("the shares add up to $pc%") }
  @{ status = $(if (-not @($A).Count) { "missing" } elseif ($bad) { "inconsistent" } else { "rounded" }); entries = $null; at_least = $null; about = $(if (-not $bad -and $sum) { $sum } else { $null }); listed = @($A).Count; flags = @($flags); rows = @($list) }
}
# Is this reading new? -> "same" (nothing is written), "first", "more" (completes an unfinished one), "changed" (the votes of a closed poll moved: kept and flagged)
# or "worse" (shorter than what is saved: a bad reading, written down but never used)
function Compare-PopSnap($Old, $New) {
  if (-not $Old) { return "first" }
  $f = { param($s) (@($s.r | ForEach-Object { "$($_[0])=$($_[2])" } | Sort-Object) -join "|") + "|" + $s.status }
  if ((& $f $Old) -ceq (& $f $New)) { return "same" }
  if ($New.r.Count -lt $Old.r.Count -or ($Old.status -in "ok", "rounded" -and $New.status -notin "ok", "rounded")) { return "worse" }
  if ($Old.status -in "ok", "rounded") { "changed" } else { "more" }
}
# a time must be real, not before the poll's day and not in the future
function Test-PopTime([string]$At, [string]$Day, [DateTime]$Now) {
  $t = [DateTimeOffset]::MinValue; if (-not [DateTimeOffset]::TryParse($At, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::AssumeUniversal, [ref]$t)) { return "not a time" }
  if ($t.UtcDateTime -gt $Now.ToUniversalTime().AddMinutes(10)) { return "in the future" }
  if ($t.UtcDateTime -lt [DateTime]::ParseExact($Day, "yyyy-MM-dd", [Globalization.CultureInfo]::InvariantCulture)) { return "before the poll's day" }
  ""
}
