# Checks the popularity tracker: the rules on made-up polls, then a whole run in a scratch folder (open, missing, new, repeated, changed and bad readings). No network.
param([switch]$Saved)   # -Saved: also check every file in data/popularity
$ErrorActionPreference = "Stop"; . (Join-Path $PSScriptRoot "popularity_rules.ps1"); $script:bad = 0; $script:n = 0
function Ok([string]$what, $good, $got) { $script:n++; if (-not $good) { $script:bad++; Write-Host "FAIL $what -> $($got | ConvertTo-Json -Compress -Depth 6)" } }
# ---- counts and names
Ok "1.9k is 1900, 1,011 is 1011, a word is nothing" ((ConvertTo-PopCount "1.9k") -eq 1900 -and (ConvertTo-PopCount "1,011") -eq 1011 -and $null -eq (ConvertTo-PopCount "many") -and $null -eq (ConvertTo-PopCount $null) -and (ConvertTo-PopCount 0) -eq 0)
Ok "one key for a name, whatever its accents" ((Get-PopKey ("Luka Don" + [char]0x10D + "i" + [char]0x107)) -ceq "lukadoncic" -and (Get-PopKey "Michael Porter Jr.") -ceq "michaelporterjr")
# ---- questions
$p = Get-PopProp "pre" "Player to get 12+ points"; Ok "12+ points" ($p.stat -eq "points" -and $p.line -eq 12 -and $p.dir -eq "at_least") $p
$p = Get-PopProp "pre" "Player to get a goal in this game"; Ok "a goal" ($p.stat -eq "goals" -and $p.line -eq 1) $p
$p = Get-PopProp "pre" "Player to score a TD in this game"; $q = Get-PopProp "day" "1+ non-passing TD"; Ok "touchdowns under one name" ($p.stat -eq "touchdowns" -and $q.stat -eq "touchdowns") $p
$p = Get-PopProp "stat" ("Shai Gilgeous-Alexander " + [char]0xB7 + " 31.5 points"); Ok "over/under on a player" ($p.who -eq "Shai Gilgeous-Alexander" -and $p.line -eq 31.5 -and $p.stat -eq "points" -and $p.dir -eq "over_under") $p
$p = Get-PopProp "tot" "Total points 144.5"; Ok "game total" ($p.line -eq 144.5 -and $p.stat -eq "total points") $p
# ---- lists
$c = Test-PopList @(@("A A", 1, 50), @("B B", 2, 30), @("No one", 3, 20)) $false; Ok "complete: entries count No one, shares add up to 100" ($c.status -eq "ok" -and $c.entries -eq 100 -and $c.listed -eq 2 -and $c.rows[0][3] -eq 50 -and $c.rows[2][0] -eq "_noone") $c
$c = Test-PopList @(@("A A", 1, 50), @("B B", 3, 30)) $true; Ok "No one not saved: no total, no shares" ($c.status -eq "no_one_missing" -and $null -eq $c.entries -and $c.at_least -eq 80 -and $null -eq $c.rows[0][3]) $c
$c = Test-PopList @(@("A A", 1, 50), @("B B", 2, 30)) $true; Ok "No one not saved, even when no place is skipped" ($c.status -eq "no_one_missing" -and $null -eq $c.entries) $c
$c = Test-PopList @(@("A A", 1, 50), @("B B", 3, 30)) $false; Ok "a missing row on another day is a problem" ($c.status -eq "inconsistent" -and $null -eq $c.entries) $c
$c = Test-PopList @(@("A A", 1, 50), @("B B", 1, 30)) $false; Ok "places against votes" ($c.status -eq "inconsistent" -and $c.flags.Count) $c
$c = Test-PopList @(@("A A", 1, 50), @("B B", 2, $null)) $false; Ok "no votes is not zero" ($c.status -eq "inconsistent" -and $null -eq $c.rows[1][2] -and $null -eq $c.entries) $c
$c = Test-PopList @(@("A A", 1, 5), @("B B", 2, 0)) $false; Ok "a real zero stays zero" ($c.rows[1][2] -eq 0 -and $c.status -eq "ok") $c
$c = Test-PopList @(@("A A", 1, 5), @("A A", 2, 3)) $false; Ok "same name twice is kept apart and flagged" ($c.rows[1][0] -eq "aa#2" -and $c.flags[0] -match "twice") $c
$c = Test-PopList @() $false; Ok "an empty list is missing, not zero" ($c.status -eq "missing" -and $null -eq $c.entries) $c
$c = Test-PopSides @(@("Under +105", "41%", "1.2k"), @("Over -135", "59%", "1.7k")); Ok "sides: rounded, apart, Real's own shares" ($c.status -eq "rounded" -and $null -eq $c.entries -and $c.about -eq 2900 -and $c.rows[0][1] -eq "Under" -and $c.rows[1][3] -eq 59) $c
$c = Test-PopSides @(@("Under", "141%", "1.2k"), @("Over", "59%", "1.7k")); Ok "a share over 100% is refused" ($c.status -eq "inconsistent") $c
# ---- times and repeats
$now = [DateTime]::new(2026, 12, 31, 12, 0, 0, [DateTimeKind]::Utc); Ok "times" (-not (Test-PopTime "2026-12-30T10:00:00Z" "2026-12-29" $now) -and (Test-PopTime "2027-02-01T00:00:00Z" "2026-12-29" $now) -and (Test-PopTime "2026-12-01T00:00:00Z" "2026-12-29" $now) -and (Test-PopTime "soon" "2026-12-29" $now))
$a = @{ status = "ok"; r = @(, @("a", "A", 5) + , @("b", "B", 3)) }; $b = @{ status = "ok"; r = @(, @("b", "B", 3) + , @("a", "A", 5)) }; $c = @{ status = "ok"; r = @(, @("a", "A", 6) + , @("b", "B", 3)) }; $d = @{ status = "ok"; r = @(, @("a", "A", 5)) }; $e = @{ status = "no_one_missing"; r = $a.r }
Ok "first, same, changed, worse, more" ((Compare-PopSnap $null $a) -eq "first" -and (Compare-PopSnap $a $b) -eq "same" -and (Compare-PopSnap $a $c) -eq "changed" -and (Compare-PopSnap $a $d) -eq "worse" -and (Compare-PopSnap $e $a) -eq "more" -and (Compare-PopSnap $a $e) -eq "worse")
# ---- a whole run, day after day
$tmp = Join-Path ([IO.Path]::GetTempPath()) ("hp-pop-" + [Guid]::NewGuid().ToString("N")); $u8 = New-Object System.Text.UTF8Encoding($false)
try {
  New-Item -ItemType Directory -Force "$tmp/data/polls", "$tmp/data/popularity" | Out-Null; Copy-Item (Join-Path $PSScriptRoot "../data/popularity/config.json") "$tmp/data/popularity/"
  [IO.File]::WriteAllText("$tmp/data/dlines_n.json", '{"days":{"2027-01-02":{"post":"/abc","polls":["21+ points","5+ assists"]}}}', $u8)
  function Run([string]$t) { & (Join-Path $PSScriptRoot "popularity.ps1") -Root $tmp -Now $t 6>$null | Out-Null; $f = "$tmp/data/popularity/days/2027-01-02.json"; $script:txt = [IO.File]::ReadAllText($f, $u8); $script:rep = [IO.File]::ReadAllText("$tmp/data/popularity/report.json", $u8) | ConvertFrom-Json; $script:txt | ConvertFrom-Json }
  function Put([string]$rows) { [IO.File]::WriteAllText("$tmp/data/polls/2027-01-02.json", '{"d":"2027-01-02","polls":[{"s":"Basketball","l":"NBA","e":"Daily player stat picks","t":"day","q":"21+ points","u":"abc","a":' + $rows + ',"n":1}]}', $u8) }
  $j = Run "2027-01-02T15:00:00Z"; Ok "posted and not closed: open, and nothing is zero" ($j.boards.Count -eq 2 -and $j.boards[0].status -eq "open" -and $null -eq $j.boards[0].entries -and -not $j.boards[0].snaps.Count) $j.boards[0]
  Put '[["A \"Ace\" A",1,60,1],["B B",2,40,0]]'; $j = Run "2027-01-03T13:00:00Z"; $o = @($j.boards | Where-Object { $_.q -eq "21+ points" })
  Ok "the votes land on the same board" ($o.Count -eq 1 -and $o[0].status -eq "ok" -and $o[0].entries -eq 100 -and $o[0].snaps.Count -eq 1 -and $o[0].snaps[0].at -match "2027-01-03|01/03/2027" -and $o[0].snaps[0].r[0][1] -ceq 'A "Ace" A' -and $o[0].snaps[0].r[0][5] -eq 1) $o
  $t1 = $txt; $null = Run "2027-01-03T14:00:00Z"; Ok "running again writes nothing new" ($txt -ceq $t1)
  Put '[["A \"Ace\" A",1,61,1],["B B",2,40,0]]'; $j = Run "2027-01-03T15:00:00Z"; $o = $j.boards | Where-Object { $_.q -eq "21+ points" }; Ok "a change is added, the old reading stays, and it is flagged" ($o.snaps.Count -eq 2 -and $o.entries -eq 101 -and $o.snaps[0].entries -eq 100 -and $o.flags -match "changed") $o
  Put '[["A \"Ace\" A",1,61,1]]'; $j = Run "2027-01-03T16:00:00Z"; $o = $j.boards | Where-Object { $_.q -eq "21+ points" }; Ok "a shorter reading is written down but not used" ($o.snaps.Count -eq 3 -and $o.entries -eq 101 -and $o.listed -eq 2 -and $o.snaps[2].change -eq "worse") $o
  Remove-Item "$tmp/data/polls/2027-01-02.json"; $j = Run "2027-01-06T12:00:00Z"; $o = $j.boards | Where-Object { $_.q -eq "21+ points" }; $m = $j.boards | Where-Object { $_.q -eq "5+ assists" }
  Ok "snapshots stay when the source goes away" ($o.snaps.Count -eq 3 -and $o.entries -eq 101) $o; Ok "never read after it closed: missing, reported, still not zero" ($m.status -eq "missing" -and $null -eq $m.entries -and @($rep.problems | Where-Object { $_[2] -match "collection failed" }).Count -eq 1) $m
} finally { Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue }
# ---- the saved files
if ($Saved) { $dd = Join-Path $PSScriptRoot "../data/popularity/days"; $k = 0
  foreach ($f in Get-ChildItem $dd -Filter "20*.json") { $seen = @{}
    foreach ($o in ([IO.File]::ReadAllText($f.FullName, (New-Object System.Text.UTF8Encoding($false))) | ConvertFrom-Json).boards) { $k++
      if ($seen.ContainsKey($o.id)) { Ok "$($f.Name): $($o.id) is there twice" $false }; $seen[$o.id] = 1; if ($null -ne $o.users) { Ok "$($o.id): users must stay empty" $false }
      if ($o.status -ne "ok" -and $null -ne $o.entries) { Ok "$($o.id): a total on a board that is not complete" $false }
      foreach ($s in $o.snaps) { $v = 0; $pc = 0.0; foreach ($r in $s.r) { $v += [int]$r[2]; if ($null -ne $r[3]) { $pc += $r[3]; if ($r[3] -gt 100) { Ok "$($o.id): over 100%" $false } } }
        if ($s.status -eq "ok" -and ($v -ne $s.entries -or [Math]::Abs($pc - 100) -gt 2.5)) { Ok "$($o.id): $v votes, $($s.entries) entries, $pc%" $false }; if ($s.status -in "no_one_missing", "inconsistent" -and $pc -gt 0 -and $o.t -in "pre", "day") { Ok "$($o.id): shares without a total" $false } } } }
  Ok "saved boards" ($k -gt 9000) $k; Write-Host "$k saved boards checked" }
Write-Host "popularity: $($script:n - $script:bad) of $($script:n) checks pass"; if ($script:bad) { exit 1 }
