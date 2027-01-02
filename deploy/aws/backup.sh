#!/usr/bin/env bash
# Copies the database to the bucket, then removes copies older than 30 days.
# A timer runs this nightly; update.sh and restore.sh run it first.
set -euo pipefail
here=$(dirname "$(readlink -f "$0")")
# shellcheck source=lib.sh
. "$here/lib.sh"

KEEP_DAYS=30
# Kept however old they are, so a server that stopped backing up never loses its last copies
KEEP_AT_LEAST=3

load_env
take_lock 3600 || die "another update or restore has been running for an hour. No backup was made."
: "${BACKUP_BUCKET:?is not set in $NCLEX_ENV}"

mkdir -p "$NCLEX_DATA/tmp"
chmod 700 "$NCLEX_DATA/tmp"
dump=$(mktemp "$NCLEX_DATA/tmp/backup.XXXXXX")
trap 'rm -f "$dump"' EXIT

name=nclex-$(date -u +%Y%m%dT%H%M%SZ)-${BACKUP_TAG:-nightly}.dump
key=backups/$name

compose exec -T postgres pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc </dev/null >"$dump" ||
    die "BACKUP FAILED: pg_dump did not finish. Nothing was uploaded."
# Reads the whole file, which fails on one that is cut short
compose exec -T postgres pg_restore -f /dev/null <"$dump" ||
    die "BACKUP FAILED: the dump is damaged. Nothing was uploaded."

aws s3 cp --only-show-errors "$dump" "s3://$BACKUP_BUCKET/$key" ||
    die "BACKUP FAILED: could not upload to the bucket $BACKUP_BUCKET."
size=$(stat -c %s "$dump")
stored=$(aws s3api head-object --bucket "$BACKUP_BUCKET" --key "$key" --query ContentLength --output text) ||
    die "BACKUP FAILED: the uploaded copy cannot be found."
[ "$stored" = "$size" ] || die "BACKUP FAILED: the bucket holds $stored bytes of $size."
log "Backed up to $key ($size bytes)."

# Reached only after a good backup. Names start with the date, so they sort by age.
cutoff=nclex-$(date -u -d "$KEEP_DAYS days ago" +%Y%m%dT%H%M%SZ)
listed=$(aws s3api list-objects-v2 --bucket "$BACKUP_BUCKET" --prefix backups/nclex- \
    --query 'Contents[].Key' --output text) || die "could not list old backups, so none were removed."
tr '\t' '\n' <<<"$listed" | LC_ALL=C sort | head -n -"$KEEP_AT_LEAST" |
    while read -r old; do
        [[ ${old#backups/} < $cutoff ]] || continue
        aws s3api delete-object --bucket "$BACKUP_BUCKET" --key "$old" >/dev/null
        log "Removed old backup $old."
    done
