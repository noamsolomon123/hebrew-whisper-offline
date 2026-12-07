# Builds GET-GEMMA26B-FOR-OFFLINE.bat (ASCII) = bat launcher + get-gemma26b.ps1 with the decoder
# files and the Hebrew how-to embedded as base64.
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$ps = [IO.File]::ReadAllLines((Join-Path $here 'get-gemma26b.ps1'))
$emb = @()
foreach ($f in @('AutoPoint-Decode.ps1', 'DECODE.bat', 'HOW-TO-HE.txt')) {
  $bytes = [IO.File]::ReadAllBytes((Join-Path $here $f))
  if ($f -eq 'HOW-TO-HE.txt') { $bytes = [byte[]](0xEF, 0xBB, 0xBF) + [Text.Encoding]::UTF8.GetBytes([IO.File]::ReadAllText((Join-Path $here $f)).Replace("`r`n", "`n").Replace("`n", "`r`n")) }
  $emb += ('$EMB_' + ($f -replace '[^A-Za-z]', '') + " = '" + [Convert]::ToBase64String($bytes) + "'")
}
$pi = [Array]::FindIndex($ps, [Predicate[string]] { param($l) $l.StartsWith('param(') })
$body = @($ps[0..$pi]) + $emb + @($ps[($pi + 1)..($ps.Length - 1)])
$bat = @(
  '@echo off',
  'title AI model gemma4:26b for the offline PC (summary + chat)',
  'setlocal',
  'set "PSModulePath="',
  'rem Runs on blackberry (internet). Finds or downloads gemma4:26b and turns it into text files for the malbin.',
  'set "G26_SELF=%~f0"',
  'set "G26_ROOT=%~dp0build\"',
  'if not exist "%G26_ROOT%" mkdir "%G26_ROOT%"',
  'set "G26_PS=%TEMP%\get-gemma26b-run.ps1"',
  'powershell -NoProfile -ExecutionPolicy Bypass -Command "$s=[IO.File]::ReadAllText($env:G26_SELF); $i=$s.IndexOf(''#''+''PSSTART''); [IO.File]::WriteAllText($env:G26_PS, $s.Substring($i), [Text.Encoding]::ASCII)"',
  'powershell -NoProfile -ExecutionPolicy Bypass -File "%G26_PS%" -Root "%G26_ROOT:~0,-1%"',
  'set "RC=%ERRORLEVEL%"',
  'echo.',
  'if "%RC%"=="0" (echo   Finished OK.) else (echo   Stopped - read the message above. Running this file again continues where it stopped.)',
  'pause',
  'exit /b %RC%',
  '#PSSTART'
) + $body
$out = Join-Path (Split-Path (Split-Path $here)) 'GET-AI-MODEL.bat'   # repo root; work + SEND go to build\
[IO.File]::WriteAllText($out, ($bat -join "`r`n") + "`r`n", [Text.Encoding]::ASCII)
$txt = [IO.File]::ReadAllText($out)
if ($txt -match '[^\x00-\x7F]') { throw 'bat is not ASCII' }
"wrote $out  ($((Get-Item $out).Length) bytes)"
