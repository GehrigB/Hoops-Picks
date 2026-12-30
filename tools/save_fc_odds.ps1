# Saves the odds read from Real's match pages with tools/read_fc_odds.js, after checking that they belong to the right match and poll. Every refused read is logged with its reason.
#   powershell -ExecutionPolicy Bypass -File tools\save_fc_odds.ps1 -In reads.json     (reads.json: one answer of read_fc_odds.js, or a list of them)
#   -Push also commits the odds files and pushes them, so the site shows them (the morning task does this)
param([string]$In, [string]$Root = (Split-Path $PSScriptRoot -Parent), [string]$Clock, [switch]$Push)
$ErrorActionPreference = "Stop"; . (Join-Path $PSScriptRoot "fc_store.ps1"); . (Join-Path $PSScriptRoot "fc_odds.ps1")
if (-not $In) { throw "say which file to save: -In reads.json" }
$inv = [Globalization.CultureInfo]::InvariantCulture; $utc = { param($s) if ($s -is [DateTime]) { $s.ToUniversalTime() } else { [DateTime]::Parse([string]$s, $inv, "AdjustToUniversal,AssumeUniversal") } }
$now = if ($Clock) { & $utc $Clock } else { [DateTime]::UtcNow }; $dir = Join-Path $Root "data/fc/odds"; $list = (Read-FcJson (Join-Path $Root "data/fc_games.json")).games; $files = @{}; $errs = @(); $added = 0; $ok = 0
$reads = Read-FcJson $In
foreach ($r in @($reads)) { $why = ""; $g = if ("$($r.gid)" -match '^\d+$') { $list."$($r.gid)" }; $t = [long]$r.t; $T0 = Get-FcTime $now
  if (-not $g) { $why = "the match is not in the match list" } elseif ("$($r.home)" -ne "$($g.hk)" -or "$($r.away)" -ne "$($g.ak)") { $why = "other teams: the page has $($r.away) @ $($r.home), the list $($g.ak) @ $($g.hk)" }
  elseif ((Get-FcTime (& $utc $g.dt)) -le $t) { $why = "read after kickoff" } elseif ($t -gt $T0 + 120 -or $t -lt $T0 - 6 * 3600) { $why = "not read in the last six hours" }
  $Q = [ordered]@{}
  if (-not $why) {
    if ($r.win) { $Q.win = @{ H = $r.win.H; D = $r.win.D; A = $r.win.A } }; if ($r.btts) { $Q.btts = @{ Y = $r.btts.Y; N = $r.btts.N } }; if ($r.tot) { $Q.tot = @{ L = $r.tot.L } }
    foreach ($k in $Q.Keys) { $id = if ($g.f) { $g.f.polls.$k }; if ($id -and $id -ne 1 -and @($r.polls) -notcontains $id) { $why = "$k`: poll $id was not on the page"; break }; $why = Test-FcQuote $k $Q[$k]; if ($why) { break } }
    if (-not $why -and $Q.Contains("tot") -and $null -ne $g.ou -and [double]$g.ou -ne [double]$r.tot.L) { Write-Host "note: $($r.gid) total line $($r.tot.L) on the page, $($g.ou) in the feed" }
    if (-not $why -and -not $Q.Count) { $why = "no poll with odds was read" } }
  if ($why) { $errs += [ordered]@{ ts = $now.ToString("yyyy-MM-ddTHH:mm:ssZ"); src = "odds reader"; id = "$($r.gid)"; why = $why }; Write-Host "refused $($r.gid): $why"; continue }
  $d = & $utc $g.dt; $f = "signed-" + $d.ToString("yyyy-MM"); if (-not $files.ContainsKey($f)) { $files[$f] = Open-FcOdds "$dir/$f.json" }; $m = Get-FcMatch $files[$f] $g $d; $ok++
  foreach ($k in $Q.Keys) { if (Add-FcQuote $m $k $Q[$k] $t) { $added++ } } }
[void][IO.Directory]::CreateDirectory($dir); foreach ($f in $files.Keys) { Write-FcJson "$dir/$f.json" ([ordered]@{ source = "Real Sports App, match pages (signed in)"; games = $files[$f] }) }
if ($errs.Count) { Add-FcLog (Join-Path $Root "data/fc/errors.json") "errors" $errs 500 }
"$ok matches saved, $added new prices, $($errs.Count) refused"
if ($Push -and ($files.Count -or $errs.Count)) {
  $ErrorActionPreference = "Continue"; Push-Location $Root   # git writes notes to its error stream: they are not failures
  try {
    $paths = @("data/fc/odds"); if (Test-Path "data/fc/errors.json") { $paths += "data/fc/errors.json" }
    git add -- $paths; git diff --cached --quiet -- $paths
    if ($LASTEXITCODE -eq 0) { "nothing new to commit" } else {
      git commit -q -m "Save Real soccer odds" -- $paths; $up = $false
      for ($i = 0; $i -lt 5 -and -not $up; $i++) { if ($i) { Start-Sleep 5 }; git pull --rebase --autostash -q; if ($LASTEXITCODE -eq 0) { git push -q; $up = $LASTEXITCODE -eq 0 } }
      if ($up) { "pushed" } else { "PUSH FAILED: the commit is saved locally; it will go up with the next push" } }
  } finally { Pop-Location } }
