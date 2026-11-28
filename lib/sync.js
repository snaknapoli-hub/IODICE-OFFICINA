// @ts-check
/**
 * Dati dell'app: accesso, lettura dal server, coda delle modifiche (anche senza rete).
 * Regola: una modifica è "salvata" solo quando il server la conferma; fino ad allora è "in attesa".
 */
import { parseEuroToCents, centsToInput } from './core/money.js';
import { richiestaDiretta } from './diretto.js';

const CFG = /** @type {any} */ (globalThis).OFFICINA_CONFIG || {};
const API = String(CFG.apiBase || '').replace(/\/$/, '');
/** Con supabaseUrl e supabaseKey l'app parla direttamente con Supabase (GitHub Pages); altrimenti passa dal Worker. */
const DIRETTO = CFG.supabaseUrl && CFG.supabaseKey ? { supabaseUrl: String(CFG.supabaseUrl), supabaseKey: String(CFG.supabaseKey) } : null;
const K_SESSIONE = 'oi_sessione_v3';
const K_CACHE = 'oi_cache_v3';
const K_CODA = 'oi_coda_v3';

/** @typedef {{access_token:string, refresh_token:string, scade:number, email:string}} Sessione */
/** @typedef {{opId:string, tipo:'salva'|'elimina'|'segna_pagati', col:string, id:string, version:number|null, payload:any, quando:number, tentativi:number}} Op */

export class ErroreApi extends Error {
  /** @param {string} m @param {number} status @param {string} [codice] */
  constructor(m, status, codice) { super(m); this.status = status; this.codice = codice; }
}

const leggi = (/** @type {string} */ k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
const scrivi = (/** @type {string} */ k, /** @type {unknown} */ v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };

/* ---------------- conversioni server ⇄ app ---------------- */
const str = (/** @type {unknown} */ v) => (v === null || v === undefined ? '' : String(v));
const hhmm = (/** @type {unknown} */ t) => str(t).slice(0, 5);

/** @param {any} d dati_app() */
export function daServer(d) {
  const econ = !!d.profilo?.vede_economia;
  /** @type {any} */ const S = { clienti: {}, veicoli: {}, lavori: {}, preventivi: {}, appuntamenti: {} };
  for (const c of d.clienti || []) S.clienti[c.id] = { id: c.id, version: c.version, nome: c.nome, tipo: c.tipo === 'commerciante' ? 'commerciante' : '', referente: str(c.referente), telefono: str(c.telefono), email: str(c.email), cf: str(c.cf), indirizzo: str(c.indirizzo), note: str(c.note), creato: str(c.created_at).slice(0, 10) };
  for (const v of d.veicoli || []) S.veicoli[v.id] = { id: v.id, version: v.version, clienteId: v.cliente_id, targa: v.targa, marca: str(v.marca), modello: str(v.modello), anno: str(v.anno), km: str(v.km), alim: str(v.alimentazione), telaio: str(v.telaio), revisione: str(v.revisione), tagliando: str(v.tagliando), note: str(v.note) };
  for (const l of d.lavori || []) S.lavori[l.id] = lavoroDaServer(l, econ);
  for (const p of d.preventivi || []) S.preventivi[p.id] = preventivoDaServer(p);
  for (const a of d.appuntamenti || []) S.appuntamenti[a.id] = { id: a.id, version: a.version, clienteId: a.cliente_id, veicoloId: str(a.veicolo_id), data: a.data, ora: hhmm(a.ora), durata: String(a.durata_min), motivo: str(a.motivo), note: str(a.note), stato: a.stato, lavoroId: str(a.lavoro_id) };
  const i = d.impostazioni || {};
  S.cfg = { version: i.version, nome: i.nome || 'Officina Iodice', indirizzo: str(i.indirizzo), telefono: str(i.telefono), piva: str(i.piva), tariffa: centsToInput(i.tariffa_oraria_cent ?? 4500), iva: str(i.iva_pct ?? 22) };
  S.profilo = d.profilo || null;
  return S;
}
/** @param {any} l @param {boolean} econ */
function lavoroDaServer(l, econ) {
  /** @type {any} */ const o = { id: l.id, version: l.version, clienteId: l.cliente_id, veicoloId: str(l.veicolo_id), descrizione: l.descrizione, eseguito: str(l.eseguito), stato: l.stato, dataIngresso: str(l.data_ingresso), dataConsegna: str(l.data_consegna), consegnaPrevista: str(l.consegna_prevista), km: str(l.km), meccanico: str(l.meccanico), note: str(l.note), preventivoId: str(l.preventivo_id), agg: Date.parse(l.updated_at) || 0 };
  if (econ) { o.importo = l.importo_cent == null ? '' : centsToInput(l.importo_cent); o.importo_cent = l.importo_cent; o.pagato_cent = l.pagato_cent || 0; o.pagato = !!l.importo_cent && (l.residuo_cent || 0) === 0; }
  return o;
}
/** @param {any} p */
function preventivoDaServer(p) {
  return { id: p.id, version: p.version, numero: p.numero, clienteId: p.cliente_id, veicoloId: str(p.veicolo_id), data: p.data, stato: p.stato, sconto: str(Number(p.sconto_pct) || ''), iva: str(Number(p.iva_pct)), note: str(p.note), lavoroId: str(p.lavoro_id), totale_cent: p.totale_cent,
    righe: (p.righe || []).map((/** @type {any} */ r) => ({ tipo: r.tipo, descr: r.descrizione, qta: str(Number(r.qta)).replace('.', ','), prezzo: centsToInput(r.prezzo_cent), codice: str(r.codice) })) };
}

/** Converte l'oggetto dell'app nel formato delle funzioni del database. Lancia ErroreApi se un importo non è leggibile. */
/** @param {string} col @param {any} o @param {boolean} econ */
export function versoServer(col, o, econ) {
  const nz = (/** @type {unknown} */ v) => (v === undefined || v === null || v === '' ? null : v);
  const cents = (/** @type {unknown} */ v, /** @type {string} */ campo) => {
    const c = parseEuroToCents(v);
    if (Number.isNaN(c)) throw new ErroreApi(`Importo non valido in "${campo}": scrivi ad esempio 1.234,56`, 400);
    return c;
  };
  const base = { id: o.id, version: o.version ?? null };
  switch (col) {
    case 'clienti': return { ...base, tipo: o.tipo === 'commerciante' ? 'commerciante' : 'privato', nome: o.nome, referente: nz(o.referente), telefono: nz(o.telefono), email: nz(o.email), cf: nz(o.cf), indirizzo: nz(o.indirizzo), note: nz(o.note) };
    case 'veicoli': return { ...base, cliente_id: o.clienteId, targa: o.targa, marca: nz(o.marca), modello: nz(o.modello), anno: nz(o.anno), km: nz(o.km), alimentazione: nz(o.alim), telaio: nz(o.telaio), revisione: nz(o.revisione), tagliando: nz(o.tagliando), note: nz(o.note) };
    case 'lavori': {
      /** @type {any} */ const p = { ...base, cliente_id: o.clienteId, veicolo_id: nz(o.veicoloId), descrizione: o.descrizione, eseguito: nz(o.eseguito), stato: o.stato || 'accettato', data_ingresso: nz(o.dataIngresso), data_consegna: nz(o.dataConsegna), consegna_prevista: nz(o.consegnaPrevista), km: nz(o.km), meccanico: nz(o.meccanico), note: nz(o.note), preventivo_id: nz(o.preventivoId) };
      if (econ) { p.importo_cent = cents(o.importo, 'Importo'); p.pagato = !!o.pagato; }
      return p;
    }
    case 'preventivi': return { ...base, cliente_id: o.clienteId, veicolo_id: nz(o.veicoloId), data: nz(o.data), stato: o.stato, sconto_pct: nz(String(o.sconto ?? '').replace(',', '.')), iva_pct: nz(String(o.iva ?? '').replace(',', '.')), note: nz(o.note), lavoro_id: nz(o.lavoroId),
      righe: (o.righe || []).map((/** @type {any} */ r) => ({ tipo: r.tipo, descrizione: r.descr || '', codice: nz(r.codice), qta: String(r.qta ?? '1').replace(',', '.'), prezzo_cent: cents(r.prezzo, 'Prezzo') ?? 0 })) };
    case 'appuntamenti': return { ...base, cliente_id: o.clienteId, veicolo_id: nz(o.veicoloId), data: o.data, ora: o.ora, durata_min: nz(o.durata), motivo: nz(o.motivo), note: nz(o.note), stato: o.stato, lavoro_id: nz(o.lavoroId) };
    case 'impostazioni': return { version: o.version, nome: o.nome, indirizzo: nz(o.indirizzo), telefono: nz(o.telefono), piva: nz(o.piva), tariffa_oraria_cent: cents(o.tariffa, 'Tariffa oraria'), iva_pct: nz(String(o.iva ?? '').replace(',', '.')) };
    default: throw new Error('raccolta sconosciuta ' + col);
  }
}

const FUNZIONE = /** @type {Record<string,string>} */ ({ clienti: 'salva_cliente', veicoli: 'salva_veicolo', lavori: 'salva_lavoro', preventivi: 'salva_preventivo', appuntamenti: 'salva_appuntamento', impostazioni: 'salva_impostazioni' });

/* ---------------- client ---------------- */
export class Archivio {
  /** @param {{onCambio: () => void, onErrore: (msg: string) => void, onUscita: () => void}} cb */
  constructor(cb) {
    this.cb = cb;
    /** @type {Sessione|null} */ this.sessione = leggi(K_SESSIONE);
    /** @type {Op[]} */ this.coda = leggi(K_CODA) || [];
    /** @type {any} */ this.server = leggi(K_CACHE);
    this.online = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
    this.inInvio = false;
    this.ultimoAggiornamento = this.server?._ricevuto || 0;
    /** @type {any} */ this.S = null;
    this.ricostruisci();
  }

  get autenticato() { return !!this.sessione; }
  get econ() { return !!this.server?.profilo?.vede_economia; }
  get titolare() { return this.server?.profilo?.ruolo === 'titolare'; }
  get inAttesa() { return this.coda.length; }

  /** Stato mostrato = ultimi dati del server + modifiche ancora in coda. */
  ricostruisci() {
    const S = this.server ? daServer(this.server) : { clienti: {}, veicoli: {}, lavori: {}, preventivi: {}, appuntamenti: {}, cfg: { nome: 'Officina Iodice', tariffa: '45', iva: '22' }, profilo: null };
    for (const op of this.coda) {
      if (op.tipo === 'salva' && op.col === 'impostazioni') S.cfg = { ...S.cfg, ...op.payload.ui, _pending: true };
      else if (op.tipo === 'salva') S[op.col][op.id] = { ...(S[op.col][op.id] || {}), ...op.payload.ui, _pending: true };
      else if (op.tipo === 'elimina') { delete S[op.col][op.id]; if (op.col === 'clienti') for (const v of Object.values(S.veicoli)) if (/** @type {any} */ (v).clienteId === op.id) delete S.veicoli[/** @type {any} */ (v).id]; }
      else if (op.tipo === 'segna_pagati') for (const l of Object.values(S.lavori)) { const x = /** @type {any} */ (l); if (x.clienteId === op.id && x.stato === 'consegnato') { x.pagato = true; x._pending = true; } }
    }
    this.S = S;
  }

  /* ---- rete ---- */
  /** @param {string} path @param {RequestInit} [init] @param {boolean} [riprova] @returns {Promise<any>} */
  async richiesta(path, init = {}, riprova = true) {
    const h = new Headers(init.headers);
    if (init.body) h.set('Content-Type', 'application/json');
    if (this.sessione) h.set('Authorization', `Bearer ${this.sessione.access_token}`);
    let r;
    try { r = DIRETTO ? await richiestaDiretta(DIRETTO, path, init, this.sessione?.access_token || null) : await fetch(API + path, { ...init, headers: h }); }
    catch { this.online = false; throw new ErroreApi('Nessuna connessione', 0); }
    this.online = true;
    if (r.status === 401 && riprova && this.sessione && !path.startsWith('/api/auth/')) {
      await this.rinnova();
      return this.richiesta(path, init, false);
    }
    const testo = await r.text();
    /** @type {any} */ let corpo = null;
    try { corpo = testo ? JSON.parse(testo) : null; } catch { corpo = null; }
    if (!r.ok) throw new ErroreApi(corpo?.errore || `Errore ${r.status}`, r.status, corpo?.codice);
    return corpo;
  }

  /** @param {string} email @param {string} password */
  async accedi(email, password) {
    const t = await this.richiesta('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }, false);
    this.sessione = { access_token: t.access_token, refresh_token: t.refresh_token, scade: Date.now() + (t.expires_in || 3600) * 1000, email: t.user?.email || email };
    scrivi(K_SESSIONE, this.sessione);
    // Cambio utente sullo stesso dispositivo: niente dati o modifiche del precedente.
    if (this.server?.profilo && this.server.profilo.user_id !== t.user?.id) { this.coda = []; this.server = null; scrivi(K_CODA, []); localStorage.removeItem(K_CACHE); }
    await this.aggiorna();
  }

  async rinnova() {
    if (!this.sessione) throw new ErroreApi('Accesso richiesto', 401);
    try {
      const t = await this.richiesta('/api/auth/refresh', { method: 'POST', body: JSON.stringify({ refresh_token: this.sessione.refresh_token }) }, false);
      this.sessione = { ...this.sessione, access_token: t.access_token, refresh_token: t.refresh_token, scade: Date.now() + (t.expires_in || 3600) * 1000 };
      scrivi(K_SESSIONE, this.sessione);
    } catch (e) {
      if (e instanceof ErroreApi && e.status === 401) { this.esci(true); }
      throw e;
    }
  }

  /** @param {boolean} [scaduta] */
  esci(scaduta = false) {
    const s = this.sessione;
    if (s && !scaduta) (DIRETTO ? richiestaDiretta(DIRETTO, '/api/auth/logout', { method: 'POST' }, s.access_token) : fetch(API + '/api/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${s.access_token}` } })).catch(() => {});
    this.sessione = null;
    localStorage.removeItem(K_SESSIONE);
    if (!scaduta || !this.coda.length) { localStorage.removeItem(K_CACHE); localStorage.removeItem(K_CODA); this.coda = []; this.server = null; }
    this.ricostruisci();
    this.cb.onUscita();
  }

  /** Scarica i dati dal server (solo se non ci sono modifiche in invio). */
  async aggiorna() {
    if (!this.sessione) return;
    if (this.sessione.scade - Date.now() < 60_000) await this.rinnova();
    const d = await this.richiesta('/api/dati');
    d._ricevuto = Date.now();
    this.server = d;
    this.ultimoAggiornamento = d._ricevuto;
    scrivi(K_CACHE, d);
    this.ricostruisci();
    this.cb.onCambio();
  }

  /* ---- modifiche ---- */
  /** @param {Omit<Op,'opId'|'quando'|'tentativi'>} op */
  accoda(op) {
    const o = { ...op, opId: crypto.randomUUID(), quando: Date.now(), tentativi: 0 };
    this.coda.push(o);
    if (!scrivi(K_CODA, this.coda)) this.cb.onErrore('Memoria del dispositivo piena: la modifica potrebbe andare persa se chiudi l’app.');
    this.ricostruisci();
    this.cb.onCambio();
    this.invia();
  }

  /** @param {string} col @param {any} obj */
  salva(col, obj) {
    const id = obj.id || crypto.randomUUID();
    const ui = { ...obj, id };
    delete ui._pending;
    const payload = versoServer(col, ui, this.econ); // lancia se l'importo non è valido: niente in coda
    this.accoda({ tipo: 'salva', col, id, version: obj.version ?? null, payload: { server: payload, ui } });
    return id;
  }
  /** @param {string} col @param {string} id */
  elimina(col, id) {
    const v = this.S[col]?.[id]?.version ?? null;
    this.accoda({ tipo: 'elimina', col, id, version: v, payload: null });
  }
  /** @param {string} clienteId */
  segnaPagati(clienteId) { this.accoda({ tipo: 'segna_pagati', col: 'lavori', id: clienteId, version: null, payload: null }); }

  /** @param {string} col @param {string} id */
  async ripristina(col, id) {
    await this.richiesta('/api/rpc/ripristina', { method: 'POST', body: JSON.stringify({ p_tabella: col, p_id: id }) });
    await this.aggiorna();
  }

  /** Invia la coda in ordine. Si ferma alla prima operazione non riuscita per problemi di rete. */
  async invia() {
    if (this.inInvio || !this.sessione) return;
    this.inInvio = true;
    let inviate = 0;
    try {
      while (this.coda.length) {
        const op = this.coda[0];
        try {
          const nuovaVersione = await this.esegui(op);
          this.coda.shift();
          // Le modifiche successive sullo stesso elemento partono dalla nuova versione.
          if (nuovaVersione != null) for (const x of this.coda) if (x.id === op.id && x.col === op.col) { x.version = nuovaVersione; if (x.payload?.server) x.payload.server.version = nuovaVersione; if (x.payload?.ui) x.payload.ui.version = nuovaVersione; }
          inviate++;
        } catch (e) {
          const err = /** @type {ErroreApi} */ (e);
          if (err.status === 0 || err.status >= 500 || err.status === 429) { op.tentativi++; break; } // rete: si riprova più tardi
          if (err.status === 401) break;
          // Rifiutata dal server (dati non validi, permesso, conflitto): si scarta e si avvisa.
          this.coda.shift();
          this.cb.onErrore(err.status === 409 ? `Non salvato: ${err.message}` : `Non salvato: ${err.message}`);
          // Le operazioni successive sullo stesso elemento non avrebbero senso: si scartano.
          this.coda = this.coda.filter((x) => !(x.id === op.id && x.col === op.col));
        } finally {
          scrivi(K_CODA, this.coda);
        }
      }
    } finally {
      this.inInvio = false;
      this.ricostruisci();
      this.cb.onCambio();
    }
    if (inviate && !this.coda.length) { try { await this.aggiorna(); } catch { /* resta l'ultimo dato */ } }
  }

  /** @param {Op} op @returns {Promise<number|null>} */
  async esegui(op) {
    if (op.tipo === 'salva') {
      const r = await this.richiesta(`/api/rpc/${FUNZIONE[op.col]}`, { method: 'POST', body: JSON.stringify({ p: { ...op.payload.server, version: op.version } }) });
      return r?.version ?? null;
    }
    if (op.tipo === 'elimina') {
      await this.richiesta('/api/rpc/elimina', { method: 'POST', body: JSON.stringify({ p_tabella: op.col, p_id: op.id, p_version: op.version }) });
      return null;
    }
    if (op.tipo === 'segna_pagati') {
      await this.richiesta('/api/rpc/segna_pagati', { method: 'POST', body: JSON.stringify({ p_cliente: op.id }) });
      return null;
    }
    return null;
  }

  /** @param {string} targa */
  cercaTarga(targa) { return this.richiesta('/api/rpc/cerca_targa', { method: 'POST', body: JSON.stringify({ p_targa: targa }) }); }
  scaricaBackup() { return this.richiesta('/api/backup'); }
  utenti() { return this.richiesta('/api/utenti'); }
  /** @param {any} u */
  creaUtente(u) { return this.richiesta('/api/utenti', { method: 'POST', body: JSON.stringify(u) }); }
  /** @param {string} id @param {any} campi */
  modificaUtente(id, campi) { return this.richiesta(`/api/utenti/${id}`, { method: 'PATCH', body: JSON.stringify(campi) }); }
}
