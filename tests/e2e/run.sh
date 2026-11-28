#!/usr/bin/env bash
# Test end-to-end con browser reale. Richiede PostgreSQL e Chrome/Chromium (in CI: immagine con Playwright).
set -euo pipefail
cd "$(dirname "$0")/../.."
node scripts/build-web.mjs >/dev/null
if [ -z "${DATABASE_URL:-}" ]; then
  PGBIN="$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)"
  TMP="$(mktemp -d)"; RUN=()
  if [ "$(id -u)" = "0" ]; then chown postgres "$TMP"; RUN=(runuser -u postgres --); fi
  "${RUN[@]}" "$PGBIN/initdb" -D "$TMP/data" -U postgres -A trust >/dev/null
  "${RUN[@]}" "$PGBIN/pg_ctl" -D "$TMP/data" -o "-p 54330 -k $TMP -c listen_addresses=''" -l "$TMP/log" -w start >/dev/null
  trap '"${RUN[@]}" "$PGBIN/pg_ctl" -D "$TMP/data" -m immediate stop >/dev/null; rm -rf "$TMP"' EXIT
  export DATABASE_URL="postgresql://postgres@/postgres?host=$TMP&port=54330"
else
  psql "$DATABASE_URL" -X -q -c "drop schema if exists public cascade; create schema public; drop schema if exists app cascade; drop schema if exists auth cascade; drop schema if exists storage cascade;" >/dev/null 2>&1
fi
P=(psql "$DATABASE_URL" -X -q -v ON_ERROR_STOP=1 -o /dev/null)
"${P[@]}" -f supabase/tests/00_supabase_shim.sql
for f in supabase/migrations/*.sql; do "${P[@]}" -f "$f"; done
"${P[@]}" -f tests/e2e/seed.sql
echo "== e2e: app con Worker =="
node --test --test-concurrency=1 tests/e2e/*.e2e.mjs
echo "== e2e: app diretta su Supabase (GitHub Pages) =="
psql "$DATABASE_URL" -X -q -c "drop schema if exists public cascade; create schema public; drop schema if exists app cascade; drop schema if exists auth cascade; drop schema if exists storage cascade;" >/dev/null 2>&1
"${P[@]}" -f supabase/tests/00_supabase_shim.sql
for f in supabase/migrations/*.sql; do "${P[@]}" -f "$f"; done
"${P[@]}" -f tests/e2e/seed.sql
E2E_MODALITA=diretto node --test --test-concurrency=1 tests/e2e/*.e2e.mjs
