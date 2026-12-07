#!/usr/bin/env bash
# Postgres sekali pakai untuk uji (port 54329). Pakai: bash scripts/test-db.sh [start|stop]
case "${1:-start}" in
  start) docker run -d --rm --name sidang-pg-test -p 127.0.0.1:54329:5432 -e POSTGRES_PASSWORD=test postgres:17-alpine >/dev/null 2>&1 || true
         until docker exec sidang-pg-test pg_isready -U postgres >/dev/null 2>&1; do sleep 1; done; echo "siap: postgres://postgres:test@127.0.0.1:54329/postgres" ;;
  stop)  docker stop sidang-pg-test ;;
esac
