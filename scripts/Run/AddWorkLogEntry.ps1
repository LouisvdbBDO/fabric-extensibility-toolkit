param(
    [string]$LogPath = (Join-Path $PSScriptRoot "..\..\docs\WORK_LOG.md"),
    [string]$Date = (Get-Date -Format "yyyy-MM-dd"),
    [string]$SessionTitle,
    [string[]]$Completed,
    [string[]]$Decisions,
    [string[]]$ActiveBlockers,
    [string[]]$NextActions,
    [switch]$OpenAfterWrite,
    [switch]$DryRun
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

function Format-BulletList {
    param([string[]]$Items)

    if ($null -eq $Items -or $Items.Count -eq 0) {
        return "- (none)"
    }

    return ($Items | ForEach-Object { "- $_" }) -join "`r`n"
}

if (-not (Test-Path -LiteralPath $LogPath)) {
    throw "Log file not found: $LogPath"
}

$content = Get-Content -LiteralPath $LogPath -Raw -Encoding UTF8
$templateHeader = "## Entry Template"
if ($content -notmatch [regex]::Escape($templateHeader)) {
    throw "Could not find '$templateHeader' section in log file."
}

$sessionTime = Get-Date -Format "HH:mm"
$sessionHeader = if ([string]::IsNullOrWhiteSpace($SessionTitle)) {
    "### Session $sessionTime"
} else {
    "### Session $sessionTime - $SessionTitle"
}

$sessionBlock = @"
$sessionHeader

#### Completed
$(Format-BulletList -Items $Completed)

#### Decisions
$(Format-BulletList -Items $Decisions)

#### Active Blockers
$(Format-BulletList -Items $ActiveBlockers)

#### Next Actions
$(Format-BulletList -Items $NextActions)
"@

$dateHeader = "## $Date"
$hasDateSection = $content -match "(?m)^##\s+$([regex]::Escape($Date))\s*$"

if ($hasDateSection) {
    $insertBlock = "`r`n$sessionBlock`r`n"
} else {
    $insertBlock = @"

$dateHeader

$sessionBlock
"@
}

$updated = $content -replace [regex]::Escape($templateHeader), ($insertBlock + "`r`n" + $templateHeader)

if ($DryRun) {
    Write-Host "[DryRun] Preview of appended block:"
    Write-Host "----------------------------------------"
    Write-Host $insertBlock
    Write-Host "----------------------------------------"
    return
}

Set-Content -LiteralPath $LogPath -Value $updated -Encoding UTF8
Write-Host "Work log updated: $LogPath"

if ($OpenAfterWrite) {
    Start-Process $LogPath | Out-Null
}
