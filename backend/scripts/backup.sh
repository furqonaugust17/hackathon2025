#!/usr/bin/env bash
# S-53: cadangan manual berkala. Memakai pg_dump (perlu klien PostgreSQL versi >= server).
# Tidak menyertakan ISI tabel yang berisi dokumen, jawaban, atau kredensial hidup (S-35).
#   DATABASE_URL=... BACKUP_PASSPHRASE=... bash scripts/backup.sh [folder-tujuan]
# Hasil: berkas .sql.enc (AES-256, pbkdf2). Simpan di luar Supabase. Pulihkan dengan scripts/restore.sh.
set -euo pipefail
: "${DATABASE_URL:?isi DATABASE_URL}" "${BACKUP_PASSPHRASE:?isi BACKUP_PASSPHRASE}"
dir="${1:-backups}"; mkdir -p "$dir"
file="$dir/sidang-$(date -u +%Y%m%d-%H%M%S).sql.enc"
${PG_DUMP:-pg_dump} "$DATABASE_URL" --no-owner --no-privileges \
  --exclude-table-data=documents --exclude-table-data=questions --exclude-table-data=answers \
  --exclude-table-data=credentials --exclude-table-data=tickets --exclude-table-data=admin_sessions --exclude-table-data=uploads \
  | openssl enc -aes-256-cbc -pbkdf2 -salt -pass env:BACKUP_PASSPHRASE -out "$file"
chmod 600 "$file"
echo "$file"
