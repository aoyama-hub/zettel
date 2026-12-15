@echo off
REM Starts the Zettel server. Edit the paths below if you put things elsewhere.
REM Run it by hand, or point a scheduled task at this file.

if "%ZETTEL_NOTES%"=="" set ZETTEL_NOTES=C:\zettel\notes
if "%ZETTEL_DRAFTS%"=="" set ZETTEL_DRAFTS=C:\notes\drafts
if "%ZETTEL_HOST%"==""  set ZETTEL_HOST=127.0.0.1
if "%ZETTEL_PORT%"==""  set ZETTEL_PORT=8787

cd /d "%~dp0.."
node server\server.mjs
