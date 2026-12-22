#!/usr/bin/env bash
# Checks both ways to reach the current schema: a new database, and an upgrade of one built before baseline v2.
# Uses its own Compose project and deletes only that project's volume.
set -euo pipefail
cd "$(dirname "$0")/.."
export COMPOSE_PROJECT_NAME=pokemart-migration-check
export MYSQL_HOST_PORT="${MIGRATION_CHECK_PORT:-24306}"
OLD_REV="${OLD_REV:-531b44c}" # last revision whose changelog runs the single migrations up to 008
work="$(mktemp -d)"
old="$work/old"

cleanup() {
  docker compose down -v >/dev/null 2>&1 || true
  git worktree remove --force "$old" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

migrate() { docker compose --project-directory "$1" -f "$1/docker-compose.yml" run --rm --build liquibase "${@:2}"; }

assert_up_to_date() {
  local output
  output="$(migrate "$PWD" status 2>&1)"
  grep -q 'is up to date' <<<"$output" || { echo "$output"; echo 'Liquibase still has pending changesets'; exit 1; }
}

tables() {
  docker compose exec -T mysql sh -c 'mysql -N -u"$MYSQL_USER" -p"$MYSQL_PASSWORD" "$MYSQL_DATABASE" -e "
    SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME NOT LIKE \"DATABASECHANGELOG%\" ORDER BY 1, 2"' 2>/dev/null | tr -d '\r'
}

echo '== New database'
docker compose down -v >/dev/null 2>&1 || true
docker compose up -d --wait mysql
migrate "$PWD" update
migrate "$PWD" update
assert_up_to_date
tables >"$work/new.txt"
count="$(cut -f1 "$work/new.txt" | sort -u | wc -l | tr -d ' ')"
[ "$count" = 36 ] || { echo "Expected 36 application tables, found $count"; exit 1; }

echo "== Upgrade from $OLD_REV"
docker compose down -v >/dev/null 2>&1
git worktree add --detach "$old" "$OLD_REV"
docker compose up -d --wait mysql
migrate "$old" update
migrate "$PWD" update
migrate "$PWD" update
assert_up_to_date
tables >"$work/upgraded.txt"
diff "$work/new.txt" "$work/upgraded.txt" || { echo 'Upgraded schema differs from a new one'; exit 1; }
echo "OK: 36 tables, same columns both ways, nothing pending"
