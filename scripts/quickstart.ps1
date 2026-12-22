# Starts LinkTrack on this Windows PC with Docker in one go: checks Docker,
# makes .env with new random secrets the first time, builds and starts the
# stack, and waits until the web app answers. Works in Windows PowerShell 5.1
# and PowerShell 7. Run it from the LinkTrack folder:
#   powershell -ExecutionPolicy Bypass -File scripts\quickstart.ps1
#
# Kept to plain ASCII: Windows PowerShell 5.1 misreads other characters in a
# file without a byte order mark.

# Native commands report through $LASTEXITCODE. 'Stop' would turn Docker's
# normal messages on stderr into errors in Windows PowerShell 5.1.
$ErrorActionPreference = 'Continue'
Set-StrictMode -Version 2

Set-Location (Split-Path -Parent $PSScriptRoot)

$dockerUrl = 'https://www.docker.com/products/docker-desktop/'
$timeout = 300
if ($env:LINKTRACK_QUICKSTART_TIMEOUT) { $timeout = [int]$env:LINKTRACK_QUICKSTART_TIMEOUT }

function Stop-WithMessage([string[]]$Lines) {
  Write-Host ''
  foreach ($line in $Lines) { Write-Host $line -ForegroundColor Yellow }
  exit 1
}

# --- Docker ------------------------------------------------------------------

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  Stop-WithMessage @(
    'LinkTrack runs in Docker, and Docker is not installed on this PC.',
    'Install Docker Desktop (free for personal use) from:',
    "  $dockerUrl",
    'Keep "Use WSL 2" ticked. Open it once, wait until it says it is running,',
    'then run this again.'
  )
}
docker compose version *> $null
if ($LASTEXITCODE -ne 0) {
  Stop-WithMessage @(
    'Docker is installed, but Docker Compose is missing.',
    'Docker Desktop includes it: install or update it from:',
    "  $dockerUrl"
  )
}
docker info *> $null
if ($LASTEXITCODE -ne 0) {
  Stop-WithMessage @(
    'Docker is installed but not running.',
    'Open Docker Desktop and wait until it says it is running, then run this again.'
  )
}

# --- Settings (.env) ---------------------------------------------------------

$envFile = Join-Path (Get-Location) '.env'

# The value of one setting in .env, without quotes; empty when it is not set.
function Get-Setting([string]$Name) {
  if (-not (Test-Path -LiteralPath $envFile)) { return '' }
  $value = ''
  foreach ($line in [IO.File]::ReadAllLines($envFile)) {
    if ($line.StartsWith("$Name=")) { $value = $line.Substring($Name.Length + 1).Trim().Trim('"') }
  }
  return $value
}

function New-RandomBytes([int]$Count) {
  $bytes = New-Object byte[] $Count
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($bytes)
  $rng.Dispose()
  return , $bytes
}

$port = $env:WEB_PORT
if (-not $port) { $port = Get-Setting 'WEB_PORT' }
if (-not $port) { $port = '3000' }
# WEB_PORT may be "127.0.0.1:3000"; the port is the part after the last colon.
$port = $port.Split(':')[-1]

if (Test-Path -LiteralPath $envFile) {
  Write-Host 'Using your existing settings file (.env).'
} else {
  $example = Join-Path (Get-Location) '.env.example'
  if (-not (Test-Path -LiteralPath $example)) {
    Stop-WithMessage @('Could not find .env.example. Run this from inside the LinkTrack folder.')
  }
  Write-Host 'Making a settings file (.env) with new random secrets...'
  $values = @{
    AUTH_SECRET       = [Convert]::ToBase64String((New-RandomBytes 48))
    ENCRYPTION_KEY    = [Convert]::ToBase64String((New-RandomBytes 32))
    POSTGRES_PASSWORD = -join ((New-RandomBytes 24) | ForEach-Object { $_.ToString('x2') })
    APP_URL           = "http://localhost:$port"
  }
  $lines = foreach ($line in [IO.File]::ReadAllLines($example)) {
    $name = $line.Split('=')[0]
    if ($line.Contains('=') -and $values.ContainsKey($name)) { "$name=$($values[$name])" } else { $line }
  }
  $text = ($lines -join "`n") + "`n"
  # CreateNew: never replace a .env that appeared in the meantime.
  try {
    $stream = [IO.File]::Open($envFile, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write)
  } catch {
    Stop-WithMessage @('A .env file appeared while this ran. It was left as it is: run this again.')
  }
  $bytes = (New-Object Text.UTF8Encoding $false).GetBytes($text)
  $stream.Write($bytes, 0, $bytes.Length)
  $stream.Close()
}

$missing = @('APP_URL', 'AUTH_SECRET', 'ENCRYPTION_KEY', 'POSTGRES_PASSWORD') | Where-Object { -not (Get-Setting $_) }
if ($missing) {
  Stop-WithMessage @(
    "Your .env has no value for: $($missing -join ' ')",
    'Fill them in (see .env.example for how to make each one), then run this again.',
    'If LinkTrack has never run on this PC, you can also delete .env and run this',
    'again to get a new one with fresh secrets.'
  )
}

$appUrl = Get-Setting 'APP_URL'

# --- Start -------------------------------------------------------------------

Write-Host 'Starting LinkTrack. The first time takes 5 to 15 minutes while it builds...'
docker compose up -d --build
if ($LASTEXITCODE -ne 0) {
  Stop-WithMessage @(
    'LinkTrack could not start. The lines above say why. Common causes:',
    "- Port $port is taken by another app: add WEB_PORT=3001 to .env (notepad .env),",
    '  set APP_URL=http://localhost:3001, and run this again.',
    '- The build was "killed" or ran "out of memory": give Docker 4 GB or more',
    '  under Docker Desktop, Settings, Resources, and run this again.'
  )
}

$health = "http://localhost:$port/api/health"
Write-Host 'Waiting for LinkTrack to answer...'
$started = Get-Date
while ($true) {
  try {
    $response = Invoke-WebRequest -Uri $health -UseBasicParsing -TimeoutSec 5
    if ($response.StatusCode -eq 200) { break }
  } catch {
    # Not answering yet.
  }
  if (((Get-Date) - $started).TotalSeconds -ge $timeout) {
    Stop-WithMessage @(
      "LinkTrack did not answer at $health within $timeout seconds.",
      'See what went wrong with:',
      '  docker compose logs --tail 100 web worker',
      'Once it is fixed, run this again.'
    )
  }
  Start-Sleep -Seconds 3
}

Write-Host ''
Write-Host "LinkTrack is running. Open $appUrl and create your account." -ForegroundColor Green
Write-Host ''
Write-Host 'Keep a copy of the .env file in this folder somewhere safe, such as a password'
Write-Host 'manager or an external drive. Its ENCRYPTION_KEY is the only way to read your'
Write-Host 'saved mailbox passwords after a move or a restore.'
Write-Host ''
Write-Host 'Stop it:        docker compose stop'
Write-Host 'Start it again: powershell -ExecutionPolicy Bypass -File scripts\quickstart.ps1'
Write-Host '                (or docker compose up -d)'
