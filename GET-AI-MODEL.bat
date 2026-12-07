@echo off
title AI model gemma4:26b for the offline PC (summary + chat)
setlocal
set "PSModulePath="
rem Runs on blackberry (internet). Finds or downloads gemma4:26b and turns it into text files for the malbin.
set "G26_SELF=%~f0"
set "G26_ROOT=%~dp0build\"
if not exist "%G26_ROOT%" mkdir "%G26_ROOT%"
set "G26_PS=%TEMP%\get-gemma26b-run.ps1"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$s=[IO.File]::ReadAllText($env:G26_SELF); $i=$s.IndexOf('#'+'PSSTART'); [IO.File]::WriteAllText($env:G26_PS, $s.Substring($i), [Text.Encoding]::ASCII)"
powershell -NoProfile -ExecutionPolicy Bypass -File "%G26_PS%" -Root "%G26_ROOT:~0,-1%"
set "RC=%ERRORLEVEL%"
echo.
if "%RC%"=="0" (echo   Finished OK.) else (echo   Stopped - read the message above. Running this file again continues where it stopped.)
pause
exit /b %RC%
#PSSTART
# get-gemma26b.ps1 -- runs on blackberry (has internet). ASCII only (PS 5.1 reads BOM-less as ANSI).
# Finds or downloads gemma4:26b, packs ONLY it into AutoPoint-Models-gemma26b.zip (the layout
# AutoPoint's "Install models..." extracts: manifests/... + blobs/...), then encodes that zip into
# AutoPoint-Text-NNofTT.txt chunks in the exact AUTOPOINT-TEXT/1 format the existing DECODE.bat reads.
param([string]$Root = '', [switch]$SelfTest)
$EMB_AutoPointDecodeps = 'PCMKICBBdXRvUG9pbnQtRGVjb2RlLnBzMSAtLSB0dXJucyB0aGUgbnVtYmVyZWQgLnR4dCBmaWxlcyBiYWNrIGludG8gdGhlIGV4YWN0IG9yaWdpbmFsIGJ5dGVzLAogIG9uIHRoZSBmYXIgc2lkZSBvZiBhIG9uZS13YXkgdHJhbnNmZXIgZGV2aWNlIHRoYXQgb25seSBwYXNzZXMgdGV4dC4KCiAgUnVuIGJ5IERFQ09ERS5iYXQsIHdoaWNoIGlzIHdoYXQgdGhlIHVzZXIgZG91YmxlLWNsaWNrcy4gVXNlcyBub3RoaW5nIGJ1dCB3aGF0IFdpbmRvd3MKICBhbHJlYWR5IGhhczogW0NvbnZlcnRdOjpGcm9tQmFzZTY0U3RyaW5nIGFuZCBHZXQtRmlsZUhhc2guCgogIFRoZSBvcmRlciBpcyB0aGUgcG9pbnQsIGFuZCBpdCBpcyB0aGUgc2FtZSBkaXNjaXBsaW5lIGFzIHRoZSBvZmZsaW5lIGluc3RhbGxlcjoKCiAgICAgIDEuIHJlYWQgb25lIGhlYWRlciAgLT4gbGVhcm4gdGhlIGZ1bGwgc2V0ICh3aGljaCBjaHVua3MsIHdoaWNoIGZpbGVzLCB0aGVpciBjaGVja3N1bXMpCiAgICAgIDIuIGNoZWNrIGV2ZXJ5IGNodW5rIDEuLk4gaXMgcHJlc2VudCAgIChhIG1pc3NpbmcgY2h1bmsgaXMgTkFNRUQsIG5vdCAiY29ycnVwdCIpCiAgICAgIDMuIGRlY29kZSBlYWNoIGNodW5rLCB2ZXJpZnlpbmcgaXRzIGJvZHkgY2hlY2tzdW0gYXMgaXQgc3RyZWFtcwogICAgICA0LiB2ZXJpZnkgZXZlcnkgcmVjb25zdHJ1Y3RlZCBmaWxlIGFnYWluc3QgaXRzIG93biBTSEEtMjU2CgogIE5vdGhpbmcgZG93bnN0cmVhbSBydW5zIHVudGlsIGFsbCBvZiB0aGF0IHBhc3Nlcy4gT24gYW55IGZhaWx1cmUgdGhlIGhhbGYtd3JpdHRlbiBvdXRwdXQgaXMKICBkZWxldGVkLCBzbyBhIGJhZCB0cmFuc2ZlciBuZXZlciBsZWF2ZXMgYSBwbGF1c2libGUtbG9va2luZyB3cm9uZyBmaWxlIGJlaGluZC4gVGhpcyBydW5zIG9uCiAgYSBtYWNoaW5lIG5vYm9keSBjYW4gcmVhY2ggdG8gZml4LCBzbyBpdCBtdXN0IGZhaWwgbG91ZGx5IGFuZCBjb21wbGV0ZWx5IG9yIG5vdCBhdCBhbGwuCgogIEFTQ0lJIE9OTFksIGRlbGliZXJhdGVseS4gV2luZG93cyBQb3dlclNoZWxsIDUuMSByZWFkcyBhIEJPTS1sZXNzIFVURi04IC5wczEgYXMgQU5TSSwgd2hpY2gKICBjYW4gYnJlYWsgcGFyc2luZyBvdXRyaWdodC4gQSBzY3JpcHQgd2hvc2Ugam9iIGlzIHRvIHJ1biB1bmF0dGVuZGVkIG9uIGFuIHVua25vd24gbWFjaGluZQogIG11c3Qgbm90IGRlcGVuZCBvbiBpdHMgY29kZSBwYWdlLgojPgoKW0NtZGxldEJpbmRpbmcoKV0KcGFyYW0oCiAgW3N0cmluZ10kT3V0RGlyID0gJycsCiAgW3N3aXRjaF0kS2VlcFRleHQKKQoKJEVycm9yQWN0aW9uUHJlZmVyZW5jZSA9ICdTdG9wJwoKJGhlcmUgPSBpZiAoJFBTU2NyaXB0Um9vdCkgeyAkUFNTY3JpcHRSb290IH0gZWxzZSB7IChHZXQtTG9jYXRpb24pLlBhdGggfQppZiAoLW5vdCAkT3V0RGlyKSB7ICRPdXREaXIgPSBKb2luLVBhdGggJGhlcmUgJ2RlY29kZWQnIH0KCmZ1bmN0aW9uIEZhaWwoW3N0cmluZ10kTWVzc2FnZSkgewogIFdyaXRlLUhvc3QgJycKICBXcml0ZS1Ib3N0ICIgICRNZXNzYWdlIiAtRm9yZWdyb3VuZENvbG9yIFJlZAogICMgTGVhdmUgbm90aGluZyB0aGF0IGxvb2tzIGluc3RhbGxhYmxlIGJlaGluZC4KICBpZiAoVGVzdC1QYXRoICRPdXREaXIpIHsgUmVtb3ZlLUl0ZW0gLVJlY3Vyc2UgLUZvcmNlICRPdXREaXIgLUVycm9yQWN0aW9uIFNpbGVudGx5Q29udGludWUgfQogIGV4aXQgMQp9CmZ1bmN0aW9uIFN0ZXAoW3N0cmluZ10kTWVzc2FnZSkgeyBXcml0ZS1Ib3N0ICIgICRNZXNzYWdlIiB9CgojIFJlYWRzIG9ubHkgdGhlIGhlYWRlciBvZiBhIGNodW5rICh0aGUgaGFuZGZ1bCBvZiBsaW5lcyBiZWZvcmUgQk9EWSkgaW50byBhIGhhc2h0YWJsZS4KZnVuY3Rpb24gUmVhZC1IZWFkZXIoW3N0cmluZ10kcGF0aCkgewogICRoID0gQHt9CiAgJHJlYWRlciA9IE5ldy1PYmplY3QgU3lzdGVtLklPLlN0cmVhbVJlYWRlcigkcGF0aCkKICB0cnkgewogICAgaWYgKCRyZWFkZXIuUmVhZExpbmUoKSAtbmUgJ0FVVE9QT0lOVC1URVhULzEnKSB7IHJldHVybiAkbnVsbCB9CiAgICB3aGlsZSAoJHRydWUpIHsKICAgICAgJGxpbmUgPSAkcmVhZGVyLlJlYWRMaW5lKCkKICAgICAgaWYgKCRudWxsIC1lcSAkbGluZSkgeyBicmVhayB9CiAgICAgIGlmICgkbGluZSAtZXEgJ0JPRFknKSB7IGJyZWFrIH0KICAgICAgJGVxID0gJGxpbmUuSW5kZXhPZignPScpCiAgICAgIGlmICgkZXEgLWd0IDApIHsgJGhbJGxpbmUuU3Vic3RyaW5nKDAsICRlcSldID0gJGxpbmUuU3Vic3RyaW5nKCRlcSArIDEpIH0KICAgIH0KICB9IGZpbmFsbHkgewogICAgJHJlYWRlci5EaXNwb3NlKCkKICB9CiAgcmV0dXJuICRoCn0KCiMgLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLSAxLiBnYXRoZXIgLS0tLS0tLS0tLS0tLS0tCiR0ZXh0cyA9IEdldC1DaGlsZEl0ZW0gLVBhdGggJGhlcmUgLUZpbHRlciAnQXV0b1BvaW50LVRleHQtKi50eHQnIHwgU29ydC1PYmplY3QgTmFtZQppZiAoJHRleHRzLkNvdW50IC1lcSAwKSB7CiAgRmFpbCAnTm8gQXV0b1BvaW50LVRleHQtKi50eHQgZmlsZXMgZm91bmQgbmV4dCB0byB0aGlzIHNjcmlwdC4gQ29weSB0aGVtIGhlcmUgZmlyc3QuJwp9CgokY2h1bmtzID0gQHt9CiR0YWJsZSA9ICRudWxsCiR0b3RhbCA9IDAKZm9yZWFjaCAoJHQgaW4gJHRleHRzKSB7CiAgJGhlYWQgPSBSZWFkLUhlYWRlciAkdC5GdWxsTmFtZQogIGlmICgtbm90ICRoZWFkKSB7IGNvbnRpbnVlIH0KICAkc2VxID0gW2ludF0kaGVhZFsnc2VxJ10KICAkY2h1bmtzWyRzZXFdID0gQHsgcGF0aCA9ICR0LkZ1bGxOYW1lOyBmaWxlID0gJGhlYWRbJ2ZpbGUnXTsgcGFydCA9IFtpbnRdJGhlYWRbJ3BhcnQnXTsgcGFydHMgPSBbaW50XSRoZWFkWydwYXJ0cyddOyBmaWxlc2hhID0gJGhlYWRbJ2ZpbGVzaGEnXSB9CiAgaWYgKC1ub3QgJHRhYmxlKSB7ICR0YWJsZSA9ICRoZWFkWydmaWxlcyddOyAkdG90YWwgPSBbaW50XSRoZWFkWyd0b3RhbCddIH0KfQppZiAoLW5vdCAkdGFibGUpIHsgRmFpbCAnTm9uZSBvZiB0aGUgLnR4dCBmaWxlcyBjb3VsZCBiZSByZWFkIGFzIGFuIEF1dG9Qb2ludCB0cmFuc2Zlci4gVGhleSBtYXkgYmUgZGFtYWdlZC4nIH0KCiMgLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLSAyLiBjb21wbGV0ZW5lc3MgLS0tLS0tLS0tCiRtaXNzaW5nID0gQCgpCmZvciAoJGkgPSAxOyAkaSAtbGUgJHRvdGFsOyAkaSsrKSB7IGlmICgtbm90ICRjaHVua3MuQ29udGFpbnNLZXkoJGkpKSB7ICRtaXNzaW5nICs9ICRpIH0gfQpXcml0ZS1Ib3N0ICcnClN0ZXAgIlRyYW5zZmVyIG9mICR0b3RhbCBjaHVuayhzKS4iCmlmICgkbWlzc2luZy5Db3VudCAtZ3QgMCkgewogICMgVGhpcyBpcyB3aHkgdGhlIHRyYW5zZmVyIGlzIG51bWJlcmVkIC50eHQgZmlsZXMgcmF0aGVyIHRoYW4gb25lIHN0cmVhbTogdGhlIHBpZWNlIHRoYXQKICAjIGRpZCBub3QgY3Jvc3MgY2FuIGJlIG5hbWVkLgogICR3aWR0aCA9ICIkdG90YWwiLkxlbmd0aAogICRuYW1lcyA9ICRtaXNzaW5nIHwgRm9yRWFjaC1PYmplY3QgeyAnQXV0b1BvaW50LVRleHQtJyArICgiJF8iLlBhZExlZnQoJHdpZHRoLCAnMCcpKSArICJvZiR0b3RhbC50eHQiIH0KICAkbmwgPSBbRW52aXJvbm1lbnRdOjpOZXdMaW5lCiAgRmFpbCAoIlRoZXNlIGNodW5rcyBoYXZlIG5vdCBjcm9zc2VkIHlldDoiICsgJG5sICsgJyAgICAnICsgKCRuYW1lcyAtam9pbiAoJG5sICsgJyAgICAnKSkpCn0KU3RlcCAiQWxsICR0b3RhbCBjaHVua3MgYXJlIHByZXNlbnQuIgoKIyBUaGUgZmlsZSB0YWJsZTogbmFtZTpzaGEyNTY6cGFydHMsICc7Jy1qb2luZWQuCiRmaWxlcyA9IEB7fQpmb3JlYWNoICgkZW50cnkgaW4gJHRhYmxlLlNwbGl0KCc7JykpIHsKICBpZiAoLW5vdCAkZW50cnkpIHsgY29udGludWUgfQogICRiaXRzID0gJGVudHJ5LlNwbGl0KCc6JykKICAkZmlsZXNbJGJpdHNbMF1dID0gQHsgc2hhID0gJGJpdHNbMV07IHBhcnRzID0gW2ludF0kYml0c1syXSB9Cn0KCmlmIChUZXN0LVBhdGggJE91dERpcikgeyBSZW1vdmUtSXRlbSAtUmVjdXJzZSAtRm9yY2UgJE91dERpciB9Ck5ldy1JdGVtIC1JdGVtVHlwZSBEaXJlY3RvcnkgLUZvcmNlIC1QYXRoICRPdXREaXIgfCBPdXQtTnVsbAoKIyAtLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tIDMuIGRlY29kZSAtLS0tLS0tLS0tLS0tLS0KIyBDaHVua3MgaW4gZmlsZSBvcmRlciwgZWFjaCBmaWxlJ3MgcGFydHMgaW4gb3JkZXIuIEFwcGVuZGluZyBwYXJ0IGFmdGVyIHBhcnQgcmVjb25zdHJ1Y3RzCiMgdGhlIGZpbGU7IGEgY2h1bmsgbmV2ZXIgc3BhbnMgdHdvIGZpbGVzLCBzbyB0aGVyZSBpcyBubyBjcm9zcy1maWxlIGJvb2trZWVwaW5nLgokb3JkZXJlZCA9ICRjaHVua3MuS2V5cyB8IFNvcnQtT2JqZWN0IHsgJGNodW5rc1skX10uZmlsZSB9LCB7ICRjaHVua3NbJF9dLnBhcnQgfQokb3BlbkZpbGUgPSAkbnVsbAokc3RyZWFtID0gJG51bGwKCmZvcmVhY2ggKCRzZXEgaW4gJG9yZGVyZWQpIHsKICAkYyA9ICRjaHVua3NbJHNlcV0KICAkZGVzdCA9IEpvaW4tUGF0aCAkT3V0RGlyICRjLmZpbGUKCiAgaWYgKCRvcGVuRmlsZSAtbmUgJGMuZmlsZSkgewogICAgaWYgKCRzdHJlYW0pIHsgJHN0cmVhbS5EaXNwb3NlKCkgfQogICAgIyBDcmVhdGUgb24gdGhlIGZpcnN0IHBhcnQsIGFwcGVuZCBvbiB0aGUgcmVzdCAocGFydHMgYXJyaXZlIGluIG9yZGVyKS4KICAgICRtb2RlID0gaWYgKCRjLnBhcnQgLWVxIDEpIHsgW1N5c3RlbS5JTy5GaWxlTW9kZV06OkNyZWF0ZSB9IGVsc2UgeyBbU3lzdGVtLklPLkZpbGVNb2RlXTo6QXBwZW5kIH0KICAgICRzdHJlYW0gPSBOZXctT2JqZWN0IFN5c3RlbS5JTy5GaWxlU3RyZWFtKCRkZXN0LCAkbW9kZSwgW1N5c3RlbS5JTy5GaWxlQWNjZXNzXTo6V3JpdGUpCiAgICAkb3BlbkZpbGUgPSAkYy5maWxlCiAgfQoKICAjIERlY29kZSB0aGlzIGNodW5rJ3MgYm9keSwgdmVyaWZ5aW5nIGl0cyBjaGVja3N1bSBvdmVyIHRoZSBCYXNlNjQgdGV4dCBhcyBpdCBzdHJlYW1zLgogICRzaGEgPSBbU3lzdGVtLlNlY3VyaXR5LkNyeXB0b2dyYXBoeS5TSEEyNTZdOjpDcmVhdGUoKQogICRyZWFkZXIgPSBOZXctT2JqZWN0IFN5c3RlbS5JTy5TdHJlYW1SZWFkZXIoJGMucGF0aCkKICAkc2IgPSBOZXctT2JqZWN0IFN5c3RlbS5UZXh0LlN0cmluZ0J1aWxkZXIKICAkZm9vdGVyID0gJG51bGwKICB0cnkgewogICAgIyBTa2lwIHRvIHRoZSBib2R5LgogICAgd2hpbGUgKCR0cnVlKSB7ICRsID0gJHJlYWRlci5SZWFkTGluZSgpOyBpZiAoJG51bGwgLWVxICRsIC1vciAkbCAtZXEgJ0JPRFknKSB7IGJyZWFrIH0gfQogICAgd2hpbGUgKCR0cnVlKSB7CiAgICAgICRsaW5lID0gJHJlYWRlci5SZWFkTGluZSgpCiAgICAgIGlmICgkbnVsbCAtZXEgJGxpbmUpIHsgYnJlYWsgfQogICAgICBpZiAoJGxpbmUuU3RhcnRzV2l0aCgnQ0hVTktTSEE9JykpIHsgJGZvb3RlciA9ICRsaW5lLlN1YnN0cmluZyg5KTsgYnJlYWsgfQogICAgICBbdm9pZF0kc2IuQXBwZW5kKCRsaW5lKQogICAgICAjIEZsdXNoIG9uIHdob2xlLWxpbmUgYm91bmRhcmllcyBvbmx5LCBzbyB0aGUgYWNjdW11bGF0ZWQgQmFzZTY0IGlzIGFsd2F5cyBhIG11bHRpcGxlCiAgICAgICMgb2YgNCBjaGFyYWN0ZXJzIGFuZCBkZWNvZGVzIG9uIGl0cyBvd24uCiAgICAgIGlmICgkc2IuTGVuZ3RoIC1nZSAxMjAwMDAwMCkgewogICAgICAgICR0ZXh0ID0gJHNiLlRvU3RyaW5nKCkKICAgICAgICAkYXNjaWkgPSBbU3lzdGVtLlRleHQuRW5jb2RpbmddOjpBU0NJSS5HZXRCeXRlcygkdGV4dCkKICAgICAgICBbdm9pZF0kc2hhLlRyYW5zZm9ybUJsb2NrKCRhc2NpaSwgMCwgJGFzY2lpLkxlbmd0aCwgJG51bGwsIDApCiAgICAgICAgJGJ5dGVzID0gW0NvbnZlcnRdOjpGcm9tQmFzZTY0U3RyaW5nKCR0ZXh0KQogICAgICAgICRzdHJlYW0uV3JpdGUoJGJ5dGVzLCAwLCAkYnl0ZXMuTGVuZ3RoKQogICAgICAgIFt2b2lkXSRzYi5DbGVhcigpCiAgICAgIH0KICAgIH0KICAgIGlmICgkc2IuTGVuZ3RoIC1ndCAwKSB7CiAgICAgICR0ZXh0ID0gJHNiLlRvU3RyaW5nKCkKICAgICAgJGFzY2lpID0gW1N5c3RlbS5UZXh0LkVuY29kaW5nXTo6QVNDSUkuR2V0Qnl0ZXMoJHRleHQpCiAgICAgIFt2b2lkXSRzaGEuVHJhbnNmb3JtQmxvY2soJGFzY2lpLCAwLCAkYXNjaWkuTGVuZ3RoLCAkbnVsbCwgMCkKICAgICAgJGJ5dGVzID0gW0NvbnZlcnRdOjpGcm9tQmFzZTY0U3RyaW5nKCR0ZXh0KQogICAgICAkc3RyZWFtLldyaXRlKCRieXRlcywgMCwgJGJ5dGVzLkxlbmd0aCkKICAgIH0KICB9IGZpbmFsbHkgewogICAgJHJlYWRlci5EaXNwb3NlKCkKICB9CiAgW3ZvaWRdJHNoYS5UcmFuc2Zvcm1GaW5hbEJsb2NrKFtieXRlW11dOjpuZXcoMCksIDAsIDApCiAgJGdvdCA9IChbQml0Q29udmVydGVyXTo6VG9TdHJpbmcoJHNoYS5IYXNoKSAtcmVwbGFjZSAnLScsICcnKS5Ub0xvd2VyKCkKICAkc2hhLkRpc3Bvc2UoKQogIGlmICgtbm90ICRmb290ZXIpIHsgRmFpbCAiJCgkYy5maWxlKSBwYXJ0ICQoJGMucGFydCk6IHRoZSBjaHVuayBoYXMgbm8gQ0hVTktTSEEgbGluZSAtLSBpdCB3YXMgY3V0IG9mZiBpbiB0cmFuc2l0LiIgfQogIGlmICgkZ290IC1uZSAkZm9vdGVyLlRvTG93ZXIoKSkgewogICAgaWYgKCRzdHJlYW0pIHsgJHN0cmVhbS5EaXNwb3NlKCkgfQogICAgRmFpbCAiQ2h1bmsgJHNlcSAoQXV0b1BvaW50LVRleHQpIGRpZCBub3Qgc3Vydml2ZSB0aGUgdHJhbnNmZXIgLS0gaXRzIGNoZWNrc3VtIGRvZXMgbm90IG1hdGNoLiBTZW5kIGl0IGFnYWluLiIKICB9CiAgV3JpdGUtSG9zdCAoIiAgZGVjb2RlZCAkKCRjLmZpbGUpIHBhcnQgJCgkYy5wYXJ0KS8kKCRjLnBhcnRzKSAgICAgICIpIC1Ob05ld2xpbmUKICBXcml0ZS1Ib3N0ICJgciIgLU5vTmV3bGluZQp9CmlmICgkc3RyZWFtKSB7ICRzdHJlYW0uRGlzcG9zZSgpIH0KCiMgLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLSA0LiB2ZXJpZnkgZmlsZXMgLS0tLS0tLS0tCldyaXRlLUhvc3QgJycKU3RlcCAnQ2hlY2tpbmcgZXZlcnkgcmVjb25zdHJ1Y3RlZCBmaWxlIGFnYWluc3QgaXRzIGNoZWNrc3VtLi4uJwpmb3JlYWNoICgkbmFtZSBpbiAkZmlsZXMuS2V5cykgewogICRkZXN0ID0gSm9pbi1QYXRoICRPdXREaXIgJG5hbWUKICBpZiAoLW5vdCAoVGVzdC1QYXRoICRkZXN0KSkgeyBGYWlsICJUaGUgdHJhbnNmZXIgZmluaXNoZWQgYnV0ICRuYW1lIHdhcyBub3QgcmVjb25zdHJ1Y3RlZC4iIH0KICAkZ290ID0gKEdldC1GaWxlSGFzaCAtUGF0aCAkZGVzdCAtQWxnb3JpdGhtIFNIQTI1NikuSGFzaC5Ub0xvd2VyKCkKICBpZiAoJGdvdCAtbmUgJGZpbGVzWyRuYW1lXS5zaGEuVG9Mb3dlcigpKSB7IEZhaWwgIiRuYW1lIGRvZXMgbm90IG1hdGNoIGl0cyBjaGVja3N1bSBhZnRlciBkZWNvZGluZy4gU2VuZCBpdHMgY2h1bmtzIGFnYWluLiIgfQp9ClN0ZXAgIiQoJGZpbGVzLkNvdW50KSBmaWxlKHMpIHJlY29uc3RydWN0ZWQgYW5kIHZlcmlmaWVkLiIKCmlmICgtbm90ICRLZWVwVGV4dCkgewogICMgVGhlIC50eHQgY2h1bmtzIGFyZSBsYXJnZSBhbmQgbm8gbG9uZ2VyIG5lZWRlZDsgdGhlIHZlcmlmaWVkIG9yaWdpbmFscyBhcmUgaW4gJE91dERpci4KICBmb3JlYWNoICgkdCBpbiAkdGV4dHMpIHsgUmVtb3ZlLUl0ZW0gLUZvcmNlICR0LkZ1bGxOYW1lIC1FcnJvckFjdGlvbiBTaWxlbnRseUNvbnRpbnVlIH0KfQoKV3JpdGUtSG9zdCAnJwpTdGVwICJEb25lLiBUaGUgb3JpZ2luYWwgZmlsZXMgYXJlIGluOiIKU3RlcCAiICAkT3V0RGlyIgpTdGVwICdOZXh0OiBvcGVuIHRoYXQgZm9sZGVyIGFuZCBkb3VibGUtY2xpY2sgSU5TVEFMTC1PRkZMSU5FLmJhdCAodW56aXAgcGFydCAxIGZpcnN0IGlmIG5lZWRlZCkuJwpleGl0IDAK'
$EMB_DECODEbat = 'QGVjaG8gb2ZmDQp0aXRsZSBBdXRvUG9pbnQgLSBkZWNvZGUgdHJhbnNmZXINCnNldGxvY2FsDQpzZXQgIlBTTW9kdWxlUGF0aD0iDQoNCnJlbSBEb3VibGUtY2xpY2sgZW50cnkgcG9pbnQgb24gdGhlIGZhciBzaWRlIG9mIHRoZSB0cmFuc2ZlciBkZXZpY2UuIFNoaXBzIG5leHQgdG8NCnJlbSBBdXRvUG9pbnQtRGVjb2RlLnBzMSBhbmQgdGhlIEF1dG9Qb2ludC1UZXh0LSoudHh0IGNodW5rcywgYW5kIHdvcmtzIGZyb20gd2hlcmV2ZXIgdGhleQ0KcmVtIHdlcmUgY29waWVkOiBldmVyeSBwYXRoIGlzIGRlcml2ZWQgZnJvbSB0aGlzIGZpbGUncyBvd24gbG9jYXRpb24gKCV+ZHAwKS4gcHVzaGQgcmF0aGVyDQpyZW0gdGhhbiBgY2QgL2RgIHNvIGl0IGFsc28gd29ya3MgZnJvbSBhIG5ldHdvcmsgc2hhcmUgb3IgYSByZWRpcmVjdGVkIERlc2t0b3AuDQpwdXNoZCAiJX5kcDAiIHx8ICgNCiAgZWNobyBDb3VsZCBub3Qgb3BlbiAiJX5kcDAiLg0KICBwYXVzZQ0KICBleGl0IC9iIDENCikNCg0KZWNoby4NCmVjaG8gICBBdXRvUG9pbnQgLSBkZWNvZGUgdHJhbnNmZXINCmVjaG8gICA9PT09PT09PT09PT09PT09PT09PT09PT09PT0NCmVjaG8gICBGb2xkZXI6ICVDRCUNCmVjaG8uDQoNCndoZXJlIHBvd2Vyc2hlbGwgPm51bCAyPiYxIHx8ICgNCiAgZWNobyAgIFBvd2VyU2hlbGwgd2FzIG5vdCBmb3VuZCwgd2hpY2ggc2hvdWxkIG5vdCBiZSBwb3NzaWJsZSBvbiBXaW5kb3dzIDEwIG9yIDExLg0KICBlY2hvICAgTm90aGluZyBoYXMgYmVlbiBjaGFuZ2VkLg0KICBwYXVzZQ0KICBwb3BkDQogIGV4aXQgL2IgMQ0KKQ0KDQpyZW0gLUV4ZWN1dGlvblBvbGljeSBCeXBhc3MgaXMgc2NvcGVkIHRvIFRISVMgcnVuIG9ubHkgYW5kIGNoYW5nZXMgbm8gbWFjaGluZSBzZXR0aW5nLg0KcG93ZXJzaGVsbCAtTm9Qcm9maWxlIC1FeGVjdXRpb25Qb2xpY3kgQnlwYXNzIC1GaWxlICIlfmRwMEF1dG9Qb2ludC1EZWNvZGUucHMxIiAlKg0Kc2V0ICJSQz0lRVJST1JMRVZFTCUiDQoNCmVjaG8uDQppZiAiJVJDJSI9PSIwIiAoDQogIGVjaG8gICBEZWNvZGVkLiBOZXh0OiBkb3VibGUtY2xpY2sgSU5TVEFMTC1PRkZMSU5FLmJhdCBpbiB0aGUgZGVjb2RlZCBmb2xkZXIuDQopIGVsc2UgKA0KICBlY2hvICAgRGVjb2Rpbmcgc3RvcHBlZC4gUmVhZCB0aGUgbWVzc2FnZSBhYm92ZSAtLSBpdCBuYW1lcyB3aGF0IHRvIHJlLXNlbmQuDQopDQplY2hvLg0KcGF1c2UNCnBvcGQNCmV4aXQgL2IgJVJDJQ0K'
$EMB_HOWTOHEtxt = '77u/15TXqten16DXqiDXlNee15XXk9ecINeU15LXk9eV15wgZ2VtbWE0OjI2YiDXkdee15fXqdeRINeU15DXldek15zXmdeZ158NCj09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0NCg0K157XlCDXmdepINeR16rXmden15nXmdeUINeU15bXkNeqOg0KLSDXp9eR16bXmSBBdXRvUG9pbnQtVGV4dC1YWG9mWVkudHh0ICAo15TXnteV15PXnCwg157Xp9eV15PXkyDXnNeY16fXodeYKQ0KLSBERUNPREUuYmF0ICsgQXV0b1BvaW50LURlY29kZS5wczEgICjXntek16LXoNeX15nXnSDXkdeX15bXqNeUKQ0KLSDXlNen15XXkdelINeU15bXlA0KDQrXpteTIDEgLSDXnNeU16LXkdeZ16gg15HXntec15HXmdefDQotLS0tLS0tLS0tLS0tLS0tLS0tLQ0K15zXlNei15HXmdeoINeQ16og15vXnCDXlNen15HXpteZ150g16nXkdeq15nXp9eZ15nXlCwg15HXnNeZINec15PXnNeSINei15wg15DXoyDXkNeX15MuDQrXlNee16HXpNeo15nXnSDXkdep157XldeqICgxb2YyNCwgMm9mMjQuLi4pINei15XXlteo15nXnSDXnNeo15DXldeqINep15TXm9eV15wg16LXkdeoLg0K15DXnSDXlNee15zXkdeZ158g15fXldeh150gLmJhdCDXkNeVIC5wczEgLSDXnNep16DXldeqINeQ16og15TXqdedINecLURFQ09ERS5iYXQudHh0INeVLUF1dG9Qb2ludC1EZWNvZGUucHMxLnR4dCwNCteV15HXpteTINeU16nXoNeZINec15TXl9eW15nXqCDXkNeqINeU16nXnSDXlNee16fXldeo15kuDQoNCtem15MgMiAtINeR157Xl9ep15Eg15TXkNeV16TXnNeZ15nXnw0KLS0tLS0tLS0tLS0tLS0tLS0tLS0tDQoxLiDXnNep15nXnSDXkNeqINeb15wg15TXp9eR16bXmdedINeR16rXmden15nXmdeUINeX15PXqdeUINeV16jXmden15QgKNec15Ag15HXqteZ16fXmdeZ15Qg16nXnCDXlNeq16fXoNeV16ogQXV0b1BvaW50INeZ16nXoNeV16opLg0KMi4g15PXkNeR15wg16fXnNeZ16cg16LXnCBERUNPREUuYmF0Lg0KICAg15TXldeQINeR15XXk9enINep15vXnCDXlNen15HXpteZ150g15TXkteZ16LXlSDXldep15DXoyDXkNeX15Mg15zXkCDXoNek15LXnSwg15XXkNedINeX16HXqCDXntep15TXlSAtINeb15XXqteRINeR15PXmdeV16cg15DXmdeW15Qg16fXldeR16Ug15zXqdec15XXlyDXqdeV15EuDQogICDXkdeh15XXoyDXoNeV16bXqNeqINeq15nXp9eZ15nXlCBkZWNvZGVkINeV15HXlCDXlNen15XXkdelIEF1dG9Qb2ludC1Nb2RlbHMtZ2VtbWEyNmIuemlwLg0KICAgKNeU15TXldeT16LXlCDXkdeh15XXoyDXotecIElOU1RBTEwtT0ZGTElORS5iYXQg15zXkCDXqNec15XXldeg15jXmdeqIC0g15zXlNeq16LXnNedLikNCjMuINec16TXqteV15cg15DXqiBBdXRvUG9pbnQgPiBTZXR0aW5ncyA+INeQ15bXldeoINeULUFJID4g15zXnNeX15XXpSAgSW5zdGFsbCBtb2RlbHMuLi4NCiAgINeV15zXkdeX15XXqCDXkNeqIEF1dG9Qb2ludC1Nb2RlbHMtZ2VtbWEyNmIuemlwINee16rXldeaINeU16rXmden15nXmdeUIGRlY29kZWQuDQogICDXnNeX15vXldeqINei15Mg15TXodeV16MgKNeb157XlCDXk9en15XXqikuDQo0LiDXkdep15PXlCBNb2RlbCDXnNeb16rXldeRINeR15PXmdeV16c6ICBnZW1tYTQ6MjZiICAg15XXnNep157XldeoIChTYXZlKS4NCjUuINec16HXkteV16gg15XXnNek16rXldeXINeQ16ogQXV0b1BvaW50Lg0KICAg15HXqdeV16jXqiDXlNeh15jXmNeV16Eg16bXqNeZ15og15zXlNeZ15XXqjogYnVuZGxlZCDCtyAyNCBHQiBWUkFNIGRldGVjdGVkLCDXkdec15kg15TXldeT16LXlCDXkNeT15XXnteULg0KDQrXkdeT15nXp9eUDQotLS0tLQ0KLSDXlNeq15nXp9eZ15nXlCAgJUFQUERBVEElXEF1dG9Qb2ludFxvbGxhbWFcbW9kZWxzXGJsb2JzICDXpteo15nXm9eUINec16nXp9eV15wg16LXm9ep15nXlSDXmdeV16rXqCDXni0yNSBHQg0KICAoMTcg16nXnCBnZW1tYTQ6MjZiICsg157XlCDXqdeU15nXlCDXp9eV15PXnSkuDQotINeR16rXldeb16DXqiDXlNeq157XnNeV15w6INec15zXl9eV16Ug16LXnCDXm9ek16rXldeoINeULUFJLCDXldeQ15Yg15HXodeV16Mg15TXp9eV15HXpQ0KICBEb2N1bWVudHNcSGVicmV3LVdoaXNwZXItT3V0cHV0XF9sb2cudHh0ICDXpteo15nXmiDXnNeU15XXpNeZ16IgIGdlbW1hNDoyNmIuDQotINeULU9sbGFtYSDXlNeg16TXqNeTIChBcHBEYXRhXExvY2FsXFByb2dyYW1zXE9sbGFtYSkg16bXqNeZ15og15zXlNeZ16nXkNeoINeb15HXldeZLA0KICDXkNeX16jXqiDXlNeV15Ag16rXldek16Eg15DXqiDXlNek15XXqNeYIDExNDM0INeV16nXqteZINeU16rXldeb16DXldeqINeg16rXp9ei15XXqiDXnteV15zXlS4NCg0K15DXl9eo15kg16nXlNeb15XXnCDXoteV15HXkyDXkNek16nXqCDXnNee15fXldenINeQ16og16fXkdem15kg15QtdHh0INeV15DXqiDXlNeq15nXp9eZ15nXlCBkZWNvZGVkLg0K'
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
