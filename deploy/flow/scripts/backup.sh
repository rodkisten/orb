#!/usr/bin/env bash
# Orb Flow — PostgreSQL backup / restore.
#
# Backups are logical dumps compressed with zstd, written to a root-owned dir
# (default /var/backups/orb-flow). Restore is exercised in the runbook and must
# be tested before trusting it.
#
# Usage:
#   backup.sh            # create a timestamped dump
#   backup.sh restore <file.sql.zst>
set -euo pipefail

cd "$(dirname "$0")"

BACKUP_DIR="${FLOW_BACKUP_DIR:-/var/backups/orb-flow}"

container_id() {
  docker compose ps -q flow-postgres
}

do_backup() {
  install -d -m 0700 "$BACKUP_DIR"
  local stamp out
  stamp="$(date -u +%Y%m%dT%H%M%SZ)"
  out="${BACKUP_DIR}/flow-${stamp}.sql.zst"
  # shellcheck disable=SC1091
  set -a; . ./.env; set +a
  docker compose exec -T flow-postgres \
    pg_dump -U "${FLOW_DB_USER}" "${FLOW_DB_NAME:-hatchet}" \
    | zstd -19 -T0 -o "$out"
  chmod 0600 "$out"
  echo "[orb-flow] backup written: $out ($(du -h "$out" | cut -f1))"
}

do_restore() {
  local file="$1"
  [[ -f "$file" ]] || { echo "no such backup: $file" >&2; exit 1; }
  echo "[orb-flow] restoring $file into flow-postgres..."
  # shellcheck disable=SC1091
  set -a; . ./.env; set +a
  zstd -dc "$file" | docker compose exec -T flow-postgres \
    psql -v ON_ERROR_STOP=1 -U "${FLOW_DB_USER}" "${FLOW_DB_NAME:-hatchet}"
  echo "[orb-flow] restore complete. Restart engine: docker compose restart flow-engine."
}

case "${1:-backup}" in
  backup) do_backup ;;
  restore) do_restore "${2:?usage: backup.sh restore <file>}" ;;
  *) echo "usage: backup.sh [backup|restore <file>]" >&2; exit 1 ;;
esac

# Verify the DB container exists.
[[ -n "$(container_id)" ]] || { echo "flow-postgres not running" >&2; exit 1; }
