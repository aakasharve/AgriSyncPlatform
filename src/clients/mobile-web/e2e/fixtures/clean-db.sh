#!/usr/bin/env bash
# spec: r18-build-plan-2026-12-31 (R19 P12)
#
# Gives every phone flow test the same clean database, on GitHub's throw-away Postgres container only.
#
#   clean-db.sh save      keep a copy of all rows as they are now (the workflow, once, when the server is ready)
#   clean-db.sh restore   put exactly those rows back (seed.api.ts, before each test)
#
# Why: the demo seeder refuses, on purpose, to clear a farm that holds records made in the app (PurveshDemoSeeder,
# NonSeedFieldOperatorDataMessage), and that lock protects the real demo farm. Since the tests save real day records and send
# them to the server, one test left such a record and every test after it failed before its page opened. The lock stays as it is.
#
# It empties every table of the database it is pointed at, so it runs inside a GitHub job or not at all.
set -euo pipefail

if [ "${GITHUB_ACTIONS:-}" != "true" ] || [ -z "${E2E_PG_CONTAINER:-}" ]; then
  echo "clean-db.sh runs only in a GitHub job, on its own Postgres container." >&2
  exit 1
fi

in_container() { docker exec -i "$E2E_PG_CONTAINER" "$@"; }

case "${1:-}" in
  save)
    # Rows and sequence values only; the tables stay as the migrations made them.
    in_container bash -c 'pg_dump -U postgres -d agrisync --section=data > /tmp/clean.sql && wc -c /tmp/clean.sql'
    ;;
  restore)
    # One transaction, so the running server never sees a half-empty database. "replica" holds back the triggers and the
    # foreign key checks while the rows are swapped (the append-only tables have triggers that refuse a delete).
    in_container bash -c '
      set -e
      {
        cat <<"SQL"
BEGIN;
SET LOCAL lock_timeout = '"'20s'"';
SET LOCAL session_replication_role = replica;
DO $$
DECLARE every_table text;
BEGIN
  SELECT string_agg(format('"'%I.%I'"', n.nspname, c.relname), '"', '"') INTO every_table
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('"'r', 'p'"') AND n.nspname <> '"'information_schema'"' AND n.nspname !~ '"'^pg_'"';
  EXECUTE '"'TRUNCATE ' || every_table || ' CASCADE'"';
END $$;
SQL
        cat /tmp/clean.sql
        echo "COMMIT;"
      } | psql -U postgres -d agrisync -v ON_ERROR_STOP=1 -q -o /dev/null
    '
    ;;
  *)
    echo "usage: clean-db.sh save|restore" >&2
    exit 2
    ;;
esac
