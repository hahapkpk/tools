@echo off
powershell.exe -NoProfile -File "%~dp0Manage.ps1" -Action Rollback
pause
