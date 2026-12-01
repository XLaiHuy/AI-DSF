param(
  [string]$OutputDirectory = $(Join-Path (Get-Location) 'backups')
)

$ErrorActionPreference = 'Stop'

if (-not $env:DATABASE_URL) {
  throw 'DATABASE_URL is required.'
}

$pgDump = Get-Command pg_dump -ErrorAction SilentlyContinue
if (-not $pgDump) {
  throw 'pg_dump was not found. Install PostgreSQL client tools or run this script from a backup runner.'
}

New-Item -ItemType Directory -Force -Path $OutputDirectory | Out-Null
$timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$target = Join-Path $OutputDirectory "fincopilot-$timestamp.dump"

& $pgDump.Source "--dbname=$env:DATABASE_URL" '--format=custom' "--file=$target" '--no-owner' '--no-privileges'
if ($LASTEXITCODE -ne 0) {
  throw "pg_dump failed with exit code $LASTEXITCODE."
}

Write-Output "Backup created: $target"
