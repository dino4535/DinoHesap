@echo off
chcp 65001 >nul
title Dino Hesap - Sifre yenile
cd /d "%~dp0"

where node >nul 2>nul || (echo Node.js bulunamadi. https://nodejs.org adresinden kurun. & goto son)
if not exist "server\node_modules" (echo Once DinoHesap-Baslat.bat dosyasini bir kez acin. & goto son)

node "server\yerel\sifre-yenile.mjs"

:son
echo.
pause
