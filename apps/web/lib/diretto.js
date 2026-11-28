// @ts-check
/**
 * Modalità diretta (app ospitata su GitHub Pages): il browser parla con Supabase
 * usando solo la chiave pubblica. Ogni permesso è deciso dal database (Row Level Security
 * e funzioni con controllo del ruolo); la chiave di servizio resta sul server, dentro la
 * Edge Function "crea-utente".
 *
 * Traduce gli stessi percorsi /api/... usati con il Worker, così il resto dell'app non cambia.
 */

const RPC_AMMESSE = new Set([
  'salva_cliente', 'salva_veicolo', 'salva_lavoro', 'lavoro_json', 'segna_pagati', 'salva_preventivo',
  'salva_appuntamento', 'salva_impostazioni', 'elimina', 'ripristina', 'cerca_targa',
]);
const MAPPA_ERRORI = /** @type {Record<string, number>} */ ({ PT400: 400, PT403: 403, PT404: 404, PT409: 409, '42501': 403, '23505': 409, '23503': 409, '23514': 400, P0001: 400 });

/** @param {unknown} dati @param {number} status */
const risposta = (dati, status) => new Response(JSON.stringify(dati), { status, headers: { 'Content-Type': 'application/json' } });

/** @param {Response} r */
async function errore(r) {
  /** @type {any} */ let e = {};
  try { e = await r.json(); } catch { /* corpo non JSON */ }
  const code = e.code || '';
  const status = MAPPA_ERRORI[code] || (r.status >= 500 ? 502 : r.status);
  return risposta({ errore: e.message || e.msg || e.error_description || 'Errore del server', codice: code || undefined }, status);
}

/** @param {any} t */
const sessione = (t) => risposta({ access_token: t.access_token, refresh_token: t.refresh_token, expires_in: t.expires_in, user: { id: t.user?.id, email: t.user?.email } }, 200);

/**
 * @param {{supabaseUrl:string, supabaseKey:string}} cfg
 * @param {string} path percorso /api/... come per il Worker
 * @param {RequestInit} init
 * @param {string|null} token token dell'utente
 * @returns {Promise<Response>}
 */
export async function richiestaDiretta(cfg, path, init, token) {
  const base = cfg.supabaseUrl.replace(/\/$/, '');
  const metodo = (init.method || 'GET').toUpperCase();
  /** @type {any} */ let b = {};
  if (typeof init.body === 'string' && init.body) b = JSON.parse(init.body);

  /** @param {string} p @param {{method?:string, body?:any, headers?:Record<string,string>, conToken?:boolean}} [o] */
  const sb = (p, o = {}) => {
    const h = new Headers(o.headers);
    h.set('apikey', cfg.supabaseKey);
    h.set('Authorization', `Bearer ${o.conToken === false || !token ? cfg.supabaseKey : token}`);
    if (o.body !== undefined) h.set('Content-Type', 'application/json');
    return fetch(base + p, { method: o.method || 'GET', headers: h, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
  };

  if (path === '/api/auth/login' && metodo === 'POST') {
    const r = await sb('/auth/v1/token?grant_type=password', { method: 'POST', conToken: false, body: { email: String(b.email || '').trim(), password: String(b.password || '') } });
    if (r.status === 429) return risposta({ errore: 'Troppi tentativi, riprova tra qualche minuto' }, 429);
    if (!r.ok) return risposta({ errore: 'Email o password non corrette' }, 401);
    return sessione(await r.json());
  }
  if (path === '/api/auth/refresh' && metodo === 'POST') {
    const r = await sb('/auth/v1/token?grant_type=refresh_token', { method: 'POST', conToken: false, body: { refresh_token: String(b.refresh_token || '') } });
    if (!r.ok) return risposta({ errore: 'Sessione scaduta, accedi di nuovo' }, 401);
    return sessione(await r.json());
  }

  if (!token) return risposta({ errore: 'Accesso richiesto' }, 401);

  if (path === '/api/auth/logout' && metodo === 'POST') {
    await sb('/auth/v1/logout', { method: 'POST' });
    return risposta({ ok: true }, 200);
  }
  /** @param {string} nome @param {any} corpo */
  const rpc = async (nome, corpo) => {
    const r = await sb(`/rest/v1/rpc/${nome}`, { method: 'POST', body: corpo });
    if (!r.ok) return errore(r);
    return new Response((await r.text()) || 'null', { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  if (path === '/api/dati' && metodo === 'GET') return rpc('dati_app', {});
  if (path === '/api/backup' && metodo === 'GET') return rpc('esporta_backup', {});
  const m = path.match(/^\/api\/rpc\/([a-z_]{3,40})$/);
  if (m && metodo === 'POST') {
    if (!RPC_AMMESSE.has(m[1])) return risposta({ errore: 'Operazione non ammessa' }, 404);
    return rpc(m[1], b);
  }

  if (path === '/api/utenti' && metodo === 'GET') {
    const r = await sb('/rest/v1/profili?select=user_id,nome,ruolo,vede_economia,attivo&order=nome');
    if (!r.ok) return errore(r);
    return risposta(await r.json(), 200);
  }
  if (path === '/api/utenti' && metodo === 'POST') {
    // Creare un account richiede la chiave di servizio: lo fa la Edge Function, che controlla che chi chiama sia titolare.
    const r = await sb('/functions/v1/crea-utente', { method: 'POST', body: b });
    if (!r.ok) return errore(r);
    return risposta(await r.json(), 201);
  }
  const u = path.match(/^\/api\/utenti\/([0-9a-f-]{36})$/);
  if (u && metodo === 'PATCH') {
    /** @type {Record<string, unknown>} */ const campi = {};
    if (b.ruolo === 'titolare' || b.ruolo === 'meccanico') campi.ruolo = b.ruolo;
    if (typeof b.vede_economia === 'boolean') campi.vede_economia = b.vede_economia;
    if (typeof b.attivo === 'boolean') campi.attivo = b.attivo;
    if (typeof b.nome === 'string' && b.nome.trim()) campi.nome = b.nome.trim();
    const r = await sb(`/rest/v1/profili?user_id=eq.${u[1]}`, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: campi });
    if (!r.ok) return errore(r);
    const righe = await r.json();
    if (!righe.length) return risposta({ errore: 'Non autorizzato o utente inesistente' }, 403);
    return risposta(righe[0], 200);
  }
  return risposta({ errore: 'Non trovato' }, 404);
}
