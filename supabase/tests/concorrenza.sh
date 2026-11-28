#!/usr/bin/env bash
# 20 dispositivi creano un preventivo nello stesso istante: i numeri devono essere tutti diversi.
set -euo pipefail
URL="$1"
run() {
  psql "$URL" -X -q -v ON_ERROR_STOP=1 -o /dev/null <<SQL
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', false);
set role authenticated;
select public.salva_preventivo(jsonb_build_object('id', gen_random_uuid(), 'cliente_id', '10000000-0000-0000-0000-000000000001',
  'data', '2026-12-01', 'righe', jsonb_build_array(jsonb_build_object('descrizione', 'prova $1', 'qta', 1, 'prezzo_cent', 100))));
SQL
}
export -f run; export URL
seq 1 20 | xargs -P 20 -I{} bash -c 'run {}'
read -r tot distinti < <(psql "$URL" -X -At -F ' ' -c "select count(*), count(distinct numero) from public.preventivi where data = '2026-12-01'")
if [ "$tot" != "20" ] || [ "$distinti" != "20" ]; then echo "TEST FALLITO: $tot preventivi, $distinti numeri distinti"; exit 1; fi
echo "test concorrenza numerazione: OK ($tot preventivi, $distinti numeri diversi)"
