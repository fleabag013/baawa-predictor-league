#!/usr/bin/env bash
# Rebuild a throwaway Postgres database, apply all migrations, run every suite.
set -euo pipefail
PSQL="${PSQL:-psql}"
DB="${DB:-bpl_test}"
dropdb --if-exists "$DB"; createdb "$DB"
$PSQL -d "$DB" -q -v ON_ERROR_STOP=1 -f 00_supabase_stub.sql
for m in migrations/*.sql; do echo "applying $m"; $PSQL -d "$DB" -q -v ON_ERROR_STOP=1 -f "$m"; done
for t in tests/*.sql;      do echo "--- $t";      $PSQL -d "$DB" -q -v ON_ERROR_STOP=1 -f "$t"; done
