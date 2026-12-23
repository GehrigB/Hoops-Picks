# Saves who is out in college, which ESPN does not list: football players sitting out bowls (transfer portal, NFL draft, injury)
# into data/outs_c.json, and men's basketball injuries into data/outs_m.json. Both come from Covers' public pages.
#
#   pwsh -File tools/fetch_college_outs.ps1            (or: powershell -ExecutionPolicy Bypass -File tools\fetch_college_outs.ps1)
#
# Output: {updated, rows:[{t: team, n: player, s: "O" out or "Q" questionable, w: why, d: date listed (basketball only)}]}
param([string]$OutDir = "", [string]$From = "")   # From: a folder with saved pages, for testing
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
if (-not $OutDir) { $OutDir = Join-Path $root "data" }
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
function Get-Page($url, $file) {
  if ($From) { return [IO.File]::ReadAllText((Join-Path $From $file)) }
  $r = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 60
  [Text.Encoding]::UTF8.GetString($r.RawContentStream.ToArray())
}
function Get-Text($h) { ([Net.WebUtility]::HtmlDecode(($h -replace '<[^>]+>', ' ')) -replace '\s+', ' ').Trim() }
function Save-Rows($file, $rows) {
  $body = ConvertTo-Json -InputObject @($rows) -Depth 4 -Compress
  $path = Join-Path $OutDir $file
  if ((Test-Path $path) -and ([IO.File]::ReadAllText($path)).EndsWith('"rows":' + $body + "}")) { Write-Host "${file}: nothing new"; return }
  [IO.File]::WriteAllText($path, '{"updated":"' + [DateTime]::UtcNow.ToString("o") + '","rows":' + $body + "}", (New-Object System.Text.UTF8Encoding($false)))
}
# football: one table per team, under a heading like "UTSA opt-outs, injuries & transfers"
try {
  $h = Get-Page "https://www.covers.com/ncaaf/bowl-game-opt-out-tracker" "covers.html"
  $rows = New-Object Collections.ArrayList
  foreach ($part in [regex]::Split($h, '(?=<h3)')) {
    $hd = [regex]::Match($part, '(?s)^<h3.*?</h3>').Value; if (-not $hd) { continue }
    $m = [regex]::Match((Get-Text $hd), '^(.+?) opt-outs, injuries'); if (-not $m.Success) { continue }
    foreach ($tr in [regex]::Matches($part, '(?s)<tr[^>]*>(.*?)</tr>')) {
      $td = @([regex]::Matches($tr.Groups[1].Value, '(?s)<td[^>]*>(.*?)</td>') | ForEach-Object { Get-Text $_.Groups[1].Value }); if ($td.Count -lt 2) { continue }
      $p = [regex]::Match($td[0], '^(.+?),\s*(QB|RB|WR|TE|FB|HB|ATH)\b'); if (-not $p.Success) { continue }
      $note = $(if ($td.Count -gt 3) { $td[3] } else { "" })
      $q = ($td[1] + " " + $note) -match 'questionable|doubtful|probable|game-time|expected to play|will play'
      [void]$rows.Add([ordered]@{ t = $m.Groups[1].Value.Trim(); n = $p.Groups[1].Value.Trim(); s = $(if ($q) { "Q" } else { "O" }); w = $td[1] })
    }
  }
  Write-Host "football: $($rows.Count) players"
  if ($rows.Count) { Save-Rows "outs_c.json" $rows }
} catch { Write-Host "football: not available ($($_.Exception.Message))" }
# men's basketball: one block per team, players named "T. Bouie" with the full name in their link
try {
  $h = Get-Page "https://www.covers.com/sport/basketball/ncaab/injuries" "coversm.html"
  $et = [TimeZoneInfo]::ConvertTimeFromUtc([DateTime]::UtcNow, [TimeZoneInfo]::FindSystemTimeZoneById($(if ($IsLinux -or $IsMacOS) { "America/New_York" } else { "Eastern Standard Time" })))
  $rows = New-Object Collections.ArrayList; $teams = 0
  foreach ($part in [regex]::Split($h, '(?=<div class="covers-CoversMatchups-teamName">)')) {
    $m = [regex]::Match($part, '(?s)^<div class="covers-CoversMatchups-teamName">\s*<a[^>]*>\s*(.*?)<br>\s*<span>(.*?)</span>'); if (-not $m.Success) { continue }
    $teams++; $team = Get-Text $m.Groups[1].Value
    foreach ($tr in [regex]::Matches($part, '(?s)<tr>(.*?)</tr>')) {
      $l = [regex]::Match($tr.Groups[1].Value, "/players/\d+/([a-z0-9-]+)['""]"); if (-not $l.Success) { continue }
      $txt = Get-Text $tr.Groups[1].Value
      $s = [regex]::Match($txt, '\b(Out|Doubtful|Questionable|Probable|Day-to-day)\b\s*-?\s*([^(]*)\(\s*\w+,\s+(\w+ \d+)\s*\)', 'IgnoreCase'); if (-not $s.Success) { continue }
      $d = [DateTime]::ParseExact($s.Groups[3].Value + " " + $et.Year, "MMM d yyyy", [Globalization.CultureInfo]::InvariantCulture); if ($d -gt $et) { $d = $d.AddYears(-1) }
      if ($s.Groups[1].Value -match 'Probable') { continue }
      $why = $s.Groups[2].Value.Trim(); $w = $s.Groups[1].Value.ToLower() + $(if ($why -and $why -ne "Undisclosed") { " (" + $why.ToLower() + ")" } else { "" })
      [void]$rows.Add([ordered]@{ t = $team; n = ($l.Groups[1].Value -replace '-', ' '); s = $(if ($s.Groups[1].Value -match 'Out') { "O" } else { "Q" }); w = $w; d = $d.ToString("yyyy-MM-dd") })
    }
  }
  Write-Host "men's basketball: $teams teams, $($rows.Count) players"
  if ($teams -gt 200) { Save-Rows "outs_m.json" $rows }
} catch { Write-Host "men's basketball: not available ($($_.Exception.Message))" }
