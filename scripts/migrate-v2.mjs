#!/usr/bin/env node
// @ts-check
// Converte l'esportazione JSON della v2.0 in uno script SQL di importazione per Supabase.
// Non si collega a nessun database: produce un file da controllare e poi eseguire.
//
//   node scripts/migrate-v2.mjs --input export.json --sql import.sql [--report report.json]
//
// Lo script SQL è idempotente (ON CONFLICT DO NOTHING) e gira in un'unica transazione:
// se qualcosa non va non viene scritto nulla.
import { readFileSync, writeFileSync } from 'node:fs';
import { mapLegacyExport, fingerprint } from './lib/legacy-map.mjs';

const args = Object.fromEntries(process.argv.slice(2).reduce((/** @type {string[][]} */ a, v, i, arr) => (v.startsWith('--') ? [...a, [v.slice(2), arr[i + 1]]] : a), []));
if (!args.input || !args.sql) {
  console.error('Uso: node scripts/migrate-v2.mjs --input export.json --sql import.sql [--report report.json]');
  process.exit(2);
}

const exp = JSON.parse(readFileSync(args.input, 'utf8'));
const { rows, errors, warnings } = mapLegacyExport(exp);
const fp = fingerprint(rows);

/** @param {unknown} v */
export function lit(v) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'number') { if (!Number.isFinite(v)) throw new Error('numero non valido'); return String(v); }
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  return "'" + String(v).replace(/'/g, "''") + "'";
}

/**
 * @param {string} table
 * @param {any[]} list
 * @param {string} conflict
 */
function inserts(table, list, conflict, raw = /** @type {Record<string,(v:any)=>string>} */ ({})) {
  if (!list.length) return '';
  const cols = Object.keys(list[0]);
  const values = list.map((r) => '  (' + cols.map((c) => (raw[c] ? raw[c](r[c]) : lit(r[c]))).join(', ') + ')').join(',\n');
  return `insert into public.${table} (${cols.join(', ')}) values\n${values}\non conflict (${conflict}) do nothing;\n\n`;
}

if (errors.length) {
  console.error('Errori nei dati di origine, importazione NON generata:');
  for (const e of errors) console.error(' - ' + e);
  if (args.report) writeFileSync(args.report, JSON.stringify({ errors, warnings, fingerprint: fp }, null, 2));
  process.exit(1);
}

const clienti = rows.clienti.map((c) => ({ ...c, created_at: c.created_at ? c.created_at + 'T12:00:00+01:00' : null }));
let sql = `-- Importazione dati Officina Iodice v2.0 → Supabase
-- Generato il ${new Date().toISOString()} da ${args.input}
-- Attesi: ${JSON.stringify(fp)}
begin;
set local app.bypass = 'on';
set local statement_timeout = '60s';
`;
sql += inserts('clienti', clienti.filter((c) => c.created_at), 'id');
// eslint-disable-next-line no-unused-vars
sql += inserts('clienti', clienti.filter((c) => !c.created_at).map(({ created_at, ...x }) => x), 'id');
sql += inserts('veicoli', rows.veicoli, 'id');
// Se il numero è già stato usato nel nuovo sistema, quello importato diventa "V2-<numero>".
sql += inserts('preventivi', rows.preventivi.map((p) => ({ ...p, numero: p.numero ?? `LEGACY-${p.legacy_id}` })), 'id', {
  numero: (n) => `(select case when exists (select 1 from public.preventivi where numero = ${lit(n)}) then ${lit('V2-' + n)} else ${lit(n)} end)`,
});
sql += inserts('preventivo_righe', rows.preventivo_righe, 'preventivo_id, posizione');
sql += inserts('lavori', rows.lavori, 'id');
sql += inserts('lavori_economia', rows.lavori_economia, 'lavoro_id');
sql += inserts('pagamenti', rows.pagamenti, 'id');
sql += inserts('appuntamenti', rows.appuntamenti, 'id');
if (rows.impostazioni) {
  const i = rows.impostazioni;
  sql += `update public.impostazioni set nome = coalesce(${lit(i.nome)}, nome), indirizzo = ${lit(i.indirizzo)}, telefono = ${lit(i.telefono)}, piva = ${lit(i.piva)}, tariffa_oraria_cent = ${lit(i.tariffa_oraria_cent)}, iva_pct = ${lit(i.iva_pct)} where id = 1;\n`;
}
// Allinea il contatore dei preventivi ai numeri importati, per non ridare numeri già usati.
sql += `insert into public.contatori_preventivi (anno, ultimo)
select split_part(numero, '-', 1)::int, max(split_part(numero, '-', 2)::int) from public.preventivi
where numero ~ '^\\d{4}-\\d+$' group by 1
on conflict (anno) do update set ultimo = greatest(public.contatori_preventivi.ultimo, excluded.ultimo);
commit;
`;
writeFileSync(args.sql, sql);
if (args.report) writeFileSync(args.report, JSON.stringify({ errors, warnings, fingerprint: fp }, null, 2));
console.log(JSON.stringify({ ok: true, warnings, fingerprint: fp }, null, 2));
