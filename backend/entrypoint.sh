#!/bin/sh
# Volumes are mounted as root (Railway): fix ownership, then drop to the unprivileged user (S-33).
set -e
if [ "$(id -u)" = "0" ]; then
  mkdir -p "$DATA_DIR"
  chown -R node:node "$DATA_DIR"
  exec setpriv --reuid=node --regid=node --init-groups "$@"
fi
exec "$@"
