# The popularity tracker: how many picks each poll on Real got and how often each player was picked, saved with the time, the source and a quality status.
# It reads files that are already in this repository (data/polls, data/dlines*.json) and never opens Real. The rules are in tools/popularity_rules.ps1.
#   data/popularity/days/<day>.json   every board of that day with its snapshots. A snapshot is only ever added, never changed or removed
#   data/popularity/boards.json       one line per player poll, for the page and the models
#   data/popularity/report.json       what is complete, partial or missing, day by day, and every problem found
# Runs after new results are saved (.github/workflows/popularity.yml). Only days whose files changed are read again.
#   -Backfill   first run on this computer: takes the time of each old list from the repository's history (the list was saved no later than that)
param([switch]$Backfill, [switch]$All, [string]$Root = (Split-Path -Parent $PSScriptRoot), [string]$Now = "")
$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "popularity_rules.ps1")
$u8 = New-Object System.Text.UTF8Encoding($false); $inv = [Globalization.CultureInfo]::InvariantCulture; $VER = 1
$time = $(if ($Now) { [DateTimeOffset]::Parse($Now, $inv, [Globalization.DateTimeStyles]::AssumeUniversal).UtcDateTime } else { [DateTime]::UtcNow }); $stamp = $time.ToString("yyyy-MM-ddTHH:mm:ssZ")
$dir = Join-Path $Root "data/popularity"; $dd = Join-Path $dir "days"; New-Item -ItemType Directory -Force $dd | Out-Null
function Read-Json([string]$f) { if (Test-Path $f) { [IO.File]::ReadAllText($f, $u8) | ConvertFrom-Json } }
function Save-Text([string]$f, [string]$s) { if ((Test-Path $f) -and [IO.File]::ReadAllText($f, $u8) -ceq $s) { return $false }; [IO.File]::WriteAllText("$f.tmp", $s, $u8); Move-Item -Force "$f.tmp" $f; $true }
# JSON by hand: many times faster than ConvertTo-Json on lists this long
$esc = New-Object 'Collections.Generic.Dictionary[string,string]'
function Str($s) { if ($null -eq $s) { return "null" }; $s = [string]$s; $o = $null; if ($esc.TryGetValue($s, [ref]$o)) { return $o }
  $b = New-Object Text.StringBuilder; [void]$b.Append('"'); foreach ($c in $s.ToCharArray()) { if ($c -eq '"' -or $c -eq '\') { [void]$b.Append('\').Append($c) } elseif ([int]$c -lt 32) { [void]$b.Append('\u' + ([int]$c).ToString("x4")) } else { [void]$b.Append($c) } }
  $o = $b.Append('"').ToString(); $esc[$s] = $o; $o }
function Num($x) { if ($null -eq $x) { "null" } else { ([double]$x).ToString("0.##", $inv) } }
function List-Json($a) { "[" + (@($a | ForEach-Object { Str $_ }) -join ",") + "]" }
function Snap-Json($s) {
  $b = New-Object Text.StringBuilder; [void]$b.Append("{`"at`":$(Str $s.at),`"how`":$(Str $s.how),`"phase`":$(Str $s.phase),`"src`":$(Str $s.src),`"status`":$(Str $s.status),`"entries`":$(Num $s.entries),`"at_least`":$(Num $s.at_least)")
  if ($null -ne $s.about) { [void]$b.Append(",`"about`":$(Num $s.about)") }; if ($s.change) { [void]$b.Append(",`"change`":$(Str $s.change)") }
  [void]$b.Append(',"r":['); $c = ""; foreach ($r in $s.r) { [void]$b.Append("$c[$(Str $r[0]),$(Str $r[1]),$(Num $r[2]),$(Num $r[3])"); if ($r.Count -gt 4 -and ($null -ne $r[4] -or ($r.Count -gt 5 -and $null -ne $r[5]))) { [void]$b.Append(",$(Str $r[4])"); if ($r.Count -gt 5) { [void]$b.Append(",$(Num $r[5])") } }; [void]$b.Append("]"); $c = "," }
  $b.Append("]}").ToString() }
function Board-Json($o) {
  $s = "{`"id`":$(Str $o.id),`"poll`":$(Num $o.poll),`"sp`":$(Str $o.sp),`"lg`":$(Str $o.lg),`"slate`":$(Str $o.slate),`"t`":$(Str $o.t),`"e`":$(Str $o.e),`"q`":$(Str $o.q),`"stat`":$(Str $o.stat),`"line`":$(Num $o.line),`"dir`":$(Str $o.dir)"
  if ($o.who) { $s += ",`"who`":$(Str $o.who)" }
  $s + ",`"u`":$(Str $o.u),`"status`":$(Str $o.status),`"listed`":$(Num $o.listed),`"entries`":$(Num $o.entries),`"users`":null,`"flags`":$(List-Json $o.flags),`"snaps`":[" + (@($o.snaps | ForEach-Object { Snap-Json $_ }) -join ",") + "]}" }

$cfg = Read-Json (Join-Path $dir "config.json"); $drop = $cfg.noOneDropped
$was = Read-Json (Join-Path $dir "report.json"); $hash = @{}; if ($was -and $was.ver -eq $VER -and -not $All) { foreach ($p in $was.read.PSObject.Properties) { $hash[$p.Name] = [string]$p.Value } }
$problems = New-Object Collections.ArrayList
# the team a player played for that day, from the box scores already saved: Real's lists do not name it. Empty when there is no box score, or two players share the name
$TEAM = @{}
function Add-Team([string]$k, [string]$t) { if ($TEAM.ContainsKey($k)) { if ($TEAM[$k] -cne $t) { $TEAM[$k] = "" } } else { $TEAM[$k] = $t } }
function Read-Teams {
  foreach ($lg in "n", "h", "l", "c") { $j = Read-Json (Join-Path $Root "data/form_$lg.json"); if (-not $j) { continue }
    foreach ($t in $j.teams.PSObject.Properties.Value) { $nm = $(if ($t.l) { $t.l } else { $t.n }); foreach ($m in $t.m) { foreach ($p in $m.p) { Add-Team "$lg|$($m.d)|$(Get-PopKey ([string]$p[0]))" $nm } } } }
  $f = Join-Path $Root "data/player_games.json"; if (Test-Path $f) { foreach ($m in [regex]::Matches([IO.File]::ReadAllText($f, $u8), '"date":\s*"([\d-]+)",\s*"player":\s*"([^"]*)",\s*"team":\s*"([^"]*)"')) { Add-Team "m|$($m.Groups[1].Value)|$(Get-PopKey ([regex]::Unescape($m.Groups[2].Value)))" ([regex]::Unescape($m.Groups[3].Value)) } } }

# ---- 1. what was posted: the lines the morning task saved. A poll without votes yet is "open", later "missing" until its votes are saved
$posted = @{}
foreach ($x in @("dlines", "m"), @("dlines_n", "n"), @("dlines_h", "h"), @("dlines_l", "l"), @("dlines_c", "c"), @("dlines_f", "f")) { $j = Read-Json (Join-Path $Root "data/$($x[0]).json"); if (-not $j) { continue }
  foreach ($d in $j.days.PSObject.Properties) { foreach ($q in $d.Value.polls) { if (-not $posted[$d.Name]) { $posted[$d.Name] = @() }; $posted[$d.Name] += @{ sp = $x[1]; q = [string]$q; u = ([string]$d.Value.post).TrimStart("/") } } } }

# ---- 2. each day whose files changed
$sha = [Security.Cryptography.SHA1]::Create(); $src = @{}; Get-ChildItem (Join-Path $Root "data/polls") -Filter "20*.json" | ForEach-Object { $src[$_.BaseName] = $_.FullName }
$todo = @(@($src.Keys) + @($posted.Keys) | Sort-Object -Unique); $changed = 0; $teams = $false
foreach ($day in $todo) {
  $raw = $(if ($src[$day]) { [IO.File]::ReadAllText($src[$day], $u8) } else { "" }); $age = ($time - [DateTime]::ParseExact($day, "yyyy-MM-dd", $inv)).TotalHours - 24
  $h = [BitConverter]::ToString($sha.ComputeHash($u8.GetBytes($raw + "|" + (@($posted[$day] | ForEach-Object { "$($_.sp)$($_.q)" }) -join ",") + "|" + ($age -gt $cfg.missingAfterHours)))).Replace("-", "").Substring(0, 12)
  $out = Join-Path $dd "$day.json"; if ($hash[$day] -eq $h -and (Test-Path $out)) { continue }
  if (-not $teams) { Read-Teams; $teams = $true }
  $at = $stamp; $how = "first seen here"; if ($Backfill -and $src[$day]) { $g = git -C $Root log -1 --format=%cI -- "data/polls/$day.json"; if ($g) { $at = [DateTimeOffset]::Parse($g, $inv).UtcDateTime.ToString("yyyy-MM-ddTHH:mm:ssZ"); $how = "saved no later than" } }
  $B = [ordered]@{}; $old = Read-Json $out
  if ($old) { foreach ($o in $old.boards) { $B[$o.id] = @{ id = $o.id; poll = $o.poll; sp = $o.sp; lg = $o.lg; slate = $o.slate; t = $o.t; e = $o.e; q = $o.q; stat = $o.stat; line = $o.line; dir = $o.dir; who = $o.who; u = $o.u; status = $o.status; listed = $o.listed; entries = $o.entries; flags = @($o.flags); snaps = @($o.snaps) } } }
  $dropped = $day -ge $drop.from -and $day -le $drop.to
  foreach ($p in $(if ($raw) { ($raw | ConvertFrom-Json).polls })) {
    $lg = [string]$p.l; $sp = $(if ($p.s -eq "Soccer") { "f" } else { $PopSport[$lg] }); if (-not $sp) { [void]$problems.Add(@($day, "", "sport not known: $($p.s), $lg")); continue }
    $T = [string]$p.t; $live = $T -eq "mid" -or $p.q -match '^Live ' -or $p.q -match '(half|P\d|Q\d).*' -and $T -eq "oth"; $id = $(if ($T -eq "day") { "$sp|$day|$($p.q)" } elseif ($p.id) { "poll|$($p.id)" } else { "$sp|$($p.u)|$($p.q)" })
    $pr = Get-PopProp $T ([string]$p.q); $n = @($p.a).Count; $side = $T -in "spr", "tot", "stat", "win", "oth"
    if ($T -eq "mid" -and -not $n) { $c = @{ status = "not_collected"; entries = $null; listed = $null; flags = @(); rows = @() } }
    elseif ($side) { $c = Test-PopSides $p.a }
    else { $c = Test-PopList $p.a ($dropped -and $T -eq "day" -and -not $p.id)
      $i = 0; $c.rows = @(foreach ($r in $c.rows) { $tm = $TEAM["$sp|$day|$($r[0])"]; if (-not $tm) { $tm = $null }; $hit = $(if ($p.a[$i].Count -gt 3) { $p.a[$i][3] } else { $null }); $i++; , @($r[0], $r[1], $r[2], $r[3], $tm, $hit) }) }
    # two polls with the same question in one game cannot be told apart later: the second one is kept under its own number
    $k = $id; $z = 2; while ($B.Contains($k) -and $B[$k].seen) { $k = "$id#$z"; $z++ }; if ($k -ne $id) { $c.flags = @($c.flags) + "same question twice in this game" }
    $o = $B[$k]; $slate = "$sp|$day"
    if (-not $o) { $o = @{ id = $k; snaps = @() }; $B[$k] = $o }
    elseif ($o.stat -ne $pr.stat -or ($null -ne $o.line -and $o.line -ne $pr.line)) { $c.flags = @($c.flags) + "the question changed: was $($o.stat) $($o.line)" }
    $bad = Test-PopTime $at $day $time; if ($bad) { $c.flags = @($c.flags) + "collection time is $bad" }
    foreach ($y in @{ poll = $p.id; sp = $sp; lg = $lg; slate = $slate; t = $T; e = [string]$p.e; q = [string]$p.q; stat = $pr.stat; line = $pr.line; dir = $pr.dir; who = $pr.who; u = [string]$p.u; seen = $true }.GetEnumerator()) { $o[$y.Key] = $y.Value }
    if (-not $n) { $o.status = $c.status; $o.flags = $c.flags; continue }
    $s = @{ at = $at; how = $how; phase = "final"; src = "Real, closed poll"; status = $c.status; entries = $c.entries; at_least = $c.at_least; about = $c.about; r = $c.rows }; if ($live) { $s.src = "Real, closed poll posted during the game" }
    $last = @($o.snaps | Where-Object { $_.change -ne "worse" })[-1]; $d = Compare-PopSnap $last $s
    # a bad reading that was written down once is not written down again every time the day is looked at
    if ($d -eq "worse" -and $o.snaps.Count -and (Compare-PopSnap $o.snaps[-1] $s) -eq "same") { $d = "same" }
    if ($d -ne "same") { if ($d -ne "first") { $s.change = $d }; $o.snaps = @($o.snaps) + $s }
    if ($d -in "worse", "changed") { $c.flags = @($c.flags) + $(if ($d -eq "worse") { "a later reading was shorter and is not used" } else { "the votes of a closed poll changed" }) }
    if ($d -ne "worse") { $o.status = $c.status; $o.entries = $c.entries; $o.listed = $c.listed }; $o.flags = @(@($c.flags) + @($o.flags | Where-Object { $_ -match "changed|shorter" }) | Where-Object { $_ } | Select-Object -Unique) }
  foreach ($q in $posted[$day]) { $id = "$($q.sp)|$day|$($q.q)"; $o = $B[$id]; if ($o -and $o.snaps.Count) { continue }; $pr = Get-PopProp "day" $q.q
    $B[$id] = @{ id = $id; poll = $null; sp = $q.sp; lg = @{ n = "NBA"; h = "NHL"; l = "NFL"; c = "College football"; m = "Men's college basketball"; f = "All soccer" }[$q.sp]; slate = "$($q.sp)|$day"; t = "day"; e = "Daily player stat picks"; q = $q.q; stat = $pr.stat; line = $pr.line; dir = $pr.dir; who = $null; u = $q.u; status = $(if ($age -gt $cfg.missingAfterHours) { "missing" } else { "open" }); listed = $null; entries = $null; flags = @(); snaps = @() } }
  foreach ($o in $B.Values) { if ($o.snaps.Count -and $raw -and -not $o.seen) { $o.flags = @(@($o.flags) + "no longer in the saved polls; its snapshots are kept" | Select-Object -Unique) } }
  $txt = "{`"d`":$(Str $day),`"ver`":$VER,`"boards`":[`n" + (@($B.Values | ForEach-Object { Board-Json $_ }) -join ",`n") + "`n]}"
  if (Save-Text $out $txt) { $changed++ }; $hash[$day] = $h
}

# ---- 3. one line per player poll, the daily overview and the problems, from all days
# Only the head of each board is read: its snapshots are long
$lines = New-Object Collections.ArrayList; $rep = New-Object Collections.ArrayList; $cnt = [ordered]@{}; $open = @(); $by = @{}
foreach ($f in Get-ChildItem $dd -Filter "20*.json" | Sort-Object Name) { $day = $f.BaseName; $sum = @{}
  foreach ($l in [IO.File]::ReadAllLines($f.FullName, $u8)) { if (-not $l.StartsWith('{"id"')) { continue }
    $i = $l.IndexOf(',"snaps":['); $o = ($l.Substring(0, $i) + "}") | ConvertFrom-Json; $cnt[$o.status] = 1 + [int]$cnt[$o.status]
    $player = $o.t -in "pre", "day"; if (-not $sum[$o.sp]) { $sum[$o.sp] = @{ ok = 0; part = 0; none = 0; side = 0 } }; $S = $sum[$o.sp]
    if ($player) { if ($o.status -eq "ok") { $S.ok++ } elseif ($o.status -in "no_one_missing", "inconsistent") { $S.part++ } elseif ($o.status -eq "missing") { $S.none++ } } elseif ($o.status -eq "rounded") { $S.side++ }
    foreach ($w in $o.flags) { if ($w -ne "1 row missing in the places" -or $o.status -ne "no_one_missing") { [void]$problems.Add(@($day, $o.id, $w)) } }
    if ($o.status -eq "missing") { [void]$problems.Add(@($day, $o.id, "collection failed: posted, closed, and its votes were never saved")) }
    if (-not $player) { continue }
    $best = $null; $m = 0; $n1 = $l.LastIndexOf('"r":['); if ($n1 -gt 0) { foreach ($x in [regex]::Matches($l.Substring($n1), '\["([^"]*)","((?:[^"\\]|\\.)*)",(\d+),([\d.]+|null)')) { if ($x.Groups[1].Value -ne "_noone" -and [int]$x.Groups[3].Value -gt $m) { $m = [int]$x.Groups[3].Value; $best = $x } } }
    # how the size of this kind of poll moves from one to the next: a sudden jump may mean Real changed what it counts
    if ($null -ne $o.entries) { $g = "$($o.sp)|$($o.t)"; if (-not $by[$g]) { $by[$g] = New-Object Collections.ArrayList }; $past = $by[$g]
      if ($past.Count -ge $cfg.jumpNeeds) { $q = @($past | Select-Object -Last 20 | Sort-Object); $mid = $q[[int][Math]::Floor($q.Count / 2)]; if ($o.entries -gt $mid * $cfg.jumpFactor -or $o.entries * $cfg.jumpFactor -lt $mid) { [void]$problems.Add(@($day, $o.id, "unusual size: $($o.entries) picks, normally about $mid")) } }; [void]$past.Add([int]$o.entries) }
    $al = [regex]::Match($l.Substring([Math]::Max(0, $l.LastIndexOf('"at_least":'))), '^"at_least":(\d+)'); $ns = [regex]::Matches($l.Substring($i), '"phase":').Count
    [void]$lines.Add("[$(Str $day),$(Str $o.sp),$(Str $o.t),$(Str $o.id),$(Str $o.e),$(Str $o.stat),$(Num $o.line),$(Str $o.status),$(Num $o.entries),$(if ($al.Success) { $al.Groups[1].Value } else { 'null' }),$(Num $o.listed),$(if ($best) { '"' + $best.Groups[2].Value + '",' + $best.Groups[3].Value + ',' + $best.Groups[4].Value } else { 'null,null,null' }),$ns]") }
  $c = ($sum.Keys | Sort-Object | ForEach-Object { "`"$_`":[$($sum[$_].ok),$($sum[$_].part),$($sum[$_].none),$($sum[$_].side)]" }) -join ","; [void]$rep.Add("$(Str $day):{$c}") }
[void](Save-Text (Join-Path $dir "boards.json") ("{`"cols`":[`"day`",`"sport`",`"type`",`"id`",`"game`",`"stat`",`"line`",`"status`",`"entries`",`"at_least`",`"listed`",`"top`",`"top_votes`",`"top_share`",`"snapshots`"],`"rows`":[`n" + ($lines -join ",`n") + "`n]}"))
$body = "`"read`":{$((@($hash.Keys | Sort-Object | ForEach-Object { "$(Str $_):$(Str $hash[$_])" }) -join ','))},`"status`":{$((@($cnt.Keys | Sort-Object | ForEach-Object { "$(Str $_):$($cnt[$_])" }) -join ','))},`"days_cols`":[`"complete player polls`",`"partial`",`"votes missing`",`"polls with sides`"],`"days`":{$($rep -join ",`n")},`"problems`":[$((@($problems | ForEach-Object { List-Json $_ }) -join ",`n"))]}"
$rf = Join-Path $dir "report.json"; $prev = $(if (Test-Path $rf) { [IO.File]::ReadAllText($rf, $u8) } else { "" }); if (-not $prev.EndsWith($body)) { [void](Save-Text $rf ("{`"ver`":$VER,`"updated`":$(Str $stamp),$body")) }
Write-Host "popularity: $changed days written, $($lines.Count) player polls, $($problems.Count) problems. $((@($cnt.Keys | ForEach-Object { "$_ $($cnt[$_])" }) -join ', '))"
