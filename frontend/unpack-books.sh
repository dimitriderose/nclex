#!/bin/sh
# Unpacks each textbook's sections and pictures, so the app can show one section by itself.
# Usage: unpack-books.sh <epubs-directory> <destination>
set -eu

epubs=$1
dest=$2

mkdir -p "$dest"

if [ "${SKIP_BOOKS:-0}" = 1 ]; then
    echo "SKIP_BOOKS=1: no textbook sections to unpack"
    exit 0
fi

for epub in "$epubs"/*.epub; do
    name=${epub##*/}
    # The keys in src/data/books.ts
    case $name in
        Nursing-Pharmacology-*) key=pharmacology ;;
        Nursing-Fundamentals-*) key=fundamentals ;;
        Nursing-Skills-*) key=skills ;;
        Nursing-Mental-Health-*) key=mentalhealth ;;
        Nursing-Management-*) key=management ;;
        Nursing-Advanced-Skills-*) key=advancedskills ;;
        Health-Alterations-*) key=healthalterations ;;
        Nursing-Health-Promotion-*) key=healthpromotion ;;
        *)
            echo "ERROR: no book key for $name" >&2
            exit 1
            ;;
    esac
    # A book appears under its key only once it is whole, so an interrupted run can be finished.
    [ -d "$dest/$key" ] && continue
    echo "Unpacking $name"
    tmp="$dest/.$key"
    rm -rf "$tmp"
    # Every book keeps its content under EPUB/, and its pictures and videos under EPUB/assets/.
    unzip -q -o "$epub" 'EPUB/*.xhtml' 'EPUB/assets/*' -x '*.ttf' '*.otf' '*.woff' '*.woff2' '*.css' -d "$tmp"
    mv "$tmp/EPUB" "$dest/$key"
    rmdir "$tmp"
done
