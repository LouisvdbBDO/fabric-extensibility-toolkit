################################################
# Make sure Manifest is built
################################################
# Not needed any more as this is now build as part of the nmp start commands 

################################################
# Starting the DevServer
################################################
Write-Host ""
Write-Host "Starting the DevServer ..."
$workloadDir = Join-Path $PSScriptRoot "..\..\Workload"

if (-not (Test-Path $workloadDir)) {
    Write-Error "Workload directory not found: $workloadDir"
    exit 1
}

if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
    Write-Error "npm is not available in PATH. Install Node.js and reopen the terminal."
    exit 1
}

Push-Location $workloadDir
try {
    # If running in Codespaces, use the low memory version by default to prevent OOM errors
    if ($env:CODESPACES -eq "true") {
        Write-Host "Running in Codespace environment - using low memory configuration to prevent OOM errors"
        $env:NODE_ENV = "codespace"
        npm run start:codespace
    } else {
        # Use regular start for non-codespace environments
        npm start
    }
} finally {
    Pop-Location
}
