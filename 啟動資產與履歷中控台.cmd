@echo off
title DiskMap Portfolio Control Console
echo 🚀 正在啟動 DiskMap Portfolio (本機資產與履歷控制台)...
echo 🌐 伺服器即將運行於 http://localhost:3000

:: Wait 1 second and then open browser
timeout /t 1 /nobreak >nul
start http://localhost:3000

:: Start the Node.js server
node server.js
