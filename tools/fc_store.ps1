# Reading and writing the soccer (FC) data files, so that a file is never left half written and a damaged one is never taken for an empty one.
function Read-FcJson([string]$f) { if (-not (Test-Path -LiteralPath $f)) { return $null }; $t = [IO.File]::ReadAllText($f); if (-not $t.Trim()) { throw "$f is empty" }; try { $t | ConvertFrom-Json } catch { throw "$f cannot be read: $($_.Exception.Message)" } }
# written next to the file, read back, and only then moved into place; a failed write is tried again and then stops the job with the reason
function Write-FcJson([string]$f, $o, [int]$tries = 3) { $t = ConvertTo-Json $o -Depth 12 -Compress; $tmp = "$f.new"
  for ($i = 1; ; $i++) { try { [IO.File]::WriteAllText($tmp, $t, (New-Object Text.UTF8Encoding $false)); if ([IO.File]::ReadAllText($tmp).Length -ne $t.Length) { throw "written file is cut off" }
      if (Test-Path -LiteralPath $f) { [IO.File]::Delete($f) }; [IO.File]::Move($tmp, $f); return } catch { if ($i -ge $tries) { throw "could not save ${f}: $($_.Exception.Message)" }; Start-Sleep -Milliseconds (300 * $i) } } }
# a list that grows at the end and keeps only the newest entries
function Add-FcLog([string]$f, [string]$key, $rows, [int]$keep) { $was = $null; try { $was = Read-FcJson $f } catch { Write-Host "starting $f again: $($_.Exception.Message)" }; $a = @(); if ($was) { $a += @($was.$key | Where-Object { $_ }) }; $a += @($rows | Where-Object { $_ }); if ($a.Count -gt $keep) { $a = $a[($a.Count - $keep)..($a.Count - 1)] }; Write-FcJson $f ([ordered]@{ $key = @($a) }) }
