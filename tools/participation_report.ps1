# The error report, made from the checked polls and the log of corrections (run by verify_polls.ps1): data/participation/report.json, shown by checks.html
$order = "n", "h", "m", "l", "c", "f"; $st = "INJURED", "INACTIVE", "DNP", "NOT SCHEDULED", "UNKNOWN"
$rep = [ordered]@{ updated = $stamp; sports = [ordered]@{}; found = [ordered]@{ associations = 0; people = 0 }; was = [ordered]@{}; dates = 0; copies = 0; polls = 0; corrected = 0; restored = 0; review = @(); reviewN = 0; quiet = [ordered]@{}; days = @(); recent = @() }
foreach ($s in $st) { $rep.was[$s] = 0 }; $review = New-Object Collections.ArrayList; $daysN = @{}; $people = @{}; $recent = @()
foreach ($sp in $order) {
  $j = Read-Json (Join-Path $Out "$sp.json"); if (-not $j) { continue }; $o = [ordered]@{ name = $League[$sp]; polls = 0; daily = 0; rows = 0; PLAYED = 0; notok = 0; open = 0; checked = 0; agree = 0 }; foreach ($s in $st) { $o[$s] = 0 }
  $see = { param($d, $poll, $who, $why) [void]$review.Add(@($sp, $d, $poll, $who, $why)) }
  foreach ($kind in "polls", "daily") { foreach ($p in $j.$kind.PSObject.Properties) { $e = $p.Value; $poll = $(if ($kind -eq "polls") { "poll $($p.Name)" } else { $p.Name.Split("|", 2)[1] }); $o[$kind]++; $o.rows += $e.n
      if (-not $e.f) { $o.open++ }; if (-not $e.ok) { $o.notok++; $o.UNKNOWN += $e.n; & $see $e.d $poll "" $e.w; continue }; $o.PLAYED += $e.p; if ($e.c) { $o.checked += $e.c[0]; $o.agree += $e.c[1] }
      foreach ($x in $e.x.PSObject.Properties) { $o[[string]$x.Value[0]]++; if ($x.Value[0] -ne "UNKNOWN") { continue }; $w = [string]$x.Value[1]
        if ($w -match "^(no statistics|not in this game|his name is not)") { $k = if ($w -match "^no stat") { "Football player on the team, with no statistics: ESPN's box score does not say whether he came on" } else { "Name not found in ESPN's records, usually a reserve" }; $rep.quiet[$k] = 1 + [int]$rep.quiet[$k] } else { & $see $e.d $poll $x.Name $w } }
      foreach ($x in @($e.odd)) { if ($x) { & $see $e.d $poll ($x -replace ' \(.*$', '') ($x -replace '^.*? \(', '' -replace '\)$', '') } } } }
  $rep.sports[$sp] = $o
  $lg = Read-Json (Join-Path $Out "log_$sp.json"); foreach ($r in @($lg.rows)) { if (-not $r) { continue }
    if ($r[1] -eq "date") { $rep.dates++; $rep.corrected++ } elseif ($r[1] -eq "copy") { $rep.copies++; $rep.corrected++ } elseif ($r[1] -eq "poll") { $rep.polls++ }
    elseif ($r[6] -eq "PLAYED") { $rep.restored++ }
    elseif ($r[5] -in "counted as played", "PLAYED") { $rep.found.associations++; $rep.was[[string]$r[6]]++; $people["$sp$($r[4])"] = 1; $daysN[[string]$r[2]] = 1 + [int]$daysN[[string]$r[2]]; if ($r[6] -ne "UNKNOWN") { $rep.corrected++ } } }
  $recent += @(@($lg.rows) | Where-Object { $_ -and $_[1] -eq "player" -and $_[5] -eq "counted as played" -and $_[6] -ne "UNKNOWN" } | Sort-Object { $_[2] } -Descending | Select-Object -First 40 | ForEach-Object { , @($sp, $_[2], $_[3], $_[4], $_[6], $_[7]) })
}
$rep.found.people = $people.Count; $rep.reviewN = $review.Count
$rep.review = @($review | Sort-Object { $_[1] } -Descending | Select-Object -First 400 | ForEach-Object { , @($_[0], $_[1], $_[2], $_[3], $_[4]) }); $rep.recent = $recent
$rep.days = @($daysN.Keys | Sort-Object | ForEach-Object { , @($_, $daysN[$_]) })
Save-Json (Join-Path $Out "report.json") $rep
$line = "polls checked: $((@($rep.sports.Values | ForEach-Object { $_.polls + $_.daily }) | Measure-Object -Sum).Sum); wrong player-date links found: $($rep.found.associations) (injured $($rep.was.INJURED), inactive $($rep.was.INACTIVE), did not play $($rep.was.DNP), no game $($rep.was.'NOT SCHEDULED'), not verified $($rep.was.UNKNOWN)); carried forward: $($rep.copies); wrong dates: $($rep.dates); corrected: $($rep.corrected); to look at by hand: $($rep.reviewN)"
Write-Host $(if ($env:GITHUB_ACTIONS) { "::notice::$line" } else { $line })
$no = @($rep.sports.Values | ForEach-Object { $_.notok }) | Measure-Object -Sum; if ($no.Sum -and $env:GITHUB_ACTIONS) { Write-Host "::warning::$($no.Sum) polls could not be tied to a game" }
