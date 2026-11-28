#!/usr/bin/env node
// @ts-check
// Confronta l'esportazione v2.0 con il database importato: conteggi, totali e ogni singolo record.
//   node scripts/verify-migration.mjs --input export.json --database-url postgres://...
// Esce con codice 1 se trova anche una sola differenza.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { mapLegacyExport, fingerprint } from './lib/legacy-map.mjs';

const args = Object.fromEntries(process.argv.slice(2).reduce((/** @type {string[][]} */ a, v, i, arr) => (v.startsWith('--') ? [...a, [v.slice(2), arr[i + 1]]] : a), []));
const url = args['database-url'] || process.env.DATABASE_URL;
if (!args.input || !url) { console.error('Uso: --input export.json --database-url URL'); process.exit(2); }

const { rows } = mapLegacyExport(JSON.parse(readFileSync(args.input, 'utf8')));
const atteso = fingerprint(rows);

/** @param {string} q */
const query = (q) => JSON.parse(execFileSync('psql', [url, '-X', '-At', '-c', q], { encoding: 'utf8' }).trim() || 'null');

const db = query(`select json_build_object(
  'clienti', (select json_agg(json_build_object('legacy_id', legacy_id, 'id', id, 'nome', nome, 'tipo', tipo, 'telefono', telefono)) from public.clienti where legacy_id is not null and deleted_at is null),
  'veicoli', (select json_agg(json_build_object('legacy_id', legacy_id, 'id', id, 'cliente_id', cliente_id, 'targa', targa, 'km', km, 'marca', marca, 'modello', modello)) from public.veicoli where legacy_id is not null and deleted_at is null),
  'lavori', (select json_agg(json_build_object('legacy_id', l.legacy_id, 'id', l.id, 'cliente_id', l.cliente_id, 'veicolo_id', l.veicolo_id, 'descrizione', l.descrizione, 'stato', l.stato,
              'data_consegna', l.data_consegna, 'km', l.km, 'importo_cent', s.importo_cent, 'pagato_cent', s.pagato_cent))
             from public.lavori l left join public.lavori_saldo s on s.lavoro_id = l.id where l.legacy_id is not null and l.deleted_at is null),
  'preventivi', (select count(*) from public.preventivi where legacy_id is not null),
  'appuntamenti', (select count(*) from public.appuntamenti where legacy_id is not null))`);

/** @type {string[]} */ const diff = [];
const byLegacy = (/** @type {any[]|null} */ a) => new Map((a || []).map((x) => [x.legacy_id, x]));
const dbC = byLegacy(db.clienti), dbV = byLegacy(db.veicoli), dbL = byLegacy(db.lavori);
const eq = (/** @type {string} */ what, /** @type {unknown} */ a, /** @type {unknown} */ b) => { if (String(a ?? '') !== String(b ?? '')) diff.push(`${what}: atteso "${a}", trovato "${b}"`); };

for (const c of rows.clienti) {
  const d = dbC.get(c.legacy_id);
  if (!d) { diff.push(`cliente ${c.legacy_id} mancante`); continue; }
  eq(`cliente ${c.legacy_id} id`, c.id, d.id); eq(`cliente ${c.legacy_id} nome`, c.nome, d.nome); eq(`cliente ${c.legacy_id} tipo`, c.tipo, d.tipo); eq(`cliente ${c.legacy_id} telefono`, c.telefono, d.telefono);
}
for (const v of rows.veicoli) {
  const d = dbV.get(v.legacy_id);
  if (!d) { diff.push(`veicolo ${v.legacy_id} mancante`); continue; }
  for (const k of ['cliente_id', 'targa', 'km', 'marca', 'modello']) eq(`veicolo ${v.legacy_id} ${k}`, v[k], d[k]);
}
const pagati = new Map(rows.pagamenti.map((p) => [p.lavoro_id, p.importo_cent]));
const importi = new Map(rows.lavori_economia.map((e) => [e.lavoro_id, e.importo_cent]));
for (const l of rows.lavori) {
  const d = dbL.get(l.legacy_id);
  if (!d) { diff.push(`lavoro ${l.legacy_id} mancante`); continue; }
  for (const k of ['cliente_id', 'veicolo_id', 'descrizione', 'stato', 'data_consegna', 'km']) eq(`lavoro ${l.legacy_id} ${k}`, l[k], d[k]);
  eq(`lavoro ${l.legacy_id} importo`, importi.get(l.id), d.importo_cent);
  eq(`lavoro ${l.legacy_id} pagato`, pagati.get(l.id) ?? 0, d.pagato_cent ?? 0);
}
const trovato = {
  clienti: dbC.size, veicoli: dbV.size, lavori: dbL.size, preventivi: db.preventivi, appuntamenti: db.appuntamenti,
  importo_totale_cent: [...dbL.values()].reduce((s, x) => s + (x.importo_cent || 0), 0),
  pagato_cent: [...dbL.values()].reduce((s, x) => s + (x.pagato_cent || 0), 0),
};
for (const k of /** @type {const} */ (['clienti', 'veicoli', 'lavori', 'preventivi', 'appuntamenti', 'importo_totale_cent', 'pagato_cent'])) eq(`totale ${k}`, atteso[k], trovato[k]);

console.log(JSON.stringify({ atteso, trovato, differenze: diff.length }, null, 2));
if (diff.length) { console.error('DIFFERENZE:\n - ' + diff.join('\n - ')); process.exit(1); }
console.log('VERIFICA MIGRAZIONE: nessuna differenza');
