#!/usr/bin/env bash
# The server's one command: sudo nclex <what>
set -euo pipefail
here=$(dirname "$(readlink -f "$0")")
# shellcheck source=lib.sh
. "$here/lib.sh"

what=${1:-}
[ $# -eq 0 ] || shift
case $what in
    status)
        load_env
        dir=$(current_release)
        echo "Version: ${dir##*/}"
        compose ps
        df -h /
        free -h
        ;;
    logs)
        load_env
        compose logs --tail "${TAIL:-100}" "$@"
        ;;
    backup) exec bash "$here/backup.sh" ;;
    restore) exec bash "$here/restore.sh" "$@" ;;
    update)
        bash "$here/update.sh" --apply
        ;;
    update-log) journalctl -u nclex-update -u nclex-backup -n "${TAIL:-100}" --no-pager ;;
    link)
        # The private link for creating an account. The app makes the code when it starts.
        load_env
        code=$(compose exec -T postgres psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tAq \
            -c 'SELECT code FROM signup_code WHERE id = 1' </dev/null) || die "could not read the link. See: sudo nclex status"
        [ -n "$code" ] || die "there is no sign-up code yet. Run: sudo nclex stop, then sudo nclex start."
        echo "https://$DOMAIN/login#signup=$code"
        ;;
    stop)
        load_env
        take_lock 1800 || die "a backup or update is still running."
        mkdir -p "$NCLEX_DATA/state"
        touch "$NCLEX_DATA/state/stopped"
        systemctl disable -q --now nclex-update.timer nclex-backup.timer
        compose stop
        ;;
    start)
        load_env
        take_lock 1800 || die "a backup or update is still running."
        compose up -d --wait
        rm -f "$NCLEX_DATA/state/stopped"
        systemctl enable -q --now nclex-update.timer nclex-backup.timer
        ;;
    admin)
        # Makes an account an administrator, and approves it if it was waiting. It is signed out,
        # and signs in again as one.
        [ $# -eq 1 ] || die "usage: sudo nclex admin you@example.com"
        load_env
        found=$(compose exec -T postgres psql -v ON_ERROR_STOP=1 -v "email=$1" -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tAq <<'SQL'
UPDATE users SET role = 'ADMIN', approved_at = COALESCE(approved_at, now()),
    token_version = token_version + 1 WHERE lower(email) = lower(:'email') RETURNING email;
SQL
        )
        [ -n "$found" ] || die "there is no account with the email $1."
        log "$found is now an administrator."
        ;;
    reset-two-factor)
        # For someone who has lost their phone and recovery codes, as an administrator with nobody
        # else to ask. The same as the reset in Admin: signed out, passkeys deleted (they may be on
        # the lost phone), and it can be set up again.
        [ $# -eq 1 ] || die "usage: sudo nclex reset-two-factor you@example.com"
        load_env
        found=$(compose exec -T postgres psql -v ON_ERROR_STOP=1 -v "email=$1" -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tAq <<'SQL'
WITH person AS (
    UPDATE users SET two_factor_at = NULL, totp_secret = NULL, totp_enabled_at = NULL,
        totp_last_step = NULL, token_version = token_version + 1
    WHERE lower(email) = lower(:'email') RETURNING id, email
), codes AS (
    DELETE FROM recovery_codes WHERE user_id IN (SELECT id FROM person)
), sessions AS (
    DELETE FROM refresh_tokens WHERE user_id IN (SELECT id FROM person)
), passkeys AS (
    DELETE FROM webauthn_credentials WHERE user_id IN (SELECT id FROM person)
)
SELECT email FROM person;
SQL
        )
        [ -n "$found" ] || die "there is no account with the email $1."
        log "$found can sign in with just the password, and then sets up two-factor sign-in again."
        ;;
    *)
        cat <<'USAGE'
sudo nclex status            what is running, disk and memory
sudo nclex logs [service]    messages from the app (backend, frontend, caddy, postgres, speech)
sudo nclex update-log        what updates and backups did
sudo nclex update            look for a new version now
sudo nclex backup            back up the database now
sudo nclex restore           list backups; add a name to restore one
sudo nclex link              the private link for creating an account
sudo nclex admin <email>     approve an account and make it an administrator
sudo nclex reset-two-factor <email>
                             let someone back in who lost their phone and recovery codes
sudo nclex stop | start      stop or start the app
USAGE
        ;;
esac
