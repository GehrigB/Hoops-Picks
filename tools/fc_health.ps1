# The soccer (FC) health report: every saved poll checked again, how loading went, and what failed and why. Reads saved files only.
#   -> data/fc/health.json, shown by fc.html
# A player poll is "verified" when its fields, places and votes hold up and tools/verify_polls.ps1 tied it to its official match record; "incomplete" when something was
# not kept or not read; "review" when a person should look; "waiting" while its match has no final record; "bad" when it must not be used. Nothing is changed or deleted here.
param([string]$Root = (Split-Path $PSScriptRoot -Parent))
$ErrorActionPreference = "Stop"; . (Join-Path $PSScriptRoot "fc_rules.ps1"); . (Join-Path $PSScriptRoot "fc_store.ps1")
$now = [DateTime]::UtcNow; $today = $now.AddHours(-8).ToString("yyyy-MM-dd"); $dir = Join-Path $Root "data/fc"; [void][IO.Directory]::CreateDirectory($dir)
$part = Read-FcJson (Join-Path $Root "data/participation/f.json"); $Rec = @{}; $RecDay = @{}; foreach ($x in $part.polls.PSObject.Properties) { $Rec[$x.Name] = $x.Value }; foreach ($x in $part.daily.PSObject.Properties) { $RecDay[$x.Name] = $x.Value }
$T = [ordered]@{ polls = 0; player = 0; verified = 0; incomplete = 0; review = 0; waiting = 0; bad = 0; other = 0; questionOnly = 0; dupId = 0; dupPoll = 0; copies = 0; rows = 0; played = 0; sat = 0; unknown = 0 }
$days = [ordered]@{}; $lg = @{}; $issues = New-Object Collections.ArrayList; $ids = @{}; $same = @{}; $sig = @{}; $names = @{}; $unk = @{}; $matches1 = @{}; $saved = @{}
foreach ($f in Get-ChildItem (Join-Path $Root "data/polls") -Filter "20*.json" | Sort-Object Name) { $d = $f.BaseName
  foreach ($p in (Read-FcJson $f.FullName).polls) { if ($p.s -ne "Soccer") { continue }
    $T.polls++; if (-not $days[$d]) { $days[$d] = [ordered]@{ d = $d; m = @{}; polls = 0; player = 0; verified = 0; open = 0 } }; $Y = $days[$d]; $Y.polls++; if ($p.t -ne "day") { $Y.m[[string]$p.u] = 1 }
    $l = if ($p.t -eq "day") { "Daily polls" } else { [string]$p.l }; if (-not $lg[$l]) { $lg[$l] = [ordered]@{ l = $l; m = @{}; polls = 0; player = 0; verified = 0; rows = 0; unknown = 0 } }; $G = $lg[$l]; $G.polls++; if ($p.t -ne "day") { $G.m[[string]$p.u] = 1 }
    $k = "$($p.u)|$($p.t)|$($p.q)|$($p.ln)|$($p.id)"; if ($same[$k]) { $T.dupPoll++; [void]$issues.Add(@($d, [string]$p.e, [string]$p.q, "bad", "the same poll is saved twice")) }; $same[$k] = 1
    if ($p.x) { $T.questionOnly++; continue }; if ($p.t -notin "pre", "day") { $T.other++; continue }
    $T.player++; $Y.player++; $G.player++; $who = if ($p.t -eq "day") { $p.q } else { "$($p.e): $($p.q)" }
    if ($p.id) { $saved["$($p.id)"] = 1; if ($ids["$($p.id)"]) { $T.dupId++; [void]$issues.Add(@($d, [string]$p.e, [string]$p.q, "bad", "poll $($p.id) is saved twice")) }; $ids["$($p.id)"] = 1 }
    $w = @(Test-FcPoll @{ id = $p.id; q = $p.q; d = $d; e = $p.e; u = $p.u; t = $p.t; noone = [bool]$p.o; rows = @($p.a | Where-Object { $_[0] -notmatch '^(no ?one|nobody|none)$' }) } $today)
    if (@($p.a | Where-Object { $_[0] -match '^(no ?one|nobody|none)$' }).Count) { $w = @($w | Where-Object { $_ -notmatch '^bad\|places' }) + @(Test-FcPoll @{ id = $p.id; q = $p.q; d = $d; e = $p.e; u = $p.u; t = $p.t; rows = $p.a } $today | Where-Object { $_ -match '^bad\|places' }) }
    $s = Get-FcSignature $p.a; if ($s) { if ($sig[$s]) { $T.copies++; $w += "bad|copy|the same list as $($sig[$s]): carried forward" } else { $sig[$s] = "$d $who" } }
    $e = if ($p.t -eq "day") { $RecDay["$d|$($p.q)"] } else { $Rec["$($p.id)"] }; $T.rows += @($p.a).Count; $G.rows += @($p.a).Count
    if (-not $e) { $st = "waiting"; $w += "wait|record|not compared with the match record yet" } elseif (-not $e.ok) { $w += "bad|match|$($e.w)" } elseif (-not $e.f) { $st = "waiting" }
    if ($e -and $e.ok) { $T.played += $e.p; foreach ($x in $e.x.PSObject.Properties) { if ($x.Value[0] -eq "UNKNOWN") { $T.unknown++; $G.unknown++; if (-not $unk[$x.Name]) { $unk[$x.Name] = @(0, [string]$x.Value[1], $d) }; $unk[$x.Name][0]++; $unk[$x.Name][2] = $d } else { $T.sat++ } }
      foreach ($x in @($e.odd)) { if ($x) { $w += "ask|statistic|$x" } } }
    foreach ($a in $p.a) { $names[[string]$a[0]] = 1 + [int]$names[[string]$a[0]] }
    $st = if ($w -match '^bad') { "bad" } elseif ($w -match '^ask\|(incomplete|votes)') { "incomplete" } elseif ($w -match '^ask') { "review" } elseif (-not $e -or -not $e.f) { "waiting" } else { "verified" }
    $T[$st]++; if ($st -eq "verified") { $Y.verified++; $G.verified++ } elseif ($st -eq "waiting") { $Y.open++ }
    foreach ($x in $w) { $a, $b, $c = $x.Split("|", 3); if ($a -ne "wait") { [void]$issues.Add(@($d, [string]$p.e, [string]$p.q, $(if ($a -eq "bad") { "bad" } elseif ($b -in "incomplete", "votes") { "incomplete" } else { "review" }), $c)) } } } }
# what the page's own files hold must be the same polls
$res = Read-FcJson (Join-Path $Root "data/results_f.json"); $lost = @($res.polls.PSObject.Properties | Where-Object { -not $saved[$_.Name] } | ForEach-Object { $_.Name }); foreach ($x in $lost) { [void]$issues.Add(@([string]$res.polls.$x.d, "", [string]$res.polls.$x.t, "review", "poll $x is used by the page but is not in the poll list")) }
# finished matches against polls, and how reading Real's pages went (tools/coverage.ps1 makes both)
$cov = @{}; $rd = [ordered]@{ opened = 0; ok = 0; none = 0; unread = 0; notOpened = 0; notOnReal = 0 }; $rErr = @(); $cf = 0
foreach ($f in Get-ChildItem (Join-Path $Root "data/coverage") -Filter "20*.json" | Sort-Object Name) { $j = Read-FcJson $f.FullName
  foreach ($r in $j.rows) { if ($r.sp -ne "fc") { continue }; $cf++; if ($r.s -eq "ok") { $rd.opened++; $rd.ok++ } elseif ($r.s -eq "none") { $rd.opened++; $rd.none++ } elseif ($r.s -eq "nolist") { $rd.notOnReal++ } elseif ($r.w -or $r.s -match "part|fail") { $rd.unread++; $rErr += , @([string]$r.d, [string]$r.e, "$($r.s) $($r.w)".Trim()) } else { $rd.notOpened++ } }
  foreach ($r in $j.days) { if ($r.sp -eq "fc") { $cov[[string]$r.d] = $r } } }
# the match finder's runs
$runs = @((Read-FcJson (Join-Path $dir "runs.json")).runs | Where-Object { $_ }); $wk = $now.AddDays(-7).ToString("yyyy-MM-ddTHH:mm:ssZ"); $ts = { param($x) if ($x -is [DateTime]) { $x.ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ") } else { [string]$x } }
$r7 = @($runs | Where-Object { (& $ts $_.ts) -ge $wk }); $sum = { param($v) [long](@($v) | Measure-Object -Sum).Sum }; $med = { param($v) $q = @($v | Where-Object { $null -ne $_ } | Sort-Object); if ($q.Count) { $q[[int][Math]::Floor($q.Count / 2)] } else { $null } }
$load = [ordered]@{ runs = $r7.Count; requests = (& $sum @($r7 | ForEach-Object { $_.requests })); failed = (& $sum @($r7 | ForEach-Object { $_.failed })); retries = (& $sum @($r7 | ForEach-Object { $_.retries })); stopped = @($r7 | Where-Object { $_.stopped }).Count; found = (& $sum @($r7 | ForEach-Object { $_.n.found })); moved = (& $sum @($r7 | ForEach-Object { $_.n.moved })); kept = (& $sum @($r7 | ForEach-Object { $_.n.kept }))
  ms50 = (& $med @($r7 | ForEach-Object { $_.ms50 })); ms95 = (& $med @($r7 | ForEach-Object { $_.ms95 })); last = @($runs | Select-Object -Last 14 | ForEach-Object { , @((& $ts $_.ts), $_.requests, $_.failed, $_.ms50, $_.ms95, $_.n.found, $_.n.moved, [string]$_.stopped) }) }
$list = Read-FcJson (Join-Path $Root "data/fc_games.json"); $err = @((Read-FcJson (Join-Path $dir "errors.json")).errors | Where-Object { $_ })
$byWhy = @($err | Where-Object { (& $ts $_.ts) -ge $wk } | Group-Object { "$($_.src): $($_.why)" -replace '\d{4,}', '#' } | Sort-Object Count -Descending | Select-Object -First 12 | ForEach-Object { , @($_.Name, $_.Count) })
$hist = [ordered]@{}; $was = $null; try { $was = Read-FcJson (Join-Path $dir "health.json") } catch { Write-Host "the last report could not be read; the history starts again" }; if ($was.history) { foreach ($x in $was.history.PSObject.Properties) { $hist[$x.Name] = $x.Value } }; $hist[$today] = @($T.player, $T.verified, $T.incomplete, $T.review, $T.waiting, $T.bad, $T.unknown)
while ($hist.Count -gt 120) { $hist.Remove(@($hist.Keys)[0]) }
$o = [ordered]@{ updated = $now.ToString("yyyy-MM-ddTHH:mm:ssZ"); totals = $T; people = $names.Count; unknownPeople = $unk.Count
  days = @($days.Values | Sort-Object { $_.d } -Descending | ForEach-Object { $c = $cov[$_.d]; , @($_.d, $_.m.Count, $_.polls, $_.player, $_.verified, $_.open, $(if ($c) { $c.fin }), $(if ($c) { $c.opened }), $(if ($c) { [string]$c.state })) })
  leagues = @($lg.Values | Sort-Object { $_.polls } -Descending | ForEach-Object { , @($_.l, $_.m.Count, $_.polls, $_.player, $_.verified, $_.rows, $_.unknown) })
  players = @($unk.Keys | Sort-Object { -$unk[$_][0] }, { $_ } | ForEach-Object { , @($_, $unk[$_][0], $unk[$_][1], $unk[$_][2]) }); issues = @($issues | Sort-Object { $_[0] } -Descending | Select-Object -First 300 | ForEach-Object { , @([string]$_[0], [string]$_[1], [string]$_[2], [string]$_[3], [string]$_[4]) }); issuesN = $issues.Count
  reader = $rd; finished = $cf; readerErrors = @($rErr | Select-Object -Last 40 | ForEach-Object { , @($_[0], $_[1], $_[2]) }); load = $load; list = [ordered]@{ updated = (& $ts $list.updated); matches = @($list.games.PSObject.Properties).Count; known = $list.known; stopped = $list.stopped }
  saveErrors = @($err | Where-Object { $_.src -eq "poll saver" -and $_.why -match "^not saved|could not save" }).Count; reasons = $byWhy; errors = @($err | Select-Object -Last 80 | ForEach-Object { , @((& $ts $_.ts), [string]$_.src, [string]$_.id, [string]$_.why, [string]$_.poll) }); history = $hist }
Write-FcJson (Join-Path $dir "health.json") $o
$line = "soccer: $($T.polls) polls, $($T.player) player polls: $($T.verified) verified, $($T.incomplete) incomplete, $($T.review) to review, $($T.waiting) waiting, $($T.bad) bad; $($T.dupId + $T.dupPoll) saved twice, $($T.copies) carried forward; $($T.unknown) of $($T.rows) player entries not verified"
Write-Host $(if ($env:GITHUB_ACTIONS) { "::notice::$line" } else { $line }); if ($T.bad -and $env:GITHUB_ACTIONS) { Write-Host "::warning::$($T.bad) soccer polls should not be used: see fc.html" }
if ($load.runs -and $load.requests -and $load.failed / $load.requests -gt .1 -and $env:GITHUB_ACTIONS) { Write-Host "::warning::$($load.failed) of $($load.requests) requests for soccer matches failed in the last week" }
