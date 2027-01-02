# Shared by the server's scripts. Source it; don't run it.
# shellcheck shell=bash

# The variables can be set to try the scripts somewhere other than the server.
NCLEX_ENV=${NCLEX_ENV:-/etc/nclex/nclex.env}
NCLEX_HOME=${NCLEX_HOME:-/opt/nclex}
NCLEX_DATA=${NCLEX_DATA:-/var/lib/nclex}
NCLEX_PROJECT=${NCLEX_PROJECT:-nclex}
# Where the AWS CLI's snap puts it; timers don't always look there
PATH=$PATH:/snap/bin
export PATH

log() { printf '%s %s\n' "$(date -u +%FT%TZ)" "$*"; }
die() {
    log "ERROR: $*" >&2
    exit 1
}

load_env() {
    [ -r "$NCLEX_ENV" ] || die "cannot read $NCLEX_ENV. Run the command with sudo, or run setup.sh first."
    set -a
    # shellcheck source=/dev/null
    . "$NCLEX_ENV"
    set +a
    IMAGE_PREFIX=${IMAGE_PREFIX:-ghcr.io/dimitriderose}
    export IMAGE_PREFIX
}

# Only one of update, backup and restore at a time. Usage: take_lock <seconds to wait>
take_lock() {
    # A script started by one that holds the lock must not wait for it
    [ -z "${NCLEX_LOCKED:-}" ] || return 0
    mkdir -p "$NCLEX_DATA"
    exec 9>"$NCLEX_DATA/lock"
    flock -w "$1" 9 || return 1
    export NCLEX_LOCKED=1
}

# The folder of the release that is running, or nothing before the first one.
current_release() {
    if [ -e "$NCLEX_HOME/current" ]; then readlink -f "$NCLEX_HOME/current"; fi
}

# docker compose for one release. Usage: compose_for <release-folder> <arguments>...
compose_for() {
    local dir=$1
    shift
    # Each release has a folder holding exactly its own textbooks
    RELEASE=${dir##*/} BOOKS_DIR=$NCLEX_DATA/books/sets/${dir##*/} docker compose -p "$NCLEX_PROJECT" -f "$dir/deploy/aws/compose.yml" "$@"
}

# docker compose for the running release
compose() {
    local dir
    dir=$(current_release)
    [ -n "$dir" ] || die "no version is installed yet. Run setup.sh."
    compose_for "$dir" "$@"
}
