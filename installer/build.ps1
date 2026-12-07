# Compiles Setup.exe and Uninstall.exe with the C# compiler that ships with Windows
# (.NET Framework 4.x csc.exe) - no downloads, no Visual Studio. Windows PowerShell 5.1. ASCII only.
#
#   powershell -File installer\build.ps1 [-OutDir <folder>] [-Icon <app\icon.ico>]
#
# The icon is embedded twice: as the exe's own icon (/win32icon) and as a resource for the
# window header. The version (app\version.py) goes into the exe's file properties.

param(
  [string]$OutDir = '',
  [string]$Icon = ''
)

$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$repo = Split-Path -Parent $here
if (-not $OutDir) { $OutDir = Join-Path $repo 'build\installer' }
if (-not $Icon) { $Icon = Join-Path $repo 'app\icon.ico' }

$csc = Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $csc)) { $csc = Join-Path $env:SystemRoot 'Microsoft.NET\Framework\v4.0.30319\csc.exe' }
if (-not (Test-Path -LiteralPath $csc)) { Write-Host 'FAILED: csc.exe (.NET Framework 4) not found'; exit 1 }
if (-not (Test-Path -LiteralPath $Icon)) { Write-Host "FAILED: icon not found: $Icon"; exit 1 }

$ver = '0.0.0'
$verText = [System.IO.File]::ReadAllText((Join-Path $repo 'app\version.py'))
if ($verText -match 'VERSION\s*=\s*"([0-9.]+)"') { $ver = $Matches[1] }
$v4 = (@($ver.Split('.')) + @('0', '0', '0'))[0..3] -join '.'

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$tmp = Join-Path $env:TEMP ('hw-installer-' + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Force -Path $tmp | Out-Null
$code = 0
try {
  foreach ($t in @(@('Setup', 'Hebrew Whisper Setup'), @('Uninstall', 'Hebrew Whisper Uninstall'))) {
    $name = $t[0]
    $info = Join-Path $tmp "$name-info.cs"
    $src = @(
      'using System.Reflection;',
      "[assembly: AssemblyTitle(`"$($t[1])`")]",
      "[assembly: AssemblyDescription(`"$($t[1])`")]",
      '[assembly: AssemblyProduct("Hebrew Whisper")]',
      '[assembly: AssemblyCompany("Hebrew Whisper")]',
      "[assembly: AssemblyVersion(`"$v4`")]",
      "[assembly: AssemblyFileVersion(`"$v4`")]",
      "[assembly: AssemblyInformationalVersion(`"$ver`")]")
    [System.IO.File]::WriteAllLines($info, $src)
    $out = Join-Path $OutDir "$name.exe"
    $cscArgs = @('/nologo', '/target:winexe', '/optimize+', '/platform:anycpu', '/codepage:65001',
      "/out:$out", "/win32icon:$Icon", "/win32manifest:$(Join-Path $here 'app.manifest')",
      "/resource:$Icon,HW.icon.ico",
      '/reference:System.dll', '/reference:System.Drawing.dll', '/reference:System.Windows.Forms.dll',
      (Join-Path $here 'Common.cs'), (Join-Path $here "$name.cs"), $info)
    & $csc @cscArgs
    if ($LASTEXITCODE -ne 0) { Write-Host "FAILED: compiling $name.exe"; $code = 1; break }
    Write-Host ('  {0} ({1:N0} KB)' -f $out, ((Get-Item -LiteralPath $out).Length / 1KB))
  }
} finally {
  Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
}
exit $code
