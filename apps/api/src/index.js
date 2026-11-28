// @ts-check
/**
 * Officina Iodice – API (Cloudflare Worker).
 * Fa da tramite tra l'app e Supabase: controlla origine, dimensioni, frequenza delle richieste,
 * inoltra il token dell'utente (così valgono i permessi del database) e tiene la chiave di servizio
 * di Supabase solo lato server.
 */

export const VERSIONE = '3.0.0';

/** Funzioni del database che l'app può chiamare. Tutto il resto è rifiutato. */
export const RPC_AMMESSE = new Set([
  'salva_cliente', 'salva_veicolo', 'salva_lavoro', 'salva_preventivo', 'salva_appuntamento', 'salva_impostazioni',
  'elimina', 'ripristina', 'segna_pagati', 'cerca_targa', 'dati_app', 'esporta_backup',
]);

const MAX_BODY = 256 * 1024;

/**
 * @typedef {{ limit: (o: {key: string}) => Promise<{success: boolean}> }} RateLimiter
 * @typedef {{
 *   SUPABASE_URL: string, SUPABASE_ANON_KEY: string, SUPABASE_SERVICE_ROLE_KEY?: string,
 *   ALLOWED_ORIGINS: string, ENVIRONMENT?: string,
 *   RL_LOGIN?: RateLimiter, RL_API?: RateLimiter
 * }} Env
 */

/** Limitatore di riserva in memoria (per istanza) se il binding Cloudflare non è configurato. */
const memoria = new Map();
/**
 * @param {RateLimiter|undefined} binding
 * @param {string} key
 * @param {number} max
 * @param {number} finestraMs
 */
export async function consenti(binding, key, max, finestraMs) {
  if (binding) {
    try { return (await binding.limit({ key })).success; } catch { /* usa la riserva */ }
  }
  const now = Date.now();
  const e = memoria.get(key);
  if (!e || now - e.t > finestraMs) { memoria.set(key, { t: now, n: 1 }); return true; }
  e.n += 1;
  if (memoria.size > 5000) memoria.clear();
  return e.n <= max;
}
export function _azzeraLimiti() { memoria.clear(); }

/**
 * @param {Request} req
 * @param {Env} env
 */
function originConsentita(req, env) {
  const origin = req.headers.get('Origin');
  if (!origin) return { ok: true, origin: null };
  const ammesse = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  return { ok: ammesse.includes(origin), origin };
}

/**
 * @param {string|null} origin
 * @param {boolean} ok
 */
function intestazioni(origin, ok) {
  /** @type {Record<string,string>} */
  const h = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
    'X-Frame-Options': 'DENY',
  };
  if (origin && ok) {
    h['Access-Control-Allow-Origin'] = origin;
    h['Vary'] = 'Origin';
    h['Access-Control-Allow-Credentials'] = 'false';
  }
  return h;
}

/**
 * @param {unknown} dati
 * @param {number} status
 * @param {Record<string,string>} h
 */
const json = (dati, status, h) => new Response(JSON.stringify(dati), { status, headers: h });

/** Traduce gli errori di PostgREST/Supabase in risposte comprensibili. */
/**
 * @param {Response} r
 * @param {Record<string,string>} h
 */
async function inoltraErrore(r, h) {
  /** @type {any} */ let e = {};
  try { e = await r.json(); } catch { /* corpo non JSON */ }
  const code = e.code || '';
  const mappa = { PT400: 400, PT403: 403, PT404: 404, PT409: 409, '42501': 403, '23505': 409, '23503': 409, '23514': 400, P0001: 400 };
  const status = /** @type {Record<string,number>} */ (mappa)[code] || (r.status >= 500 ? 502 : r.status);
  const messaggio = e.message || e.msg || e.error_description || 'Errore del server';
  return json({ errore: messaggio, codice: code || undefined, dettaglio: e.details || undefined }, status, h);
}

/**
 * @param {Request} req
 */
async function leggiCorpo(req) {
  const len = Number(req.headers.get('Content-Length') || 0);
  if (len > MAX_BODY) throw new RichiestaNonValida('Richiesta troppo grande', 413);
  const testo = await req.text();
  if (testo.length > MAX_BODY) throw new RichiestaNonValida('Richiesta troppo grande', 413);
  if (!testo) return {};
  try { return JSON.parse(testo); } catch { throw new RichiestaNonValida('JSON non valido', 400); }
}

class RichiestaNonValida extends Error {
  /** @param {string} m @param {number} s */
  constructor(m, s) { super(m); this.status = s; }
}

/** @param {Request} req */
const tokenUtente = (req) => {
  const a = req.headers.get('Authorization') || '';
  const m = a.match(/^Bearer\s+([A-Za-z0-9._-]{20,4096})$/);
  return m ? m[1] : null;
};

/**
 * @param {Env} env
 * @param {string} path
 * @param {RequestInit & {token?: string|null, service?: boolean}} init
 */
function supabase(env, path, init) {
  const key = init.service ? env.SUPABASE_SERVICE_ROLE_KEY : env.SUPABASE_ANON_KEY;
  if (!key) throw new RichiestaNonValida('Configurazione del server incompleta', 500);
  const headers = new Headers(init.headers);
  headers.set('apikey', key);
  headers.set('Authorization', `Bearer ${init.service ? key : init.token || key}`);
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  return fetch(env.SUPABASE_URL.replace(/\/$/, '') + path, { method: init.method || 'GET', headers, body: init.body });
}

/**
 * @param {Request} req
 * @param {Env} env
 */
export async function gestisci(req, env) {
  const url = new URL(req.url);
  const { ok, origin } = originConsentita(req, env);
  const h = intestazioni(origin, ok);

  if (url.protocol !== 'https:' && !/^(localhost|127\.0\.0\.1)$/.test(url.hostname)) {
    return json({ errore: 'Serve HTTPS' }, 403, h);
  }
  if (!ok) return json({ errore: 'Origine non autorizzata' }, 403, h);
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { ...h, 'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '600' } });
  }

  const ip = req.headers.get('CF-Connecting-IP') || 'sconosciuto';
  const p = url.pathname;

  try {
    if (p === '/api/salute' && req.method === 'GET') {
      return json({ ok: true, versione: VERSIONE, ambiente: env.ENVIRONMENT || 'sviluppo' }, 200, h);
    }

    // Accesso: limitato a 10 tentativi al minuto per indirizzo.
    if (p === '/api/auth/login' && req.method === 'POST') {
      if (!(await consenti(env.RL_LOGIN, `login:${ip}`, 10, 60_000))) return json({ errore: 'Troppi tentativi, riprova tra un minuto' }, 429, h);
      const b = await leggiCorpo(req);
      if (typeof b.email !== 'string' || typeof b.password !== 'string' || b.email.length > 200 || b.password.length > 200) {
        return json({ errore: 'Email e password obbligatorie' }, 400, h);
      }
      const r = await supabase(env, '/auth/v1/token?grant_type=password', { method: 'POST', body: JSON.stringify({ email: b.email.trim(), password: b.password }) });
      if (!r.ok) return json({ errore: 'Email o password non corrette' }, 401, h);
      const t = await r.json();
      return json({ access_token: t.access_token, refresh_token: t.refresh_token, expires_in: t.expires_in, user: { id: t.user?.id, email: t.user?.email } }, 200, h);
    }
    if (p === '/api/auth/refresh' && req.method === 'POST') {
      if (!(await consenti(env.RL_LOGIN, `refresh:${ip}`, 30, 60_000))) return json({ errore: 'Troppe richieste' }, 429, h);
      const b = await leggiCorpo(req);
      if (typeof b.refresh_token !== 'string' || b.refresh_token.length > 512) return json({ errore: 'Sessione non valida' }, 400, h);
      const r = await supabase(env, '/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: JSON.stringify({ refresh_token: b.refresh_token }) });
      if (!r.ok) return json({ errore: 'Sessione scaduta, accedi di nuovo' }, 401, h);
      const t = await r.json();
      return json({ access_token: t.access_token, refresh_token: t.refresh_token, expires_in: t.expires_in, user: { id: t.user?.id, email: t.user?.email } }, 200, h);
    }

    // Da qui serve un utente autenticato.
    const token = tokenUtente(req);
    if (!token) return json({ errore: 'Accesso richiesto' }, 401, h);
    if (!(await consenti(env.RL_API, `api:${ip}`, 240, 60_000))) return json({ errore: 'Troppe richieste, rallenta' }, 429, h);

    if (p === '/api/auth/logout' && req.method === 'POST') {
      await supabase(env, '/auth/v1/logout', { method: 'POST', token });
      return json({ ok: true }, 200, h);
    }

    if (p === '/api/dati' && req.method === 'GET') {
      const r = await supabase(env, '/rest/v1/rpc/dati_app', { method: 'POST', token, body: '{}' });
      if (!r.ok) return inoltraErrore(r, h);
      return json(await r.json(), 200, h);
    }

    const rpc = p.match(/^\/api\/rpc\/([a-z_]{3,40})$/);
    if (rpc && req.method === 'POST') {
      const nome = rpc[1];
      if (!RPC_AMMESSE.has(nome)) return json({ errore: 'Operazione non ammessa' }, 404, h);
      const b = await leggiCorpo(req);
      if (typeof b !== 'object' || b === null || Array.isArray(b)) return json({ errore: 'Parametri non validi' }, 400, h);
      const r = await supabase(env, `/rest/v1/rpc/${nome}`, { method: 'POST', token, body: JSON.stringify(b) });
      if (!r.ok) return inoltraErrore(r, h);
      const testo = await r.text();
      return new Response(testo || 'null', { status: 200, headers: h });
    }

    if (p === '/api/backup' && req.method === 'GET') {
      const r = await supabase(env, '/rest/v1/rpc/esporta_backup', { method: 'POST', token, body: '{}' });
      if (!r.ok) return inoltraErrore(r, h);
      const oggi = new Date().toISOString().slice(0, 10);
      return new Response(await r.text(), { status: 200, headers: { ...h, 'Content-Disposition': `attachment; filename="officina-iodice-backup-${oggi}.json"` } });
    }

    // Gestione utenti (solo titolare). La chiave di servizio non lascia mai il Worker.
    if (p === '/api/utenti' && req.method === 'GET') {
      const r = await supabase(env, '/rest/v1/profili?select=user_id,nome,ruolo,vede_economia,attivo&order=nome', { token });
      if (!r.ok) return inoltraErrore(r, h);
      return json(await r.json(), 200, h);
    }
    if (p === '/api/utenti' && req.method === 'POST') {
      const io = await profiloChiamante(env, token);
      if (io?.ruolo !== 'titolare') return json({ errore: 'Solo il titolare può aggiungere utenti' }, 403, h);
      const b = await leggiCorpo(req);
      const email = String(b.email || '').trim().toLowerCase();
      const nome = String(b.nome || '').trim();
      const ruolo = b.ruolo === 'titolare' ? 'titolare' : 'meccanico';
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !nome) return json({ errore: 'Nome ed email validi obbligatori' }, 400, h);
      if (typeof b.password !== 'string' || b.password.length < 10) return json({ errore: 'Password di almeno 10 caratteri' }, 400, h);
      const u = await supabase(env, '/auth/v1/admin/users', { method: 'POST', service: true, body: JSON.stringify({ email, password: b.password, email_confirm: true }) });
      if (!u.ok) return inoltraErrore(u, h);
      const nuovo = await u.json();
      const pr = await supabase(env, '/rest/v1/profili', { method: 'POST', service: true, headers: { Prefer: 'return=representation' },
        body: JSON.stringify({ user_id: nuovo.id, nome, ruolo, vede_economia: b.vede_economia === true }) });
      if (!pr.ok) return inoltraErrore(pr, h);
      return json((await pr.json())[0], 201, h);
    }
    const ut = p.match(/^\/api\/utenti\/([0-9a-f-]{36})$/);
    if (ut && req.method === 'PATCH') {
      const b = await leggiCorpo(req);
      /** @type {Record<string, unknown>} */ const campi = {};
      if (b.ruolo === 'titolare' || b.ruolo === 'meccanico') campi.ruolo = b.ruolo;
      if (typeof b.vede_economia === 'boolean') campi.vede_economia = b.vede_economia;
      if (typeof b.attivo === 'boolean') campi.attivo = b.attivo;
      if (typeof b.nome === 'string' && b.nome.trim()) campi.nome = b.nome.trim();
      // Con il token dell'utente: la Row Level Security consente la modifica solo al titolare.
      const r = await supabase(env, `/rest/v1/profili?user_id=eq.${ut[1]}`, { method: 'PATCH', token, headers: { Prefer: 'return=representation' }, body: JSON.stringify(campi) });
      if (!r.ok) return inoltraErrore(r, h);
      const righe = await r.json();
      if (!righe.length) return json({ errore: 'Non autorizzato o utente inesistente' }, 403, h);
      return json(righe[0], 200, h);
    }

    return json({ errore: 'Non trovato' }, 404, h);
  } catch (e) {
    if (e instanceof RichiestaNonValida) return json({ errore: e.message }, e.status, h);
    console.error('errore interno', e instanceof Error ? e.message : e);
    return json({ errore: 'Errore interno' }, 500, h);
  }
}

/**
 * @param {Env} env
 * @param {string} token
 */
async function profiloChiamante(env, token) {
  const r = await supabase(env, '/rest/v1/rpc/dati_app', { method: 'POST', token, body: '{}' });
  if (!r.ok) return null;
  return (await r.json())?.profilo ?? null;
}

export default {
  /**
   * @param {Request} req
   * @param {Env} env
   */
  fetch(req, env) { return gestisci(req, env); },
};
