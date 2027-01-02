#!/usr/bin/env bash
# Replaces the database with a backup from the bucket or a dump file on this server.
# Usage: restore.sh                      lists what is in the bucket
#        restore.sh <name or file> [--yes]
set -euo pipefail
here=$(dirname "$(readlink -f "$0")")
# shellcheck source=lib.sh
. "$here/lib.sh"

load_env
: "${BACKUP_BUCKET:?is not set in $NCLEX_ENV}"
source_name=${1:-}

if [ -z "$source_name" ]; then
    aws s3 ls --recursive "s3://$BACKUP_BUCKET/"
    echo
    echo "Restore one with: sudo nclex restore <name>"
    exit 0
fi

take_lock 600 || die "a backup or update is running. Try again in a few minutes."
mkdir -p "$NCLEX_DATA/tmp"
chmod 700 "$NCLEX_DATA/tmp"
downloaded=
backend_stopped=false
cleanup() {
    [ -z "$downloaded" ] || rm -f "$downloaded"
    if [ "$backend_stopped" = true ]; then
        compose up -d --wait backend >/dev/null || log "ERROR: the backend did not start again." >&2
    fi
}
trap cleanup EXIT

key=
if [ -f "$source_name" ]; then
    file=$source_name
else
    # A name in the bucket: as listed, or a nightly backup's name without its folder
    key=$source_name
    [[ $key == */* ]] || { [[ $key != nclex-[0-9]*Z-*.dump ]] || key=backups/$key; }
    downloaded=$(mktemp "$NCLEX_DATA/tmp/restore.XXXXXX")
    file=$downloaded
    aws s3 cp --only-show-errors "s3://$BACKUP_BUCKET/$key" "$file" ||
        die "there is no file $source_name, and no $key in the bucket."
fi
compose exec -T postgres pg_restore -f /dev/null <"$file" ||
    die "$source_name is not a complete dump made with pg_dump -Fc. Nothing was changed."

if [ "${2:-}" != --yes ]; then
    read -r -p "Replace ALL the data in the app with $source_name? Type yes to go on: " answer
    [ "$answer" = yes ] || die "nothing was changed."
fi

log "Backing up the current database first."
BACKUP_TAG=before-restore bash "$here/backup.sh" </dev/null || die "that backup failed, so nothing was changed."

psql() {
    compose exec -T -e PGOPTIONS=-cclient_min_messages=warning postgres \
        psql -v ON_ERROR_STOP=1 -q -U "$POSTGRES_USER" -d postgres "$@" </dev/null
}

backend_stopped=true
compose stop backend </dev/null
# Into a new database, so that a failed restore leaves the current one as it was
psql -c "DROP DATABASE IF EXISTS ${POSTGRES_DB}_restore WITH (FORCE);" \
    -c "DROP DATABASE IF EXISTS ${POSTGRES_DB}_previous WITH (FORCE);" \
    -c "CREATE DATABASE ${POSTGRES_DB}_restore;"
compose exec -T postgres pg_restore --no-owner --no-privileges --exit-on-error \
    -U "$POSTGRES_USER" -d "${POSTGRES_DB}_restore" <"$file" ||
    die "the restore failed. The current data is unchanged."
# An old backup must not bring back a sign-up link that has since been replaced. The app makes
# a new code when it starts. (psql takes the last -d.)
psql -d "${POSTGRES_DB}_restore" -c "DO \$\$ BEGIN
    IF to_regclass('public.signup_code') IS NOT NULL THEN UPDATE signup_code SET code = NULL; END IF;
END \$\$;" || die "could not clear the old sign-up link. The current data is unchanged."
psql -c "ALTER DATABASE $POSTGRES_DB RENAME TO ${POSTGRES_DB}_previous;" \
    -c "ALTER DATABASE ${POSTGRES_DB}_restore RENAME TO $POSTGRES_DB;"

if ! compose up -d --wait --wait-timeout "${HEALTH_TIMEOUT:-420}" backend; then
    log "The app does not start on the restored data. Putting the previous data back." >&2
    compose stop backend
    psql -c "ALTER DATABASE $POSTGRES_DB RENAME TO ${POSTGRES_DB}_restore;" \
        -c "ALTER DATABASE ${POSTGRES_DB}_previous RENAME TO $POSTGRES_DB;" \
        -c "DROP DATABASE ${POSTGRES_DB}_restore WITH (FORCE);"
    die "the restore was undone."
fi
backend_stopped=false
psql -c "DROP DATABASE ${POSTGRES_DB}_previous WITH (FORCE);"
log "Restored $source_name."
log "The sign-up link has changed. Send the new one to anyone who still needs it: sudo nclex link"

# An uploaded dump holds everyone's data and is not removed with the old backups
if [ -n "$key" ] && [[ $key != backups/* ]]; then
    if [ "${2:-}" != --yes ]; then
        read -r -p "Delete $key from the bucket now that it is restored? [Y/n] " answer
        if [[ $answer == [nN]* ]]; then exit 0; fi
    fi
    aws s3api delete-object --bucket "$BACKUP_BUCKET" --key "$key" >/dev/null
    log "Deleted $key from the bucket."
fi
