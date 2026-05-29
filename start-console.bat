@echo off
title DiskMap Portfolio Control Console
echo 🚀 Starting DiskMap Portfolio (Local Disk Asset & Resume Console)...
echo 🌐 Server will run at http://localhost:3000

:: Wait 1 second and then open browser
timeout /t 1 /nobreak >nul
start http://localhost:3000

:: Start the Node.js server
node server.js
