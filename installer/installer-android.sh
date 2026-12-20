#!/bin/sh
# Installe ou met à jour AniList Tweaks dans le dossier choisi par l'utilisateur.
# Prévu pour Termux sur Android (fonctionne aussi sous Linux et macOS) :
#   sh ~/storage/downloads/<dossier du zip décompressé>/installer-android.sh
set -e

# Fichiers et dossiers qui composent l'extension (les seuls copiés, et les seuls supprimés lors d'une mise à jour)
ITEMS="manifest.json background.js assets popup scripts styles"
SRC=$(cd "$(dirname "$0")" && pwd)

if [ ! -f "$SRC/manifest.json" ]; then
    echo "manifest.json introuvable à côté de l'installateur : décompresse tout le zip avant de lancer ce script."
    exit 1
fi
VERSION=$(sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$SRC/manifest.json" | head -n 1)

# Stockage partagé d'Android : Termux ne peut y écrire qu'après « termux-setup-storage »
if [ -d /sdcard ]; then
    if [ ! -w /sdcard ]; then
        echo "Termux n'a pas accès au stockage du téléphone."
        echo "Lance d'abord : termux-setup-storage (puis autorise l'accès), et relance ce script."
        exit 1
    fi
    DEFAULT="/sdcard/AniList-Tweaks"
else
    DEFAULT="$HOME/AniList-Tweaks"
fi

# Dernier dossier utilisé, pour proposer le même emplacement lors d'une mise à jour
MEMO="$HOME/.anilist-tweaks-dossier"
[ -f "$MEMO" ] && DEFAULT=$(cat "$MEMO")

echo "AniList Tweaks v$VERSION - installation"
echo "Dossier d'installation (Entrée pour garder la proposition) :"
printf '[%s] ' "$DEFAULT"
read -r DEST || DEST=""
[ -z "$DEST" ] && DEST="$DEFAULT"
# Remplace « ~ » en début de chemin par le dossier personnel
case "$DEST" in "~"*) DEST="$HOME${DEST#\~}" ;; esac

is_anilist_tweaks() {
    [ -f "$1/manifest.json" ] && grep -q '"name"[[:space:]]*:[[:space:]]*"AniList Tweaks"' "$1/manifest.json"
}

# Dossier qui contient déjà AniList Tweaks → mise à jour sur place.
# Dossier vide ou inexistant → installation directe. Autre dossier → sous-dossier « AniList-Tweaks ».
if [ -d "$DEST" ] && ! is_anilist_tweaks "$DEST" && [ -n "$(ls -A "$DEST")" ]; then
    DEST="$DEST/AniList-Tweaks"
fi

mkdir -p "$DEST"
DEST=$(cd "$DEST" && pwd)

if [ "$DEST" = "$SRC" ]; then
    echo "Ce dossier est déjà celui de l'extension décompressée : rien à copier."
else
    if is_anilist_tweaks "$DEST"; then MODE="Mise à jour"; else MODE="Installation"; fi
    for ITEM in $ITEMS; do
        # Supprime l'ancienne version pour ne pas garder de fichiers retirés de l'extension
        rm -rf "${DEST:?}/$ITEM"
        cp -R "$SRC/$ITEM" "$DEST/$ITEM"
    done
    echo "$MODE terminée dans : $DEST"
fi

echo "$DEST" > "$MEMO"

echo ""
echo "Première installation (navigateur Android acceptant les extensions : Kiwi, Lemur, Quetta...) :"
echo "  1. Ouvre la page des extensions du navigateur et active le « Mode développeur »"
echo "  2. Choisis « Charger l'extension non empaquetée » et sélectionne le dossier :"
echo "     $DEST"
echo "Mise à jour : appuie sur « Recharger » sur la carte AniList Tweaks dans la page des extensions."
