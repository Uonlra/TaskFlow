$ErrorActionPreference = 'Stop'

function Invoke-Checked {
    param([string]$Executable, [string[]]$Arguments)

    & $Executable @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "$([IO.Path]::GetFileName($Executable)) exited with code $LASTEXITCODE."
    }
}

function Get-Download {
    param([string]$Url, [string]$Destination)

    Invoke-Checked 'curl.exe' @('--fail', '--location', '--silent', '--show-error', '--retry', '2',
        '--connect-timeout', '20', '--speed-limit', '1024', '--speed-time', '30', '--max-time', '600',
        '--output', $Destination, $Url)
}

function Get-Sha256 {
    param([string]$Path)

    $stream = [IO.File]::OpenRead($Path)
    $sha256 = [Security.Cryptography.SHA256]::Create()
    try {
        [BitConverter]::ToString($sha256.ComputeHash($stream)).Replace('-', '')
    } finally {
        $sha256.Dispose()
        $stream.Dispose()
    }
}

function Assert-Sha256 {
    param([string]$Path, [string]$Expected)

    if ($Expected -notmatch '^[a-fA-F0-9]{64}$' -or (Get-Sha256 $Path) -ne $Expected) {
        throw "SHA-256 check failed for $([IO.Path]::GetFileName($Path))."
    }
}

function Install-Node {
    param([string]$Version, [string]$Directory, [string]$Scratch)

    $archiveName = "node-v$Version-win-x64.zip"
    $archive = Join-Path $Scratch $archiveName
    $checksums = Join-Path $Scratch 'SHASUMS256.txt'
    $release = "https://nodejs.org/dist/v$Version"

    Write-Host "Downloading Node.js $Version..."
    Get-Download "$release/$archiveName" $archive
    Get-Download "$release/SHASUMS256.txt" $checksums
    $entry = Get-Content -LiteralPath $checksums | Where-Object { $_.EndsWith("  $archiveName") }
    Assert-Sha256 $archive (($entry -split '\s+')[0])
    New-Item -Path $Directory -ItemType Directory -Force | Out-Null
    Invoke-Checked 'tar.exe' @('-xf', $archive, '-C', $Directory, '--strip-components', '1')
}

$windowsArch = $env:PROCESSOR_ARCHITECTURE
if ($env:PROCESSOR_ARCHITEW6432) { $windowsArch = $env:PROCESSOR_ARCHITEW6432 }
if ($env:OS -ne 'Windows_NT' -or $windowsArch -ne 'AMD64') {
    throw 'Run this setup on Windows x64.'
}

$root = Split-Path -Parent $PSScriptRoot
$tools = Join-Path $root '.taskflow-tools'
$scratch = Join-Path $tools ([guid]::NewGuid().ToString('N'))
$setupLock = $null
Push-Location -LiteralPath $root
try {
    New-Item -Path $tools -ItemType Directory -Force | Out-Null
    $setupLock = [IO.File]::Open((Join-Path $tools 'setup.lock'), 'OpenOrCreate', 'Write', 'None')
    $package = Get-Content -Raw -LiteralPath 'package.json' | ConvertFrom-Json
    $packageManager = [regex]::Match($package.packageManager, '^pnpm@(\d+\.\d+\.\d+)$')
    if (-not $packageManager.Success) { throw 'package.json must specify an exact pnpm version.' }
    $pnpmVersion = $packageManager.Groups[1].Value
    $nodeVersion = '24.22.3'
    $nodeDirectoryName = "node-$nodeVersion"
    $pnpmDirectoryName = "pnpm-$pnpmVersion"
    $nodeDirectory = Join-Path $tools $nodeDirectoryName
    $node = Join-Path $nodeDirectory 'node.exe'
    $npm = Join-Path $nodeDirectory 'npm.cmd'
    $pnpmDirectory = Join-Path $tools $pnpmDirectoryName
    $pnpmCliRelative = 'node_modules\pnpm\bin\pnpm.cjs'
    $pnpmCli = Join-Path $pnpmDirectory $pnpmCliRelative
    $pnpm = Join-Path $tools 'pnpm.cmd'

    New-Item -Path $scratch -ItemType Directory -Force | Out-Null
    if (-not (Test-Path -LiteralPath $node -PathType Leaf) -or -not (Test-Path -LiteralPath $npm -PathType Leaf)) {
        Install-Node $nodeVersion $nodeDirectory $scratch
    }
    if ((Invoke-Checked $node @('--version')) -ne "v$nodeVersion") {
        throw "Unexpected Node.js version in $nodeDirectory."
    }

    if (-not (Test-Path -LiteralPath $pnpmCli -PathType Leaf)) {
        Write-Host "Installing pnpm $pnpmVersion..."
        Invoke-Checked $npm @('install', '--prefix', $pnpmDirectory, '--cache', (Join-Path $tools 'npm-cache'),
            '--no-save', '--ignore-scripts', '--no-audit', '--no-fund', "pnpm@$pnpmVersion")
    }
    if ((Invoke-Checked $node @($pnpmCli, '--version')) -ne $pnpmVersion) {
        throw "Unexpected pnpm version in $pnpmDirectory."
    }

    @(
        '@echo off'
        'setlocal'
        ('set "PATH=%~dp0{0};%~dp0;%PATH%"' -f $nodeDirectoryName)
        ('"%~dp0{0}\node.exe" "%~dp0{1}\{2}" %*' -f $nodeDirectoryName, $pnpmDirectoryName, $pnpmCliRelative)
        'exit /b %ERRORLEVEL%'
    ) | Set-Content -LiteralPath $pnpm -Encoding Ascii

    Write-Host 'Installing dependencies from pnpm-lock.yaml...'
    # The Windows x64 SQLite binding ships prebuilt. The generic postinstall tries to rebuild it with MSVC.
    Invoke-Checked $pnpm @('install', '--frozen-lockfile', '--ignore-scripts', '--prefer-offline', '--prod=false',
        '--store-dir', (Join-Path $root '.pnpm-store'), '--config.confirm-modules-purge=false', '--reporter=append-only')

    $electronDirectory = Join-Path $root 'node_modules\electron'
    $electronPackage = Get-Content -Raw -LiteralPath (Join-Path $electronDirectory 'package.json') | ConvertFrom-Json
    $electronVersion = $electronPackage.version
    $electronDist = Join-Path $electronDirectory 'dist'
    $electronExe = Join-Path $electronDist 'electron.exe'
    $electronPathFile = Join-Path $electronDirectory 'path.txt'
    $installedElectronVersion = Get-Content -Raw -LiteralPath (Join-Path $electronDist 'version') -ErrorAction SilentlyContinue
    if (-not (Test-Path -LiteralPath $electronExe -PathType Leaf) -or
        -not (Test-Path -LiteralPath $electronPathFile -PathType Leaf) -or
        "$installedElectronVersion".Trim() -ne $electronVersion) {
        $archiveName = "electron-v$electronVersion-win32-x64.zip"
        $cache = Join-Path $root 'dist\electron-cache'
        $cachedArchive = Join-Path $cache $archiveName
        $checksums = Get-Content -Raw -LiteralPath (Join-Path $electronDirectory 'checksums.json') | ConvertFrom-Json
        $expectedHash = $checksums.$archiveName
        if (-not (Test-Path -LiteralPath $cachedArchive -PathType Leaf) -or
            (Get-Sha256 $cachedArchive) -ne $expectedHash) {
            Write-Host "Downloading Electron $electronVersion..."
            $download = Join-Path $scratch $archiveName
            Get-Download "https://github.com/electron/electron/releases/download/v$electronVersion/$archiveName" $download
            Assert-Sha256 $download $expectedHash
            New-Item -Path $cache -ItemType Directory -Force | Out-Null
            Move-Item -LiteralPath $download -Destination $cachedArchive -Force
        }
        if (Test-Path -LiteralPath $electronPathFile -PathType Leaf) { Remove-Item -LiteralPath $electronPathFile }
        New-Item -Path $electronDist -ItemType Directory -Force | Out-Null
        Invoke-Checked 'tar.exe' @('-xf', $cachedArchive, '-C', $electronDist)
        Set-Content -LiteralPath $electronPathFile -Value 'electron.exe' -NoNewline -Encoding Ascii
    }

    Write-Host 'Checking the prebuilt SQLite binding with Node.js...'
    $sqliteCheck = @'
const Database = require('better-sqlite3-multiple-ciphers');
const db = new Database(':memory:');
try {
    db.pragma('cipher = sqlcipher');
    if (db.pragma('cipher', { simple: true }) !== 'sqlcipher') {
        throw new Error('Could not enable SQLCipher');
    }
    db.prepare('select 1').get();
} finally {
    db.close();
}
'@
    Invoke-Checked $node @('-e', $sqliteCheck)

    Write-Host 'Desktop dependencies installed.'
    Write-Host 'To start TaskFlow manually, run .\.taskflow-tools\pnpm.cmd desktop:preview'
} catch {
    [Console]::Error.WriteLine("TaskFlow setup failed. $($_.Exception.Message)")
    exit 1
} finally {
    if (Test-Path -LiteralPath $scratch -PathType Container) {
        $resolvedScratch = (Resolve-Path -LiteralPath $scratch).Path
        $resolvedTools = (Resolve-Path -LiteralPath $tools).Path
        if ([IO.Path]::GetDirectoryName($resolvedScratch) -eq $resolvedTools) {
            Remove-Item -LiteralPath $resolvedScratch -Recurse -Force
        }
    }
    Pop-Location
    if ($setupLock) { $setupLock.Dispose() }
}
