@echo off
setlocal
pushd "%~dp0" || exit /b 1
set "result=1"
set "COLOR_TRIAL_BUILD=build"
set "COLOR_TRIAL_DIST=dist"
set "COLOR_TRIAL_ARCHIVE=Color-solo.zip"
if /i "%~1"=="--production" goto production
if /i "%~2"=="--production" goto production
goto build

:production
set "COLOR_TRIAL_BUILD=build:release"
set "COLOR_TRIAL_DIST=dist-release"
set "COLOR_TRIAL_ARCHIVE=Color-solo-production.zip"

:build
call npm.cmd run %COLOR_TRIAL_BUILD% || goto done
set "COLOR_TRIAL_PACK_SELF=%~f0"
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -Command "$parts = [IO.File]::ReadAllText($env:COLOR_TRIAL_PACK_SELF) -split '(?m)^:PACK_SCRIPT\r?$', 2; & ([scriptblock]::Create($parts[1]))"
set "result=%errorlevel%"

:done
popd
if /i not "%~1"=="--no-pause" if /i not "%~2"=="--no-pause" pause
exit /b %result%

:PACK_SCRIPT
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName 'System.IO.Compression', 'System.IO.Compression.FileSystem'
$source = (Resolve-Path -LiteralPath $env:COLOR_TRIAL_DIST).Path
$prefix = $source.TrimEnd([char]'\') + '\'
$release = (New-Item -ItemType Directory -Path 'release' -Force).FullName
$archive = Join-Path $release $env:COLOR_TRIAL_ARCHIVE
$pending = "$archive.$([Guid]::NewGuid().ToString('N')).tmp"

try {
    $zip = [IO.Compression.ZipFile]::Open($pending, [IO.Compression.ZipArchiveMode]::Create)
    try {
        Get-ChildItem -LiteralPath $source -File -Recurse | ForEach-Object {
            $entry = $_.FullName.Substring($prefix.Length).Replace('\', '/')
            [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $_.FullName, $entry)
        }
    } finally {
        $zip.Dispose()
    }
    if ([IO.File]::Exists($archive)) {
        [IO.File]::Replace($pending, $archive, [NullString]::Value)
    } else {
        [IO.File]::Move($pending, $archive)
    }
    Write-Output "Package ready at $archive"
} finally {
    [IO.File]::Delete($pending)
}
