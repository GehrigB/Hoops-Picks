# Tests of the rules in participation_rules.ps1, then of the saved records themselves. No downloads; takes a few seconds.
#   pwsh -File tools/test_participation.ps1
$ErrorActionPreference = "Stop"; $root = Split-Path -Parent $PSScriptRoot; . (Join-Path $PSScriptRoot "participation_rules.ps1")
$script:bad = 0; $script:n = 0
function Test-It([string]$what, $got, $want) { $script:n++; if ("$got" -ne "$want") { $script:bad++; Write-Host "FAILED  ${what}: got '$got', expected '$want'" } else { Write-Host "ok      $what" } }
function New-Game([string]$sp = "n", [string]$state = "final", $box = @(), $inj = @(), [bool]$full = $true, [string]$start = "2026-12-20T00:30:00Z") {
  @{ id = "1"; sp = $sp; state = $state; start = ([DateTimeOffset]$start).UtcDateTime; box = $box; inj = $inj; k = $null
    teams = @(@{ id = "10"; n = @("Atlanta Hawks", "Hawks", "Atlanta"); s = "99"; full = $full }, @{ id = "20"; n = @("Orlando Magic", "Magic", "Orlando"); s = "91"; full = $full }) } }
$box = @(@("Ann Able", 0, "PLAYED", "", @{}), @("Bo Bench", 0, "DNP", "COACH'S DECISION", @{}), @("Cy Sore", 1, "DNP", "RIGHT KNEE SORENESS", @{}), @("Dee Deep", 1, "PLAYED", "", @{}), @("Jalen Williams", 1, "PLAYED", "", @{}), @("Nia Null", 1, "UNKNOWN", "in the box score with no minutes and no statistics", @{}))
$inj = @(@("Hal Hurt", "Out", [DateTime]"2026-12-10"), @("Lee Late", "Out", [DateTime]"2026-12-27"), @("Dee Deep", "Out", [DateTime]"2026-12-10"))
$g = New-Game -box $box -inj $inj

Write-Host "--- did he take part?"
Test-It "played" (Get-PartStatus "Ann Able" $g $true)[0] "PLAYED"
Test-It "injured: the box score gives the injury" (Get-PartStatus "Cy Sore" $g $true)[0] "INJURED"
Test-It "ruled out before the game: on the injury list, not in the box score" (Get-PartStatus "Hal Hurt" $g $true)[0] "INJURED"
Test-It "an injury reported after the game is no reason for that game" (Get-PartStatus "Lee Late" $g $true)[0] "INACTIVE"
Test-It "on the injury list but in the box score: he played" (Get-PartStatus "Dee Deep" $g $true)[0] "PLAYED"
Test-It "active and never entered the game" (Get-PartStatus "Bo Bench" $g $true)[0] "DNP"
Test-It "NBA: not on the active list" (Get-PartStatus "Pat Past" $g $true)[0] "INACTIVE"
Test-It "a roster spot is no proof: known on the team, box score incomplete" (Get-PartStatus "Pat Past" (New-Game -box $box -full $false) $true)[0] "UNKNOWN"
Test-It "nobody knows him" (Get-PartStatus "Who Isthis" $g $false)[0] "UNKNOWN"
Test-It "in the box score with nothing in it" (Get-PartStatus "Nia Null" $g $true)[0] "UNKNOWN"
Test-It "postponed or canceled game" (Get-PartStatus "Ann Able" (New-Game -state "off") $true)[0] "NOT SCHEDULED"
Test-It "game not finished: no record yet" (Get-PartStatus "Ann Able" (New-Game -state "open") $true)[0] "UNKNOWN"
Test-It "game not found" (Get-PartStatus "Ann Able" $null $true)[0] "UNKNOWN"
Test-It "NHL: scratched" (Get-PartStatus "Sam Scratch" (New-Game "h" -box $box) $true "scratched")[0] "INACTIVE"
Test-It "NHL: backup goalie dressed, never on the ice" (Get-PartStatus "Gil Goalie" (New-Game "h" -box $box) $true "active")[0] "DNP"
Test-It "NFL: on the inactive list" (Get-PartStatus "Ivy Idle" (New-Game "l" -box $box -full $false) $true "inactive")[0] "INACTIVE"
Test-It "NFL: played without a statistic" (Get-PartStatus "Oli Line" (New-Game "l" -box $box -full $false) $true "entered")[0] "PLAYED"
Test-It "NFL: dressed, no record that he came on" (Get-PartStatus "Quin Second" (New-Game "l" -box $box -full $false) $true "active")[0] "DNP"
Test-It "college football: missing statistics alone prove nothing" (Get-PartStatus "Wes Wideout" (New-Game "c" -box $box -full $false) $true "active")[0] "UNKNOWN"
Test-It "soccer: not in the squad" (Get-PartStatus "Fin Forward" (New-Game "f" -box $box) $true)[0] "INACTIVE"
Write-Host "--- is it the right player?"
Test-It "a brother or namesake is not him: Jaylin is not Jalen" (Get-PartStatus "Jaylin Williams" $g $true)[0] "INACTIVE"
Test-It "ending left out" (Test-PartName "Bobby Portis Jr." "Bobby Portis") 2
Test-It "two different endings are two men" (Test-PartName "Byron Murphy Jr." "Byron Murphy II") 0
Test-It "accents" (Test-PartName ("Luka Don" + [char]0x10D + "i" + [char]0x107) "Luka Doncic") 3
Test-It "nickname" (Test-PartName "Tommy Castellanos" "Thomas Castellanos") 1
Test-It "other spelling" (Test-PartName "Aleksey Batrakov" "Alexey Batrakov") 1
Test-It "same last name only" (Test-PartName "Joan Gadou" "Kouakou Gadou") 0
Test-It "two men in one game fit, one sat out" (Get-PartStatus "Al Twin" (New-Game -box @(@("Al Twin", 0, "PLAYED", "", @{}), @("Al Twin", 1, "DNP", "", @{}))) $true)[0] "UNKNOWN"
Write-Host "--- is it the right game and day?"
$people = "Ann Able", "Bo Bench", "Cy Sore", "Dee Deep"
$prev = New-Game -box @(@("Ann Able", 0, "PLAYED", "", @{}), @("Pat Past", 0, "PLAYED", "", @{})) -start "2026-12-18T00:30:00Z"; $prev.id = "0"; $prev.teams[0].s = "110"
$f = Find-PartGame "Hawks 99-91 Magic Final Score" $people @($prev, $g); Test-It "teams and score pick the game" $f.g.id "1"
Test-It "an earlier game of the same teams is never used" (Find-PartGame "Hawks 99-91 Magic" $people @($prev)).ok "False"
Test-It "he played in the last game, not in this one" (Get-PartStatus "Pat Past" $f.g $true)[0] "INACTIVE"
Test-It "and in that last game he did play" (Get-PartStatus "Pat Past" $prev $true)[0] "PLAYED"
Test-It "right score, but the players are not in that game" (Find-PartGame "Hawks 99-91 Magic" @("Xi One", "Yo Two", "Zed Three") @($g)).ok "False"
Test-It "score off by a point at ESPN, same teams and players" (Find-PartGame "Hawks 99-90 Magic" $people @($g)).ok "True"
Test-It "postponed game is found by its teams" (Find-PartGame "Hawks vs Magic" $people @((New-Game -state "off"))).g.state "off"
Test-It "no title" (Find-PartGame "Game not recorded" $people @($g)).ok "False"
Test-It "an evening game is that evening's, not the next day's (UTC)" (Get-PartDay ([DateTimeOffset]"2026-12-20T03:30:00Z").UtcDateTime) "2026-12-19"
Test-It "a 9:30 Pacific game is after midnight in the East" (Get-PartDay ([DateTimeOffset]"2026-12-20T05:30:00Z").UtcDateTime "ET") "2026-12-20"

Write-Host "--- the saved records"
$u8 = New-Object Text.UTF8Encoding($false); $dir = Join-Path $root "data/participation"; $ok = "PLAYED", "INACTIVE", "INJURED", "DNP", "NOT SCHEDULED", "UNKNOWN"
if (Test-Path $dir) { foreach ($p in @("n", "_n"), @("h", "_h"), @("m", ""), @("l", "_l"), @("c", "_c"), @("f", "_f")) {
    $j = [IO.File]::ReadAllText((Join-Path $dir "$($p[0]).json"), $u8) | ConvertFrom-Json; $r = [IO.File]::ReadAllText((Join-Path $root "data/results$($p[1]).json"), $u8) | ConvertFrom-Json; $d = [IO.File]::ReadAllText((Join-Path $root "data/dstats$($p[1]).json"), $u8) | ConvertFrom-Json
    $miss = 0; $sum = 0; $odd = 0; $name = 0; $E = @{}; $j.polls.PSObject.Properties | ForEach-Object { $E[$_.Name] = $_.Value }
    foreach ($q in $r.polls.PSObject.Properties) { $e1 = $E[$q.Name]; if (-not $e1) { $miss++; continue }; $has = @{}; foreach ($x in $q.Value.r) { $has[[string]$x.n] = 1 }
      $xs = @($e1.x.PSObject.Properties); if ($e1.n -ne @($q.Value.r).Count) { $sum++ }; foreach ($x in $xs) { if ($ok -notcontains $x.Value[0] -or $x.Value[0] -eq "PLAYED") { $odd++ }; if (-not $has[$x.Name]) { $name++ } }
      if ($e1.ok) { $lost = @($q.Value.r | Where-Object { $xs.Name -contains $_.n }).Count; if ($e1.p + $lost -ne $e1.n) { $sum++ } } }
    foreach ($day in $d.days.PSObject.Properties) { foreach ($q in $day.Value.polls) { $e1 = $j.daily.PSObject.Properties["$($day.Name)|$($q.t)"]; if (-not $e1) { $miss++; continue }; foreach ($x in $e1.Value.x.PSObject.Properties) { if ($ok -notcontains $x.Value[0]) { $odd++ } } } }
    Test-It "$($p[0]): every saved poll was checked, every player has a status, and the counts add up" "$miss $odd $name $sum" "0 0 0 0" } }
Write-Host "$script:n tests, $script:bad failed"; if ($script:bad) { exit 1 }
