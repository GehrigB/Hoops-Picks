# The history of the odds the Real Sports App shows on its soccer (FC) polls. Only Real's own numbers are kept here: no sportsbook price, no chance of our blend.
#   data/fc/odds/2026-12.json         from Real's public match feed: the winner odds and the total-goals line, and the final score (tools/fetch_fc_games.ps1, every two hours)
#   data/fc/odds/signed-2026-12.json  read from the match pages of Real, signed in: also both teams to score, which the public feed leaves out (tools/save_fc_odds.ps1)
# The month is the month of the kickoff. A price is never changed or removed: a new one is added behind it, with the time (seconds since 1970) it was read.
# A list "win" holds { t, H, D, A }, "tot" { t, L } and "btts" { t, Y, N }. Empty prices mean that Real took them off. "seen" is when each was last read, changed or not.
$FcSides = @{ win = @("H", "D", "A"); btts = @("Y", "N"); tot = @("L") }
function Get-FcTime([DateTime]$d) { [long][Math]::Floor(($d.ToUniversalTime() - [DateTime]"1970-01-01").TotalSeconds) }
function Test-FcPrice($x) { if ($null -eq $x -or "$x" -notmatch '^[+-]?\d+(\.0+)?$') { return $false }; $v = [Math]::Abs([double]"$x"); $v -ge 100 -and $v -le 10000 }
function Get-FcChance($o) { $v = [double]"$o"; if ($v -lt 0) { -$v / (-$v + 100) } else { 100 / ($v + 100) } }
# "" when the prices of one poll can be true, else the reason. All sides together are always more than 100%: that is the bookmaker's margin
function Test-FcQuote([string]$kind, $q) {
  $have = @($FcSides[$kind] | Where-Object { $null -ne $q[$_] }); if (-not $have.Count) { return "" }; if ($have.Count -ne $FcSides[$kind].Count) { return "$kind`: a side has no price" }
  if ($kind -eq "tot") { if ("$($q.L)" -match '^\d+(\.\d+)?$' -and [double]"$($q.L)" -gt 0 -and [double]"$($q.L)" -lt 12) { return "" } else { return "tot: not a line: $($q.L)" } }
  $sum = 0; foreach ($s in $have) { if (-not (Test-FcPrice $q[$s])) { return "$kind`: not American odds: $($q[$s])" }; $sum += Get-FcChance $q[$s] }
  if ($sum -lt 1 -or $sum -gt 1.3) { return "$kind`: the prices add up to $([Math]::Round(100 * $sum))%" }; "" }
# adds one price to a match's list when it differs from the last one. $true: it was added
function Add-FcQuote($m, [string]$kind, $q, [long]$t) {
  $S = $FcSides[$kind]; $list = @($m[$kind] | Where-Object { $_ }); $last = if ($list.Count) { $list[-1] } else { $null }; $none = -not @($S | Where-Object { $null -ne $q[$_] }).Count
  if ($last -and $t -le [long]$last.t) { return $false }
  if (-not $last -and $none) { return $false }
  if (-not $m["seen"]) { $m["seen"] = [ordered]@{} }; $m["seen"][$kind] = $t
  if ($last -and -not @($S | Where-Object { "$($last.$_)" -ne $(if ($null -eq $q[$_]) { "" } else { "$([double]"$($q[$_])")" }) }).Count) { return $false }
  $row = [ordered]@{ t = $t }; foreach ($k in $S) { $row[$k] = if ($null -eq $q[$k]) { $null } else { [double]"$($q[$k])" } }; $m[$kind] = @($list) + @([pscustomobject]$row); $true }
# one month of history as tables that can be added to, and back into its file. A damaged file stops the job (Read-FcJson): it is never started again empty
function Open-FcOdds([string]$f) { $o = [ordered]@{}; $j = Read-FcJson $f
  if ($j) { foreach ($p in $j.games.PSObject.Properties) { $m = [ordered]@{}; foreach ($x in $p.Value.PSObject.Properties) { $m[$x.Name] = $x.Value }
      if ($m["dt"] -is [DateTime]) { $m["dt"] = $m["dt"].ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ") }; if ($m["seen"]) { $s = [ordered]@{}; foreach ($x in $m["seen"].PSObject.Properties) { $s[$x.Name] = $x.Value }; $m["seen"] = $s }
      foreach ($k in "win", "tot", "btts") { if ($m[$k]) { $m[$k] = @($m[$k]) } }; $o[$p.Name] = $m } }
  $o }
function Get-FcMatch($o, $g, [DateTime]$d) { $id = "$($g.id)"; if (-not $o.Contains($id)) { $o[$id] = [ordered]@{} }; $m = $o[$id]; $m["h"] = $g.h; $m["a"] = $g.a; $m["conf"] = $g.conf; $m["dt"] = $d.ToString("yyyy-MM-ddTHH:mm:ssZ"); $m }
# what the match finder just read: prices of matches that have not started, and the score of finished ones
function Save-FcFeedOdds([string]$dir, $games, $fresh, [DateTime]$now) {
  $files = @{}; $t = Get-FcTime $now; $n = [ordered]@{ prices = 0; finals = 0; refused = @() }
  foreach ($g in $games) { if (-not $g) { continue }; $d = if ($g.dt -is [DateTime]) { $g.dt.ToUniversalTime() } else { [DateTime]::Parse([string]$g.dt, [Globalization.CultureInfo]::InvariantCulture, "AdjustToUniversal,AssumeUniversal") }
    $f = $d.ToString("yyyy-MM"); if (-not $files.ContainsKey($f)) { $files[$f] = @{ o = (Open-FcOdds "$dir/$f.json"); ch = $false } }; $o = $files[$f].o; $has = $o.Contains("$($g.id)")
    if ("$($g.st)" -match "final|complete|full" -and $null -ne $g.hs -and $null -ne $g.as) { if (-not $has -or -not $o["$($g.id)"]["fs"]) { $m = Get-FcMatch $o $g $d; $m["fs"] = @([int]$g.hs, [int]$g.as); $files[$f].ch = $true; $n.finals++ }; continue }
    if (-not $fresh["$($g.id)"] -or $d -le $now) { continue }
    $ml = @($g.ml); $Q = [ordered]@{ win = @{ H = $ml[0]; D = $ml[1]; A = $ml[2] }; tot = @{ L = $g.ou } }; if (-not $has -and $null -eq $g.ou -and -not @($ml | Where-Object { $null -ne $_ }).Count) { continue }
    $m = Get-FcMatch $o $g $d; $files[$f].ch = $true
    foreach ($k in @($Q.Keys)) { $why = Test-FcQuote $k $Q[$k]; if ($why) { $n.refused += "$($g.id) $why"; continue }; if (Add-FcQuote $m $k $Q[$k] $t) { $n.prices++ } } }
  [void][IO.Directory]::CreateDirectory($dir)
  foreach ($f in $files.Keys) { if ($files[$f].ch) { Write-FcJson "$dir/$f.json" ([ordered]@{ source = "Real Sports App, public match feed"; games = $files[$f].o }) } }
  $n }
