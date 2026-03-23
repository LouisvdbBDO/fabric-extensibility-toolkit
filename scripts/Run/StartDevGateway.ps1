param (
    # Accept bool, string, or numeric forms to avoid fragile CLI argument conversion issues.
    [object]$InteractiveLogin = $true
)

function Convert-ToBoolean {
    param(
        [Parameter(Mandatory = $true)]
        [object]$Value,
        [bool]$Default = $true
    )

    if ($null -eq $Value) {
        return $Default
    }

    if ($Value -is [bool]) {
        return $Value
    }

    if ($Value -is [int] -or $Value -is [long]) {
        return [int64]$Value -ne 0
    }

    $text = $Value.ToString().Trim().ToLowerInvariant()
    switch ($text) {
        { $_ -in @('true', 't', '1', 'yes', 'y', 'on') } { return $true }
        { $_ -in @('false', 'f', '0', 'no', 'n', 'off', '') } { return $false }
        default {
            Write-Warning "Unrecognized value for -InteractiveLogin ('$Value'). Falling back to default: $Default"
            return $Default
        }
    }
}

$interactiveLoginEnabled = Convert-ToBoolean -Value $InteractiveLogin -Default $true

function Invoke-FallbackManifestBuild {
    $repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
    $envFile = Join-Path $repoRoot "Workload\.env.dev"
    $templatePath = Join-Path $repoRoot "Workload\Manifest"
    $outputDir = Join-Path $repoRoot "build\Manifest"
    $nugetPath = (Resolve-Path (Join-Path $repoRoot "Workload\node_modules\nuget-bin\nuget.exe")).Path

    $envVars = @{}
    Get-Content $envFile | ForEach-Object {
        if ($_ -match '^([^#=]+)=(.*)$') {
            $envVars[$matches[1].Trim()] = $matches[2].Trim()
        }
    }

    $tempPath = Join-Path ([System.IO.Path]::GetTempPath()) ("Fabric_Manifest_Build_Fallback_{0}" -f [Guid]::NewGuid())
    New-Item -ItemType Directory -Path $tempPath -Force | Out-Null
    New-Item -ItemType Directory -Path $outputDir -Force | Out-Null
    Copy-Item -Path "$templatePath\*" -Destination $tempPath -Recurse -Force

    $itemsPath = Join-Path $tempPath "items"
    if ((Test-Path $itemsPath) -and $envVars.ContainsKey('ITEM_NAMES')) {
        $configuredNames = $envVars['ITEM_NAMES'] -split ',' | ForEach-Object { $_.Trim() } | Where-Object { -not [string]::IsNullOrWhiteSpace($_) }
        $configuredItems = @()
        foreach ($itemName in $configuredNames) {
            $configuredItems += $itemName
            if (-not $itemName.EndsWith('Item')) {
                $configuredItems += ($itemName + 'Item')
            }
        }
        $configuredItems = $configuredItems | Select-Object -Unique

        $itemFiles = Get-ChildItem -Path $itemsPath -Recurse -Include "*.json", "*.xml" | Where-Object { $_.FullName -notlike "*\ItemDefinition\*" }
        $filteredItemFiles = $itemFiles | Where-Object {
            $itemFolderName = Split-Path (Split-Path $_.FullName -Parent) -Leaf
            $configuredItems -contains $itemFolderName
        }

        foreach ($itemFile in $filteredItemFiles) {
            $destinationPath = Join-Path $tempPath $itemFile.Name
            if (Test-Path $destinationPath) {
                $itemFolderName = Split-Path (Split-Path $itemFile.FullName -Parent) -Leaf
                $destinationPath = Join-Path $tempPath ("{0}{1}" -f $itemFolderName, $itemFile.Name)
            }
            Move-Item -Path $itemFile.FullName -Destination $destinationPath -Force
        }
    }

    $filesToProcess = Get-ChildItem -Path $tempPath -Recurse -Include "*.xml", "*.json", "*.nuspec"
    foreach ($file in $filesToProcess) {
        $content = Get-Content $file.FullName -Raw -Encoding UTF8
        foreach ($key in $envVars.Keys) {
            $placeholder = "{{{{{0}}}}}" -f $key
            if ($content -match [regex]::Escape($placeholder)) {
                $content = $content.Replace($placeholder, $envVars[$key])
            }
        }
        Set-Content -Path $file.FullName -Value $content -Encoding UTF8
    }

    $nuspecPath = Join-Path $tempPath "ManifestPackage.nuspec"
    & $nugetPath pack $nuspecPath -OutputDirectory $outputDir -Verbosity detailed
    if ($LASTEXITCODE -ne 0) {
        Write-Error "Fallback manifest package build failed with exit code $LASTEXITCODE"
        exit $LASTEXITCODE
    }
}

################################################
# Make sure Manifest is built
################################################
# Run BuildManifestPackage.ps1 with absolute path
$buildManifestPackageScript = Join-Path $PSScriptRoot "..\Build\BuildManifestPackage.ps1"
if (Test-Path $buildManifestPackageScript) {
    $buildManifestPackageScript = (Resolve-Path $buildManifestPackageScript).Path
    & $buildManifestPackageScript
    $buildSucceeded = $?
    if (-not $buildSucceeded) {
        Write-Warning "Primary manifest build failed. Retrying with fallback pack flow..."
        Invoke-FallbackManifestBuild
        $buildSucceeded = $true
    }

    if ($buildSucceeded) {
        # Clear stale non-zero native exit code from the failed primary build.
        $global:LASTEXITCODE = 0
    }
} else {
    Write-Host "BuildManifestPackage.ps1 not found at $buildManifestPackageScript"
    exit 1
}

################################################
# Starting the Frontend
################################################
$fileExe = ""
$isWindowsOs = [System.Runtime.InteropServices.RuntimeInformation]::IsOSPlatform(
    [System.Runtime.InteropServices.OSPlatform]::Windows
)

if($isWindowsOs) { 
    $fileExe = Join-Path $PSScriptRoot "..\..\tools\DevGateway\Microsoft.Fabric.Workload.DevGateway.exe"
} else { 
    $fileExe = Join-Path $PSScriptRoot "..\..\tools\DevGateway\Microsoft.Fabric.Workload.DevGateway.dll"
}

$CONFIGURATIONFILE = Resolve-Path -Path (Join-Path $PSScriptRoot "..\..\build\DevGateway\workload-dev-mode.json")
$CONFIGURATIONFILE = $CONFIGURATIONFILE.Path
Write-Host "DevGateway used: $fileExe"
Write-Host "Configuration file used: $CONFIGURATIONFILE"

if (-not (Test-Path $fileExe)) {
    Write-Error "DevGateway executable not found at $fileExe. Run scripts/Setup/DownloadDevGateway.ps1 first."
    exit 1
}

$token = ""
# When InteractiveLogin is false, always use az commands for authentication
if (-not $interactiveLoginEnabled -or $env:CODESPACES -eq "true" -or $IsMacOS) {
    Write-Host "Using non-interactive authentication via az CLI..." -ForegroundColor Green
    
    # Check if already logged in
    $account = az account show 2>$null
    if (-not $account) {
        Write-Host "Not logged in. You need to perform az login..." -ForegroundColor Red
        az config set core.login_experience_v2=off | Out-Null
        $fabricTentanID = Read-Host "Enter your Fabric tenant id"
        az login -t $fabricTentanID --allow-no-subscriptions --use-device-code | Out-Null
    }

    $token = az account get-access-token --scope https://analysis.windows.net/powerbi/api/.default --query accessToken -o tsv
    if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($token)) {
        Write-Error "Failed to retrieve a Fabric access token via az CLI. Please run: az login"
        exit 1
    }

    Write-Host "Successfully obtained access token via az CLI" -ForegroundColor Green
}
$config = Get-Content -Path $CONFIGURATIONFILE -Raw | ConvertFrom-Json 
$manifestPackageFilePath = $config.ManifestPackageFilePath 
$devWorkspaceId = $config.WorkspaceGuid 
$logLevel = "Information"

if (-not (Test-Path $manifestPackageFilePath)) {
    Write-Error "Manifest package not found at $manifestPackageFilePath. Manifest build may have failed."
    exit 1
}


if($isWindowsOs) { 
    if ($interactiveLoginEnabled -and [string]::IsNullOrEmpty($token)) {
        # Use interactive mode only when explicitly requested and no token available
        Write-Host "Starting DevGateway in interactive mode..." -ForegroundColor Green
        & $fileExe -DevMode:LocalConfigFilePath $CONFIGURATIONFILE
    } else {
        # Use token-based authentication
        Write-Host "Starting DevGateway with token-based authentication..." -ForegroundColor Green
        & $fileExe -LogLevel $logLevel -DevMode:UserAuthorizationToken $token -DevMode:ManifestPackageFilePath $manifestPackageFilePath -DevMode:WorkspaceGuid $devWorkspaceId
    }
} else {   
    # Check if we're on ARM64 Mac and need x64 runtime
    $arch = uname -m
    if ($arch -eq "arm64") {
        $x64DotnetPath = "/usr/local/share/dotnet/x64/dotnet"
        if (Test-Path $x64DotnetPath) {
            Write-Host "Using x64 .NET runtime for ARM64 Mac compatibility..." -ForegroundColor Yellow
            & $x64DotnetPath $fileExe -LogLevel $logLevel -DevMode:UserAuthorizationToken $token -DevMode:ManifestPackageFilePath $manifestPackageFilePath -DevMode:WorkspaceGuid $devWorkspaceId
        } else {
            Write-Host "ERROR: This application requires x64 .NET runtime, but you're on ARM64 Mac." -ForegroundColor Red
            Write-Host "Please install x64 .NET 8 Runtime from: https://dotnet.microsoft.com/download/dotnet/8.0" -ForegroundColor Red
            Write-Host "Make sure to download the x64 version (not ARM64)." -ForegroundColor Red
            exit 1
        }
    } else {
        & dotnet $fileExe -LogLevel $logLevel -DevMode:UserAuthorizationToken $token -DevMode:ManifestPackageFilePath $manifestPackageFilePath -DevMode:WorkspaceGuid $devWorkspaceId
    }
}