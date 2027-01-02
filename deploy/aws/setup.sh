#!/usr/bin/env bash
# Sets up a new Ubuntu 24.04 server and starts NCLEX Trainer. Safe to run again.
# Usage: sudo bash setup.sh
set -euo pipefail

REPO_URL=${REPO_URL:-https://github.com/dimitriderose/nclex.git}
NCLEX_ENV=${NCLEX_ENV:-/etc/nclex/nclex.env}
NCLEX_HOME=${NCLEX_HOME:-/opt/nclex}

say() { printf '\n== %s\n' "$*"; }
die() {
    printf 'ERROR: %s\n' "$*" >&2
    exit 1
}

[ "$(id -u)" = 0 ] || die "run this with sudo: sudo bash setup.sh"
# shellcheck source=/dev/null
. /etc/os-release
[ "$ID" = ubuntu ] || die "this script is for Ubuntu."
export DEBIAN_FRONTEND=noninteractive
# A new server is often still updating itself
apt_get() { apt-get -o DPkg::Lock::Timeout=600 "$@"; }

say "Installing tools and security updates"
apt_get update -q
apt_get install -y -q ca-certificates curl git openssl unattended-upgrades
cat >/etc/apt/apt.conf.d/20auto-upgrades <<'CONF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
CONF
# Restarts when an update needs it, at night in the US. The app starts again by itself.
cat >/etc/apt/apt.conf.d/52nclex-reboot <<'CONF'
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "09:30";
CONF

say "Keeping server logs for 90 days"
mkdir -p /etc/systemd/journald.conf.d
cat >/etc/systemd/journald.conf.d/nclex.conf <<'CONF'
[Journal]
Storage=persistent
MaxRetentionSec=90day
MaxFileSec=1week
SystemMaxUse=2G
CONF
systemctl restart systemd-journald

if ! command -v docker >/dev/null || ! docker compose version >/dev/null 2>&1; then
    say "Installing Docker"
    install -m 0755 -d /etc/apt/keyrings
    curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
    chmod a+r /etc/apt/keyrings/docker.asc
    echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $VERSION_CODENAME stable" \
        >/etc/apt/sources.list.d/docker.list
    apt_get update -q
    apt_get install -y -q docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
systemctl enable -q --now docker

if ! command -v aws >/dev/null && [ ! -x /snap/bin/aws ]; then
    say "Installing the AWS command line tool"
    snap install aws-cli --classic
fi
PATH=$PATH:/snap/bin

if [ ! -e /swapfile ]; then
    say "Adding 2 GB of swap"
    fallocate -l 2G /swapfile.part
    chmod 600 /swapfile.part
    mkswap /swapfile.part >/dev/null
    mv /swapfile.part /swapfile
fi
grep -qx /swapfile <<<"$(swapon --show=NAME --noheadings)" || swapon /swapfile
grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >>/etc/fstab

say "Getting the app's files"
export GIT_LFS_SKIP_SMUDGE=1
mkdir -p "$NCLEX_HOME"
if [ -d "$NCLEX_HOME/repo/.git" ]; then
    git -C "$NCLEX_HOME/repo" fetch -q origin
    git -C "$NCLEX_HOME/repo" reset -q --hard origin/HEAD
else
    git clone -q "$REPO_URL" "$NCLEX_HOME/repo"
fi

say "Settings"
mkdir -p "$(dirname "$NCLEX_ENV")"
touch "$NCLEX_ENV"
chown root:root "$NCLEX_ENV"
chmod 600 "$NCLEX_ENV"

has() { grep -q "^$1=" "$NCLEX_ENV"; }
value_of() { sed -n "s/^$1='\(.*\)'$/\1/p" "$NCLEX_ENV"; }
# Adds a setting only when it is missing, so a re-run never replaces a secret
save() { has "$1" || printf "%s='%s'\n" "$1" "$2" >>"$NCLEX_ENV"; }
# Usage: ask <setting> <question> <pattern> [hidden]
ask() {
    local answer
    has "$1" && return 0
    while true; do
        if [ "${4:-}" = hidden ]; then
            read -r -s -p "$2 (nothing shows as you paste): " answer || die "no answer."
            echo
        else
            read -r -p "$2: " answer || die "no answer."
        fi
        answer=${answer//[[:space:]]/}
        [[ $answer =~ $3 ]] && break
        echo "That doesn't look right. Try again."
    done
    save "$1" "$answer"
}

# A bucket name that has worked before is never forgotten, whatever goes wrong today
new_bucket=false
has BACKUP_BUCKET || new_bucket=true
ask DOMAIN "Your domain, such as example.org (no https://)" '^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$'
ask BACKUP_BUCKET "The name of your Lightsail bucket" '^[a-z0-9][a-z0-9-]{1,52}[a-z0-9]$'
ask CLAUDE_API_KEY "Your Claude API key" '^sk-ant-[A-Za-z0-9_-]+$' hidden

if ! has POSTGRES_PASSWORD; then
    # A new password would not open a database made with the old one
    ! docker volume inspect nclex_pgdata >/dev/null 2>&1 ||
        die "there is a database but its password is missing from $NCLEX_ENV. Put the old settings file back."
    save POSTGRES_PASSWORD "$(openssl rand -hex 32)"
fi
save POSTGRES_DB nclex
save POSTGRES_USER nclex
save JWT_SECRET "$(openssl rand -base64 48)"

if ! has AWS_REGION; then
    token=$(curl -fsS -m 5 -X PUT -H 'X-aws-ec2-metadata-token-ttl-seconds: 60' \
        http://169.254.169.254/latest/api/token) || token=
    region=$(curl -fsS -m 5 -H "X-aws-ec2-metadata-token: $token" \
        http://169.254.169.254/latest/meta-data/placement/region) || region=
    if [ -n "$region" ]; then
        save AWS_REGION "$region"
    else
        ask AWS_REGION "The AWS Region of your server, such as us-east-1" '^[a-z]{2}(-[a-z]+)+-[0-9]$'
    fi
fi

say "Checking the bucket"
bucket=$(value_of BACKUP_BUCKET)
region=$(value_of AWS_REGION)
if ! echo ok | aws s3 cp --region "$region" --only-show-errors - "s3://$bucket/setup-check" ||
    ! aws s3api delete-object --region "$region" --bucket "$bucket" --key setup-check >/dev/null; then
    [ "$new_bucket" = false ] || sed -i '/^BACKUP_BUCKET=/d' "$NCLEX_ENV"
    die "this server cannot write to the bucket '$bucket'. Check the name (BACKUP_BUCKET in $NCLEX_ENV),
and that the server is attached to the bucket (see deploy/aws/README.md). Then run setup again."
fi

say "Starting the app"
bash "$NCLEX_HOME/repo/deploy/aws/update.sh" --apply

say "Done. The app is at https://$(value_of DOMAIN)"
cat <<'NEXT'
New app:      run "sudo nclex link", open the link it prints and create your account,
              then run "sudo nclex admin <your email>".
Moving data:  restore your old data instead: "sudo nclex restore <file>".
NEXT
