#!/usr/bin/env bash
# Memulihkan berkas dari scripts/backup.sh ke database KOSONG.
#   DATABASE_URL=... BACKUP_PASSPHRASE=... bash scripts/restore.sh berkas.sql.enc
set -euo pipefail
: "${DATABASE_URL:?isi DATABASE_URL}" "${BACKUP_PASSPHRASE:?isi BACKUP_PASSPHRASE}"
openssl enc -d -aes-256-cbc -pbkdf2 -pass env:BACKUP_PASSPHRASE -in "$1" | ${PSQL:-psql} "$DATABASE_URL" -v ON_ERROR_STOP=1 -q
