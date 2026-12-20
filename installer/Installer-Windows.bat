@echo off
rem Lance l'installateur PowerShell placé à côté de ce fichier (contourne la politique d'exécution des scripts).
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0installer-windows.ps1"
pause
