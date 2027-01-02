#!/usr/bin/env bash
# Installs the newest published version, and goes back to the previous one if it doesn't
# become healthy. A timer runs this every 5 minutes.
# Usage: update.sh [--apply]   --apply also restarts what changed when there is no new version
set -euo pipefail
here=$(dirname "$(readlink -f "$0")")
# shellcheck source=lib.sh
. "$here/lib.sh"

apply=false
[ "${1:-}" != --apply ] || apply=true
REPO=${REPO:-dimitriderose/nclex}
REPO_URL=${REPO_URL:-https://github.com/$REPO.git}
HEALTH_TIMEOUT=${HEALTH_TIMEOUT:-420}
export GIT_LFS_SKIP_SMUDGE=1

load_env
if ! take_lock "$([ "$apply" = true ] && echo 1800 || echo 0)"; then
    log "A backup, restore or update is running. Trying again later."
    exit 0
fi

state=$NCLEX_DATA/state
releases=$NCLEX_HOME/releases
mkdir -p "$state" "$releases"
touch "$state/failed"

# Whether every service becomes healthy and the app answers
start_release() {
    compose_for "$1" up -d --wait --wait-timeout "$HEALTH_TIMEOUT" --remove-orphans &&
        compose_for "$1" exec -T caddy wget -qO /dev/null http://frontend/api/health </dev/null
}

# Stops one release and starts another. Everything is made again from the new compose file:
# changing a network under running containers can leave them unable to find each other.
# The database and certificates are in volumes, which "down" keeps.
switch_to() {
    compose_for "$1" down --remove-orphans && start_release "$1"
}

# The release's scripts, compose file and book list, from the same commit as its images
fetch_files() {
    local sha=$1 dir=$releases/$1
    [ ! -d "$dir" ] || return 0
    [ -d "$NCLEX_HOME/repo/.git" ] || git clone -q "$REPO_URL" "$NCLEX_HOME/repo"
    git -C "$NCLEX_HOME/repo" fetch -q origin
    rm -rf "$dir.part"
    mkdir -p "$dir.part"
    git -C "$NCLEX_HOME/repo" archive "$sha" deploy/aws frontend/download-books.sh frontend/books.sha256 |
        tar -x -C "$dir.part"
    local script
    for script in "$dir.part"/deploy/aws/*.sh; do
        bash -n "$script"
    done
    mv "$dir.part" "$dir"
}

# Gives a release a folder holding exactly the textbooks its books.sha256 lists. Each book is
# kept by its checksum as soon as it is verified, so it is downloaded once: every download
# costs the repository owner Git LFS bandwidth.
fetch_books() {
    local sha=$1 sum path
    local books=$NCLEX_DATA/books staging=$NCLEX_DATA/books.part
    local store=$NCLEX_DATA/books/store set=$NCLEX_DATA/books/sets/$1
    local base=${BOOKS_BASE_URL:-https://media.githubusercontent.com/media/$REPO/$sha/docs/books}
    mkdir -p "$store" "$set/epubs" "$set/pdfs"
    # nginx, which is not root, reads them
    chmod 755 "$NCLEX_DATA" "$books" "$books/sets" "$set" "$set/epubs" "$set/pdfs"
    while read -r sum path <&3; do
        [ -n "$path" ] || continue
        # Checked every time, as a power cut can leave a damaged file
        if ! sha256sum -c --status 2>/dev/null <<<"$sum  $store/$sum"; then
            log "Downloading $path"
            rm -rf "$staging"
            mkdir -p "$staging"
            echo "$sum  $path" >"$staging/wanted"
            if ! sh "$releases/$sha/frontend/download-books.sh" "$staging/wanted" "$staging" "$base" >/dev/null; then
                rm -rf "$staging"
                echo "$sha" >"$state/books-failed"
                die "a textbook could not be downloaded. The books already here are kept. Trying again in an hour."
            fi
            chmod 644 "$staging/$path"
            sync "$staging/$path"
            mv -f "$staging/$path" "$store/$sum"
        fi
        [ "$set/$path" -ef "$store/$sum" ] || ln -f "$store/$sum" "$set/$path"
    done 3< <(tr -d '\r' <"$releases/$sha/frontend/books.sha256")
    rm -rf "$staging" "$state/books-failed"
}

# Whether this version's textbooks failed to download in the last hour
recently_failed() {
    [ -e "$state/books-failed" ] && [ "$(cat "$state/books-failed")" = "$1" ] &&
        [ -n "$(find "$state/books-failed" -mmin -60)" ]
}

# Timers and the nclex command, once a release is known to work
install_tools() {
    local dir=$1
    [ -d /run/systemd/system ] || return 0
    cp "$dir"/deploy/aws/systemd/nclex-* /etc/systemd/system/
    ln -sfn "$NCLEX_HOME/current/deploy/aws/nclex.sh" /usr/local/bin/nclex
    systemctl daemon-reload
    # Not after "nclex stop", which turned them off on purpose
    [ -e "$state/stopped" ] || systemctl enable -q --now nclex-update.timer nclex-backup.timer
}

# The app is healthy again after a run by hand or by setup.sh, which ends "nclex stop"
started() {
    [ "$apply" != true ] || rm -f "$state/stopped"
}

# Keeps the running release and the one before it; an 80 GB disk fills up otherwise.
# Only the running release's textbooks are kept, so removed editions are gone.
prune() {
    local keep_a=$1 keep_b=$2 image dir
    for dir in "$releases"/*; do
        case ${dir##*/} in "$keep_a" | "$keep_b") ;; *) rm -rf "$dir" ;; esac
    done
    for image in backend frontend speech; do
        docker image ls --format '{{.Tag}}' "$IMAGE_PREFIX/nclex-$image" |
            while read -r tag; do
                case $tag in
                    "$keep_a" | "$keep_b" | current | '<none>') ;;
                    *) docker image rm "$IMAGE_PREFIX/nclex-$image:$tag" >/dev/null || true ;;
                esac
            done
    done
    docker image prune -f >/dev/null
    for dir in "$NCLEX_DATA/books/sets"/*; do
        [ "${dir##*/}" = "$keep_a" ] || rm -rf "$dir"
    done
    # A stored book that no set links to any more
    find "$NCLEX_DATA/books/store" -type f -links 1 -delete
}

old=$(current_release)
old_sha=${old##*/}

if [ -e "$state/pending" ]; then
    log "The last update was interrupted."
    rm "$state/pending"
    [ -z "$old" ] || switch_to "$old" || log "ERROR: the running version is not healthy." >&2
fi

# Publishing moves this one tag last, once all three images are pushed, so a
# half-published version is never seen.
marker=$IMAGE_PREFIX/nclex-backend:current
docker pull -q "$marker" >/dev/null ||
    die "could not pull $marker. Has a version been published, and are the three packages public? See deploy/aws/README.md."
sha=$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$marker")
[[ $sha =~ ^[0-9a-f]{40}$ ]] || die "$marker does not say which commit it was built from."

if [ "$sha" = "$old_sha" ] || grep -qx "$sha" "$state/failed"; then
    if [ "$apply" = true ]; then
        [ -n "$old" ] || die "version $sha failed to start before. Delete $state/failed to try it again."
        fetch_books "$old_sha"
        start_release "$old" || die "the app is not healthy. See: sudo nclex logs"
        started
        install_tools "$old"
        log "Running version $old_sha."
    fi
    exit 0
fi

# After a textbook failed to download, the timer waits an hour before trying this version again
if [ "$apply" != true ] && recently_failed "$sha"; then
    exit 0
fi
log "Installing version $sha."
fetch_files "$sha"
new=$releases/$sha
fetch_books "$sha"
compose_for "$new" pull -q || die "could not download version $sha. Trying again later."

if [ -n "$old" ]; then
    # After "nclex stop" the database is not running, and the backup needs it
    [ ! -e "$state/stopped" ] || compose_for "$old" up -d --wait postgres || die "the database did not start."
    BACKUP_TAG=update bash "$old/deploy/aws/backup.sh" || die "the backup failed, so the update was not started."
fi

echo "$sha" >"$state/pending"
if switch_to "$new"; then
    ln -sfn "$new" "$NCLEX_HOME/current.new"
    mv -T "$NCLEX_HOME/current.new" "$NCLEX_HOME/current"
    rm "$state/pending"
    started
    install_tools "$new"
    prune "$sha" "${old_sha:-$sha}"
    log "Running version $sha."
    exit 0
fi

log "ERROR: version $sha did not become healthy. Its last messages:" >&2
compose_for "$new" logs --tail 40 >&2 || true
# With nothing to go back to, the next run tries again: the settings may be at fault
if [ -n "$old" ]; then
    echo "$sha" >>"$state/failed"
    log "Going back to version $old_sha."
    switch_to "$old" || die "the previous version is not healthy either. See: sudo nclex logs"
    rm "$state/pending"
    started
    install_tools "$old"
    die "kept version $old_sha. Version $sha will not be tried again."
fi
rm "$state/pending"
die "the app did not start. Check the Claude key and domain in $NCLEX_ENV, then run setup.sh again."
