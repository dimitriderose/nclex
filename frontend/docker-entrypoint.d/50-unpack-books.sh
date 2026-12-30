#!/bin/sh
# Docker Compose mounts the books instead of building them in, so their sections are unpacked here.
set -eu

books=/usr/share/nginx/html/books

if [ -z "$(ls "$books/chapters" 2>/dev/null)" ] && ls "$books"/epubs/*.epub >/dev/null 2>&1; then
    # Git LFS leaves small text files in place of books that were not pulled. The app runs without them.
    SKIP_BOOKS=0 sh /usr/local/bin/unpack-books.sh "$books/epubs" "$books/chapters" ||
        echo "Could not unpack the textbooks. Run 'git lfs pull' and restart to open sections beside questions." >&2
fi
