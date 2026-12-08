@echo off
title Install gemma4:26b from loose sha256 files
setlocal
set "PSModulePath="
rem Put this file in the SAME folder as the sha256-... files, close AutoPoint, double-click.
rem It writes the manifest Ollama needs (without it Ollama deletes the blobs on start) and copies the blobs.
set "FX_SELF=%~f0"
set "FX_DIR=%~dp0"
set "FX_PS=%TEMP%\fix-gemma26b-run.ps1"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$s=[IO.File]::ReadAllText($env:FX_SELF); $i=$s.IndexOf('#'+'PSSTART'); [IO.File]::WriteAllText($env:FX_PS, $s.Substring($i), [Text.Encoding]::ASCII)"
powershell -NoProfile -ExecutionPolicy Bypass -File "%FX_PS%" -Src "%FX_DIR:~0,-1%"
echo.
pause
exit /b
#PSSTART
param([string]$Src)
$ErrorActionPreference = 'Stop'
# Official manifest of gemma4:26b (registry.ollama.ai, fetched 2026-12-08).
$manifest = '{"schemaVersion":2,"mediaType":"application/vnd.docker.distribution.manifest.v2+json","config":{"mediaType":"application/vnd.docker.container.image.v1+json","digest":"sha256:cd16db7156ed565454ebd05c77012323f4df73ab8d80d28519cc3afe57426b89","size":242},"layers":[{"mediaType":"application/vnd.ollama.image.projector","digest":"sha256:7e78b02d928be76d0db72d23ba011aeae7fcdd9488358fd83741a8fd10b8556d","size":1194828128,"from":"26b/gguf/mmproj-bf16.gguf"},{"mediaType":"application/vnd.ollama.image.model","digest":"sha256:a8bdd07a49b895083bb1420bb895ad9ab3e3b8f7d5cc42c7582ca0fa765eede2","size":17074419072,"from":"c4-targeted-20260929-26b/model-q4_K_M.gguf"},{"mediaType":"application/vnd.ollama.image.draft","digest":"sha256:491f38afe0eb215a819c085110255fcebd6c68b4cc8e0f29168324ef3f913e32","size":461766752,"from":"26b.gguf"},{"mediaType":"application/vnd.ollama.image.template","digest":"sha256:b507b9c2f6ca642bffcd06665ea7c91f235fd32daeefdf875a0f938db05fb315","size":13},{"mediaType":"application/vnd.ollama.image.license","digest":"sha256:a66d4e37329585c918619de71e426057186cb725fbe572e7f28e498077798d52","size":11358},{"mediaType":"application/vnd.ollama.image.params","digest":"sha256:2365fbb6d97bf654fdda0353b7505baa2254c662122cff0f153e4b47e6220ded","size":64}],"runner":"llamacpp","format":"gguf"}'
$m = $manifest | ConvertFrom-Json
$need = @($m.config) + @($m.layers)
$models = Join-Path $env:APPDATA 'AutoPoint\ollama\models'
$blobs = Join-Path $models 'blobs'
if (Get-Process -Name ollama -ErrorAction SilentlyContinue) {
  Write-Host '  Ollama is running. Close AutoPoint (and any Ollama), then run this again.' -ForegroundColor Red; exit 1
}
Write-Host ''
Write-Host '  Checking the files...'
$bad = 0
foreach ($n in $need) {
  $name = $n.digest -replace ':', '-'
  $here = Join-Path $Src $name
  $there = Join-Path $blobs $name
  $ok = $null
  foreach ($p in @($here, $there)) { if ((Test-Path -LiteralPath $p) -and (Get-Item -LiteralPath $p).Length -eq [int64]$n.size) { $ok = $p; break } }
  if ($ok) { Write-Host ("    OK       " + $name.Substring(0, 19)) }
  else { Write-Host ("    MISSING  " + $name + "  (" + $n.size + " bytes)") -ForegroundColor Red; $bad++ }
}
if ($bad) { Write-Host ''; Write-Host "  $bad file(s) missing or wrong size. Nothing was changed." -ForegroundColor Red; exit 1 }
New-Item -ItemType Directory -Force -Path $blobs | Out-Null
foreach ($n in $need) {
  $name = $n.digest -replace ':', '-'
  $here = Join-Path $Src $name; $there = Join-Path $blobs $name
  if ((Test-Path -LiteralPath $there) -and (Get-Item -LiteralPath $there).Length -eq [int64]$n.size) { continue }
  Write-Host "  Copying $($name.Substring(0,19))..."
  Copy-Item -LiteralPath $here -Destination $there -Force
}
$mdir = Join-Path $models 'manifests\registry.ollama.ai\library\gemma4'
New-Item -ItemType Directory -Force -Path $mdir | Out-Null
[IO.File]::WriteAllText((Join-Path $mdir '26b'), $manifest, (New-Object Text.UTF8Encoding($false)))
Write-Host ''
Write-Host '  DONE. Open AutoPoint, Settings > Model = gemma4:26b > Save.' -ForegroundColor Green
Write-Host '  The original sha256 files here can be deleted after AutoPoint works.'
