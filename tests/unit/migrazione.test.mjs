import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mapLegacyExport, fingerprint, legacyUuid } from '../../scripts/lib/legacy-map.mjs';

const fixture = JSON.parse(readFileSync(new URL('../fixtures/v2-sintetico.json', import.meta.url), 'utf8'));

test('uuid deterministico (uguale a md5()::uuid di PostgreSQL)', () => {
  // select md5('officina-iodice:abc')::uuid  →  verificato in scripts/db-test.sh
  assert.match(legacyUuid('abc'), /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  assert.equal(legacyUuid('abc'), legacyUuid('abc'));
});
test('mappatura dati sintetici', () => {
  const { rows, errors, warnings } = mapLegacyExport(fixture);
  assert.deepEqual(errors, []);
  assert.equal(warnings.length, 1);
  const fp = fingerprint(rows);
  assert.equal(fp.importo_totale_cent, 123456 + 9000 + 45050);
  assert.equal(fp.pagato_cent, 123456);
  assert.equal(rows.veicoli.find((v) => v.legacy_id === 'veiB00000002').targa, 'BB222BB');
  assert.equal(rows.veicoli.find((v) => v.legacy_id === 'veiA00000001').km, 85000);
  const aperto = rows.lavori.find((l) => l.legacy_id === 'lavB00000003');
  assert.equal(aperto.stato, 'lavorazione');
  assert.equal(aperto.data_consegna, null);
  assert.equal(rows.preventivo_righe[1].qta, 1.5);
});
test('errori bloccanti: collegamenti rotti, targhe doppie, importi illeggibili', () => {
  const bad = { collections: {
    clienti: [{ id: 'c1', nome: 'A' }],
    veicoli: [{ id: 'v1', clienteId: 'c1', targa: 'AA1' }, { id: 'v2', clienteId: 'cX', targa: 'aa 1' }],
    lavori: [{ id: 'l1', clienteId: 'c1', veicoloId: 'vZ', descrizione: 'x', importo: '12,345', stato: 'consegnato' }],
  } };
  const { errors } = mapLegacyExport(bad);
  assert.ok(errors.some((e) => e.includes('cX inesistente')));
  assert.ok(errors.some((e) => e.includes('duplicata')));
  assert.ok(errors.some((e) => e.includes('vZ inesistente')));
  assert.ok(errors.some((e) => e.includes('importo non valido')));
});
