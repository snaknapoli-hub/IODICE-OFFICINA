import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTarga, isTargaValida, waNumber, totaliPreventivo, riepilogoMese, testoRiepilogo, anteprimaNumero, saldoLavoro, normalizeTelefono } from '../../packages/core/domain.js';

test('targhe', () => {
  assert.equal(normalizeTarga(' ab 123-cd '), 'AB123CD');
  assert.ok(isTargaValida('AB123CD'));
  assert.ok(!isTargaValida('A'));
});
test('whatsapp', () => {
  assert.equal(waNumber('333 1234567'), '393331234567');
  assert.equal(waNumber('+39 333 1234567'), '393331234567');
  assert.equal(waNumber('0039 333 1234567'), '393331234567');
  assert.equal(normalizeTelefono('12'), '');
});
test('totali preventivo come nel database', () => {
  const t = totaliPreventivo({ righe: [{ qta: 2, prezzo_cent: 4000 }, { qta: '1,5', prezzo_cent: 4500 }], sconto_pct: 10, iva_pct: 22 });
  assert.deepEqual([t.imponibile, t.sconto, t.base, t.iva, t.totale], [14750, 1475, 13275, 2921, 16196]);
  assert.equal(totaliPreventivo({ righe: [{ qta: 'x', prezzo_cent: 100 }] }).totale, 0);
});
test('saldo lavoro', () => {
  assert.deepEqual(saldoLavoro({ importo_cent: 1000, pagamenti: [{ importo_cent: 400 }] }), { importo: 1000, pagato: 400, residuo: 600, saldato: false });
});
test('riepilogo mensile commerciante', () => {
  const L = [
    { stato: 'consegnato', data_consegna: '2026-11-03', importo_cent: 7000, pagato_cent: 7000 },
    { stato: 'consegnato', data_consegna: '2026-11-20', importo_cent: 14000, pagato_cent: 0 },
    { stato: 'lavorazione', data_ingresso: '2026-11-21', importo_cent: 50000 },
    { stato: 'consegnato', data_consegna: '2026-10-30', importo_cent: 9000 },
    { stato: 'consegnato', data_consegna: '2026-11-22', importo_cent: 1000, deleted_at: '2026-11-22' },
  ];
  const r = riepilogoMese(L, '2026-11');
  assert.deepEqual([r.lavori, r.totale, r.pagato, r.daIncassare], [2, 21000, 7000, 14000]);
  const t = testoRiepilogo({ nomeOfficina: 'Officina', cliente: 'Commerciante', mese: '2026-11', righe: [{ data: '2026-11-03', targa: 'AB123CD', descrizione: 'Olio\nFiltro', importo_cent: 7000, pagato: true }], totale: 21000, pagato: 7000, daIncassare: 14000 });
  assert.match(t, /RIEPILOGO NOVEMBRE 2026/);
  assert.match(t, /03\/11 AB123CD – Olio, Filtro – 70,00 € \(pagato\)/);
  assert.match(t, /Da saldare: 140,00 €/);
});
test('anteprima numero', () => {
  assert.equal(anteprimaNumero(['2026-001', '2026-009', '2025-120'], '2026'), '2026-010');
});
