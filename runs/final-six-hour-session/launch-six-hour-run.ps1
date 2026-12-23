#requires -Version 5.1
<#
.SYNOPSIS
  Launch the real RepoNight daemon for one genuine unattended six-hour run.

.DESCRIPTION
  Prepares environment variables for the evidence directory and starts the real
  scripts/overnight-run.ts daemon with --hours 6. Does not fabricate events or
  start automatically. Refuses to reuse an evidence directory that already has
  run logs, and refuses an unclean workspace or a run shorter than 6 hours.
#>
[CmdletBinding()]
param(
  [string]$Repo = "mnp210/NightShift",
  [string]$SonarKey = "mnp210_NightShift",
  [string]$DaemonId = "",
  [double]$Hours = 6,
  [int]$IntervalSeconds = 900,
  [int]$MaxFixes = 1,
  [int]$MaxIssueAttempts = 2,
  [string]$WorkspaceDir = "",
  [switch]$SkipDoctor,
  [switch]$SkipVerify,
  [switch]$PreflightOnly
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

function Stop-WithError([string]$Message) {
  Write-Host "[six-hour] ERROR: $Message" -ForegroundColor Red
  exit 1
}

if ($Hours -lt 6) {
  Stop-WithError "For a qualifying run, -Hours must be at least 6."
}
if ($IntervalSeconds -lt 1) {
  Stop-WithError "-IntervalSeconds must be positive."
}
if ($Repo -notmatch '^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$') {
  Stop-WithError "-Repo must be in owner/name form."
}
if ([string]::IsNullOrWhiteSpace($DaemonId)) {
  $DaemonId = "overnight-6h-" + (Get-Date -Format "yyyyMMdd-HHmmss")
}
if ($DaemonId -notmatch '^[A-Za-z0-9._-]+$') {
  Stop-WithError "-DaemonId may only contain letters, numbers, dot, underscore, and hyphen."
}

$ScriptDir = $PSScriptRoot
$RepoRoot = (Resolve-Path (Join-Path $ScriptDir "..\..")).Path
$EvidenceDir = (Resolve-Path $ScriptDir).Path
$CheckpointDir = Join-Path $EvidenceDir "checkpoints"
$ReportsDir = Join-Path $EvidenceDir "reports"
if ([string]::IsNullOrWhiteSpace($WorkspaceDir)) {
  $WorkspaceDir = Join-Path $env:TEMP "reponight-final-verify\workspace"
}
$WorkspaceRoot = [System.IO.Path]::GetFullPath($WorkspaceDir)

$envFile = Join-Path $RepoRoot ".env"
if (-not (Test-Path -LiteralPath $envFile)) {
  Stop-WithError ".env not found at '$envFile'. Configure the local environment before launching."
}
if (-not (Test-Path -LiteralPath (Join-Path $RepoRoot "scripts\overnight-run.ts"))) {
  Stop-WithError "scripts/overnight-run.ts not found under '$RepoRoot'."
}

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
  Stop-WithError "Node.js was not found in PATH."
}
$npx = Get-Command npx.cmd -ErrorAction SilentlyContinue
if (-not $npx) { $npx = Get-Command npx -ErrorAction SilentlyContinue }
if (-not $npx) {
  Stop-WithError "npx was not found in PATH."
}
$npm = Get-Command npm.cmd -ErrorAction SilentlyContinue
if (-not $npm) { $npm = Get-Command npm -ErrorAction SilentlyContinue }
if (-not $npm) {
  Stop-WithError "npm was not found in PATH."
}
$NodeCmd = $node.Source
$NpxCmd = $npx.Source
$NpmCmd = $npm.Source

# Refuse to mix a new attempt with existing run evidence.
$existingLogs = @(Get-ChildItem -LiteralPath $EvidenceDir -File -ErrorAction SilentlyContinue | Where-Object {
    $_.Name -like "*.jsonl" -or $_.Name -like "*.json" -or $_.Name -like "*.daemon-state.json"
  })
if ($existingLogs.Count -gt 0) {
  Stop-WithError ("Evidence directory already contains run logs or JSON evidence ({0}). Archive it or start a fresh attempt in a clean directory." -f (($existingLogs | ForEach-Object { $_.Name }) -join ", "))
}
foreach ($sub in @($CheckpointDir, $ReportsDir)) {
  if (Test-Path -LiteralPath $sub) {
    $extra = @(Get-ChildItem -LiteralPath $sub -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -ne ".gitkeep" })
    if ($extra.Count -gt 0) {
      Stop-WithError ("'{0}' already contains files. Archive the incomplete attempt before starting a new qualifying run." -f $sub)
    }
  }
}
if (Test-Path -LiteralPath (Join-Path $EvidenceDir "$DaemonId.jsonl")) {
  Stop-WithError "A daemon log for '$DaemonId' already exists. Use a fresh -DaemonId."
}

# Workspace preflight: require a clean main checkout with dependencies.
$repoDirName = $Repo -replace "/", "__"
$workspaceRepo = Join-Path $WorkspaceRoot $repoDirName
if (Test-Path -LiteralPath (Join-Path $WorkspaceRoot ".git")) {
  $workspaceRepo = $WorkspaceRoot
}
if (-not (Test-Path -LiteralPath (Join-Path $workspaceRepo ".git"))) {
  Stop-WithError ("Workspace repository not found at '{0}'. Prepare a disposable clone first (see README section 4)." -f $workspaceRepo)
}
$gitStatus = & git -C $workspaceRepo status --porcelain 2>&1
if ($LASTEXITCODE -ne 0) {
  Stop-WithError ("git status failed in '{0}': {1}" -f $workspaceRepo, ($gitStatus -join " "))
}
if (($gitStatus | Out-String).Trim().Length -gt 0) {
  Stop-WithError ("Workspace '{0}' is not clean. Refusing to run; clean or recreate the disposable workspace first." -f $workspaceRepo)
}
$branch = (& git -C $workspaceRepo branch --show-current).Trim()
if ($LASTEXITCODE -ne 0 -or $branch -ne "main") {
  Stop-WithError ("Workspace '{0}' must be on 'main' (found '{1}')." -f $workspaceRepo, $branch)
}
if (-not (Test-Path -LiteralPath (Join-Path $workspaceRepo "node_modules"))) {
  Stop-WithError ("Workspace '{0}' has no node_modules. Run 'npm.cmd ci' inside the disposable workspace before launching." -f $workspaceRepo)
}

New-Item -ItemType Directory -Force -Path $CheckpointDir | Out-Null
New-Item -ItemType Directory -Force -Path $ReportsDir | Out-Null

Write-Host "[six-hour] Repository:       $Repo"
Write-Host "[six-hour] Daemon ID:        $DaemonId"
Write-Host "[six-hour] Duration:         $Hours hours (${Hours} h configured; minimum 6)"
Write-Host "[six-hour] Interval:         $IntervalSeconds seconds"
Write-Host "[six-hour] Evidence dir:     $EvidenceDir"
Write-Host "[six-hour] Workspace repo:   $workspaceRepo"
Write-Host "[six-hour] Started at:       $((Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ'))"

if (-not $SkipDoctor) {
  Write-Host "[six-hour] Running environment doctor..."
  Push-Location -LiteralPath $RepoRoot
  try {
    & $NpmCmd run doctor
    $doctorExit = $LASTEXITCODE
  } finally {
    Pop-Location
  }
  if ($doctorExit -ne 0) {
    Stop-WithError "Environment doctor failed (exit $doctorExit). Fix the environment before launching."
  }
}

if ($PreflightOnly) {
  Write-Host "[six-hour] Preflight passed. No run was started (-PreflightOnly)."
  exit 0
}

$env:REPONIGHT_DATA_DIR = $EvidenceDir
$env:REPONIGHT_REPORTS_DIR = $ReportsDir
$env:REPONIGHT_WORKSPACE_DIR = $WorkspaceRoot

$hoursArg = $Hours.ToString([System.Globalization.CultureInfo]::InvariantCulture)
Write-Host "[six-hour] Starting the real daemon. Keep this terminal open and keep the computer awake."
Push-Location -LiteralPath $RepoRoot
try {
  & $NpxCmd tsx scripts/overnight-run.ts `
    --repo $Repo `
    --hours $hoursArg `
    --interval-seconds $IntervalSeconds `
    --max-fixes $MaxFixes `
    --max-issue-attempts $MaxIssueAttempts `
    --sonar-key $SonarKey `
    --daemon-id $DaemonId
  $daemonExit = $LASTEXITCODE
} finally {
  Pop-Location
}

Write-Host "[six-hour] Daemon exited with code $daemonExit at $((Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ'))."

if (-not $SkipVerify) {
  Write-Host "[six-hour] Running read-only evidence verification..."
  & $NodeCmd (Join-Path $EvidenceDir "verify-six-hour-run.mjs") --dir $EvidenceDir --daemon-id $DaemonId
  $verifyExit = $LASTEXITCODE
  if ($verifyExit -ne 0) {
    Write-Host "[six-hour] Verification did not pass. The run is NOT qualified; do not claim completion." -ForegroundColor Yellow
    exit $verifyExit
  }
  Write-Host "[six-hour] Verification passed for the recorded run." -ForegroundColor Green
}

exit $daemonExit
