# Moves the school's data from the old database to a new, empty one, then runs the two imports.
# Pasted addresses and keys are hidden and are cleared when it ends. The old database is only read.
#   .\scripts\move-database.ps1                 everything
#   .\scripts\move-database.ps1 -ImportsOnly    only the two imports, on the new database (safe to repeat)
param([switch]$ImportsOnly, [string]$OldUrl, [string]$NewUrl, [string]$Key)
Set-Location (Join-Path $PSScriptRoot "..")
$plans = ".data/_incoming/fee-import-plan.json", ".data/_incoming/form-ids-plan.json"

function Stop-Move([string]$why) { throw "STOPPED: $why" }
function Read-Hidden([string]$question) {
  $s = Read-Host $question -AsSecureString
  $p = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
  try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($p).Trim().Trim('"', "'") } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($p) }
}
function Read-Address([string]$question) {
  while ($true) {
    $u = Read-Hidden $question
    if ($u -notmatch ':\*+@' -and $u -match '^postgres(ql)?://[^:@/\s]+:[^@\s]+@[^/\s]+\.neon\.tech/\S+$') { Write-Host "  OK: $(Get-DbHost $u)" -ForegroundColor Green; return $u }
    Write-Host "  That is not a complete Neon connection string. In Neon, click Connect, then Show password, then Copy, and paste it here." -ForegroundColor Yellow
  }
}
function Get-DbHost([string]$u) { if ($u -match '@([^/:?]+)') { $Matches[1] -replace '-pooler(?=\.)', '' } else { $u } }
function Invoke-Step([string]$url, [string]$name, [string[]]$more, [string]$mustSay) {
  $env:DATABASE_URL = $url
  Write-Host "`n== $name ==" -ForegroundColor Cyan
  $out = & npm.cmd run -s $name -- @more | ForEach-Object { Write-Host $_; "$_" }
  if ($LASTEXITCODE -ne 0) { Stop-Move "$name did not finish. The message above says why." }
  if (-not ($out -match $mustSay)) { Stop-Move "$name did not print the expected result." }
  $out
}

$before = $env:DATABASE_URL, $env:AADHAAR_KEY, $env:NODE_NO_WARNINGS
try {
  $env:NODE_NO_WARNINGS = "1"
  foreach ($f in $plans) { if (-not (Test-Path $f)) { Stop-Move "the file $f is missing." } }
  if (-not $ImportsOnly -and -not $OldUrl) { $OldUrl = Read-Address "1. Paste the OLD connection string (the one now in Render), then press Enter" }
  if (-not $NewUrl) { $NewUrl = Read-Address "2. Paste the NEW connection string (the aasiom account), then press Enter" }
  if (-not $ImportsOnly -and (Get-DbHost $OldUrl) -eq (Get-DbHost $NewUrl)) { Stop-Move "both addresses are the same database. Nothing was changed." }
  while (-not $Key) {
    $k = Read-Hidden "3. Paste the AADHAAR_KEY exactly as it is in Render, then press Enter"
    if ($k.Length -ge 32) { $Key = $k; Write-Host "  OK: $($k.Length) characters" -ForegroundColor Green } else { Write-Host "  Too short: it has $($k.Length) characters, at least 32 are needed." -ForegroundColor Yellow }
  }
  $env:AADHAAR_KEY = $Key

  if (-not $ImportsOnly) {
    $file = ".data/backups/move-$(Get-Date -Format 'yyyy-MM-dd-HHmmss').backup.gz"
    $out = Invoke-Step $OldUrl "db:backup" @("--out", $file) "Saved \d+ rows"
    if (-not ($out -match "students: [1-9]")) { Remove-Item $file -ErrorAction SilentlyContinue; Stop-Move "the first database has no students, so the OLD and NEW addresses are probably swapped. Nothing was changed. Run this again." }
    Invoke-Step $NewUrl "db:restore" @($file) "Row counts match the backup" | Out-Null
  }
  Invoke-Step $NewUrl "db:import-fees" @($plans[0], "--apply") "^Done:" | Out-Null
  Invoke-Step $NewUrl "db:import-form-ids" @($plans[1], "--apply") "^Done:" | Out-Null
  Write-Host "`nALL DONE. Now put the NEW connection string in Render (DATABASE_URL only)." -ForegroundColor Green
} catch {
  Write-Host "`n$($_.Exception.Message)" -ForegroundColor Red
  exit 1
} finally {
  $env:DATABASE_URL, $env:AADHAAR_KEY, $env:NODE_NO_WARNINGS = $before
  $OldUrl = $NewUrl = $Key = $null
}
