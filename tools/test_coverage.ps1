# Tests the rules of the poll coverage check with made-up games. It downloads nothing and changes no data.  pwsh -File tools/test_coverage.ps1
$ErrorActionPreference = "Stop"; . (Join-Path $PSScriptRoot "coverage_rules.ps1"); $script:bad = 0; $script:n = 0
function Test-Is([string]$name, $got, $want) { $script:n++; if ("$got" -ne "$want") { $script:bad++; Write-Host "FAIL ${name}: got '$got', want '$want'" } }
$cfg = [IO.File]::ReadAllText((Join-Path (Split-Path -Parent $PSScriptRoot) "data/coverage/config.json")) | ConvertFrom-Json
$now = [DateTime]::SpecifyKind([DateTime]"2026-12-20T12:00:00", "Utc"); $script:id = 0
function New-Team([string]$ab, [string]$full, $score, $conf = "99") { @{ full = $full; short = $full; loc = $full; ab = $ab; conf = [string]$conf; score = [string]$score } }
function New-Game([string]$sp, $away, $home2, [double]$ago = 60, [string]$lg = "") { $script:id++; [pscustomobject]@{ sp = $sp; id = "g$($script:id)"; day = "2026-12-18"; start = $now.AddHours(-$ago); lg = $lg; home = $home2; away = $away } }
function New-Scan([string]$c, [string]$t, [string]$s = "ok", [int]$p = 0, [int]$m = 0, [int]$n = 1, [double]$ago = 50, [string]$w = "") { [pscustomobject]@{ sp = "x"; d = "2026-12-18"; c = $c; t = $t; s = $s; p = $p; m = $m; o = 2; n = $n; at = $now.AddHours(-$ago).ToString("s"); w = $w } }
function New-Poll([string]$u, [string]$t = "pre", $a = @(, @("A", 1, 5))) { [pscustomobject]@{ u = $u; t = $t; a = $a } }
$L = [pscustomobject]@{ n = 2; s = "ok"; post = $true }
$A = New-Team "BOS" "Boston Celtics" 100; $B = New-Team "NYK" "New York Knicks" 90; $C = New-Team "LAL" "Los Angeles Lakers" 100; $D = New-Team "DEN" "Denver Nuggets" 90
$two = @((New-Game nba $A $B), (New-Game nba $C $D)); $scans = @((New-Scan "aaa" "Celtics 100-90 Knicks" ok 1), (New-Scan "aaA" "Lakers 100-90 Nuggets" ok 2))
# two games with the same score, and page codes that differ by one capital only
$pr = Join-CovGames $two $scans; Test-Is "same score, names decide" "$($pr[$two[0].id])/$($pr[$two[1].id])" "aaa/aaA"
$r = Get-DayCoverage nba "2026-12-18" $two $scans $L @((New-Poll aaa), (New-Poll aaA), (New-Poll aaA)) $cfg $now
Test-Is "all there" (@($r.rows | ForEach-Object { $_.s }) -join ",") "ok,ok"; Test-Is "day adds up" "$($r.day.state) $($r.day.got)/$($r.day.need)" "ok 3/3"; Test-Is "no alert" $r.alerts.Count 0; Test-Is "nothing to open" $r.queue.Count 0
$r = Get-DayCoverage nba "2026-12-18" $two $scans $L @((New-Poll aaa), (New-Poll aaA)) $cfg $now
Test-Is "the extra poll is missing: the day says so" "$($r.day.state) $($r.alerts.Count)" "short 1"
$r = Get-DayCoverage nba "2026-12-18" $two @($scans[0], (New-Scan "aaA" "Lakers 100-90 Nuggets" listed 0 0 0)) $L @((New-Poll aaa)) $cfg $now
Test-Is "never opened" "$($r.rows[1].s) $($r.queue[0].why) $($r.queue[0].code)" "missing never opened aaA"
$r = Get-DayCoverage nba "2026-12-18" $two @() $null @() $cfg $now
Test-Is "whole day not read" "$($r.day.state) $($r.queue[-1].page)" "short day"; Test-Is "whole day alert" ($r.alerts[0].w) "no game has its usual polls (2 games)"
$fresh = @((New-Game nba $A $B 4)); $r = Get-DayCoverage nba "2026-12-20" $fresh @() $null @() $cfg $now
Test-Is "just finished: wait, no alert, no queue" "$($r.rows[0].s) $($r.day.state) $($r.alerts.Count) $($r.queue.Count)" "wait wait 0 0"
# failed pages: tried again after a while, and not for ever
$one = @((New-Game nhl $A $B)); $L1 = [pscustomobject]@{ n = 1; s = "ok"; post = $false }
$r = Get-DayCoverage nhl "2026-12-18" $one @((New-Scan "f" "Celtics 100-90 Knicks" failed 0 0 1 2 "the page did not load")) $L1 @() $cfg $now
Test-Is "failed two hours ago: not yet" "$($r.rows[0].s) $($r.queue.Count)" "failed 0"
$r = Get-DayCoverage nhl "2026-12-18" $one @((New-Scan "f" "Celtics 100-90 Knicks" failed 0 0 1 20)) $L1 @() $cfg $now
Test-Is "failed 20 hours ago: again" "$($r.queue.Count) $($r.queue[0].why)" "1 page not read to the end"
$r = Get-DayCoverage nhl "2026-12-18" $one @((New-Scan "f" "Celtics 100-90 Knicks" failed 0 0 4 99)) $L1 @() $cfg $now
Test-Is "four tries: stop, and say so" "$($r.queue.Count) $($r.rows[0].stop)" "0 1"
$r = Get-DayCoverage nhl "2026-12-18" $one @((New-Scan "f" "Celtics 100-90 Knicks" none)) $L1 @() $cfg $now
Test-Is "read to the end without the usual poll is not called complete" $r.rows[0].s "missing"
# college basketball: only major-conference games are expected, small ones only matter when the day is one short
$cb = @((New-Game cbb (New-Team "DUKE" "Duke Blue Devils" 80 2) (New-Team "ELON" "Elon Phoenix" 60 10)), (New-Game cbb (New-Team "YSU" "Youngstown State Penguins" 69 45) (New-Team "RMU" "Robert Morris Colonials" 57 45)))
$cs = @((New-Scan "d" "Duke 80-60 Elon"), (New-Scan "y" "YSU 69-59 RMU" listed 0 0 0))
Test-Is "sources differ by a basket" (Join-CovGames $cb $cs)[$cb[1].id] "y"
$r = Get-DayCoverage cbb "2026-12-18" $cb $cs $L @((New-Poll d)) $cfg $now; Test-Is "extra not found: open the small games" "$($r.rows[1].s) $($r.queue.Count) $($r.queue[0].code)" "notusual 1 y"
$r = Get-DayCoverage cbb "2026-12-18" $cb $cs $L @((New-Poll d), (New-Poll d)) $cfg $now; Test-Is "extra found: leave them" "$($r.day.state) $($r.queue.Count)" "ok 0"
# mid-game polls, a game that Real does not list, leagues without polls, no guessing
$cfg.midgame = $true
$r = Get-DayCoverage nfl "2026-12-18" $one @((New-Scan "f" "Celtics 100-90 Knicks" ok 2 3)) $L1 @((New-Poll f), (New-Poll f), (New-Poll f), (New-Poll f mid), (New-Poll f mid @())) $cfg $now
Test-Is "mid-game results" "$($r.rows[0].s) $($r.rows[0].r)/$($r.rows[0].m)" "question 1/3"
$cfg.midgame = $false; $r = Get-DayCoverage nfl "2026-12-18" $one @((New-Scan "f" "Celtics 100-90 Knicks" ok 2 3)) $L1 @((New-Poll f), (New-Poll f), (New-Poll f), (New-Poll f mid @())) $cfg $now
Test-Is "pre-game only: mid-game questions are no gap" "$($r.rows[0].s) $($r.queue.Count)" "ok 0"
$r = Get-DayCoverage fc "2026-12-18" @((New-Game fc $A $B 60 "3920")) @() $L1 @() $cfg $now; Test-Is "not on Real's page: nothing to collect, no alert" "$($r.rows[0].s) $($r.alerts.Count) $($r.queue.Count)" "nolist 0 0"
$r = Get-DayCoverage fc "2026-12-18" @((New-Game fc $A $B 60 "3918")) @((New-Scan "k" "Celtics 100-90 Knicks" none)) $L1 @() $cfg $now; Test-Is "FA Cup has no player polls" "$($r.rows[0].s) $($r.day.state)" "none ok"
$twin = @((New-Game wcbb (New-Team "X1" "Alpha" 70) (New-Team "X2" "Beta" 60)), (New-Game wcbb (New-Team "X3" "Gamma" 70) (New-Team "X4" "Delta" 60)))
Test-Is "two that fit equally are not guessed" (Join-CovGames $twin @((New-Scan "q" "Zeta 70-60 Eta"))).Count 0
Write-Host "$($script:n - $script:bad) of $($script:n) coverage tests passed"; if ($script:bad) { exit 1 }
