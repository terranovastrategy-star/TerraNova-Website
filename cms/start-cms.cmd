@echo off
rem Starts the Insights CMS on this computer and opens it in the browser.
rem Keep this window open while you work; close it to stop the CMS.
cd /d "%~dp0.."
node cms\server.js --open
pause
