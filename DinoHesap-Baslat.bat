@echo off
chcp 65001 >nul
title Dino Hesap
cd /d "%~dp0"

where node >nul 2>nul || (echo Node.js bulunamadi. https://nodejs.org adresinden kurun. & goto hata)
where dotnet >nul 2>nul || (echo .NET SDK bulunamadi. https://dotnet.microsoft.com/download adresinden kurun. & goto hata)

if not exist "node_modules" (
  echo Ilk kurulum: paketler indiriliyor, birkac dakika surebilir...
  call npm ci --no-audit --no-fund || goto hata
)
if not exist "server\node_modules" (
  call npm ci --prefix server --no-audit --no-fund || goto hata
)

node "server\yerel\baslat.mjs"
if not errorlevel 1 exit /b 0

:hata
echo.
echo Uygulama acilamadi ya da kapandi. Yukaridaki mesaja bakin.
pause
exit /b 1
