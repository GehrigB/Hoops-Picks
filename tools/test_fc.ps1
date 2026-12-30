# Tests for the soccer (FC) rules and the match finder. A small local server stands in for Real; nothing leaves this computer.
#   powershell -ExecutionPolicy Bypass -File tools\test_fc.ps1
$ErrorActionPreference = "Stop"; . (Join-Path $PSScriptRoot "fc_rules.ps1"); . (Join-Path $PSScriptRoot "fc_store.ps1"); . (Join-Path $PSScriptRoot "fc_odds.ps1")
$script:bad = 0; $script:good = 0; function Check($name, $got, $want) { if ("$got" -eq "$want") { $script:good++ } else { $script:bad++; Write-Host "FAIL $name`n   got  $got`n   want $want" } }
# ---- saved polls
$ok = @{ id = "33561234"; q = "Player to get a goal"; d = "2026-12-20"; e = "Hull 2-1 Spurs"; u = "/aBcDeFgH12"; t = "pre"; rows = @(@("A B", 1, 50), @("C D", 2, 30), @("E F", 2, 30), @("G H", 4, 2)) }
function T($ch) { $p = @{}; foreach ($k in $ok.Keys) { $p[$k] = $ok[$k] }; foreach ($k in $ch.Keys) { $p[$k] = $ch[$k] }; @(Test-FcPoll $p "2026-12-29" | ForEach-Object { ($_ -split "\|")[0, 1] -join ":" }) -join " " }
Check "good poll" (T @{}) ""
Check "no id" (T @{ id = "" }) "bad:id"
Check "no question" (T @{ q = "" }) "bad:question"
Check "unknown question" (T @{ q = "Player to get a card" }) "ask:question"
Check "impossible date" (T @{ d = "2026-13-40" }) "bad:date"
Check "future date" (T @{ d = "2027-01-02" }) "bad:date"
Check "no match named" (T @{ e = "" }) "ask:event"
Check "no page address" (T @{ u = "" }) "ask:source"
Check "no answers" (T @{ rows = @() }) "bad:answers"
Check "nameless answer" (T @{ rows = @(@("", 1, 5), @("A B", 2, 4)) }) "bad:answers"
Check "player twice" (T @{ rows = @(@("A B", 1, 5), @("A B", 2, 4)) }) "ask:answers"
Check "votes missing" (T @{ rows = @(@("A B", 1, $null), @("C D", 2, 4)) }) "ask:votes"
Check "a row lost in the middle" (T @{ rows = @(@("A B", 1, 50), @("C D", 3, 30)) }) "bad:places"
Check "votes out of order" (T @{ rows = @(@("A B", 1, 20), @("C D", 2, 30)) }) "bad:places"
Check "daily poll" (T @{ t = "day"; q = "4+ saves"; e = ""; id = "" }) ""
Check "ranges there and back" (ConvertTo-FcRanges (ConvertFrom-FcRanges "5-8,10,12-13")) "5-8,10,12-13"
Check "same list twice" ((Get-FcSignature (1..6 | ForEach-Object { , @("P$_", $_, 9) })) -eq (Get-FcSignature (1..6 | ForEach-Object { , @("P$_", $_, 9) }))) "True"
# ---- which ids next
$known = New-Object 'Collections.Generic.HashSet[long]'; 100, 101, 105 | ForEach-Object { [void]$known.Add($_) }; $e = @{ "102" = 990; "103" = 999; "130" = 900; "131" = 999 }
Check "ids behind a match first, oldest first; fresh ones wait" ((Get-FcWalk $known @(, @(100, 131)) $e 1000 5 4) -join ",") "104,106,107,108,109"
Check "a once empty id comes back" (@(Get-FcWalk $known @(, @(100, 131)) $e 1000 99 4) -contains 130) "True"

# ---- the finder against a stand-in for Real
$port = 8700 + (Get-Random -Maximum 90); $world = [hashtable]::Synchronized(@{ feeds = @{}; mode = @{}; asked = New-Object Collections.ArrayList })
$ps = [PowerShell]::Create(); [void]$ps.AddScript({ param($w, $port) $l = New-Object Net.HttpListener; $l.Prefixes.Add("http://localhost:$port/"); $l.Start(); $w.up = $true
    while (-not $w.quit) { $c = $l.GetContext(); try { $id = if ($c.Request.Url.AbsolutePath -match '/games/(\d+)/') { $Matches[1] } else { "0" }; [void]$w.asked.Add($id); $m = $w.mode[$id]; $t = '{"game":null,"posts":[],"players":[]}'; if ($w.feeds[$id]) { $t = $w.feeds[$id] }
          if ($m -eq "slow") { Start-Sleep -Milliseconds 1600 } elseif ($m -eq "once") { $w.mode[$id] = $null; $c.Response.StatusCode = 503 } elseif ($m -eq "cut") { $t = $t.Substring(0, 60) } elseif ($m -match '^\d+$') { $c.Response.StatusCode = [int]$m }
          $b = [Text.Encoding]::UTF8.GetBytes($t); $c.Response.OutputStream.Write($b, 0, $b.Length) } catch {} finally { try { $c.Response.Close() } catch {} } }; $l.Stop() }).AddArgument($world).AddArgument($port); $run = $ps.BeginInvoke()
for ($i = 0; $i -lt 50 -and -not $world.up; $i++) { Start-Sleep -Milliseconds 100 }
$tmp = Join-Path ([IO.Path]::GetTempPath()) "fc_test_$(Get-Random)"; [void][IO.Directory]::CreateDirectory("$tmp/data")
function Feed($id, $dt, $h, $a, $st = "scheduled", $hs = "null", $as = "null") { $world.feeds["$id"] = '{"game":{"id":' + $id + ',"dateTime":"' + $dt + '","status":"' + $st + '","conference":"epl","homeTeamId":1,"awayTeamId":2,"homeTeam":{"name":"' + $h + '","key":"HH"},"awayTeam":{"name":"' + $a + '","key":"AA"},"homeMoneyline":120,"drawMoneyline":240,"awayMoneyline":210,"overUnder":"2.5","homeTeamScore":' + $hs + ',"awayTeamScore":' + $as + '},"players":[{"id":11,"firstName":"Joan","lastName":"Garcia","position":"G","jersey":1,"teamId":1,"injuryStatus":"Active"},{"id":12,"firstName":"Eric","lastName":"Garcia","position":"D","jersey":24,"teamId":2,"injuryStatus":"Out"}],"posts":[{"header":"O/U","additionalInfo":{"type":"totaloverunder","pollId":901}},{"header":"Winner","additionalInfo":{"type":"gamewinner","pollId":902}},{"header":"Anytime goal","additionalInfo":{"type":"player","isAnytimePlay":true,"pollId":903}}]}' }
function Go($now) { $world.asked.Clear(); [void](& (Join-Path $PSScriptRoot "fetch_fc_games.ps1") -Root $tmp -Base "http://localhost:$port" -Walk 30 -Pause 0 -Timeout 1 -Clock $now); $script:P = Read-FcJson "$tmp/data/fc_games.json"; $script:R = @((Read-FcJson "$tmp/data/fc/runs.json").runs)[-1]; $script:S = Read-FcJson "$tmp/data/fc/state.json" }
function Dt($x) { if ($x -is [DateTime]) { $x.ToUniversalTime().ToString("yyyy-MM-ddTHH:mm") } else { ([string]$x).Substring(0, 16) } }
try {
  # what the old script left behind: its walk is over, 60002 was empty then, and match 60001 is on the page
  [IO.File]::WriteAllText("$tmp/data/fc_games.json", '{"cursor":{"60000":60031},"blocks":[[60000,60030]],"seen":{"60000":"2026-12-29T20:00:00.000Z","60001":"2026-12-30T20:00:00.000Z","60005":"2027-01-20T15:00:00.000Z"},"games":{"60001":{"id":"60001","h":"Old","a":"Copy","dt":"2026-12-30T20:00:00.000Z","st":"scheduled"}}}')
  Feed 60000 "2026-12-29T20:00:00.000Z" "Hull" "Spurs"; Feed 60001 "2026-12-30T20:00:00.000Z" "Leeds" "Fulham"; Feed 60002 "2026-12-31T01:30:00.000Z" "Whitecaps" "New England"; Feed 60005 "2027-01-21T19:45:00.000Z" "Derby" "Stoke"
  Go "2026-12-29T12:00:00Z"
  Check "a match added to a once empty id is found" ($P.games."60002".h) "Whitecaps"
  Check "kickoff that moved is corrected" (Dt $S.seen."60005") "2027-01-21T19:45"
  Check "polls travel with the match" (($P.games."60000".f.polls | ConvertTo-Json -Compress)) '{"tot":901,"win":902,"goal":903}'
  Check "squad with ids, sides and injuries" (@($P.games."60000".f.roster | ForEach-Object { $_ -join "/" }) -join " ") "Joan Garcia/G//H/11/1 Eric Garcia/D/O/A/12/24"
  Check "kickoff text keeps its form" ([IO.File]::ReadAllText("$tmp/data/fc_games.json") -match '"dt":"2026-12-29T20:00:00.000Z"') "True"
  Check "one request per id" (@($world.asked | Group-Object | Where-Object { $_.Count -gt 1 }).Count) "0"
  Check "run log" "$($R.n.found) $($R.n.moved) $($R.failed)" "1 1 0"
  # trouble: no answer in time, cut off, 500, one passing failure
  $world.mode = @{ "60001" = "slow"; "60002" = "cut"; "60000" = "once" }; Go "2026-12-29T14:00:00Z"
  Check "matches stay when their feed fails" (@($P.games.PSObject.Properties.Name) -join ",") "60000,60001,60002"
  Check "kept copies are counted" $R.n.kept "2"
  Check "every failure is logged with its reason" (@((Read-FcJson "$tmp/data/fc/errors.json").errors | ForEach-Object { "$($_.id) $($_.why)" } | Sort-Object) -join "; ") "60001 no answer in 1 s; 60002 answer cut off or not readable"
  # Real refuses: stop at once, lose nothing
  $world.mode = @{ "60000" = "429" }; Go "2026-12-29T16:00:00Z"
  Check "a 429 stops the run" $world.asked.Count "1"; Check "and nothing is lost" "$(@($P.games.PSObject.Properties).Count) $(@($S.seen.PSObject.Properties).Count) $($P.blocked)" "3 4 1"
  # the match is played, then grows old
  $world.mode = @{}; Feed 60000 "2026-12-29T20:00:00.000Z" "Hull" "Spurs" "final" 2 1; Go "2026-12-30T01:00:00Z"; Check "final score" "$($P.games.'60000'.hs)-$($P.games.'60000'.as)" "2-1"; Check "no polls once it started" ($null -eq $P.games."60000".f) "True"
  Go "2026-12-30T03:00:00Z"; Check "a finished match is not asked again" ($world.asked -contains "60000") "False"
  # Real's odds over time: added behind each other, never overwritten, and kept when Real takes them off
  $O = { Read-FcJson "$tmp/data/fc/odds/2026-12.json" }; $line = { param($l, $k) (@($l | ForEach-Object { $q = $_; (@($k | ForEach-Object { "$($q.$_)" }) -join "/") }) -join " ") }; $w3 = @("H", "D", "A")
  Check "odds history: first price of each match, line too" "$(& $line (& $O).games.'60001'.win $w3) $(& $line (& $O).games.'60001'.tot @('L'))" "120/240/210 2.5"
  $first = [long](& $O).games."60001".win[0].t; Check "with the time it was read" $first (Get-FcTime ([DateTime]::Parse("2026-12-29T12:00:00Z").ToUniversalTime()))
  $world.feeds["60001"] = $world.feeds["60001"].Replace('"homeMoneyline":120', '"homeMoneyline":-105'); Go "2026-12-30T04:00:00Z"; Go "2026-12-30T06:00:00Z"
  Check "a new price goes behind the old one, once" (& $line (& $O).games."60001".win $w3) "120/240/210 -105/240/210"; Check "the first price is untouched" ([long](& $O).games."60001".win[0].t) $first
  Check "unchanged prices only move the time they were last seen" "$(((& $O).games.'60001'.seen.win - (& $O).games.'60001'.win[-1].t) / 3600)" "2"
  $world.feeds["60001"] = $world.feeds["60001"].Replace('"homeMoneyline":-105,"drawMoneyline":240,"awayMoneyline":210', '"homeMoneyline":null,"drawMoneyline":null,"awayMoneyline":null'); Go "2026-12-30T08:00:00Z"
  Check "prices taken off are noted, not carried on" (& $line (& $O).games."60001".win $w3) "120/240/210 -105/240/210 //"
  $world.feeds["60001"] = $world.feeds["60001"].Replace('"homeMoneyline":null,"drawMoneyline":null,"awayMoneyline":null', '"homeMoneyline":-900,"drawMoneyline":-900,"awayMoneyline":-900'); Go "2026-12-30T10:00:00Z"
  Check "impossible prices are refused and logged" "$(@((& $O).games.'60001'.win).Count) $(@((Read-FcJson "$tmp/data/fc/errors.json").errors)[-1].why)" "3 win: the prices add up to 270%"
  Check "the final score is kept with the odds" ((& $O).games."60000".fs -join "-") "2-1"
  $keep = [IO.File]::ReadAllText("$tmp/data/fc/odds/2026-12.json"); [IO.File]::WriteAllText("$tmp/data/fc/odds/2026-12.json", "{cut"); Go "2026-12-30T10:15:00Z" 6>$null
  Check "a damaged odds file is left alone, logged, and matches are still saved" "$([IO.File]::ReadAllText("$tmp/data/fc/odds/2026-12.json")) $(@((Read-FcJson "$tmp/data/fc/errors.json").errors)[-1].src) $($P.updated.ToString().Length -gt 5) $($R.odds.prices)" "{cut odds True 0"; [IO.File]::WriteAllText("$tmp/data/fc/odds/2026-12.json", $keep)
  # prices read from Real's signed-in pages
  $now = Get-FcTime ([DateTime]::Parse("2026-12-30T10:30:00Z").ToUniversalTime()); $rd = { param($x) $r = [ordered]@{ gid = "60001"; home = "HH"; away = "AA"; t = $now; polls = @(901, 902); win = @{ H = 120; D = 240; A = 210 }; btts = @{ Y = -155; N = 125 }; tot = @{ L = 2.5 } }; foreach ($k in $x.Keys) { $r[$k] = $x[$k] }; $r }
  $save = { param($l) [IO.File]::WriteAllText("$tmp/reads.json", (ConvertTo-Json @($l) -Depth 6)); & (Join-Path $PSScriptRoot "save_fc_odds.ps1") -In "$tmp/reads.json" -Root $tmp -Clock "2026-12-30T10:31:00Z" 6>$null }
  Check "a signed-in read is saved" (& $save (& $rd @{})) "1 matches saved, 3 new prices, 0 refused"
  Check "wrong teams, wrong poll, one side missing, not a price, after kickoff, unknown match: all refused" (& $save @((& $rd @{ home = "XX" }), (& $rd @{ polls = @(77) }), (& $rd @{ btts = @{ Y = -155 } }), (& $rd @{ btts = @{ Y = -55; N = 125 } }), (& $rd @{ t = $now + 90000 }), (& $rd @{ gid = "9" }))) "0 matches saved, 0 new prices, 6 refused"
  Check "and later prices are added" (& $save @((& $rd @{ t = $now + 60; btts = @{ Y = -170; N = 135 } }))) "1 matches saved, 1 new prices, 0 refused"
  Check "both are there" (& $line (Read-FcJson "$tmp/data/fc/odds/signed-2026-12.json").games."60001".btts @("Y", "N")) "-155/125 -170/135"
  Check "the public feed's own file is untouched by it" "$($null -eq (& $O).games.'60001'.btts)" "True"
  Go "2027-01-09T21:00:00Z"; Check "old matches leave the list and are remembered as done" "$(@($S.seen.PSObject.Properties.Name) -join ',') $($S.done)" "60002,60005 60000-60001"
  [IO.File]::WriteAllText("$tmp/data/fc/state.json", '{"seen":{"600'); $msg = ""; try { Go "2027-01-09T23:00:00Z" } catch { $msg = "$_" }; Check "a damaged file stops the job instead of starting empty" ($msg -match "cannot be read") "True"
} finally { $world.quit = $true; try { [void](New-Object Net.WebClient).DownloadString("http://localhost:$port/games/0/") } catch {}; $ps.Dispose(); [IO.Directory]::Delete($tmp, $true) }

# ---- the audit and the savers, on a small made-up data folder
$tmp = Join-Path ([IO.Path]::GetTempPath()) "fc_test_$(Get-Random)"; foreach ($d in "tools", "data/polls", "data/participation", "data/coverage", "data/fc") { [void][IO.Directory]::CreateDirectory("$tmp/$d") }
function Put($f, $t) { [IO.File]::WriteAllText("$tmp/$f", $t, (New-Object Text.UTF8Encoding $false)) }
function Six($a) { (1..6 | ForEach-Object { '["' + "$a P$_" + '",' + "$_,$(70 - 10 * $_)]" }) -join "," }
function Poll($id, $e, $u, $a) { '{"s":"Soccer","l":"Serie A","e":"' + $e + '","t":"pre","q":"Player to get a goal","u":"' + $u + '","id":' + $id + ',"n":9,"a":[' + $a + ']}' }
function Rec($id, $x) { '"' + $id + '":{"d":"2026-12-20","ok":1,"f":1,"n":6,"p":5,"x":{' + $x + '}}' }
try {
  Get-ChildItem $PSScriptRoot -Filter *.ps1 | ForEach-Object { [IO.File]::Copy($_.FullName, "$tmp/tools/$($_.Name)") }
  $all = @((Poll 9001 "Roma 1-0 Lazio" "aaaaaaaaaaa" (Six "Roma")), (Poll 9002 "Inter 2-2 Milan" "bbbbbbbbbbb" (Six "Inter")), (Poll 9003 "Como 0-0 Pisa" "ccccccccccc" (Six "Roma")), (Poll 9004 "Lecce 1-1 Bari" "ddddddddddd" '["A B",1,9],["C D",4,5]'),
    (Poll 9005 "Turin 1-1 Genoa" "eeeeeeeeeee" (Six "Turin")), (Poll 9002 "Inter 2-2 Milan" "fffffffffff" '["A B",1,9]'), '{"s":"Soccer","l":"Serie A","e":"Roma 1-0 Lazio","t":"mid","q":"Next goal","u":"aaaaaaaaaaa","a":[],"x":1}', '{"s":"Hockey","l":"NHL","e":"A 1-0 B","t":"pre","q":"x","u":"f","id":1,"a":[]}')
  Put "data/polls/2026-12-20.json" ('{"d":"2026-12-20","polls":[' + ($all -join ",") + ']}')
  Put "data/participation/f.json" ('{"polls":{' + (@((Rec 9001 '"Roma P2":["UNKNOWN","no record"]'), (Rec 9002 '"Inter P1":["DNP","bench"]'), (Rec 9003 ''), (Rec 9004 '')) -join ",") + '},"daily":{}}')
  Put "data/results_f.json" '{"polls":{"9001":{"d":"2026-12-20","t":"x","r":[]},"9999":{"d":"2026-12-19","t":"y","r":[]}}}'; Put "data/fc_games.json" '{"updated":"2026-12-29T00:00:00Z","known":5,"games":{"1":{}}}'; Put "data/polls/index.json" '{"collected":"2026-12-29","days":[]}'
  [void](& "$tmp/tools/fc_health.ps1" -Root $tmp 6>&1); $h = Read-FcJson "$tmp/data/fc/health.json"; $t = $h.totals
  Check "audit counts" "$($t.polls) $($t.player) verified $($t.verified) waiting $($t.waiting) bad $($t.bad) copies $($t.copies) twice $($t.dupId) question only $($t.questionOnly)" "7 6 verified 3 waiting 1 bad 2 copies 1 twice 1 question only 1"
  Check "players" "$($t.unknown) $($t.sat) $($h.players[0][0])" "1 2 Roma P2"
  Check "every problem has its reason" (@($h.issues | ForEach-Object { $_[4] } | Sort-Object) -join "; ") "poll 9002 is saved twice; poll 9999 is used by the page but is not in the poll list; the places do not add up: a row is missing; the same list as 2026-12-20 Roma 1-0 Lazio: Player to get a goal: carried forward"
  if ($env:OS -eq "Windows_NT") {   # the savers run on the user's own computer only
  # the savers refuse a bad poll, say why, and keep everything that was saved before
  Put "in.json" '{"date":"2026-12-21","polls":[{"sport":"fc","pid":9100,"title":"Player to get a goal","game":"Roma 1-0 Lazio","code":"/aaaaaaaaaaa","rows":[{"n":"A B","p":1,"v":9},{"n":"C D","p":3,"v":5}]},{"sport":"fc","pid":"","title":"Player to get a goal","game":"Roma 1-0 Lazio","code":"/aaaaaaaaaaa","rows":[{"n":"A B","p":1,"v":9}]}]}'
  [void](& "$tmp/tools/save_results.ps1" -In "$tmp/in.json" -NoPush 6>&1); Check "bad polls are not saved, older ones stay" (@((Read-FcJson "$tmp/data/results_f.json").polls.PSObject.Properties.Name) -join ",") "9001,9999"
  Check "and the log says why" (@((Read-FcJson "$tmp/data/fc/errors.json").errors | ForEach-Object { $_.why }) -join "; ") "not saved: place 3 (C D) does not add up; not saved: no poll id"
  Put "day.json" '{"fc|2026-12-21":{"post":"/ggggggggggg","polls":[{"t":"4+ saves","r":[[1,"A B",9,1],[2,"No one",7,0],[3,"C D",5,0]]},{"t":"1+ goals","r":[[1,"A B",9,1],[2,"",5,0]]}]}}'
  [void](& "$tmp/tools/save_daily.ps1" -In "$tmp/day.json" -NoPush 6>&1); $q = @((Read-FcJson "$tmp/data/dstats_f.json").days."2026-12-21".polls)
  Check "daily: the good poll is saved without its No one row, the nameless one is not" "$($q.Count) $($q[0].t) $(@($q[0].r).Count)" "1 4+ saves 2"
  Check "daily: logged too" @((Read-FcJson "$tmp/data/fc/errors.json").errors)[-1].why "not saved: an answer without a name"
  }
  $al = @((Read-FcJson (Join-Path (Split-Path $PSScriptRoot -Parent) "data/fc/aliases.json")).players); Check "every other name has its evidence, once" "$(@($al | Where-Object { -not $_.real -or -not $_.espn -or -not $_.why }).Count) $(@($al | Group-Object real | Where-Object { $_.Count -gt 1 }).Count)" "0 0"
  $aka = (Read-FcJson (Join-Path (Split-Path $PSScriptRoot -Parent) "data/participation/f.json")).aka; Check "the page's name list holds whole names" @($aka.PSObject.Properties | Where-Object { ([string]$_.Value).Length -lt 3 -and $_.Value -ne "?" }).Count "0"
  $wf = Join-Path (Split-Path $PSScriptRoot -Parent) ".github/workflows"; foreach ($x in @(@("coverage.yml", "coverage.ps1"), @("coverage.yml", "fc_health.ps1"), @("fc.yml", "fetch_fc_games.ps1"))) { Check "$($x[0]) really runs $($x[1])" ([IO.File]::ReadAllText((Join-Path $wf $x[0])) -match "(?m)^\s*(run:\s*)?\./tools/$([regex]::Escape($x[1]))") "True" }
} finally { [IO.Directory]::Delete($tmp, $true) }
"$($script:good) checks passed, $($script:bad) failed"; if ($script:bad) { exit 1 }
