#!/bin/sh
# Downloads the textbooks listed in a sha256sum manifest and verifies each one.
# Usage: download-books.sh <manifest> <destination> <base-url>
set -eu

manifest=$1
dest=$2
base=${3%/}

mkdir -p "$dest/epubs" "$dest/pdfs"

if [ "${SKIP_BOOKS:-0}" = 1 ]; then
    echo "SKIP_BOOKS=1: building without the textbooks"
    exit 0
fi

# tr: a Windows checkout may have added carriage returns
tr -d '\r' < "$manifest" | while read -r sum path; do
    [ -n "$path" ] || continue
    echo "Downloading $path"
    if ! curl -fsSL --connect-timeout 30 --speed-limit 1024 --speed-time 60 \
            --retry 5 --retry-all-errors -o "$dest/$path" "$base/$path"; then
        echo "ERROR: could not download $base/$path" >&2
        echo "Build with SKIP_BOOKS=1 to leave the textbooks out." >&2
        exit 1
    fi
    if ! echo "$sum  $dest/$path" | sha256sum -c >/dev/null 2>&1; then
        echo "ERROR: $path from $base does not match its checksum in the manifest" >&2
        exit 1
    fi
done
