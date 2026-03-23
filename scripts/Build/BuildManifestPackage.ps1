param (
    #Indicates if the files should be validated before building the package
    [boolean]$ValidateFiles = $false,
    [string]$Environment = "dev"
)

Write-Host "Building Nuget Package ..."

################################################
# Load environment variables from .env file
################################################
$envFile = Join-Path $PSScriptRoot "..\..\Workload\.env.$Environment"
if (-not (Test-Path $envFile)) {
    Write-Error "Environment file not found at $envFile. Please run SetupWorkload.ps1 first or specify a valid environment (dev, test, prod)."
    exit 1
}

# Parse .env file into hashtable
$envVars = @{}
Get-Content $envFile | ForEach-Object {
    if ($_ -match '^([^#=]+)=(.*)$') {
        $key = $matches[1].Trim()
        $value = $matches[2].Trim()
        $envVars[$key] = $value
    }
}

Write-Host "Loaded environment variables from $envFile ($Environment environment)"

################################################
# Copy template files to temp directory and replace variables
################################################
$templatePath = Join-Path $PSScriptRoot "..\..\Workload\Manifest"
# Use a unique system temp folder to avoid file locking issues
$guid = [Guid]::NewGuid().ToString()
$tempPath = Join-Path ([System.IO.Path]::GetTempPath()) "Fabric_Manifest_Build_$guid"
$outputDir = Join-Path $PSScriptRoot "..\..\build\Manifest\"

Write-Host "Using temporary directory: $tempPath"
New-Item -ItemType Directory -Path $tempPath -Force | Out-Null
New-Item -ItemType Directory -Path $outputDir -Force | Out-Null
$outputDir = (Resolve-Path $outputDir).Path


Write-Host "Copying template files from $templatePath to $tempPath"

# Copy all template files to temp directory
Copy-Item -Path "$templatePath\*" -Destination $tempPath -Recurse -Force

# Check if assets folder exists and report
$assetsPath = Join-Path $tempPath "assets"
if (Test-Path $assetsPath) {
    $assetFiles = Get-ChildItem -Path $assetsPath -Recurse -File
    Write-Host "Copied $($assetFiles.Count) asset files (images, etc.) without modification"
}

# Move all JSON and XML files from items subdirectories to root temp directory
# Only process items that are configured in ITEM_NAMES environment variable
$itemsPath = Join-Path $tempPath "items"
if (Test-Path $itemsPath) {
    # Parse ITEM_NAMES from environment variables (comma-separated list)
    $configuredItems = @()
    if ($envVars.ContainsKey('ITEM_NAMES')) {
        $configuredNames = $envVars['ITEM_NAMES'] -split ',' | ForEach-Object { $_.Trim() } | Where-Object { -not [string]::IsNullOrWhiteSpace($_) }
        foreach ($itemName in $configuredNames) {
            $configuredItems += $itemName
            if (-not $itemName.EndsWith('Item')) {
                $configuredItems += ($itemName + 'Item')
            }
        }
        $configuredItems = $configuredItems | Select-Object -Unique
        Write-Host "Configured item folders from ITEM_NAMES: $($configuredItems -join ', ')"
    } else {
        Write-Warning "ITEM_NAMES not found in environment variables. No items will be processed."
    }
    
    if ($configuredItems.Count -gt 0) {
        $itemFiles = Get-ChildItem -Path $itemsPath -Recurse -Include "*.json", "*.xml" | Where-Object { $_.FullName -notlike "*\ItemDefinition\*" }
        
        # Filter to only include configured items
        $filteredItemFiles = $itemFiles | Where-Object {
            $itemFolderName = Split-Path (Split-Path $_.FullName -Parent) -Leaf
            $configuredItems -contains $itemFolderName
        }
        
        if ($filteredItemFiles.Count -gt 0) {
            Write-Host "Moving $($filteredItemFiles.Count) item configuration files to root directory (from configured items only)..."
            
            foreach ($itemFile in $filteredItemFiles) {
                $destinationPath = Join-Path $tempPath $itemFile.Name
                
                # Handle duplicate names by adding item folder name as prefix
                if (Test-Path $destinationPath) {
                    $itemFolderName = Split-Path (Split-Path $itemFile.FullName -Parent) -Leaf
                    $destinationPath = Join-Path $tempPath "$itemFolderName$($itemFile.Name)"
                    Write-Host "  Renaming $($itemFile.Name) to $itemFolderName$($itemFile.Name) to avoid conflicts"
                }
                
                Move-Item -Path $itemFile.FullName -Destination $destinationPath
                Write-Host "  Moved $($itemFile.Name) to root directory"
            }
        } else {
            Write-Host "No item configuration files found for configured items: $($configuredItems -join ', ')"
        }
    }
}

# Process all XML, JSON, and nuspec files to replace placeholders
# Include asset JSON files (like translations.json) but exclude binary files (images, etc.)
$filesToProcess = Get-ChildItem -Path $tempPath -Recurse -Include "*.xml", "*.json", "*.nuspec"

Write-Host "Processing $($filesToProcess.Count) files for variable replacement..."
Write-Host "Binary files (images, etc.) will be copied without modification."

foreach ($file in $filesToProcess) {
    $content = Get-Content $file.FullName -Raw -Encoding UTF8
    $originalContent = $content
    
    # Single-pass replacement: match all {{KEY}} tokens and substitute from envVars.
    $content = [regex]::Replace($content, '\{\{(\w+)\}\}', {
        param($match)
        $key = $match.Groups[1].Value
        # Keep MANIFEST_FOLDER unchanged in nuspec files to avoid path issues.
        if ($key -eq 'MANIFEST_FOLDER' -and $file.Extension -eq '.nuspec') {
            return $match.Value
        }
        if ($key -eq 'MANIFEST_FOLDER') {
            Write-Host "  Replaced {{MANIFEST_FOLDER}} with $tempPath in $($file.Name)"
            return $tempPath
        }
        # WORKLOAD_ID is an alias for WORKLOAD_NAME
        if ($key -eq 'WORKLOAD_ID' -and $envVars.ContainsKey('WORKLOAD_NAME')) {
            Write-Host "  Replaced {{WORKLOAD_ID}} with $($envVars['WORKLOAD_NAME']) in $($file.Name)"
            return $envVars['WORKLOAD_NAME']
        }
        if ($envVars.ContainsKey($key)) {
            Write-Host "  Replaced {{$key}} with $($envVars[$key]) in $($file.Name)"
            return $envVars[$key]
        }
        return $match.Value  # leave unknown tokens untouched
    })
    
    # Only write if content changed
    if ($content -ne $originalContent) {
        Set-Content -Path $file.FullName -Value $content -Encoding UTF8
    }
}

################################################
# Validate processed files if requested
################################################
if($ValidateFiles -eq $true) {
    Write-Output "Validating processed configuration files..."
    $ScriptsDir = Join-Path $PSScriptRoot "Manifest\ValidationScripts"

    & "$ScriptsDir\RemoveErrorFile.ps1" -outputDirectory $ScriptsDir
    & "$ScriptsDir\ManifestValidator.ps1" -inputDirectory $tempPath -inputXml "WorkloadManifest.xml" -inputXsd "WorkloadDefinition.xsd" -outputDirectory $ScriptsDir
    & "$ScriptsDir\ItemManifestValidator.ps1" -inputDirectory $tempPath -inputXsd "ItemDefinition.xsd" -workloadManifest "WorkloadManifest.xml" -outputDirectory $ScriptsDir

    $validationErrorFile = Join-Path $ScriptsDir "ValidationErrors.txt"
    if (Test-Path $validationErrorFile) {
        Write-Host "Validation errors found. See $validationErrorFile"
        Get-Content $validationErrorFile | Write-Host
        exit 1
    }
    Write-Host "Validation completed successfully" -ForegroundColor Green
}

################################################
# Build the current nuget package
################################################
$nugetPath = Join-Path $PSScriptRoot "..\..\Workload\node_modules\nuget-bin\nuget.exe"
$nuspecPath = Join-Path $tempPath "ManifestPackage.nuspec"
$nuspecPath = (Resolve-Path $nuspecPath).Path



Write-Host "Using configuration in $outputDir"

if (-not (Test-Path $nugetPath)) {
    Write-Host "Nuget executable not found at $nugetPath will run npm install to get it."
    $workloadDir = Join-Path $PSScriptRoot "..\..\Workload"
    try {
        Push-Location $workloadDir
        npm install
    } finally {
        Pop-Location
    }
}

$nugetPath = (Resolve-Path $nugetPath).Path

# $IsWindows is not available in all PowerShell hosts; detect OS explicitly.
$isWindowsOs = [System.Runtime.InteropServices.RuntimeInformation]::IsOSPlatform(
    [System.Runtime.InteropServices.OSPlatform]::Windows
)

if($isWindowsOs){
    & $nugetPath pack $nuspecPath -OutputDirectory $outputDir -Verbosity detailed
} else {
    # On Mac and Linux, we need to use mono to run the script
    # alternatively, we could use dotnet tool if available
    # nuget pack $nuspecFile -OutputDirectory $outputDir -Verbosity detailed 2>&1   
    mono $nugetPath pack $nuspecPath -OutputDirectory $outputDir -Verbosity detailed
}

if ($LASTEXITCODE -ne 0) {
    Write-Error "NuGet pack failed with exit code $LASTEXITCODE. Manifest package was not generated."
    exit $LASTEXITCODE
}

Write-Host "✅ Created the new ManifestPackage in $outputDir." -ForegroundColor Blue

# Cleanup temp directory
if (Test-Path $tempPath) {
    Write-Host "Cleaning up temporary directory..."
    Remove-Item $tempPath -Recurse -Force -ErrorAction SilentlyContinue
}

