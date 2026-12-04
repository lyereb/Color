@echo off
setlocal
pushd "%~dp0" || exit /b 1
set "result=1"
call npm.cmd run build || goto done
set "COLOR_TRIAL_PACK_SELF=%~f0"
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -Command "$parts = [IO.File]::ReadAllText($env:COLOR_TRIAL_PACK_SELF) -split '(?m)^:PACK_SCRIPT\r?$', 2; & ([scriptblock]::Create($parts[1]))"
set "result=%errorlevel%"

:done
popd
if /i not "%~1"=="--no-pause" pause
exit /b %result%

:PACK_SCRIPT
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName 'System.IO.Compression', 'System.IO.Compression.FileSystem'
$source = (Resolve-Path 'dist').Path
$prefix = $source.TrimEnd([char]'\') + '\'
$release = (New-Item -ItemType Directory -Path 'release' -Force).FullName
$archive = Join-Path $release 'Color-solo.zip'
$pending = Join-Path $release ('Color-solo-' + [Guid]::NewGuid().ToString('N') + '.zip')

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
