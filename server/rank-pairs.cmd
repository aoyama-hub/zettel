@echo off
REM Nightly pair ranking. Needs GEMINI_API_KEY as a user environment variable.
REM Point a daily scheduled task at this file.

if "%ZETTEL_NOTES%"=="" set ZETTEL_NOTES=C:\zettel\notes

cd /d "%ZETTEL_NOTES%"
node scripts\rank-pairs.mjs
