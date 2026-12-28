param([switch]$LocalLauncher)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$package = Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw | ConvertFrom-Json
$version = [string]$package.version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Use a stable major.minor.patch version for a Windows release.' }
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $compiler)) { throw '.NET Framework C# compiler not found.' }
$buildParent = Join-Path $PSScriptRoot '.build'
$stage = Join-Path $buildParent ([Guid]::NewGuid().ToString('N'))
$payload = Join-Path $stage 'payload'
$dist = Join-Path $root 'dist'
New-Item -ItemType Directory -Path $payload, $dist -Force | Out-Null

# Shared brand asset used by the header, tray, launcher and setup.
$iconPath = Join-Path $root 'public/presence.ico'
if (-not (Test-Path -LiteralPath $iconPath)) { throw 'Run installer/brand.ps1 first.' }

$info = Join-Path $stage 'BuildInfo.cs'
@"
using System.Reflection;
[assembly: AssemblyTitle("Presence")]
[assembly: AssemblyProduct("Presence - Discord Rich Presence")]
[assembly: AssemblyCompany("xmanusaddy")]
[assembly: AssemblyVersion("$version.0")]
[assembly: AssemblyFileVersion("$version.0")]
internal static class BuildInfo { internal const string Version = "$version"; }
"@ | Set-Content -LiteralPath $info -Encoding UTF8

$refs = @('/r:System.Windows.Forms.dll','/r:System.Drawing.dll','/r:System.IO.Compression.dll',
          '/r:System.IO.Compression.FileSystem.dll','/r:Microsoft.CSharp.dll','/r:System.Web.Extensions.dll')
function Compile-Program([string]$source, [string]$output, [string[]]$extra = @()) {
    & $compiler /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 "/out:$output" "/win32icon:$iconPath" @refs @extra (Join-Path $PSScriptRoot $source) (Join-Path $PSScriptRoot 'InstallPaths.cs') $info
    if ($LASTEXITCODE -ne 0) { throw "Compilation failed: $source" }
}

# Explicit allowlist: personal data, Git history, logs, exports and secrets
# never enter the installer.
$files = @('package.json','README.md','CHANGELOG.md','LICENSE','server.js','discord-ipc.js','update-check.js','voice-pkce.js','tray.ps1',
           'public/index.html','public/style.css','public/app.js','public/presence.png','public/presence.ico')
foreach ($relative in $files) {
    $destination = Join-Path $payload $relative
    New-Item -ItemType Directory -Path (Split-Path -Parent $destination) -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $root $relative) -Destination $destination
}
Compile-Program 'Launcher.cs' (Join-Path $payload 'Presence.exe')
Compile-Program 'Uninstall.cs' (Join-Path $payload 'Uninstall.exe')
if ($LocalLauncher) {
    $local = Join-Path $root 'Presence.exe'
    Compile-Program 'Launcher.cs' $local @('/define:LOCAL_LAUNCHER')
    $check = Start-Process -FilePath $local -ArgumentList '--verify-local' -WindowStyle Hidden -Wait -PassThru
    if ($check.ExitCode -ne 0) { throw 'Local launcher verification failed. A compatible Node.js installation is required.' }
    Write-Host "Local launcher built and verified: $local"
}

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = Join-Path $stage 'payload.zip'
$stream = [IO.File]::Open($zip, [IO.FileMode]::CreateNew)
$archive = New-Object System.IO.Compression.ZipArchive($stream, [System.IO.Compression.ZipArchiveMode]::Create)
try {
    foreach ($relative in ($files + @('Presence.exe', 'Uninstall.exe'))) {
        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, (Join-Path $payload $relative), $relative, [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
    }
} finally { $archive.Dispose(); $stream.Dispose() }

$output = Join-Path $dist "Presence-Setup-$version-x64.exe"
Compile-Program 'Setup.cs' $output @("/resource:$zip,Presence.Payload",(Join-Path $PSScriptRoot 'ConfigMigration.cs'))
$verify = Start-Process -FilePath $output -ArgumentList '--verify-payload' -WindowStyle Hidden -Wait -PassThru
if ($verify.ExitCode -ne 0) { throw 'Embedded installer payload verification failed.' }
$migrationTest = Join-Path $stage 'MigrationTest.exe'
Compile-Program 'MigrationTest.cs' $migrationTest @((Join-Path $PSScriptRoot 'ConfigMigration.cs'))
$fixture = Join-Path $stage 'migration-test'
$migrationCheck = Start-Process -FilePath $migrationTest -ArgumentList ('"{0}"' -f $fixture) -WindowStyle Hidden -Wait -PassThru
if ($migrationCheck.ExitCode -ne 0) { throw 'Configuration migration verification failed.' }
Write-Host 'Configuration migration verified: original preserved, no overwrite, invalid exports rejected.'
$hash = (Get-FileHash -LiteralPath $output -Algorithm SHA256).Hash.ToLowerInvariant()
"$hash  $(Split-Path -Leaf $output)" | Set-Content -LiteralPath "$output.sha256" -Encoding ascii
Write-Host "Installer built and verified: $output"
