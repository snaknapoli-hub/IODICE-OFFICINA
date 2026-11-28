// @ts-check
// Trasforma l'esportazione della v2.0 (raccolte JSON) nelle righe del nuovo database.
// Funzione pura: nessun accesso a rete o database. Usata da import e verifica.
import { createHash } from 'node:crypto';
import { parseEuroToCents } from '../../packages/core/money.js';
import { normalizeTarga, isTargaValida, STATI_LAVORO, STATI_PREVENTIVO, STATI_APPUNTAMENTO, parseQta } from '../../packages/core/domain.js';

/** Stesso calcolo di md5('officina-iodice:' || id)::uuid in PostgreSQL. */
export function legacyUuid(/** @type {string} */ legacyId) {
  const h = createHash('md5').update('officina-iodice:' + legacyId).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const isDate = (/** @type {unknown} */ s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const txt = (/** @type {unknown} */ s) => (s === undefined || s === null ? null : String(s).trim() === '' ? null : String(s));
const int = (/** @type {unknown} */ s) => {
  if (s === undefined || s === null || String(s).trim() === '') return null;
  const n = Number(String(s).replace(/[.\s]/g, ''));
  return Number.isInteger(n) && n >= 0 ? n : NaN;
};

/**
 * @param {{collections: Record<string, any[]>}} exp
 */
export function mapLegacyExport(exp) {
  const c = exp.collections || {};
  /** @type {string[]} */ const errors = [];
  /** @type {string[]} */ const warnings = [];
  const out = { clienti: /** @type {any[]} */ ([]), veicoli: /** @type {any[]} */ ([]), lavori: /** @type {any[]} */ ([]), lavori_economia: /** @type {any[]} */ ([]), pagamenti: /** @type {any[]} */ ([]), preventivi: /** @type {any[]} */ ([]), preventivo_righe: /** @type {any[]} */ ([]), appuntamenti: /** @type {any[]} */ ([]), impostazioni: /** @type {any|null} */ (null) };

  const clienteIds = new Set();
  for (const r of c.clienti || []) {
    if (!r.id) { errors.push('cliente senza id'); continue; }
    if (!txt(r.nome)) errors.push(`cliente ${r.id}: nome mancante`);
    clienteIds.add(r.id);
    out.clienti.push({
      id: legacyUuid(r.id), legacy_id: r.id, tipo: r.tipo === 'commerciante' ? 'commerciante' : 'privato',
      nome: txt(r.nome) ?? '(senza nome)', referente: txt(r.referente), telefono: txt(r.telefono), email: txt(r.email),
      cf: txt(r.cf), indirizzo: txt(r.indirizzo), note: txt(r.note),
      created_at: isDate(r.creato) ? r.creato : null,
    });
  }

  const veicoloIds = new Set();
  const targhe = new Map();
  for (const r of c.veicoli || []) {
    const targa = normalizeTarga(r.targa);
    if (!isTargaValida(targa)) errors.push(`veicolo ${r.id}: targa non valida "${r.targa}"`);
    if (targhe.has(targa)) errors.push(`veicolo ${r.id}: targa ${targa} duplicata (anche ${targhe.get(targa)})`);
    targhe.set(targa, r.id);
    if (!clienteIds.has(r.clienteId)) errors.push(`veicolo ${r.id}: cliente ${r.clienteId} inesistente`);
    const km = int(r.km);
    if (Number.isNaN(km)) errors.push(`veicolo ${r.id}: km non validi "${r.km}"`);
    const anno = int(r.anno);
    veicoloIds.add(r.id);
    out.veicoli.push({
      id: legacyUuid(r.id), legacy_id: r.id, cliente_id: legacyUuid(r.clienteId), targa,
      marca: txt(r.marca), modello: txt(r.modello), anno: Number.isNaN(anno) ? null : anno, km: Number.isNaN(km) ? null : km,
      alimentazione: txt(r.alim), telaio: txt(r.telaio), revisione: isDate(r.revisione) ? r.revisione : null,
      tagliando: txt(r.tagliando), note: txt(r.note),
    });
  }

  for (const r of c.lavori || []) {
    if (!clienteIds.has(r.clienteId)) errors.push(`lavoro ${r.id}: cliente ${r.clienteId} inesistente`);
    if (r.veicoloId && !veicoloIds.has(r.veicoloId)) errors.push(`lavoro ${r.id}: veicolo ${r.veicoloId} inesistente`);
    const stato = STATI_LAVORO.includes(r.stato) ? r.stato : 'accettato';
    if (stato !== r.stato) warnings.push(`lavoro ${r.id}: stato "${r.stato}" sostituito con "accettato"`);
    const cents = parseEuroToCents(r.importo);
    if (Number.isNaN(cents)) errors.push(`lavoro ${r.id}: importo non valido "${r.importo}"`);
    const km = int(r.km);
    if (Number.isNaN(km)) errors.push(`lavoro ${r.id}: km non validi "${r.km}"`);
    const dataIngresso = isDate(r.dataIngresso) ? r.dataIngresso : null;
    let dataConsegna = isDate(r.dataConsegna) ? r.dataConsegna : null;
    if (stato === 'consegnato' && !dataConsegna) { dataConsegna = dataIngresso; warnings.push(`lavoro ${r.id}: data consegna mancante, usata data ingresso`); }
    const id = legacyUuid(r.id);
    out.lavori.push({
      id, legacy_id: r.id, cliente_id: legacyUuid(r.clienteId), veicolo_id: r.veicoloId ? legacyUuid(r.veicoloId) : null,
      descrizione: txt(r.descrizione) ?? '(senza descrizione)', eseguito: txt(r.eseguito), stato,
      data_ingresso: dataIngresso, data_consegna: dataConsegna, consegna_prevista: isDate(r.consegnaPrevista) ? r.consegnaPrevista : null,
      km: Number.isNaN(km) ? null : km, meccanico: txt(r.meccanico), note: txt(r.note),
      preventivo_id: r.preventivoId ? legacyUuid(r.preventivoId) : null,
    });
    const importo = Number.isNaN(cents) ? null : cents;
    out.lavori_economia.push({ lavoro_id: id, importo_cent: importo });
    if (r.pagato === true && importo && importo > 0) {
      out.pagamenti.push({ id: legacyUuid(r.id + ':pagamento'), lavoro_id: id, importo_cent: importo, data: dataConsegna ?? dataIngresso, note: 'Importato dalla v2.0' });
    }
  }

  for (const r of c.preventivi || []) {
    if (!clienteIds.has(r.clienteId)) errors.push(`preventivo ${r.id}: cliente ${r.clienteId} inesistente`);
    const id = legacyUuid(r.id);
    out.preventivi.push({
      id, legacy_id: r.id, numero: txt(r.numero), cliente_id: legacyUuid(r.clienteId), veicolo_id: r.veicoloId ? legacyUuid(r.veicoloId) : null,
      data: isDate(r.data) ? r.data : null, stato: STATI_PREVENTIVO.includes(r.stato) ? r.stato : 'bozza',
      sconto_pct: r.sconto === '' || r.sconto == null ? 0 : Number(String(r.sconto).replace(',', '.')),
      iva_pct: r.iva === '' || r.iva == null ? 22 : Number(String(r.iva).replace(',', '.')), note: txt(r.note),
      lavoro_id: r.lavoroId ? legacyUuid(r.lavoroId) : null,
    });
    (r.righe || []).forEach((/** @type {any} */ x, /** @type {number} */ i) => {
      const p = parseEuroToCents(x.prezzo);
      const q = parseQta(x.qta);
      if (Number.isNaN(p) || !Number.isFinite(q)) errors.push(`preventivo ${r.id}: riga ${i + 1} non valida`);
      out.preventivo_righe.push({ preventivo_id: id, posizione: i + 1, tipo: x.tipo === 'manodopera' ? 'manodopera' : 'ricambio', descrizione: txt(x.descr) ?? '', qta: Number.isFinite(q) ? q : 1, prezzo_cent: Number.isNaN(p) ? 0 : (p ?? 0) });
    });
  }

  for (const r of c.appuntamenti || []) {
    if (!clienteIds.has(r.clienteId)) errors.push(`appuntamento ${r.id}: cliente ${r.clienteId} inesistente`);
    out.appuntamenti.push({
      id: legacyUuid(r.id), legacy_id: r.id, cliente_id: legacyUuid(r.clienteId), veicolo_id: r.veicoloId ? legacyUuid(r.veicoloId) : null,
      data: r.data, ora: r.ora || '09:00', durata_min: Number(r.durata) || 60, motivo: txt(r.motivo), note: txt(r.note),
      stato: STATI_APPUNTAMENTO.includes(r.stato) ? r.stato : 'programmato', lavoro_id: r.lavoroId ? legacyUuid(r.lavoroId) : null,
    });
  }

  const cfg = (c.impostazioni || []).find((/** @type {any} */ x) => x.id === 'officina');
  if (cfg) {
    out.impostazioni = { nome: txt(cfg.nome), indirizzo: txt(cfg.indirizzo), telefono: txt(cfg.telefono), piva: txt(cfg.piva),
      tariffa_oraria_cent: parseEuroToCents(cfg.tariffa) ?? 4500, iva_pct: Number(cfg.iva) || 22 };
  }
  return { rows: out, errors, warnings };
}

/**
 * Impronta di controllo per confrontare origine e destinazione.
 * @param {ReturnType<typeof mapLegacyExport>['rows']} rows
 */
export function fingerprint(rows) {
  const sum = (/** @type {any[]} */ a, /** @type {string} */ k) => a.reduce((s, x) => s + (x[k] || 0), 0);
  return {
    clienti: rows.clienti.length,
    commercianti: rows.clienti.filter((x) => x.tipo === 'commerciante').length,
    veicoli: rows.veicoli.length,
    lavori: rows.lavori.length,
    preventivi: rows.preventivi.length,
    appuntamenti: rows.appuntamenti.length,
    importo_totale_cent: sum(rows.lavori_economia, 'importo_cent'),
    pagato_cent: sum(rows.pagamenti, 'importo_cent'),
    km_totali: sum(rows.veicoli, 'km'),
    targhe: rows.veicoli.map((v) => v.targa).sort().join(','),
  };
}
