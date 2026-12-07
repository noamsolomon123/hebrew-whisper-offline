<#
  AutoPoint-Decode.ps1 -- turns the numbered .txt files back into the exact original bytes,
  on the far side of a one-way transfer device that only passes text.

  Run by DECODE.bat, which is what the user double-clicks. Uses nothing but what Windows
  already has: [Convert]::FromBase64String and Get-FileHash.

  The order is the point, and it is the same discipline as the offline installer:

      1. read one header  -> learn the full set (which chunks, which files, their checksums)
      2. check every chunk 1..N is present   (a missing chunk is NAMED, not "corrupt")
      3. decode each chunk, verifying its body checksum as it streams
      4. verify every reconstructed file against its own SHA-256

  Nothing downstream runs until all of that passes. On any failure the half-written output is
  deleted, so a bad transfer never leaves a plausible-looking wrong file behind. This runs on
  a machine nobody can reach to fix, so it must fail loudly and completely or not at all.

  ASCII ONLY, deliberately. Windows PowerShell 5.1 reads a BOM-less UTF-8 .ps1 as ANSI, which
  can break parsing outright. A script whose job is to run unattended on an unknown machine
  must not depend on its code page.
#>

[CmdletBinding()]
param(
  [string]$OutDir = '',
  [switch]$KeepText
)

$ErrorActionPreference = 'Stop'

$here = if ($PSScriptRoot) { $PSScriptRoot } else { (Get-Location).Path }
if (-not $OutDir) { $OutDir = Join-Path $here 'decoded' }

function Fail([string]$Message) {
  Write-Host ''
  Write-Host "  $Message" -ForegroundColor Red
  # Leave nothing that looks installable behind.
  if (Test-Path $OutDir) { Remove-Item -Recurse -Force $OutDir -ErrorAction SilentlyContinue }
  exit 1
}
function Step([string]$Message) { Write-Host "  $Message" }

# Reads only the header of a chunk (the handful of lines before BODY) into a hashtable.
function Read-Header([string]$path) {
  $h = @{}
  $reader = New-Object System.IO.StreamReader($path)
  try {
    if ($reader.ReadLine() -ne 'AUTOPOINT-TEXT/1') { return $null }
    while ($true) {
      $line = $reader.ReadLine()
      if ($null -eq $line) { break }
      if ($line -eq 'BODY') { break }
      $eq = $line.IndexOf('=')
      if ($eq -gt 0) { $h[$line.Substring(0, $eq)] = $line.Substring($eq + 1) }
    }
  } finally {
    $reader.Dispose()
  }
  return $h
}

# ---------------------------------------------------------------- 1. gather ---------------
$texts = Get-ChildItem -Path $here -Filter 'AutoPoint-Text-*.txt' | Sort-Object Name
if ($texts.Count -eq 0) {
  Fail 'No AutoPoint-Text-*.txt files found next to this script. Copy them here first.'
}

$chunks = @{}
$table = $null
$total = 0
foreach ($t in $texts) {
  $head = Read-Header $t.FullName
  if (-not $head) { continue }
  $seq = [int]$head['seq']
  $chunks[$seq] = @{ path = $t.FullName; file = $head['file']; part = [int]$head['part']; parts = [int]$head['parts']; filesha = $head['filesha'] }
  if (-not $table) { $table = $head['files']; $total = [int]$head['total'] }
}
if (-not $table) { Fail 'None of the .txt files could be read as an AutoPoint transfer. They may be damaged.' }

# ---------------------------------------------------------------- 2. completeness ---------
$missing = @()
for ($i = 1; $i -le $total; $i++) { if (-not $chunks.ContainsKey($i)) { $missing += $i } }
Write-Host ''
Step "Transfer of $total chunk(s)."
if ($missing.Count -gt 0) {
  # This is why the transfer is numbered .txt files rather than one stream: the piece that
  # did not cross can be named.
  $width = "$total".Length
  $names = $missing | ForEach-Object { 'AutoPoint-Text-' + ("$_".PadLeft($width, '0')) + "of$total.txt" }
  $nl = [Environment]::NewLine
  Fail ("These chunks have not crossed yet:" + $nl + '    ' + ($names -join ($nl + '    ')))
}
Step "All $total chunks are present."

# The file table: name:sha256:parts, ';'-joined.
$files = @{}
foreach ($entry in $table.Split(';')) {
  if (-not $entry) { continue }
  $bits = $entry.Split(':')
  $files[$bits[0]] = @{ sha = $bits[1]; parts = [int]$bits[2] }
}

if (Test-Path $OutDir) { Remove-Item -Recurse -Force $OutDir }
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

# ---------------------------------------------------------------- 3. decode ---------------
# Chunks in file order, each file's parts in order. Appending part after part reconstructs
# the file; a chunk never spans two files, so there is no cross-file bookkeeping.
$ordered = $chunks.Keys | Sort-Object { $chunks[$_].file }, { $chunks[$_].part }
$openFile = $null
$stream = $null

foreach ($seq in $ordered) {
  $c = $chunks[$seq]
  $dest = Join-Path $OutDir $c.file

  if ($openFile -ne $c.file) {
    if ($stream) { $stream.Dispose() }
    # Create on the first part, append on the rest (parts arrive in order).
    $mode = if ($c.part -eq 1) { [System.IO.FileMode]::Create } else { [System.IO.FileMode]::Append }
    $stream = New-Object System.IO.FileStream($dest, $mode, [System.IO.FileAccess]::Write)
    $openFile = $c.file
  }

  # Decode this chunk's body, verifying its checksum over the Base64 text as it streams.
  $sha = [System.Security.Cryptography.SHA256]::Create()
  $reader = New-Object System.IO.StreamReader($c.path)
  $sb = New-Object System.Text.StringBuilder
  $footer = $null
  try {
    # Skip to the body.
    while ($true) { $l = $reader.ReadLine(); if ($null -eq $l -or $l -eq 'BODY') { break } }
    while ($true) {
      $line = $reader.ReadLine()
      if ($null -eq $line) { break }
      if ($line.StartsWith('CHUNKSHA=')) { $footer = $line.Substring(9); break }
      [void]$sb.Append($line)
      # Flush on whole-line boundaries only, so the accumulated Base64 is always a multiple
      # of 4 characters and decodes on its own.
      if ($sb.Length -ge 12000000) {
        $text = $sb.ToString()
        $ascii = [System.Text.Encoding]::ASCII.GetBytes($text)
        [void]$sha.TransformBlock($ascii, 0, $ascii.Length, $null, 0)
        $bytes = [Convert]::FromBase64String($text)
        $stream.Write($bytes, 0, $bytes.Length)
        [void]$sb.Clear()
      }
    }
    if ($sb.Length -gt 0) {
      $text = $sb.ToString()
      $ascii = [System.Text.Encoding]::ASCII.GetBytes($text)
      [void]$sha.TransformBlock($ascii, 0, $ascii.Length, $null, 0)
      $bytes = [Convert]::FromBase64String($text)
      $stream.Write($bytes, 0, $bytes.Length)
    }
  } finally {
    $reader.Dispose()
  }
  [void]$sha.TransformFinalBlock([byte[]]::new(0), 0, 0)
  $got = ([BitConverter]::ToString($sha.Hash) -replace '-', '').ToLower()
  $sha.Dispose()
  if (-not $footer) { Fail "$($c.file) part $($c.part): the chunk has no CHUNKSHA line -- it was cut off in transit." }
  if ($got -ne $footer.ToLower()) {
    if ($stream) { $stream.Dispose() }
    Fail "Chunk $seq (AutoPoint-Text) did not survive the transfer -- its checksum does not match. Send it again."
  }
  Write-Host ("  decoded $($c.file) part $($c.part)/$($c.parts)      ") -NoNewline
  Write-Host "`r" -NoNewline
}
if ($stream) { $stream.Dispose() }

# ---------------------------------------------------------------- 4. verify files ---------
Write-Host ''
Step 'Checking every reconstructed file against its checksum...'
foreach ($name in $files.Keys) {
  $dest = Join-Path $OutDir $name
  if (-not (Test-Path $dest)) { Fail "The transfer finished but $name was not reconstructed." }
  $got = (Get-FileHash -Path $dest -Algorithm SHA256).Hash.ToLower()
  if ($got -ne $files[$name].sha.ToLower()) { Fail "$name does not match its checksum after decoding. Send its chunks again." }
}
Step "$($files.Count) file(s) reconstructed and verified."

if (-not $KeepText) {
  # The .txt chunks are large and no longer needed; the verified originals are in $OutDir.
  foreach ($t in $texts) { Remove-Item -Force $t.FullName -ErrorAction SilentlyContinue }
}

Write-Host ''
Step "Done. The original files are in:"
Step "  $OutDir"
Step 'Next: open that folder and double-click INSTALL-OFFLINE.bat (unzip part 1 first if needed).'
exit 0
