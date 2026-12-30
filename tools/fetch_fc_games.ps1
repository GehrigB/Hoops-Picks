# Finds soccer matches on Real and keeps their kickoff times, polls and squads fresh. No login: each match's own feed is public.
#   -> data/fc_games.json   what the page reads: matches from 2 days ago to 3 days ahead, with the polls that are up
#   -> data/fc/state.json   what this script remembers: every known match, when it was last read, which ids were empty
#   -> data/fc/odds/       every winner price and total line Real showed, with the time, and the final scores
#   -> data/fc/runs.json    how each run went (read by tools/fc_health.ps1), and data/fc/errors.json: every request that failed, with the reason
# Real's match list needs a login, so ids are asked one by one. An empty id is asked again later: Real fills them in as matches are drawn.
param([string]$Root = (Split-Path $PSScriptRoot -Parent), [string]$Base = "https://web.realapp.com", [int]$Walk = 0, [int]$Recheck = 60, [int]$Pause = 150, [int]$Timeout = 15, [string]$Clock)
$ErrorActionPreference = "Stop"; . (Join-Path $PSScriptRoot "fc_rules.ps1"); . (Join-Path $PSScriptRoot "fc_store.ps1"); . (Join-Path $PSScriptRoot "fc_odds.ps1")
Add-Type -AssemblyName System.Net.Http; [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$now = if ($Clock) { [DateTime]::Parse($Clock, [Globalization.CultureInfo]::InvariantCulture, "AdjustToUniversal,AssumeUniversal") } else { [DateTime]::UtcNow }
$hour = [long]($now - [DateTime]"1970-01-01").TotalHours; $stamp = $now.ToString("yyyy-MM-ddTHH:mm:ssZ"); $begin = [Diagnostics.Stopwatch]::StartNew()
$dir = Join-Path $Root "data/fc"; [void][IO.Directory]::CreateDirectory($dir); $fOut = Join-Path $Root "data/fc_games.json"; $fState = Join-Path $dir "state.json"
$when = { param($s) if ($s -is [DateTime]) { $s.ToUniversalTime() } else { [DateTime]::Parse([string]$s, [Globalization.CultureInfo]::InvariantCulture, "AdjustToUniversal,AssumeUniversal") } }
$iso = { param($d) $d.ToString("yyyy-MM-ddTHH:mm:ss.fffZ") }
$page = Read-FcJson $fOut; $S = Read-FcJson $fState; $seen = @{}; $read = @{}; $empty = @{}; $done = New-Object 'Collections.Generic.HashSet[long]'; $old = @{}
if ($page) { foreach ($p in $page.games.PSObject.Properties) { $old[$p.Name] = $p.Value } }
$first = -not $S; if (-not $Walk) { $Walk = $(if ($first) { 600 } else { 150 }) }; $src = if ($S) { $S } else { $page }   # the first run takes over what the old script knew
if ($src) { foreach ($p in $src.seen.PSObject.Properties) { $seen[$p.Name] = & $when $p.Value } }
$blocks = @(@(60000, 62500), @(100000000, 100001500))
if ($src.blocks) { $blocks = @($src.blocks | ForEach-Object { , @([long]$_[0], [long]$_[1]) }) }
if ($S) { foreach ($p in $S.read.PSObject.Properties) { $read[$p.Name] = [long]$p.Value }; foreach ($p in $S.empty.PSObject.Properties) { $empty[$p.Name] = [long]$p.Value }; $done = ConvertFrom-FcRanges $S.done }

$http = New-Object Net.Http.HttpClient; $http.Timeout = [TimeSpan]::FromSeconds($Timeout); [void]$http.DefaultRequestHeaders.TryAddWithoutValidation("User-Agent", "personal-hoops-picks/1.0 (a few requests per day)")
$script:ms = New-Object Collections.ArrayList; $script:codes = @{}; $script:row = 0; $script:stop = $null; $script:errs = @(); $script:retries = 0
# One feed. @{ ok; j } or @{ ok = $false; why }. A passing failure (no answer, 5xx) is tried twice more; a 429 ends the run: Real wants us to wait
function Get-Feed([string]$id) {
  for ($try = 1; $try -le 3; $try++) { if ($script:stop) { return @{ ok = $false; why = "stopped" } }
    $t = [Diagnostics.Stopwatch]::StartNew(); $code = 0; $j = $null; $why = $null
    try { $r = $http.GetAsync("$Base/games/$id/sport/soccer/feed?version=2&view=recent&viewFrame=default").GetAwaiter().GetResult(); $code = [int]$r.StatusCode
      if ($code -eq 200) { $x = $r.Content.ReadAsStringAsync().GetAwaiter().GetResult(); try { $j = $x | ConvertFrom-Json; if ($null -eq $j -or -not $j.PSObject.Properties["game"]) { $j = $null; $why = "answer without a match field" } } catch { $why = "answer cut off or not readable" } } else { $why = "answer $code" }
    } catch { $e = $_.Exception; $late = $t.ElapsedMilliseconds -ge 1000 * $Timeout - 60; while ($e) { if ($e -is [OperationCanceledException] -or $e -is [TimeoutException]) { $late = $true }; $e = $e.InnerException }; $why = if ($late) { "no answer in $Timeout s" } else { "no connection" } }
    [void]$script:ms.Add([int]$t.ElapsedMilliseconds); $k = if ($why -and $code -in 0, 200) { $why } else { "$code" }; $script:codes[$k] = 1 + [int]$script:codes[$k]
    if ($Pause) { Start-Sleep -Milliseconds $Pause }
    if (-not $why) { $script:row = 0; return @{ ok = $true; j = $j } }
    if ($code -eq 404) { $script:row = 0; return @{ ok = $true; j = [pscustomobject]@{ game = $null } } }
    if ($code -in 401, 403, 429) { $script:stop = "Real refused ($code)" } elseif (++$script:row -ge 9) { $script:stop = "nine failures in a row" }
    if ($script:stop) { break }
    if ($try -lt 3) { $script:retries++; Start-Sleep -Milliseconds ([Math]::Min(4000, 6 * $Pause * $try)) } }
  $script:errs += [ordered]@{ ts = $stamp; src = "match finder"; id = $id; why = $why }; @{ ok = $false; why = $why } }

$fresh = @{}; $games = [ordered]@{}; $n = [ordered]@{ found = 0; moved = 0; kept = 0; gone = 0; window = 0; rechecked = 0; walked = 0 }; $news = @()
$use = { param($id, $j) $g = ConvertTo-FcGame $j $stamp; if (-not $g -or $g.id -ne "$id") { return $null }; $d = & $when $g.dt; $was = $seen["$id"]
  if ($null -eq $was) { if ($d -lt $now.AddDays(-10)) { [void]$done.Add([long]$id); [void]$empty.Remove("$id"); return $g }; $n.found++; $script:news += "$id $($g.a) at $($g.h), $($g.conf), $($d.ToString('yyyy-MM-dd HH:mm'))Z" } elseif ($was -ne $d) { $n.moved++ }
  $seen["$id"] = $d; $read["$id"] = $hour; [void]$empty.Remove("$id"); $fresh["$id"] = $g; $g }
$inWindow = { param($d) $d -ge $now.AddDays(-2) -and $d -le $now.AddDays(3) }
$slim = { param($g) $d = & $when $g.dt; if ($d -lt $now -or $d -gt $now.AddHours(44)) { $g.f = $null }; $g }   # squads only for matches people can still vote on
# 1) the matches people see now, soonest first. A match whose feed fails keeps its last copy
foreach ($id in @($seen.Keys | Where-Object { & $inWindow $seen[$_] } | Sort-Object { [Math]::Abs(($seen[$_] - $now).TotalHours) })) { $o = $old[$id]
  if ($o -and "$($o.st)" -match "final|complete|full" -and $null -ne $o.hs) { $games[$id] = $o; continue }
  $r = Get-Feed $id; $n.window++; $g = if ($r.ok) { & $use $id $r.j }
  if ($g) { if (& $inWindow (& $when $g.dt)) { $games[$id] = & $slim $g } }
  elseif ($r.ok) { $n.gone++; $seen.Remove($id); $read.Remove($id); $empty[$id] = $hour; $script:errs += [ordered]@{ ts = $stamp; src = "match finder"; id = $id; why = "Real took the match away" } }
  elseif ($o) { $n.kept++; $games[$id] = $o } }
# 2) later matches: Real moves kickoffs, so their times are read again in turn
foreach ($id in (Get-FcRecheck $seen $read $now $Recheck)) { if ($script:stop) { break }; $r = Get-Feed $id; if (-not $r.ok) { continue }; $n.rechecked++; $g = & $use $id $r.j
  if ($g) { if (& $inWindow (& $when $g.dt)) { $games[$id] = & $slim $g } } else { $n.gone++; $seen.Remove($id); $read.Remove($id); $empty[$id] = $hour } }
# 3) ids without a match so far
$known = New-Object 'Collections.Generic.HashSet[long]'; foreach ($i in $seen.Keys) { [void]$known.Add([long]$i) }; foreach ($i in $done) { [void]$known.Add($i) }
$grow = { foreach ($b in $blocks) { $m = 0; foreach ($i in $known) { if ($i -ge $b[0] -and $i -le $b[1] -and $i -gt $m) { $m = $i } }; if ($m + 500 -gt $b[1]) { $b[1] = $m + 500 } } }; & $grow
foreach ($id in (Get-FcWalk $known $blocks $empty $hour $Walk)) { if ($script:stop) { break }; $r = Get-Feed "$id"; if (-not $r.ok) { continue }; $n.walked++; $g = & $use $id $r.j
  if ($g) { [void]$known.Add($id); if (& $inWindow (& $when $g.dt)) { $games["$id"] = & $slim $g } } else { $empty["$id"] = $hour } }
& $grow
foreach ($id in @($seen.Keys)) { if ($seen[$id] -lt $now.AddDays(-10)) { [void]$done.Add([long]$id); $seen.Remove($id); $read.Remove($id) } }

# every price Real shows is kept with its time, and never overwritten (tools/fc_odds.ps1)
# a damaged history file is logged and left alone; the match list is still saved
$odds = [ordered]@{ prices = 0; finals = 0; refused = @() }; try { $odds = Save-FcFeedOdds (Join-Path $dir "odds") (@($games.Values) + @($fresh.Values | Where-Object { -not $games["$($_.id)"] })) $fresh $now } catch { $script:errs += [ordered]@{ ts = $stamp; src = "odds"; id = ""; why = "$_" }; Write-Host "odds history not saved: $_" }
foreach ($w in $odds.refused) { $script:errs += [ordered]@{ ts = $stamp; src = "odds"; id = ($w -split " ")[0]; why = ($w -split " ", 2)[1] } }
$sort = { param($h, $f) $o = [ordered]@{}; foreach ($k in ($h.Keys | Sort-Object { [long]$_ })) { $o[$k] = & $f $h[$k] }; $o }
$gs = [ordered]@{}; foreach ($k in ($games.Keys | Sort-Object { [long]$_ })) { $gs[$k] = $games[$k] }
$refused = [int]$codes["429"] + [int]$codes["401"] + [int]$codes["403"]
Write-FcJson $fState ([ordered]@{ updated = $stamp; blocks = $blocks; done = (ConvertTo-FcRanges $done); seen = (& $sort $seen $iso); read = (& $sort $read { param($x) $x }); empty = (& $sort $empty { param($x) $x }) })
Write-FcJson $fOut ([ordered]@{ updated = $stamp; known = $seen.Count; blocked = $refused; stopped = $script:stop; games = $gs })
$q = @($script:ms | Sort-Object); $at = { param($p) if ($q.Count) { $q[[Math]::Min($q.Count - 1, [int][Math]::Floor($p * $q.Count))] } else { $null } }
$bad = 0; foreach ($k in $codes.Keys) { if ($k -notin "200", "404") { $bad += $codes[$k] } }
Add-FcLog (Join-Path $dir "runs.json") "runs" @([ordered]@{ ts = $stamp; sec = [Math]::Round($begin.Elapsed.TotalSeconds, 1); requests = $q.Count; failed = $bad; retries = $script:retries; codes = $codes; ms50 = (& $at .5); ms95 = (& $at .95); max = (& $at 1); stopped = $script:stop; known = $seen.Count; listed = $gs.Count; n = $n; odds = [ordered]@{ prices = $odds.prices; finals = $odds.finals; refused = $odds.refused.Count }; new = @($news | Select-Object -First 40) }) 400
Add-FcLog (Join-Path $dir "errors.json") "errors" $script:errs 500
"asked $($q.Count) feeds ($bad failed, median $(& $at .5) ms): $($n.found) new matches, $($n.moved) moved, $($n.kept) kept from before, $($gs.Count) on the page, $($seen.Count) known$(if ($script:stop) { "; stopped early: $($script:stop)" })"
$news | Select-Object -First 40
