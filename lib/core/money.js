// @ts-check
/**
 * Importi in euro gestiti come centesimi interi (niente virgola mobile).
 * Accetta il formato italiano ("1.234,56", "70", "70,5", "€ 1.234")
 * e quello con punto decimale ("1234.56").
 */

/**
 * Converte un importo scritto da una persona in centesimi.
 * @param {unknown} input
 * @returns {number|null} centesimi interi >= 0, null se vuoto, NaN se non valido
 */
export function parseEuroToCents(input) {
  if (input === null || input === undefined) return null;
  if (typeof input === 'number') {
    if (!Number.isFinite(input) || input < 0) return NaN;
    return Math.round(input * 100);
  }
  let s = String(input).trim();
  if (s === '') return null;
  s = s.replace(/€|eur(o)?/gi, '').replace(/[\s ']/g, '');
  if (s === '') return null;
  if (s.startsWith('-')) return NaN;
  if (!/^[0-9.,]+$/.test(s)) return NaN;

  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  let intPart;
  let decPart = '';
  if (lastComma >= 0 && lastDot >= 0) {
    // Il separatore che compare per ultimo è quello decimale.
    const dec = lastComma > lastDot ? ',' : '.';
    const thou = dec === ',' ? '.' : ',';
    const i = s.lastIndexOf(dec);
    intPart = s.slice(0, i);
    decPart = s.slice(i + 1);
    if (!validThousands(intPart, thou)) return NaN;
    intPart = intPart.split(thou).join('');
  } else if (lastComma >= 0) {
    // Solo virgole: in Italia la virgola è decimale, a meno che non ce ne siano più di una.
    const parts = s.split(',');
    if (parts.length > 2) {
      if (!validThousands(s, ',')) return NaN;
      intPart = parts.join('');
    } else {
      intPart = parts[0];
      decPart = parts[1];
    }
  } else if (lastDot >= 0) {
    // Solo punti: "1.234" e "1.234.567" sono migliaia; "12.5" e "12.50" sono decimali.
    const parts = s.split('.');
    if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3 && parts[0].length >= 1 && parts[0] !== '0')) {
      if (!validThousands(s, '.')) return NaN;
      intPart = parts.join('');
    } else {
      intPart = parts[0];
      decPart = parts[1];
    }
  } else {
    intPart = s;
  }
  if (intPart === '') intPart = '0';
  if (!/^\d+$/.test(intPart) || !/^\d*$/.test(decPart)) return NaN;
  if (decPart.length > 2) return NaN;
  const cents = Number(intPart) * 100 + Number((decPart + '00').slice(0, 2));
  if (!Number.isSafeInteger(cents)) return NaN;
  return cents;
}

/**
 * @param {string} s
 * @param {string} sep
 */
function validThousands(s, sep) {
  const g = s.split(sep);
  if (g.length === 1) return true;
  if (!/^\d{1,3}$/.test(g[0])) return false;
  return g.slice(1).every((x) => /^\d{3}$/.test(x));
}

/**
 * Formatta centesimi come "1.234,56 €".
 * @param {number|null|undefined} cents
 */
export function formatCents(cents) {
  const c = Number.isFinite(cents) ? /** @type {number} */ (cents) : 0;
  const neg = c < 0;
  const abs = Math.abs(Math.round(c));
  const euros = Math.floor(abs / 100);
  const dec = String(abs % 100).padStart(2, '0');
  const int = String(euros).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${neg ? '−' : ''}${int},${dec} €`;
}

/**
 * Centesimi in stringa modificabile nel modulo ("1234,5" → "1234,50").
 * @param {number|null|undefined} cents
 */
export function centsToInput(cents) {
  if (cents === null || cents === undefined || !Number.isFinite(cents)) return '';
  const abs = Math.abs(Math.round(cents));
  const dec = abs % 100;
  return dec === 0 ? String(Math.floor(abs / 100)) : `${Math.floor(abs / 100)},${String(dec).padStart(2, '0')}`;
}

/**
 * Applica una percentuale a un importo in centesimi, arrotondando al centesimo (metà verso l'alto).
 * @param {number} cents
 * @param {number} pct
 */
export function percentOf(cents, pct) {
  // Lavora in centesimi di percentuale per evitare errori binari.
  const p = Math.round(pct * 100);
  return Math.round((cents * p) / 10000);
}
