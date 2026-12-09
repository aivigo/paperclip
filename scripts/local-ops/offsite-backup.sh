#!/usr/bin/env bash
# Encrypted off-machine backup of a local Paperclip instance.
#
# Packs the newest database backup (data/backups/*.sql.gz), the secrets keys
# (without them encrypted secrets in the database cannot be read), the
# instance config and the locally patched Telegram plugin, encrypts the bundle
# with AES-256 (openssl, PBKDF2) and writes it to PAPERCLIP_OFFSITE_DIR, e.g. a
# Google Drive / OneDrive folder or an external disk. Then it decrypts the
# copy once to prove it is readable, and prunes old copies.
#
# One-time setup (the passphrase lives in the macOS Keychain, never in a file):
#   security add-generic-password -a "$USER" -s paperclip-offsite-backup -w
#   (it prompts for the passphrase; keep a copy of it somewhere safe —
#    without it the backups cannot be decrypted)
#
# Usage:
#   PAPERCLIP_OFFSITE_DIR="/Volumes/Backup/paperclip" scripts/local-ops/offsite-backup.sh [--fresh]
#   or put PAPERCLIP_OFFSITE_DIR=... in ~/.paperclip/offsite-backup.env
#
#   --fresh   take a new database backup first (pnpm db:backup; server must be running)
#
# Env:
#   PAPERCLIP_OFFSITE_DIR     destination folder (required)
#   PAPERCLIP_OFFSITE_KEEP    encrypted copies to keep (default 14)
#   PAPERCLIP_INSTANCE_DIR    default ~/.paperclip/instances/default
#   PAPERCLIP_HOME            default ~/.paperclip
set -euo pipefail

ENV_FILE="${HOME}/.paperclip/offsite-backup.env"
# shellcheck disable=SC1090
[[ -f "$ENV_FILE" ]] && source "$ENV_FILE"

PAPERCLIP_HOME="${PAPERCLIP_HOME:-$HOME/.paperclip}"
INSTANCE_DIR="${PAPERCLIP_INSTANCE_DIR:-$PAPERCLIP_HOME/instances/default}"
BACKUP_DIR="$INSTANCE_DIR/data/backups"
KEEP="${PAPERCLIP_OFFSITE_KEEP:-14}"
KEYCHAIN_SERVICE="paperclip-offsite-backup"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

log() { printf '[offsite-backup] %s\n' "$*"; }
die() { printf '[offsite-backup] ERROR: %s\n' "$*" >&2; exit 1; }

[[ -n "${PAPERCLIP_OFFSITE_DIR:-}" ]] || die "Set PAPERCLIP_OFFSITE_DIR (env or $ENV_FILE)."
[[ -d "$PAPERCLIP_OFFSITE_DIR" ]] || die "Destination does not exist: $PAPERCLIP_OFFSITE_DIR"
[[ -d "$BACKUP_DIR" ]] || die "No backup dir: $BACKUP_DIR"
command -v openssl >/dev/null || die "openssl not found"
[[ "$KEEP" =~ ^[0-9]+$ && "$KEEP" -ge 1 ]] || die "PAPERCLIP_OFFSITE_KEEP must be a positive integer"

if [[ "${1:-}" == "--fresh" ]]; then
  log "Taking a fresh database backup (pnpm db:backup)…"
  (cd "$REPO_ROOT" && pnpm db:backup) || die "pnpm db:backup failed (is the server running?)"
fi

# The Keychain is the normal source; PAPERCLIP_OFFSITE_PASSPHRASE (already in
# the environment) is only for tests and CI-style runs.
if [[ -z "${PAPERCLIP_OFFSITE_PASSPHRASE:-}" ]]; then
  PASSPHRASE="$(security find-generic-password -a "$USER" -s "$KEYCHAIN_SERVICE" -w 2>/dev/null)" \
    || die "No passphrase in Keychain. Run: security add-generic-password -a \"\$USER\" -s $KEYCHAIN_SERVICE -w"
  export PAPERCLIP_OFFSITE_PASSPHRASE="$PASSPHRASE"
  unset PASSPHRASE
fi

LATEST="$(ls -t "$BACKUP_DIR"/*.sql.gz 2>/dev/null | head -1 || true)"
[[ -n "$LATEST" ]] || die "No *.sql.gz in $BACKUP_DIR"
gzip -t "$LATEST" || die "Latest backup is corrupt: $LATEST"
log "Database backup: $(basename "$LATEST") ($(du -h "$LATEST" | cut -f1))"

STAGE="$(mktemp -d "${TMPDIR:-/tmp}/paperclip-offsite.XXXXXX")"
chmod 700 "$STAGE"
trap 'rm -rf "$STAGE"' EXIT

mkdir -p "$STAGE/bundle/db" "$STAGE/bundle/instance" "$STAGE/bundle/plugins"
cp "$LATEST" "$STAGE/bundle/db/"
cp -R "$INSTANCE_DIR/secrets" "$STAGE/bundle/instance/secrets"
cp "$INSTANCE_DIR/config.json" "$STAGE/bundle/instance/config.json"
for f in package.json package-lock.json; do
  [[ -f "$PAPERCLIP_HOME/plugins/$f" ]] && cp "$PAPERCLIP_HOME/plugins/$f" "$STAGE/bundle/plugins/"
done
TELEGRAM_DIST="$PAPERCLIP_HOME/plugins/node_modules/paperclip-plugin-telegram/dist"
if [[ -d "$TELEGRAM_DIST" ]]; then
  mkdir -p "$STAGE/bundle/plugins/paperclip-plugin-telegram"
  cp -R "$TELEGRAM_DIST" "$STAGE/bundle/plugins/paperclip-plugin-telegram/dist"
fi
cat > "$STAGE/bundle/MANIFEST.txt" <<EOF
Paperclip offsite backup
created: $(date -u +%Y-%m-%dT%H:%M:%SZ)
host: $(hostname -s)
database backup: $(basename "$LATEST")
contents:
  db/<file>.sql.gz                 database (restore with runDatabaseRestore / scripts/local-ops/restore-test.ts)
  instance/secrets/                master.key etc. — copy back to ~/.paperclip/instances/default/secrets/
  instance/config.json             instance config
  plugins/                         plugin manifest + locally patched Telegram plugin dist
EOF

STAMP="$(date +%Y%m%d-%H%M%S)"
OUT="$PAPERCLIP_OFFSITE_DIR/paperclip-offsite-$STAMP.tar.gz.enc"
TMP_OUT="$OUT.partial"

log "Encrypting → $OUT"
tar -C "$STAGE/bundle" -czf - . \
  | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:PAPERCLIP_OFFSITE_PASSPHRASE -out "$TMP_OUT"

log "Verifying the encrypted copy decrypts…"
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:PAPERCLIP_OFFSITE_PASSPHRASE -in "$TMP_OUT" \
  | tar -tzf - | grep -q "db/$(basename "$LATEST")" || { rm -f "$TMP_OUT"; die "Verification failed; nothing kept."; }
mv "$TMP_OUT" "$OUT"
(cd "$PAPERCLIP_OFFSITE_DIR" && shasum -a 256 "$(basename "$OUT")" > "$(basename "$OUT").sha256")
log "OK: $(du -h "$OUT" | cut -f1)"

# Prune: keep the newest $KEEP copies.
mapfile_list="$(ls -t "$PAPERCLIP_OFFSITE_DIR"/paperclip-offsite-*.tar.gz.enc 2>/dev/null | tail -n +$((KEEP + 1)) || true)"
if [[ -n "$mapfile_list" ]]; then
  while IFS= read -r old; do
    rm -f "$old" "$old.sha256"
    log "Pruned $(basename "$old")"
  done <<< "$mapfile_list"
fi
unset PAPERCLIP_OFFSITE_PASSPHRASE
log "Done."
