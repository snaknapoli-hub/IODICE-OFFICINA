// @ts-check
import { parseEuroToCents, percentOf, formatCents } from './money.js';

export const STATI_LAVORO = /** @type {const} */ (['accettato', 'lavorazione', 'ricambi', 'pronto', 'consegnato']);
export const STATI_PREVENTIVO = /** @type {const} */ (['bozza', 'inviato', 'accettato', 'rifiutato']);
export const STATI_APPUNTAMENTO = /** @type {const} */ (['programmato', 'arrivato', 'annullato']);
export const TIPI_CLIENTE = /** @type {const} */ (['privato', 'commerciante']);

/**
 * Targa normalizzata: maiuscole, solo lettere e cifre.
 * @param {unknown} s
 */
export function normalizeTarga(s) {
  return String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** @param {string} t */
export function isTargaValida(t) {
  return /^[A-Z0-9]{2,15}$/.test(t);
}

/**
 * Numero di telefono per wa.me (prefisso 39 per i cellulari italiani senza prefisso).
 * @param {unknown} tel
 */
export function waNumber(tel) {
  let d = String(tel ?? '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.length <= 10 && d.startsWith('3')) d = '39' + d;
  return d;
}

/**
 * @param {unknown} tel
 * @param {string} [text]
 */
export function waLink(tel, text) {
  const n = waNumber(tel);
  const q = text ? `?text=${encodeURIComponent(text)}` : '';
  return n ? `https://wa.me/${n}${q}` : `https://wa.me/${q}`;
}

/**
 * Normalizza un numero di telefono per confronti (anti-duplicati).
 * @param {unknown} tel
 */
export function normalizeTelefono(tel) {
  const d = waNumber(tel);
  return d.length >= 6 ? d : '';
}

/**
 * Totali di un preventivo, tutto in centesimi.
 * @param {{righe?: Array<{qta: number|string, prezzo_cent: number}>, sconto_pct?: number|string|null, iva_pct?: number|string|null}} p
 * @param {number} [ivaDefault]
 */
export function totaliPreventivo(p, ivaDefault = 22) {
  let imponibile = 0;
  for (const r of p.righe || []) {
    const q = parseQta(r.qta);
    if (!Number.isFinite(q) || q <= 0) continue;
    // qta ha al massimo 2 decimali: si calcola in centesimi di quantità.
    imponibile += Math.round((Math.round(q * 100) * (r.prezzo_cent || 0)) / 100);
  }
  const scontoPct = toPct(p.sconto_pct, 0);
  const ivaPct = toPct(p.iva_pct, ivaDefault);
  const sconto = percentOf(imponibile, scontoPct);
  const base = imponibile - sconto;
  const iva = percentOf(base, ivaPct);
  return { imponibile, sconto, base, iva, ivaPct, scontoPct, totale: base + iva };
}

/** @param {unknown} v */
export function parseQta(v) {
  if (typeof v === 'number') return v;
  const s = String(v ?? '').trim().replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return NaN;
  return Number(s);
}

/**
 * @param {unknown} v
 * @param {number} def
 */
function toPct(v, def) {
  if (v === null || v === undefined || v === '') return def;
  const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
  if (!Number.isFinite(n) || n < 0 || n > 100) return def;
  return n;
}

/**
 * Saldo di un lavoro: importo, pagato e residuo in centesimi.
 * @param {{importo_cent?: number|null, pagamenti?: Array<{importo_cent:number}>}} l
 */
export function saldoLavoro(l) {
  const importo = l.importo_cent || 0;
  const pagato = (l.pagamenti || []).reduce((s, p) => s + (p.importo_cent || 0), 0);
  return { importo, pagato, residuo: Math.max(0, importo - pagato), saldato: importo > 0 && pagato >= importo };
}

/**
 * Riepilogo di un cliente/commerciante per un mese ("2026-11").
 * Conta i lavori consegnati nel mese.
 * @param {Array<{stato:string, data_consegna?:string|null, data_ingresso?:string|null, importo_cent?:number|null, pagato_cent?:number|null, deleted_at?: string|null}>} lavori
 * @param {string} mese AAAA-MM
 */
export function riepilogoMese(lavori, mese) {
  const nelMese = lavori.filter((l) => !l.deleted_at && l.stato === 'consegnato' && String(l.data_consegna || l.data_ingresso || '').startsWith(mese));
  const totale = nelMese.reduce((s, l) => s + (l.importo_cent || 0), 0);
  const pagato = nelMese.reduce((s, l) => s + Math.min(l.pagato_cent || 0, l.importo_cent || 0), 0);
  return { lavori: nelMese.length, totale, pagato, daIncassare: totale - pagato, elenco: nelMese };
}

/**
 * Testo WhatsApp del riepilogo mensile.
 * @param {{nomeOfficina:string, cliente:string, mese:string, righe: Array<{data:string, targa:string, descrizione:string, importo_cent:number, pagato:boolean}>, totale:number, pagato:number, daIncassare:number}} r
 */
export function testoRiepilogo(r) {
  const [y, m] = r.mese.split('-').map(Number);
  const nomeMese = new Date(y, m - 1, 1).toLocaleDateString('it-IT', { month: 'long', year: 'numeric' });
  const L = [`RIEPILOGO ${nomeMese.toUpperCase()}`, `${r.nomeOfficina} – ${r.cliente}`, ''];
  for (const x of r.righe) {
    const d = x.data ? x.data.split('-').reverse().slice(0, 2).join('/') : '';
    L.push(`• ${d} ${x.targa} – ${x.descrizione.replace(/\s*\n\s*/g, ', ')} – ${formatCents(x.importo_cent)}${x.pagato ? ' (pagato)' : ''}`);
  }
  L.push('', `Totale: ${formatCents(r.totale)}`, `Pagato: ${formatCents(r.pagato)}`, `Da saldare: ${formatCents(r.daIncassare)}`);
  return L.join('\n');
}

/**
 * Prossimo numero preventivo lato client (solo anteprima: il numero definitivo lo assegna il database).
 * @param {string[]} numeri
 * @param {string} anno
 */
export function anteprimaNumero(numeri, anno) {
  let max = 0;
  for (const n of numeri) {
    const m = String(n).match(new RegExp(`^${anno}[-/](\\d+)$`));
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${anno}-${String(max + 1).padStart(3, '0')}`;
}

export { parseEuroToCents };
