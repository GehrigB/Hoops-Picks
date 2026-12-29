# The rules that decide whether a player took part in a game. No downloads here: tools/verify_polls.ps1 feeds them and tools/test_participation.ps1 tests them.
# A game's facts (from ESPN's official box score, squad and injury list), as made by verify_polls.ps1:
#   @{ id; sp = n|h|m|l|c|f; start = UTC date; state = final|off|open; teams = @(@{ id; n = names; s = score; full = $true when the box score is complete }, ...);
#      box = @(@(name, team 0|1, PLAYED|DNP|UNKNOWN, why, stats), ...); inj = @(@(name, status, date), ...) }
# Statuses: PLAYED, INACTIVE, INJURED, DNP, NOT SCHEDULED, UNKNOWN. Only a game record can make a player PLAYED; when nothing settles it he is UNKNOWN.
$PartLet = @{ [char]0xF8 = "o"; [char]0x142 = "l"; [char]0x111 = "d"; [char]0xF0 = "d"; [char]0x131 = "i"; [char]0xDF = "ss"; [char]0xE6 = "ae"; [char]0x153 = "oe"; [char]0xFE = "th" }
$PartKeys = @{}
# the same as the page's dsK: accents off, lower case, letters only
function Get-PartKey([string]$n) {
  if ($PartKeys.ContainsKey($n)) { return $PartKeys[$n] }
  $s = $n.ToLowerInvariant(); if ($s -match '[^\x00-\x7f]') { foreach ($c in $PartLet.Keys) { $s = $s.Replace([string]$c, $PartLet[$c]) }; $s = $s.Normalize([Text.NormalizationForm]::FormKD).ToLowerInvariant() }
  $k = $s -replace '[^a-z]', ''; $PartKeys[$n] = $k; $k
}
$PartSfx = '[\s,]+(jr|sr|ii|iii|iv|v)\.?$'
$PartWordMemo = @{}; $PartEndMemo = @{}
function Get-PartWords([string]$n) { $w = $PartWordMemo[$n]; if ($null -eq $w) { $w = @(($n -replace $PartSfx, '') -split "[\s\-]+" | ForEach-Object { Get-PartKey $_ } | Where-Object { $_ }); $PartWordMemo[$n] = $w }; , $w }
function Get-PartEnd([string]$n) { $e = $PartEndMemo[$n]; if ($null -eq $e) { $e = $(if ($n -match $PartSfx) { $Matches[1].ToLower() } else { "" }); $PartEndMemo[$n] = $e }; $e }
$PartNick = @("tommy thomas tom", "bobby robert bob rob robbie", "billy william bill will", "jimmy james jim", "mike michael mikey", "tony anthony", "jake jacob", "drew andrew andy", "joe joseph joey", "theo theodore ted teddy thelonius", "charlie charles", "johnny john", "eddie edward", "ricky richard rick", "zach zack zachary", "nate nathan nathaniel", "steve steven stephen", "matt mathew matthew matty mattie", "mitch mitchell", "kenny kenneth",
  "ollie oliver", "harry harrison", "kike enrique", "equi ezequiel", "benji benjamin ben", "deji ayodeji", "ebou ebrima", "kostas konstantinos", "charalampos charalambos", "cheikh cheick cheikhou", "yacine yassine", "chupe chupete", "mohamed mohammed muhammad")
$PartNickOf = @{}; foreach ($g in $PartNick) { $q = $g.Split(" "); foreach ($x in $q) { $PartNickOf[$x] = $q[0] } }
# one-word names ESPN lists under the full name
$PartAlias = @{ "pote" = "Pedro Goncalves" }
# a word without its spelling habits (Aleksey, Alexey; Vitalii, Vitaliy; Yannik, Yannick) and with nicknames made one
$PartFold = @{}; function Get-PartFold([string]$w) { $f = $PartFold[$w]; if ($null -eq $f) { $f = $PartNickOf[$w]; if (-not $f) { $f = ($w -replace 'ks', 'x' -replace 'ck', 'k' -replace 'y', 'i') -replace '(.)\1+', '$1' }; $PartFold[$w] = $f }; $f }
# Do two spellings name the same player? 3: the same letters, 2: only an ending (Jr., III) missing on one side or the words in another order,
# 1: short first name (Cam, Cameron) or one-word name (Estevao, Estevao Willian), 0: no. Two different endings are never the same player.
function Test-PartName([string]$a, [string]$b) {
  if ((Get-PartKey $a) -eq (Get-PartKey $b)) { return 3 }
  $ea = Get-PartEnd $a; $eb = Get-PartEnd $b; if ($ea -and $eb -and $ea -ne $eb) { return 0 }
  $x = Get-PartWords $a; $y = Get-PartWords $b; if (-not $x.Count -or -not $y.Count) { return 0 }
  if ((($x | Sort-Object) -join "") -eq (($y | Sort-Object) -join "")) { return 2 }
  if (($x -join "") -eq ($y -join "")) { return 2 }
  if ($x.Count -gt 1 -and $y.Count -gt 1) {
    $x = @($x | ForEach-Object { Get-PartFold $_ }); $y = @($y | ForEach-Object { Get-PartFold $_ })
    if ((($x | Sort-Object) -join "") -eq (($y | Sort-Object) -join "")) { return 1 }
    if ($x[-1] -eq $y[-1]) { $f = $x[0]; $g = $y[0]; if ($f.Length -ge 2 -and $g.Length -ge 2 -and ($f.StartsWith($g) -or $g.StartsWith($f))) { return 1 } }
    # all the words of the shorter name are in the longer one (Vinicius Jr. aside, soccer players often drop a family name)
    $s, $l = if ($x.Count -le $y.Count) { $x, $y } else { $y, $x }
    if ($s.Count -lt $l.Count -and @($s | Where-Object { $l -notcontains $_ }).Count -eq 0) { return 1 }
    return 0
  }
  $s, $l = if ($x.Count -eq 1) { $x[0], $y } else { $y[0], $x }
  if ($s.Length -ge 4 -and $l -contains $s) { return 1 }
  return 0
}
# A list of names by the words in them, so that a name is compared only with names it shares a word with
function Get-PartIndex($names) { $h = @{}; foreach ($x in $names) { foreach ($w in @((Get-PartWords $x) | ForEach-Object { Get-PartFold $_ }) + ("=" + ((Get-PartWords $x) -join "")) | Select-Object -Unique) { if (-not $h.ContainsKey($w)) { $h[$w] = New-Object Collections.ArrayList }; [void]$h[$w].Add($x) } }; $h }
# The entries of a list (or of an index of it) that name this player: the best kind of match only. -Strict leaves out the loosest kind.
function Find-PartName([string]$n, $names, [switch]$Strict) {
  $ix = if ($names -is [hashtable]) { $names } else { Get-PartIndex $names }
  if (-not $Strict -and $PartAlias[(Get-PartKey $n)]) { $n = $PartAlias[(Get-PartKey $n)] }
  $best = $(if ($Strict) { 2 } else { 1 }); $out = @(); $w = Get-PartWords $n
  foreach ($q in @($w | ForEach-Object { Get-PartFold $_ }) + ("=" + ($w -join ""))) { foreach ($x in $ix[$q]) { if ($null -eq $x) { continue }; $v = Test-PartName $n $x; if ($v -gt $best) { $best = $v; $out = @($x) } elseif ($v -eq $best) { $out += $x } } }
  @($out | Select-Object -Unique)
}
# Was he on the injury list for this game? Only an entry made before the game ended counts: today's list says nothing about an old game.
function Get-PartInjury([string]$n, $g) {
  foreach ($i in @($g.inj)) { if (-not $i) { continue }
    if ([string]$i[1] -match '^(out|doubtful|injured reserve|ir\b|suspen|physically)' -and $i[2] -and [DateTime]$i[2] -le ([DateTime]$g.start).AddHours(4) -and (Test-PartName $n $i[0]) -ge 2) { return "listed $(([string]$i[1]).ToLower()) since $((([DateTime]$i[2]).AddHours(-5)).ToString('MMM d', [Globalization.CultureInfo]::InvariantCulture))" } }
  $null
}
$PartHurt = 'sore|sprain|strain|injur|surg|ankle|knee|foot|back|hamstring|illness|concussion|hip|calf|groin|quad|wrist|hand|shoulder|elbow|achilles|fractur|toe|finger|thumb|rib|contus|tend|abdom|oblique|health and safety|face|eye|nose|migraine|virus'
# One player in one game. $known: $true when he is known to belong to one of the two teams, $false when not known.
# $squad: his line on ESPN's game-day list when it was looked up: "scratched", "inactive", "active" (dressed, no record that he came on), "entered", "" (not on it) or $null (not looked up)
function Get-PartStatus([string]$name, $g, [bool]$known, $squad = $null, [string]$note = "", [string]$teamId = "") {
  if (-not $g) { return @("UNKNOWN", "his game was not found") }
  if ($g.state -eq "off") { return @("NOT SCHEDULED", "the game was postponed or canceled") }
  if ($g.state -ne "final") { return @("UNKNOWN", "no final game record yet") }
  $hit = @(if ($g.k) { $g.k[(Get-PartKey $name)] }); if (-not $hit.Count) { $hit = @(Find-PartName $name $(if ($g.w) { $g.w } else { @($g.box | ForEach-Object { $_[0] }) })) }   # g.k: the exact names, kept for speed
  # a loose match is not used when he is known under exactly this name and only a similar name is in the box score (Jalen and Jaylin Williams)
  if ($hit.Count -and $known -and (Test-PartName $name $hit[0]) -lt 2) { $hit = @() }
  $rows = @($g.box | Where-Object { $hit -contains $_[0] }); if ($teamId -and $rows.Count -gt 1) { $rows = @($rows | Where-Object { $g.teams[[int]$_[1]].id -eq $teamId }) }
  if ($rows.Count -gt 1) {
    if (@($rows | Where-Object { $_[2] -ne "PLAYED" }).Count) { return @("UNKNOWN", "two players in this game fit the name") }
    return @("PLAYED", "", $null)
  }
  $inj = Get-PartInjury $name $g
  if ($rows.Count -eq 1) { $r = $rows[0]
    if ($r[2] -eq "PLAYED") { return @("PLAYED", "", $r[4]) }
    if ($r[2] -eq "UNKNOWN") { return @("UNKNOWN", [string]$r[3]) }
    if ([string]$r[3] -match $PartHurt) { return @("INJURED", ([string]$r[3]).ToLower()) }
    if ($note -match $PartHurt) { return @("INJURED", $note) }
    if ($inj) { return @("INJURED", $inj) }
    if ([string]$r[3] -match 'inactive|not dressed|not with team|g league|two-way') { return @("INACTIVE", ([string]$r[3]).ToLower()) }
    return @("DNP", $(if ($r[3]) { ([string]$r[3]).ToLower() } else { "did not play" }))
  }
  if ($squad -eq "entered") { return @("PLAYED", "", $null) }
  if ($squad -in "scratched", "inactive") { if ($inj) { return @("INJURED", $inj) }; if ($note -match "injured|$PartHurt") { return @("INJURED", $note) }; return @("INACTIVE", $(if ($squad -eq "scratched") { "scratched" } else { "on the inactive list" })) }
  if ($squad -eq "active" -and $g.sp -ne "c") { return @("DNP", "dressed, never came on") }
  if ($known -and $squad -eq "" -and $null -ne $squad -and $g.sp -eq "l") { if ($inj) { return @("INJURED", $inj) }; return @("INACTIVE", "not on the game-day roster") }
  if (-not $known) { return @("UNKNOWN", "not in this game's record, and his name was not found on either team") }
  # known on the team and not in the box score. That settles it only when the record is complete
  if ($g.sp -in "l", "c" -or @($g.teams | Where-Object { -not $_.full }).Count) {
    if ($inj) { return @("INJURED", $inj) }
    return @("UNKNOWN", $(if ($g.sp -in "l", "c") { "no statistics, and football box scores do not list everyone who played" } else { "the box score is not complete" }))
  }
  if ($inj) { return @("INJURED", $inj) }; if ($note -match "injured|$PartHurt") { return @("INJURED", $note) }
  if ($g.sp -eq "m") { return @("DNP", "not in the complete box score") }
  @("INACTIVE", $(if ($g.sp -eq "f") { "not in the match squad" } elseif ($g.sp -eq "h") { "not dressed" } else { "not on the active list" }))
}
# "Hawks 99-91 Magic": the teams and the score in a game page's title
function Get-PartTitle([string]$t) {
  $t = $t -replace ' (Final Score|Box Score|Match Stats).*$', ''
  if ($t -match '^(.+?) (\d+)-(\d+) (.+)$') { return @{ a = $Matches[1]; sa = [int]$Matches[2]; sb = [int]$Matches[3]; b = $Matches[4] } }
  if ($t -match '^(.+?) (?:vs\.?|at|@) (.+)$') { return @{ a = $Matches[1]; b = $Matches[2] } }
  $null
}
function Get-PartTeamWords([string]$s) { @(($s.ToLower().Normalize([Text.NormalizationForm]::FormD) -replace '\p{M}', '') -replace '[^a-z0-9 ]', ' ' -split '\s+' | Where-Object { $_.Length -gt 2 -and $_ -notin "afc", "the", "club", "real", "state", "united", "city" }) }
function Test-PartTeam([string]$n, $names) {
  $k = Get-PartKey $n
  foreach ($x in $names) { if ($k -and (Get-PartKey $x) -eq $k) { return 2 } }
  $w = @(foreach ($x in $names) { Get-PartTeamWords $x }); foreach ($x in (Get-PartTeamWords $n)) { foreach ($y in $w) { if ($y.StartsWith($x) -or $x.StartsWith($y)) { return 1 } } }
  0
}
# How well a game fits a title: teams (0 to 4) and score. $null: it does not fit.
function Test-PartGame($title, $g, [switch]$NoScore) {
  if (-not $title -or @($g.teams).Count -ne 2) { return $null }
  $best = $null
  foreach ($o in @(0, 1), @(1, 0)) { $p = $g.teams[$o[0]]; $q = $g.teams[$o[1]]
    $sc = -not $NoScore -and $title.ContainsKey("sa") -and $g.state -eq "final"; if ($sc -and ("$($p.s)" -ne "$($title.sa)" -or "$($q.s)" -ne "$($title.sb)")) { continue }
    $x = Test-PartTeam $title.a $p.n; $y = Test-PartTeam $title.b $q.n
    if ($sc) { if (-not ($x + $y)) { continue } }
    elseif (-not $x -or -not $y) { continue }
    if ($x + $y -gt [int]$best) { $best = $x + $y } }
  $best
}
function Get-PartDay([DateTime]$utc, [string]$zone = "PT") {
  $lin = -not ($env:OS -eq "Windows_NT"); $id = if ($zone -eq "ET") { if ($lin) { "America/New_York" } else { "Eastern Standard Time" } } else { if ($lin) { "America/Los_Angeles" } else { "Pacific Standard Time" } }
  [TimeZoneInfo]::ConvertTimeFromUtc([DateTime]::SpecifyKind($utc, "Utc"), [TimeZoneInfo]::FindSystemTimeZoneById($id)).ToString("yyyy-MM-dd")
}
# The game a poll belongs to: the title and score must fit, then most of its players must be in that game's records. Never by day alone.
# Returns @{ g; ok; why }
function Find-PartGame([string]$titleText, $players, $games) {
  $t = Get-PartTitle $titleText
  $fit = @($games | ForEach-Object { $s = Test-PartGame $t $_; if ($s) { [pscustomobject]@{ g = $_; s = $s } } }); $need = .3
  # Real and ESPN now and then disagree on a score by a point: then both teams must fit and most of the poll's players must be in the record
  if (-not $fit.Count) { $need = .6; $fit = @($games | ForEach-Object { $s = Test-PartGame $t $_ -NoScore; if ($s -and $_.state -eq "final") { [pscustomobject]@{ g = $_; s = $s } } }) }
  if (-not $fit.Count) { return @{ g = $null; ok = $false; why = $(if ($t) { "no game with these teams and this score" } else { "the poll does not name its game" }) } }
  foreach ($f in $fit) { $k = @{}; foreach ($b in $f.g.box) { $k[(Get-PartKey $b[0])] = 1 }; $f | Add-Member n (@($players | Where-Object { $k[(Get-PartKey $_)] }).Count) }
  $fit = @($fit | Sort-Object @{ e = "n"; Descending = $true }, @{ e = "s"; Descending = $true }); $b = $fit[0]
  if ($b.g.state -eq "final") {
    if ($b.n -lt [Math]::Max(1, $need * @($players).Count)) { return @{ g = $null; ok = $false; why = "the players in the poll are not the players in that game" } }
    if ($fit.Count -gt 1 -and $fit[1].n -eq $b.n) { return @{ g = $null; ok = $false; why = "two games fit" } }
  } elseif ($fit.Count -gt 1 -and $fit[1].s -eq $b.s) { return @{ g = $null; ok = $false; why = "two games fit" } }
  @{ g = $b.g; ok = $true; why = "" }
}
