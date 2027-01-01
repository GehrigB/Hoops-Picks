# Opens the page with nobody watching (headless Chrome) for each sport, once an hour from the "Track every player" job:
# saves every player's chance before the games, grades them from the box scores the next morning and learns from the results (tools/track.js).
# Real's servers are blocked on purpose: this only needs files saved in data/, ESPN and DraftKings' lines through ESPN.
param([string]$Leagues = "m,w,f,n,l,c,h", [string]$Do = "", [int]$Port = 8790, [string]$Chrome = "")
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
if (-not $Chrome) {
  $Chrome = @("C:\Program Files\Google\Chrome\Application\chrome.exe", "/usr/bin/google-chrome", "/usr/bin/chromium-browser") | Where-Object { Test-Path $_ } | Select-Object -First 1
}
if (-not $Chrome) { throw "Chrome was not found" }
# ESPN's injury list and scoreboards for one sport, saved in one file for the page to read (deleted afterwards)
$paths = @{ n = "basketball/nba"; h = "hockey/nhl"; l = "football/nfl"; c = "football/college-football"; w = "basketball/womens-college-basketball" }
$inFile = Join-Path $root "data/track/_in.json"
function Get-Text([string]$u) {
  for ($i = 0; $i -lt 3; $i++) { try { $r = Invoke-WebRequest -Uri $u -UseBasicParsing -TimeoutSec 30; return [Text.Encoding]::UTF8.GetString($r.RawContentStream.ToArray()) } catch { Start-Sleep -Seconds 2 } }
  return $null
}
function Save-Espn([string]$lg) {
  New-Item -ItemType Directory -Force (Split-Path $inFile) | Out-Null
  $parts = @(); $p = $paths[$lg]
  if ($p) {
    $zone = $(if ($IsLinux -or $IsMacOS) { "America/Los_Angeles" } else { "Pacific Standard Time" })
    $now = [TimeZoneInfo]::ConvertTimeFromUtc([DateTime]::UtcNow, [TimeZoneInfo]::FindSystemTimeZoneById($zone))
    $days = @()
    if ($lg -ne "w" -and $lg -ne "c") { $days += $now.ToString("yyyyMMdd") }
    $ds = Join-Path $root "data/dstats_$lg.json"   # how many games there were on past poll days (the NBA and NHL have that saved already)
    if ($lg -in "l", "c", "w" -and (Test-Path $ds)) { $days += @([regex]::Matches([IO.File]::ReadAllText($ds), '"(20\d\d-\d\d-\d\d)":') | ForEach-Object { $_.Groups[1].Value -replace "-", "" } | Sort-Object -Unique | Select-Object -Last 14) }
    $q = $(if ($lg -eq "c") { "&groups=80" } elseif ($lg -eq "w") { "&groups=50" } else { "" })
    $base = "https://site.api.espn.com/apis/site/v2/sports/$p"
    if ($lg -ne "w") { $t = Get-Text "$base/injuries"; if ($t) { $parts += '"' + $p + '/injuries|":' + $t } }
    foreach ($d in ($days | Select-Object -Unique)) { $t = Get-Text "$base/scoreboard?limit=400&dates=$d$q"; if ($t) { $parts += '"' + $p + '/scoreboard|' + $d + '":' + $t } }
  }
  if ($lg -eq "f") {   # soccer: the lineups of our matches that start within two hours
    $b = "https://site.api.espn.com/apis/site/v2/sports/soccer/all"; $now = [DateTime]::UtcNow; $inv = [Globalization.CultureInfo]::InvariantCulture
    $ours = @{}; foreach ($m in [regex]::Matches([IO.File]::ReadAllText((Join-Path $root "data/fc_games.json")), '"dt": ?"(20\d\d-\d\d-\d\dT\d\d:\d\d)')) { $ours[$m.Groups[1].Value] = 1 }
    $near = @($ours.Keys | Where-Object { $u = [DateTime]::ParseExact($_, "yyyy-MM-ddTHH:mm", $inv); $u -gt $now -and $u -lt $now.AddHours(2) })
    # the daily polls close at the first match, so nothing is needed once one of today's has started
    if (@($ours.Keys | Where-Object { $u = [DateTime]::ParseExact($_, "yyyy-MM-ddTHH:mm", $inv); $u -le $now -and $u -gt $now.AddHours(-10) }).Count) { $near = @() }
    foreach ($d in @($near | ForEach-Object { [DateTime]::ParseExact($_, "yyyy-MM-ddTHH:mm", $inv).AddHours(-5).ToString("yyyyMMdd") } | Select-Object -Unique)) {
      $t = Get-Text "$b/scoreboard?limit=400&dates=$d"; if (-not $t) { continue }
      $parts += '"soccer/all/scoreboard|' + $d + '":' + $t
      foreach ($m in [regex]::Matches($t, '"id":"(\d+)","uid":"[^"]*~e:\d+","date":"(20\d\d-\d\d-\d\dT\d\d:\d\d)')) {
        if ($near -notcontains $m.Groups[2].Value) { continue }
        $s = Get-Text ("$b/summary?event=" + $m.Groups[1].Value); if ($s) { $parts += '"soccer/all/summary|' + $m.Groups[1].Value + '":' + $s } } } }
  [IO.File]::WriteAllText($inFile, "{" + ($parts -join ",") + "}", (New-Object Text.UTF8Encoding($false)))
}
$tmp = [IO.Path]::GetTempPath(); $bad = 0
foreach ($lg in $Leagues.Split(",")) {
  if ($Do -ne "grade") { Save-Espn $lg }
  $prof = Join-Path $tmp ("hp-track-" + [Guid]::NewGuid().ToString("N")); $out = $prof + ".html"
  $url = "http://localhost:$Port/index.html?track=$lg" + $(if ($Do) { "&do=$Do" } else { "" })
  $a = @("--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--user-data-dir=`"$prof`"",
    "--host-resolver-rules=`"MAP *.realapp.com ~NOTFOUND, MAP realapp.com ~NOTFOUND, MAP *.realsports.io ~NOTFOUND`"", "--virtual-time-budget=240000", "--timeout=240000", "--dump-dom", "`"$url`"")
  $p = Start-Process -FilePath $Chrome -ArgumentList $a -RedirectStandardOutput $out -RedirectStandardError ($prof + ".err") -PassThru
  # wait for the answer itself: on Windows Chrome's starter ends before the page is done
  $m = $null; $end = (Get-Date).AddMinutes(5)
  while ((Get-Date) -lt $end) {
    Start-Sleep -Seconds 1
    $s = New-Object IO.FileStream($out, "Open", "Read", "ReadWrite"); $r = New-Object IO.StreamReader($s); $t = $r.ReadToEnd(); $r.Close()
    $m = [regex]::Match($t, "TRACK\[([A-Za-z0-9+/=]+)\]TRACK"); if ($m.Success -or $t -match "</html>\s*$") { break }
  }
  if (-not $p.HasExited) { $p.WaitForExit(5000) | Out-Null; if (-not $p.HasExited) { $p.Kill() } }
  if (-not $m.Success) { Write-Host "${lg}: no answer from the page"; $bad++; continue }
  $j = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($m.Groups[1].Value)) 
  # the page hands back ready-made files; each is written exactly as it came
  $o = $j | ConvertFrom-Json
  if ($o.err) { Write-Host "${lg}: $($o.err)"; $bad++; continue }
  foreach ($f in @($o.files)) {
    if ($f[0] -notmatch "^data/(track/[a-z]/\d{4}-\d\d-\d\d|calib(_[a-z])?|lab(_[a-z])?|slate/[a-z](_log)?|models/[a-z](_log|_w)?|models/[a-z]/\d{4}-\d\d-\d\d|popularity/model/[a-z]|popularity/pred/[a-z]/\d{4}-\d\d-\d\d)\.json$") { continue }
    $to = Join-Path $root $f[0]; New-Item -ItemType Directory -Force (Split-Path $to) | Out-Null
    [IO.File]::WriteAllText($to, [string]$f[1], (New-Object Text.UTF8Encoding($false)))
  }
  $line = "{0}: {1}" -f $lg, (@($o.log) -join "; ")
  Write-Host $(if ($env:GITHUB_ACTIONS) { "::notice::$line" } else { $line })
  Remove-Item -Recurse -Force $prof, $out, ($prof + ".err") -ErrorAction SilentlyContinue
}
Remove-Item $inFile -ErrorAction SilentlyContinue
if ($bad -eq $Leagues.Split(",").Count) { exit 1 }
