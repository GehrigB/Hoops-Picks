# Saves the results of Real's daily "Player stat picks" polls (one post per sport per day, read from each
# poll's "View results" list) into data/dstats_X.json, one file per sport, then commits and pushes them.
# The page uses them to estimate how popular each player will be (which sets the karma) and to grade its picks.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File tools\save_daily.ps1 -In C:\path\daily.json [-NoPush]
#
# Input JSON: an object keyed "sport|YYYY-MM-DD":
#   {"nba|2026-12-20":{"post":"/3aiEHWFj2v3","polls":[{"t":"21+ points","r":[[1,"Victor Wembanyama",766,1],[2,"Shai Gilgeous-Alexander",508,1]]}]}}
# A poll may also carry the reader's own counts, "n" (rows), "v" (votes) and "h" (hits): then it is saved only when they match.
# Each row is [place, player, votes, hit (1 or 0)], places as Real shows them (ties share a place).
# sport is one of nba, nfl, cfb, nhl, cbb, wcbb, fc.
param([Parameter(Mandatory = $true)][string]$In, [switch]$NoPush)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$suffix = @{ nba = "_n"; nfl = "_l"; cfb = "_c"; ncaaf = "_c"; nhl = "_h"; cbb = ""; ncaam = ""; wcbb = "_w"; ncaaw = "_w"; fc = "_f"; soccer = "_f" }
$utf8 = New-Object System.Text.UTF8Encoding($false)
$src = [IO.File]::ReadAllText($In, $utf8) | ConvertFrom-Json
$byFile = @{}
$added = 0; $skipped = 0
. (Join-Path $PSScriptRoot "poll_days.ps1"); $show = @()   # the polls for polls.html
. (Join-Path $PSScriptRoot "fc_rules.ps1"); . (Join-Path $PSScriptRoot "fc_store.ps1"); $fcErr = @(); $fcTime = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")   # soccer polls are checked once more, and every one that is not saved is logged with its reason
foreach ($prop in $src.PSObject.Properties) {
  $sp, $day = $prop.Name.Split("|")
  $rec = $prop.Value
  if (-not $suffix.ContainsKey($sp.ToLower()) -or $day -notmatch '^\d{4}-\d{2}-\d{2}$') { Write-Host "skip $($prop.Name)"; $skipped++; continue }
  $polls = @($rec.polls | Where-Object { $_.t -and $_.r -and @($_.r).Count -gt 0 })
  if ($polls.Count -eq 0) { $skipped++; continue }
  $f = Join-Path $root ("data\dstats" + $suffix[$sp.ToLower()] + ".json")
  if (-not $byFile.ContainsKey($f)) {
    $days = [ordered]@{}
    if (Test-Path $f) {
      try { $db = [IO.File]::ReadAllText($f, $utf8) | ConvertFrom-Json; foreach ($d in $db.days.PSObject.Properties) { $days[$d.Name] = $d.Value } } catch { throw "$f cannot be read: nothing was saved, so its older days are not lost ($_)" }
    }
    $byFile[$f] = $days
  }
  # checks: every place is 1 + the number of rows with more votes, no row twice, and the reader's own counts match
  $polls = @($polls | Where-Object {
      $q = $_; $r = @($q.r); $why = ""; $seen = @{}
      foreach ($x in $r) {
        $k = "$($x[0])|$($x[1])|$($x[2])"; if ($seen[$k]) { $why = "$($x[1]) is in it twice" }; $seen[$k] = 1
        if ([int]$x[0] -ne 1 + @($r | Where-Object { [int]$_[2] -gt [int]$x[2] }).Count) { $why = "place $($x[0]) ($($x[1])) does not add up" }
      }
      if ($null -ne $q.n -and [int]$q.n -ne $r.Count) { $why = "$($r.Count) rows, the reader saw $($q.n)" }
      if ($null -ne $q.v -and [int]$q.v -ne ($r | ForEach-Object { [int]$_[2] } | Measure-Object -Sum).Sum) { $why = "the votes do not match the reader" }
      if ($null -ne $q.h -and [int]$q.h -ne @($r | Where-Object { [int]$_[3] -eq 1 }).Count) { $why = "the hits do not match the reader" }
      if ($sp.ToLower() -in "fc", "soccer") { $rn = @($r | Where-Object { $_[1] -notmatch '^(no ?one|nobody|none)$' })
        $v = if ($why) { @("bad|saving|$why") } else { @(Test-FcPoll @{ id = ""; q = [string]$q.t; d = $day; e = ""; u = ([string]$rec.post) -replace '^https?://[^/]+', ''; t = "day"; noone = $rn.Count -ne $r.Count; rows = @($rn | ForEach-Object { , @([string]$_[1], [int]$_[0], $_[2]) }) } (Get-Date).AddDays(1).ToString("yyyy-MM-dd")) }
        foreach ($x in $v) { $l, $k, $m = $x.Split("|", 3); if ($l -eq "bad") { $why = $m } elseif ($k -eq "incomplete") { continue }; $script:fcErr += [ordered]@{ ts = $fcTime; src = "poll saver"; id = ""; why = $(if ($l -eq "bad") { "not saved: $m" } else { "saved, but look at it: $m" }); poll = "$day $($q.t)" } } }
      if ($why) { Write-Host "NOT SAVED $($prop.Name) $($q.t): $why"; $false } else { $true }
    })
  if ($polls.Count -eq 0) { $skipped++; continue }
  foreach ($q in $polls) { $show += @{ d = $day; sp = $sp.ToLower(); t = "day"; q = [string]$q.t; id = $null; e = ""; u = [string]$rec.post; a = @($q.r | ForEach-Object { , @([string]$_[1], [int]$_[0], [int]$_[2], [int]$_[3]) }) } }
  # a poll saved earlier is never lost: one that was not read this time stays, and so does a longer list
  $was = @(if ($byFile[$f].Contains($day)) { $byFile[$f][$day].polls })
  $polls = @(foreach ($q in $polls) {
      $o = $was | Where-Object { $_.t -ceq $q.t } | Select-Object -First 1; $rn = @($q.r | Where-Object { $_[1] -notmatch '^(no ?one|nobody|none)$' }).Count
      if ($o -and @($o.r).Count -gt $rn) { Write-Host "KEPT $($prop.Name) $($q.t): the saved list is longer ($(@($o.r).Count) against $rn)"; $o } else { $q }
    })
  foreach ($o in $was) { if ($o.t -cnotin @($polls | ForEach-Object { $_.t })) { Write-Host "KEPT $($prop.Name) $($o.t): not read this time"; $polls += $o } }
  $byFile[$f][$day] = [ordered]@{ post = [string]$rec.post; polls = @($polls | ForEach-Object {
        [ordered]@{ t = [string]$_.t; r = @($_.r | Where-Object { $_[1] -notmatch '^(no ?one|nobody|none)$' } | ForEach-Object { , @([int]$_[0], [string]$_[1], [int]$_[2], [int]$_[3]) }) } }) }
  $added++
}
$fcLog = @(); if ($fcErr.Count) { try { Add-FcLog (Join-Path $root "data/fc/errors.json") "errors" $fcErr 500; $fcLog = @((Join-Path $root "data/fc/errors.json")) } catch { Write-Host "ERROR LOG not updated: $_" } }
foreach ($f in $byFile.Keys) {
  $days = $byFile[$f]
  $keep = [ordered]@{}
  foreach ($k in (@($days.Keys) | Sort-Object | Select-Object -Last 60)) { $keep[$k] = $days[$k] }
  $out = [ordered]@{ updated = (Get-Date).ToUniversalTime().ToString("o"); days = $keep }
  [IO.File]::WriteAllText($f, ($out | ConvertTo-Json -Depth 8 -Compress), $utf8)
  Write-Host "$([IO.Path]::GetFileName($f)): $($keep.Count) days"
}
# the page with all polls: when this fails, the results above are saved and pushed all the same
$pages = @(); try { $pages = @(Add-PollDays $show $root) } catch { Write-Host "POLL PAGE not updated: $_" }
Write-Host "DAILY saved $added days, skipped $skipped"
if ($NoPush -or $byFile.Count -eq 0) { exit 0 }
Push-Location $root
try {
  git add -- (@($byFile.Keys) + $pages + $fcLog)
  git diff --cached --quiet
  if ($LASTEXITCODE -eq 0) { Write-Host "nothing new to commit"; exit 0 }
  git commit -q -m "Save Real daily stat poll results"
  for ($i = 0; $i -lt 5; $i++) {
    git pull --rebase --autostash -q
    if ($LASTEXITCODE -eq 0) { git push -q; if ($LASTEXITCODE -eq 0) { Write-Host "pushed"; exit 0 } }
    Start-Sleep 5
  }
  Write-Host "PUSH FAILED: the commit is saved locally; it will go up with the next push"
  exit 1
} finally { Pop-Location }
