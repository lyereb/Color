@echo off
setlocal DisableDelayedExpansion
set "WHACK_PACK_CONFIG=public\sdk.config.json"
set "WHACK_PACK_SOURCE=dist"
set "WHACK_PACK_TEST_SOURCE=dist-debug"
set "WHACK_PACK_TEST_ARCHIVE=release\Game-test.zip"
set "WHACK_PACK_ARCHIVE=release\Game.zip"
set "WHACK_PACK_TEST_ONLY=0"
if /i "%~1"=="--test-only" set "WHACK_PACK_TEST_ONLY=1"
if /i "%~2"=="--test-only" set "WHACK_PACK_TEST_ONLY=1"

set "WHACK_PACK_SELF=%~f0"
set "result=1"
pushd "%~dp0" || goto end

rem Build the test site separately so the production page has no sandbox entry.
call npm.cmd run build:debug || goto done
if "%WHACK_PACK_TEST_ONLY%"=="1" goto pack
call npm.cmd run build || goto done

:pack
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -Command "$parts = [IO.File]::ReadAllText($env:WHACK_PACK_SELF) -split '(?m)^:PACK_SCRIPT\r?$', 2; & ([scriptblock]::Create($parts[1]))"
set "result=%errorlevel%"

:done
popd
:end
if /i not "%~1"=="--no-pause" if /i not "%~2"=="--no-pause" pause
exit /b %result%

:PACK_SCRIPT
$ErrorActionPreference = 'Stop'

function Publish-File([string] $pending, [string] $destination) {
    if ([IO.File]::Exists($destination)) {
        [IO.File]::Replace($pending, $destination, [NullString]::Value)
    } else {
        [IO.File]::Move($pending, $destination)
    }
}

try {
    $configPath = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($env:WHACK_PACK_CONFIG)
    $packages = @(
        @{
            archive = $env:WHACK_PACK_TEST_ARCHIVE
            source = $env:WHACK_PACK_TEST_SOURCE
            api = 'https://api-test.whackgroup.com'
            wim = 'wss://api-test.whackgroup.com/im/ws'
            debugEnabled = $true
            includeAnalytics = $false
        }
        @{
            archive = $env:WHACK_PACK_ARCHIVE
            source = $env:WHACK_PACK_SOURCE
            api = 'https://api.whackgroup.com'
            wim = 'wss://api.whackgroup.com/ws'
            debugEnabled = $false
            includeAnalytics = $true
        }
    )
    if ($env:WHACK_PACK_TEST_ONLY -eq '1') { $packages = @($packages[0]) }
    foreach ($package in $packages) {
        $source = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($package.source)
        $package.index = Join-Path $source 'index.html'
        if (-not [IO.File]::Exists($package.index)) {
            throw "The release directory must contain index.html: $source"
        }
        $package.source = $source
        $prefix = $source.TrimEnd([char]'\') + '\'
        $archive = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($package.archive)
        if ([IO.Path]::GetExtension($archive) -ne '.zip' -or
            $archive.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) {
            throw "The output must be a .zip file outside the release directory: $archive"
        }
        if ([IO.Directory]::Exists($archive)) {
            throw "A directory is blocking the output ZIP: $archive"
        }
        $package.archive = $archive
    }
    if ($packages.Count -gt 1 -and $packages[0].archive -eq $packages[1].archive) {
        throw 'The test and production ZIP paths must be distinct.'
    }

    $rawConfig = Get-Content -LiteralPath $configPath -Raw -Encoding UTF8
    $config = $rawConfig | ConvertFrom-Json
    if ($config -isnot [PSCustomObject] -or -not $rawConfig.TrimStart().StartsWith('{')) {
        throw "The SDK configuration must be a JSON object: $configPath"
    }
    $version = '1.00'
    if ($null -ne $config.PSObject.Properties['version']) {
        $version = $config.version
    }
    if ($version -isnot [string] -or [string]::IsNullOrWhiteSpace($version)) {
        throw "Set a non-empty version string in $configPath"
    }
    $versionJson = (ConvertTo-Json -InputObject @{ version = $version.Trim() } -Compress) + [Environment]::NewLine

    Add-Type -AssemblyName 'System.IO.Compression', 'System.IO.Compression.FileSystem'
    $stamp = [Guid]::NewGuid().ToString('N')
    $utf8 = [Text.UTF8Encoding]::new($false)
    $analyticsUrl = 'https://h5-app.whackgroup.com/games/baidu.total.js'
    $analyticsTag = '<script src="' + $analyticsUrl + '"></script>'
    $analyticsPattern = [regex]::new(
        ('(?is)<!--.*?-->|<script(?=\s)(?:[^"''>]|"[^"]*"|''[^'']*'')*?\s+src\s*=\s*(?:"{0}"|''{0}''|{0}(?=[\s>]))[^>]*>\s*</script\s*>' -f
            [regex]::Escape($analyticsUrl)))
    try {
        foreach ($package in $packages) {
            $reader = [IO.StreamReader]::new($package.index, $utf8)
            try {
                $indexHtml = $reader.ReadToEnd()
                $indexEncoding = $reader.CurrentEncoding
            } finally {
                $reader.Dispose()
            }
            $packageHtml = $analyticsPattern.Replace($indexHtml, {
                param($match)
                if ($match.Value.StartsWith('<!--')) { return $match.Value }
                return ''
            })
            if ($package.includeAnalytics) {
                $closingTags = [regex]::Match($packageHtml, '(?i)</body\s*>\s*(?:</html\s*>\s*)?\z|</html\s*>\s*\z')
                $insertionPoint = $packageHtml.Length
                if ($closingTags.Success) { $insertionPoint = $closingTags.Index }
                $packageHtml = $packageHtml.Insert($insertionPoint, $analyticsTag)
            }
            $prefix = $package.source.TrimEnd([char]'\') + '\'
            $files = Get-ChildItem -LiteralPath $package.source -Recurse -File -Force | ForEach-Object {
                $entry = $_.FullName.Substring($prefix.Length).Replace('\', '/')
                @{ file = $_.FullName; entry = $entry }
            }

            [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($package.archive))
            $package.pending = "$($package.archive).$stamp.tmp"
            $config | Add-Member -NotePropertyName 'roomApiBaseUrl' -NotePropertyValue $package.api -Force
            $config | Add-Member -NotePropertyName 'roomWsUrl' -NotePropertyValue $package.wim -Force
            $config | Add-Member -NotePropertyName 'debugEnabled' -NotePropertyValue $package.debugEnabled -Force
            $configJson = (ConvertTo-Json -InputObject $config -Depth 100 -Compress) + [Environment]::NewLine
            $contents = @{ 'version.json' = $versionJson; 'sdk.config.json' = $configJson }
            if ($packageHtml -cne $indexHtml) { $contents['index.html'] = $packageHtml }
            $zip = [IO.Compression.ZipFile]::Open($package.pending, [IO.Compression.ZipArchiveMode]::Create)
            try {
                foreach ($file in $files) {
                    if (-not $contents.ContainsKey($file.entry)) {
                        [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                            $zip, $file.file, $file.entry, [IO.Compression.CompressionLevel]::Optimal)
                    }
                }
                foreach ($entry in $contents.Keys) {
                    $encoding = $utf8
                    if ($entry -eq 'index.html') { $encoding = $indexEncoding }
                    $writer = [IO.StreamWriter]::new($zip.CreateEntry($entry).Open(), $encoding)
                    try { $writer.Write($contents[$entry]) } finally { $writer.Dispose() }
                }
            } finally {
                $zip.Dispose()
            }
            $package.versionFile = Join-Path $package.source 'version.json'
            $package.pendingVersion = "$($package.versionFile).$stamp.tmp"
            [IO.File]::WriteAllText($package.pendingVersion, $versionJson, $utf8)
        }
        foreach ($package in $packages) {
            Publish-File $package.pendingVersion $package.versionFile
            Publish-File $package.pending $package.archive
        }
    } finally {
        foreach ($package in $packages) {
            if ($package.pending) { [IO.File]::Delete($package.pending) }
            if ($package.pendingVersion) { [IO.File]::Delete($package.pendingVersion) }
        }
    }
    Write-Output "Version $($version.Trim())"
    foreach ($package in $packages) {
        Write-Output "Package ready at $($package.archive) ($($package.api))"
    }
} catch {
    [Console]::Error.WriteLine("Packaging failed: $($_.Exception.Message)")
    exit 1
}
