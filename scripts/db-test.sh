#!/usr/bin/env bash
# Applica le migrazioni su un PostgreSQL di prova e lancia i test SQL.
# Uso locale: scripts/db-test.sh   (avvia un cluster temporaneo)
# In CI: DATABASE_URL=postgres://... scripts/db-test.sh
set -euo pipefail
cd "$(dirname "$0")/.."
TMP=""
if [ -z "${DATABASE_URL:-}" ]; then
  PGBIN="$(ls -d /usr/lib/postgresql/*/bin | sort -V | tail -1)"
  TMP="$(mktemp -d)"
  RUN=()
  if [ "$(id -u)" = "0" ]; then chown postgres "$TMP"; RUN=(runuser -u postgres --); fi
  "${RUN[@]}" "$PGBIN/initdb" -D "$TMP/data" -U postgres -A trust >/dev/null
  "${RUN[@]}" "$PGBIN/pg_ctl" -D "$TMP/data" -o "-p 54329 -k $TMP -c listen_addresses=''" -l "$TMP/log" -w start >/dev/null
  trap '"${RUN[@]}" "$PGBIN/pg_ctl" -D "$TMP/data" -m immediate stop >/dev/null; rm -rf "$TMP"' EXIT
  DATABASE_URL="postgresql://postgres@/postgres?host=$TMP&port=54329"
fi
PSQL=(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -X)
"${PSQL[@]}" -c "drop schema if exists public cascade; create schema public; drop schema if exists app cascade;" >/dev/null
"${PSQL[@]}" -f supabase/tests/00_supabase_shim.sql >/dev/null
for f in supabase/migrations/*.sql; do
  echo "migrazione: $f"
  "${PSQL[@]}" -f "$f" >/dev/null
done
for f in supabase/tests/[1-9]*.sql; do
  echo "test: $f"
  "${PSQL[@]}" -o /dev/null -f "$f"
done
bash supabase/tests/concorrenza.sh "$DATABASE_URL"
# Gli id stabili della migrazione devono coincidere tra Node e PostgreSQL.
A="$(node -e "import('./scripts/lib/legacy-map.mjs').then(m=>console.log(m.legacyUuid('cliA00000001')))")"
B="$(psql "$DATABASE_URL" -X -At -c "select md5('officina-iodice:cliA00000001')::uuid")"
[ "$A" = "$B" ] || { echo "TEST FALLITO: id migrazione diversi ($A / $B)"; exit 1; }
echo "test id stabili migrazione: OK"
if [ -n "${IMPORT_CHECK:-}" ]; then
  echo "prova di importazione su database pulito: $IMPORT_CHECK"
  "${PSQL[@]}" -c "drop schema if exists public cascade; create schema public; drop schema if exists app cascade; delete from storage.objects; delete from storage.buckets; truncate auth.users cascade;" >/dev/null 2>&1
  for f in supabase/migrations/*.sql; do "${PSQL[@]}" -f "$f" >/dev/null; done
  node scripts/migrate-v2.mjs --input "$IMPORT_CHECK" --sql /tmp/import.sql >/dev/null
  "${PSQL[@]}" -f /tmp/import.sql >/dev/null
  node scripts/verify-migration.mjs --input "$IMPORT_CHECK" --database-url "$DATABASE_URL"
fi
echo "OK: migrazioni e test SQL superati"
