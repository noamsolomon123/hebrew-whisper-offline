# get-gemma26b.ps1 -- runs on blackberry (has internet). ASCII only (PS 5.1 reads BOM-less as ANSI).
# Finds or downloads gemma4:26b, packs ONLY it into AutoPoint-Models-gemma26b.zip (the layout
# AutoPoint's "Install models..." extracts: manifests/... + blobs/...), then encodes that zip into
# AutoPoint-Text-NNofTT.txt chunks in the exact AUTOPOINT-TEXT/1 format the existing DECODE.bat reads.
param([string]$Root = '', [switch]$SelfTest)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$MODEL = 'gemma4'; $TAG = '26b'
if ($env:G26_MODEL) { $MODEL = $env:G26_MODEL; $TAG = $env:G26_TAG }   # test hook only
$MANIFEST_REL = "manifests/registry.ollama.ai/library/$MODEL/$TAG"
$OLLAMA_URL = 'https://github.com/ollama/ollama/releases/download/v0.34.0/ollama-windows-amd64.zip'
$OLLAMA_SHA = 'a7dd1b174f39d3d1b8a25d4cbc86045d0e190b17187bfdcbe2f2ee3b5a11470e'  # = AutoPoint's bundled runtime
$WRAP = 4096
$CHUNK_TEXT_MB = 1024

function Step([string]$m) { Write-Host "  $m" }
function Die([string]$m) { Write-Host ''; Write-Host "  ERROR: $m" -ForegroundColor Red; exit 1 }

# ---------------------------------------------------------------- model check ----------
# Returns @{ items = list of @{ name; size; open = scriptblock } } when every blob of the model is
# present with the size the manifest says, else $null. A manifest without its blobs is exactly
# what the offline PC has (8 GB instead of 17), so the blob sizes are the real test.
function Get-ModelFromDir([string]$dir) {
  $mf = Join-Path $dir ($MANIFEST_REL -replace '/', '\')
  if (-not (Test-Path -LiteralPath $mf)) { return $null }
  try { $m = Get-Content -LiteralPath $mf -Raw | ConvertFrom-Json } catch { return $null }
  $items = New-Object System.Collections.ArrayList
  [void]$items.Add(@{ name = $MANIFEST_REL; size = (Get-Item -LiteralPath $mf).Length; path = $mf })
  $layers = @($m.config) + @($m.layers)
  foreach ($l in $layers) {
    $b = 'blobs/' + ($l.digest -replace ':', '-')
    $p = Join-Path $dir ($b -replace '/', '\')
    if (-not (Test-Path -LiteralPath $p)) { return $null }
    if ((Get-Item -LiteralPath $p).Length -ne [int64]$l.size) { return $null }
    [void]$items.Add(@{ name = $b; size = [int64]$l.size; path = $p })
  }
  return $items
}

function Get-ModelFromZip([string]$zipPath) {
  try { $z = [System.IO.Compression.ZipFile]::OpenRead($zipPath) } catch { return $null }
  try {
    $byName = @{}
    foreach ($e in $z.Entries) { $byName[($e.FullName -replace '\\', '/')] = $e }
    if (-not $byName.ContainsKey($MANIFEST_REL)) { return $null }
    $r = New-Object System.IO.StreamReader($byName[$MANIFEST_REL].Open())
    try { $m = $r.ReadToEnd() | ConvertFrom-Json } finally { $r.Dispose() }
    $items = New-Object System.Collections.ArrayList
    [void]$items.Add(@{ name = $MANIFEST_REL; size = $byName[$MANIFEST_REL].Length; zip = $zipPath })
    foreach ($l in (@($m.config) + @($m.layers))) {
      $b = 'blobs/' + ($l.digest -replace ':', '-')
      if (-not $byName.ContainsKey($b) -or $byName[$b].Length -ne [int64]$l.size) { return $null }
      [void]$items.Add(@{ name = $b; size = [int64]$l.size; zip = $zipPath })
    }
    return $items
  } finally { $z.Dispose() }
}

function Copy-WithProgress($src, $dst, [int64]$size, [string]$label) {
  $buf = New-Object byte[] (8MB); $done = [int64]0; $last = -1
  while (($n = $src.Read($buf, 0, $buf.Length)) -gt 0) {
    $dst.Write($buf, 0, $n); $done += $n
    $pct = if ($size -gt 0) { [int](100 * $done / $size) } else { 100 }
    if ($pct -ne $last) { Write-Host ("`r  $label  $pct%   ") -NoNewline; $last = $pct }
  }
  Write-Host ''
  if ($done -ne $size) { throw "$label copied $done bytes, expected $size" }
}

# ---------------------------------------------------------------- pack -----------------
# NoCompression: GGUF weights barely compress and deflating 17 GB costs many minutes. .NET writes
# Zip64 records by itself for entries over 4 GB (checked by the -SelfTest run with a 4.5 GB file).
function Write-ModelZip($items, [string]$outZip) {
  if (Test-Path -LiteralPath $outZip) { Remove-Item -LiteralPath $outZip -Force }
  $fs = [System.IO.File]::Open($outZip, 'CreateNew')
  $za = New-Object System.IO.Compression.ZipArchive($fs, [System.IO.Compression.ZipArchiveMode]::Create)
  $openZips = @{}
  try {
    foreach ($it in $items) {
      $e = $za.CreateEntry($it.name, [System.IO.Compression.CompressionLevel]::NoCompression)
      $dst = $e.Open()
      try {
        if ($it.path) { $src = [System.IO.File]::OpenRead($it.path) }
        else {
          if (-not $openZips.ContainsKey($it.zip)) { $openZips[$it.zip] = [System.IO.Compression.ZipFile]::OpenRead($it.zip) }
          $src = ($openZips[$it.zip].Entries | Where-Object { ($_.FullName -replace '\\', '/') -eq $it.name } | Select-Object -First 1).Open()
        }
        try { Copy-WithProgress $src $dst $it.size ("pack " + $it.name.Substring(0, [Math]::Min(40, $it.name.Length))) } finally { $src.Dispose() }
      } finally { $dst.Dispose() }
    }
  } finally {
    $za.Dispose(); $fs.Dispose()
    foreach ($z in $openZips.Values) { $z.Dispose() }
  }
  # Read it back: every entry present with the right size.
  $check = Get-ModelFromZip $outZip
  if (-not $check) { Die "the packed zip did not read back correctly: $outZip" }
}

# ---------------------------------------------------------------- encode ---------------
# Same format as fieldreport/scripts/text-transfer.mjs (AUTOPOINT-TEXT/1), so AutoPoint-Decode.ps1
# decodes it unchanged: header, BODY, base64 lines of 4096, CHUNKSHA = sha256 of the base64 text
# without newlines. Slices are a multiple of 3 bytes so only the file's last chunk has padding.
function Write-TextChunks([string]$file, [string]$outDir) {
  $name = Split-Path $file -Leaf
  $bytes = (Get-Item -LiteralPath $file).Length
  Step "hashing $name ..."
  $fileSha = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash.ToLower()
  $slice = [int64]([Math]::Floor(($CHUNK_TEXT_MB * 1MB * 3 / 4) / 3) * 3)
  $parts = [int][Math]::Ceiling($bytes / $slice)
  $total = $parts
  $width = "$total".Length
  $table = "${name}:${fileSha}:${parts}"
  $block = 3MB
  $buf = New-Object byte[] $block
  $in = [System.IO.File]::OpenRead($file)
  try {
    for ($p = 1; $p -le $parts; $p++) {
      $chunkName = 'AutoPoint-Text-' + ("$p".PadLeft($width, '0')) + "of$total.txt"
      $sw = New-Object System.IO.StreamWriter((Join-Path $outDir $chunkName), $false, [System.Text.Encoding]::ASCII)
      $sw.NewLine = "`n"
      $sha = [System.Security.Cryptography.SHA256]::Create()
      try {
        $sw.Write("AUTOPOINT-TEXT/1`nseq=$p`ntotal=$total`nfile=$name`npart=$p`nparts=$parts`nfilesha=$fileSha`nfiles=$table`nBODY`n")
        $remaining = [Math]::Min($slice, $bytes - ($p - 1) * $slice)
        $pending = ''
        while ($remaining -gt 0) {
          $want = [int][Math]::Min($block, $remaining)
          $got = 0
          while ($got -lt $want) { $n = $in.Read($buf, $got, $want - $got); if ($n -le 0) { throw 'unexpected end of file' }; $got += $n }
          $remaining -= $got
          $pending += [Convert]::ToBase64String($buf, 0, $got)
          $cut = $pending.Length - ($pending.Length % $WRAP)
          if ($cut -gt 0) {
            $ascii = [System.Text.Encoding]::ASCII.GetBytes($pending.Substring(0, $cut))
            [void]$sha.TransformBlock($ascii, 0, $ascii.Length, $null, 0)
            for ($i = 0; $i -lt $cut; $i += $WRAP) { $sw.Write($pending.Substring($i, $WRAP)); $sw.Write("`n") }
            $pending = $pending.Substring($cut)
          }
        }
        if ($pending.Length -gt 0) {
          $ascii = [System.Text.Encoding]::ASCII.GetBytes($pending)
          [void]$sha.TransformBlock($ascii, 0, $ascii.Length, $null, 0)
          $sw.Write($pending); $sw.Write("`n")
        }
        [void]$sha.TransformFinalBlock((New-Object byte[] 0), 0, 0)
        $sw.Write('CHUNKSHA=' + (([BitConverter]::ToString($sha.Hash) -replace '-', '').ToLower()) + "`n")
      } finally { $sw.Dispose(); $sha.Dispose() }
      Step "wrote $chunkName"
    }
  } finally { $in.Dispose() }
  return $total
}

if ($SelfTest) { return }   # dot-source with -SelfTest to load the functions only

# ================================================================ main ===================
if (-not $Root) { $Root = (Get-Location).Path }
$work = Join-Path $Root 'gemma26b-work'
$send = Join-Path $Root 'gemma26b-SEND'
New-Item -ItemType Directory -Force -Path $work | Out-Null

Write-Host ''
Step 'gemma4:26b for the offline PC'
Step '============================='
Step "Work folder: $work"
Write-Host ''

# 1. look for the model already on this PC
$cands = @(
  (Join-Path $work 'models'),
  'C:\dev\fieldreport\build\models-cache\full',
  'C:\dev\fieldreport\build\ollama\models',
  (Join-Path $env:APPDATA 'AutoPoint\ollama\models'),
  (Join-Path $env:LOCALAPPDATA 'Programs\AutoPoint\resources\ollama\models'),
  (Join-Path $env:USERPROFILE '.ollama\models')
)
if ($env:OLLAMA_MODELS) { $cands += $env:OLLAMA_MODELS }
$items = $null
foreach ($d in $cands) {
  if (-not (Test-Path -LiteralPath $d)) { continue }
  $items = Get-ModelFromDir $d
  if ($items) { Step "Found the full model in: $d"; break }
}
if (-not $items) {
  $zips = @()
  foreach ($zd in @('C:\dev\fieldreport\dist', (Join-Path $env:USERPROFILE 'Downloads'), $Root)) {
    if (Test-Path -LiteralPath $zd) { $zips += Get-ChildItem -LiteralPath $zd -Filter 'AutoPoint-Models-*.zip' -ErrorAction SilentlyContinue }
  }
  foreach ($z in $zips) {
    if ($z.Name -eq 'AutoPoint-Models-gemma26b.zip' -and $z.DirectoryName -eq $work) { continue }
    $items = Get-ModelFromZip $z.FullName
    if ($items) { Step "Found the full model inside: $($z.FullName)"; break }
  }
}

$freeGb = [Math]::Floor((Get-PSDrive -Name ($Root.Substring(0, 1))).Free / 1GB)
Step "Free space on $($Root.Substring(0,2)) $freeGb GB"

# 2. not here: download with the same Ollama version AutoPoint runs on the offline PC
if (-not $items) {
  Step 'Not on this PC. Downloading (about 17 GB, needs internet).'
  if ($freeGb -lt 60) { Die "need about 60 GB free (model 17 + zip 17 + text 23). Free some space or put this file on another drive." }
  $oDir = Join-Path $work 'ollama'
  $oExe = Join-Path $oDir 'ollama.exe'
  if (-not (Test-Path -LiteralPath $oExe)) {
    $oZip = Join-Path $work 'ollama-0.34.0.zip'
    if (-not (Test-Path -LiteralPath $oZip) -or (Get-FileHash -LiteralPath $oZip -Algorithm SHA256).Hash.ToLower() -ne $OLLAMA_SHA) {
      Step 'downloading Ollama 0.34.0 ...'
      [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
      $ProgressPreference = 'SilentlyContinue'
      Invoke-WebRequest -Uri $OLLAMA_URL -OutFile $oZip -UseBasicParsing
      $ProgressPreference = 'Continue'
      if ((Get-FileHash -LiteralPath $oZip -Algorithm SHA256).Hash.ToLower() -ne $OLLAMA_SHA) { Die 'Ollama download checksum mismatch.' }
    }
    Step 'unpacking Ollama ...'
    New-Item -ItemType Directory -Force -Path $oDir | Out-Null
    & tar.exe -xf $oZip -C $oDir
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $oExe)) { Expand-Archive -LiteralPath $oZip -DestinationPath $oDir -Force }
  }
  $models = Join-Path $work 'models'
  New-Item -ItemType Directory -Force -Path $models | Out-Null
  $env:OLLAMA_HOST = '127.0.0.1:11499'
  $env:OLLAMA_MODELS = $models
  $env:OLLAMA_NOPRUNE = '1'
  $srv = Start-Process -FilePath $oExe -ArgumentList 'serve' -PassThru -WindowStyle Hidden
  try {
    $up = $false
    for ($i = 0; $i -lt 60; $i++) {
      Start-Sleep -Milliseconds 500
      try { Invoke-RestMethod 'http://127.0.0.1:11499/api/version' -TimeoutSec 2 | Out-Null; $up = $true; break } catch {}
    }
    if (-not $up) { Die 'Ollama did not start.' }
    for ($try = 1; $try -le 3; $try++) {
      Step "ollama pull gemma4:26b (try $try of 3; resumes where it stopped)"
      & $oExe pull "${MODEL}:${TAG}"
      if ($LASTEXITCODE -eq 0) { break }
      if ($try -eq 3) { Die 'download failed 3 times. Run this file again later; it continues where it stopped.' }
    }
    & $oExe show "${MODEL}:${TAG}" | Out-Null
    if ($LASTEXITCODE -ne 0) { Die 'Ollama 0.34.0 cannot read the downloaded model.' }
  } finally {
    Stop-Process -Id $srv.Id -Force -ErrorAction SilentlyContinue
  }
  $items = Get-ModelFromDir $models
  if (-not $items) { Die 'download finished but the model files are incomplete.' }
}

$sumGb = [Math]::Round((($items | ForEach-Object { $_.size }) | Measure-Object -Sum).Sum / 1GB, 1)
Step "Model files: $($items.Count), $sumGb GB"

# 3. pack only gemma4:26b
$zipOut = Join-Path $work 'AutoPoint-Models-gemma26b.zip'
Write-Host ''
Step 'Packing AutoPoint-Models-gemma26b.zip ...'
Write-ModelZip $items $zipOut

# 4. encode to text next to the decoder
if (Test-Path -LiteralPath $send) { Remove-Item -LiteralPath $send -Recurse -Force }
New-Item -ItemType Directory -Force -Path $send | Out-Null
Write-Host ''
Step 'Encoding to text chunks ...'
$n = Write-TextChunks $zipOut $send
foreach ($f in @('AutoPoint-Decode.ps1', 'DECODE.bat', 'HOW-TO-HE.txt')) {
  $b64 = Get-Variable -Name ('EMB_' + ($f -replace '[^A-Za-z]', '')) -ValueOnly -ErrorAction SilentlyContinue
  if ($b64) { [System.IO.File]::WriteAllBytes((Join-Path $send $f), [Convert]::FromBase64String($b64)) }
}

Write-Host ''
Step "DONE. $n text file(s) + DECODE.bat + AutoPoint-Decode.ps1 + HOW-TO-HE.txt in:"
Step "  $send"
Step 'Send EVERYTHING in that folder through the malbin. Steps for the other side: HOW-TO-HE.txt'
Step "(After it crossed you may delete $work)"
Start-Process explorer.exe $send
exit 0
