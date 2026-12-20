# Installe ou met à jour AniList Tweaks dans le dossier choisi par l'utilisateur.
# Lancé par Installer-Windows.bat, depuis le zip de release décompressé.
$ErrorActionPreference = 'Stop'

# Fichiers et dossiers qui composent l'extension (les seuls copiés, et les seuls supprimés lors d'une mise à jour)
$items = @('manifest.json', 'background.js', 'assets', 'popup', 'scripts', 'styles')
$source = $PSScriptRoot
$manifestPath = Join-Path $source 'manifest.json'
if (-not (Test-Path $manifestPath)) {
    Write-Host "manifest.json introuvable à côté de l'installateur : décompresse tout le zip avant de lancer ce script." -ForegroundColor Red
    exit 1
}
$version = (Get-Content $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json).version

# Dernier dossier utilisé, pour proposer le même emplacement lors d'une mise à jour
$memoDir = Join-Path $env:LOCALAPPDATA 'AniList Tweaks'
$memo = Join-Path $memoDir 'dossier-installation.txt'
$default = Join-Path $env:USERPROFILE 'AniList Tweaks'
if (Test-Path $memo) {
    $saved = (Get-Content $memo -Raw -Encoding UTF8).Trim()
    if ($saved) { $default = $saved }
}

Write-Host "AniList Tweaks v$version - installation" -ForegroundColor Cyan
Write-Host "Choisis le dossier où installer l'extension dans la fenêtre qui s'ouvre."
Write-Host "(Pour une mise à jour, choisis le dossier de l'installation précédente.)"

Add-Type -AssemblyName System.Windows.Forms
$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
$dialog.Description = "Dossier d'installation d'AniList Tweaks v$version"
$dialog.ShowNewFolderButton = $true
# La boîte de dialogue ne sait présélectionner qu'un dossier existant : on remonte jusqu'au premier qui existe
$start = $default
while ($start -and -not (Test-Path $start)) { $start = Split-Path -Parent $start }
if ($start) { $dialog.SelectedPath = $start }
# Fenêtre propriétaire au premier plan, sinon la boîte de dialogue peut s'ouvrir derrière la console
$owner = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true }
$result = $dialog.ShowDialog($owner)
$owner.Dispose()
if ($result -ne [System.Windows.Forms.DialogResult]::OK) {
    Write-Host 'Installation annulée.' -ForegroundColor Yellow
    exit 0
}

$dest = [System.IO.Path]::GetFullPath($dialog.SelectedPath).TrimEnd('\')

# Dossier qui contient déjà AniList Tweaks → mise à jour sur place.
# Dossier vide → installation directe. Autre dossier → sous-dossier « AniList Tweaks », pour ne rien mélanger.
function Test-AniListTweaks($dir) {
    $m = Join-Path $dir 'manifest.json'
    return (Test-Path $m) -and ((Get-Content $m -Raw -Encoding UTF8) -match '"name"\s*:\s*"AniList Tweaks"')
}
if (-not (Test-AniListTweaks $dest) -and (Get-ChildItem -LiteralPath $dest -Force | Select-Object -First 1)) {
    $dest = Join-Path $dest 'AniList Tweaks'
}

$sourceFull = [System.IO.Path]::GetFullPath($source).TrimEnd('\')
if ($dest -ieq $sourceFull) {
    Write-Host "Ce dossier est déjà celui de l'extension décompressée : rien à copier." -ForegroundColor Yellow
} else {
    $isUpdate = Test-AniListTweaks $dest
    New-Item -ItemType Directory -Force -Path $dest | Out-Null
    foreach ($item in $items) {
        $target = Join-Path $dest $item
        # Supprime l'ancienne version pour ne pas garder de fichiers retirés de l'extension
        if (Test-Path -LiteralPath $target) { Remove-Item -LiteralPath $target -Recurse -Force }
        Copy-Item -LiteralPath (Join-Path $source $item) -Destination $target -Recurse
    }
    if ($isUpdate) { Write-Host "Mise à jour terminée dans : $dest" -ForegroundColor Green }
    else { Write-Host "Installation terminée dans : $dest" -ForegroundColor Green }
}

New-Item -ItemType Directory -Force -Path $memoDir | Out-Null
Set-Content -LiteralPath $memo -Value $dest -Encoding UTF8
Set-Clipboard -Value $dest

Write-Host ''
Write-Host "Le chemin du dossier a été copié dans le presse-papiers."
Write-Host 'Première installation :'
Write-Host '  1. Ouvre chrome://extensions (ou edge://extensions, brave://extensions...)'
Write-Host '  2. Active le « Mode développeur »'
Write-Host '  3. Clique sur « Charger l''extension non empaquetée » et colle le chemin du dossier'
Write-Host 'Mise à jour : clique sur le bouton « Recharger » de la carte AniList Tweaks dans la page des extensions.'
Write-Host ''
$open = Read-Host 'Ouvrir le dossier dans l''Explorateur ? (O/n)'
if ($open -notmatch '^[nN]') { Start-Process explorer.exe -ArgumentList "`"$dest`"" }
