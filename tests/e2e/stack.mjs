// @ts-check
// Ambiente di prova completo in locale, SOLO dati sintetici:
//   modalità worker:  browser → app (dist/web) → Worker reale (apps/api) → finto gateway Supabase → PostgreSQL reale con RLS.
//   modalità diretta: browser → app (dist/web, come su GitHub Pages) → finto gateway Supabase (altra origine, CORS) → PostgreSQL.
// Il gateway imita le poche chiamate usate (auth, rpc, profili) e esegue tutto come ruolo "authenticated"
// con l'utente del token, così valgono le stesse regole di sicurezza di Supabase.
import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { execFile } from 'node:child_process';
import { gestisci } from '../../apps/api/src/index.js';

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.jpg': 'image/jpeg' };
export const PASSWORD = 'password-di-prova';

/** @param {string} url @param {string} sql */
function psql(url, sql) {
  return new Promise((res) => {
    execFile('psql', [url, '-X', '-At', '-v', 'ON_ERROR_STOP=1', '-c', '\\set VERBOSITY verbose', '-c', sql], { maxBuffer: 50e6 }, (err, stdout, stderr) => {
      if (!err) return res({ ok: true, out: stdout.trim() });
      const m = stderr.match(/ERROR:\s+([0-9A-Z]{5}):\s+(.*)/);
      res({ ok: false, code: m?.[1] || 'XX000', message: m?.[2] || stderr.trim() });
    });
  });
}
const dq = (/** @type {string} */ s) => { let t = 'q'; while (s.includes(`$${t}$`)) t += 'q'; return `$${t}$${s}$${t}$`; };

/** @param {string} dbUrl */
export function avviaGateway(dbUrl) {
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const url = new URL(req.url || '/', 'http://x');
    // CORS come Supabase: il browser in modalità diretta chiama da un'altra origine.
    const cors = req.headers.origin ? { 'Access-Control-Allow-Origin': String(req.headers.origin), 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, prefer, x-client-info', 'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS' } : {};
    const send = (/** @type {number} */ s, /** @type {unknown} */ o) => { res.writeHead(s, { 'Content-Type': 'application/json', ...cors }); res.end(typeof o === 'string' ? o : JSON.stringify(o)); };
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); res.end(); return; }
    // Come Supabase: senza chiave pubblica (apikey) nessuna risposta.
    if (!req.headers.apikey) return send(401, { message: 'No API key found in request' });
    if (req.headers.origin && String(req.headers.apikey) !== 'anon-key-test') return send(401, { message: 'Chiave non valida dal browser' });
    const auth = String(req.headers.authorization || '').replace('Bearer ', '');
    const service = auth === 'service-key-test';
    const uid = auth.startsWith('tok.') ? auth.slice(4, 40) : null;
    const come = (/** @type {string} */ sql) => service ? sql : `select set_config('request.jwt.claim.sub', '${uid ?? ''}', false); set role authenticated; ${sql}`;

    if (url.pathname === '/auth/v1/token') {
      const b = JSON.parse(body || '{}');
      if (url.searchParams.get('grant_type') === 'refresh_token') {
        const id = String(b.refresh_token || '').replace('ref.', '');
        return send(200, { access_token: 'tok.' + id + '.' + 'x'.repeat(10), refresh_token: 'ref.' + id, expires_in: 3600, user: { id } });
      }
      const r = await psql(dbUrl, `select id from auth.users where email = ${dq(String(b.email || '').toLowerCase())}`);
      if (!r.ok || !r.out || b.password !== PASSWORD) return send(400, { error: 'invalid_grant' });
      return send(200, { access_token: 'tok.' + r.out + '.' + 'x'.repeat(10), refresh_token: 'ref.' + r.out, expires_in: 3600, user: { id: r.out, email: b.email } });
    }
    if (url.pathname === '/auth/v1/logout') return send(204, '');
    if (url.pathname === '/auth/v1/admin/users' && service) {
      const b = JSON.parse(body);
      const r = await psql(dbUrl, `insert into auth.users (id, email) values (gen_random_uuid(), ${dq(b.email)}) returning id`);
      return r.ok ? send(200, { id: r.out.split('\n')[0], email: b.email }) : send(422, { msg: 'email già registrata' });
    }
    // Imita la Edge Function crea-utente: titolare attivo verificato, poi creazione con privilegi di servizio.
    if (url.pathname === '/functions/v1/crea-utente' && req.method === 'POST') {
      if (!uid) return send(401, { message: 'Accesso richiesto' });
      const io = await psql(dbUrl, come(`select ruolo || ':' || attivo from public.profili where user_id = ${dq(uid)}`));
      if (!io.ok || io.out.split('\n').pop() !== 'titolare:true') return send(403, { message: 'Solo il titolare può aggiungere utenti', code: 'PT403' });
      const b = JSON.parse(body || '{}');
      if (String(b.password || '').length < 10) return send(400, { message: 'Password di almeno 10 caratteri', code: 'PT400' });
      const u = await psql(dbUrl, `insert into auth.users (id, email) values (gen_random_uuid(), ${dq(String(b.email).toLowerCase())}) returning id`);
      if (!u.ok) return send(409, { message: 'Esiste già un utente con questa email', code: 'PT409' });
      const r = await psql(dbUrl, `insert into public.profili (user_id, nome, ruolo, vede_economia) values (${dq(u.out.split('\n')[0])}, ${dq(b.nome)}, 'meccanico', ${b.vede_economia ? 'true' : 'false'}) returning to_jsonb(profili)`);
      return r.ok ? send(201, r.out.split('\n')[0]) : send(400, { code: r.code, message: r.message });
    }
    const rpc = url.pathname.match(/^\/rest\/v1\/rpc\/([a-z_]+)$/);
    if (rpc) {
      if (!uid && !service) return send(401, { message: 'JWT richiesto' });
      const args = JSON.parse(body || '{}');
      const parti = Object.entries(args).map(([k, v]) => {
        if (!/^[a-z_]+$/.test(k)) throw new Error('nome parametro');
        if (v === null) return `${k} => null`;
        if (typeof v === 'object') return `${k} => ${dq(JSON.stringify(v))}::jsonb`;
        return `${k} => ${dq(String(v))}`;
      });
      const r = await psql(dbUrl, come(`select coalesce(to_jsonb(public.${rpc[1]}(${parti.join(', ')})), 'null'::jsonb)`));
      if (!r.ok) return send(400, { code: r.code, message: r.message });
      return send(200, r.out.split('\n').pop());
    }
    if (url.pathname === '/rest/v1/profili') {
      if (req.method === 'POST' && service) {
        const b = JSON.parse(body);
        const r = await psql(dbUrl, `insert into public.profili (user_id, nome, ruolo, vede_economia) values (${dq(b.user_id)}, ${dq(b.nome)}, ${dq(b.ruolo)}, ${b.vede_economia ? 'true' : 'false'}) returning to_jsonb(profili)`);
        return r.ok ? send(201, `[${r.out.split('\n')[0]}]`) : send(400, { code: r.code, message: r.message });
      }
      if (req.method === 'GET') {
        const r = await psql(dbUrl, come(`select coalesce(jsonb_agg(jsonb_build_object('user_id', user_id, 'nome', nome, 'ruolo', ruolo, 'vede_economia', vede_economia, 'attivo', attivo) order by nome), '[]') from public.profili`));
        return r.ok ? send(200, r.out.split('\n').pop()) : send(400, { code: r.code, message: r.message });
      }
      if (req.method === 'PATCH') {
        const id = (url.searchParams.get('user_id') || '').replace('eq.', '');
        const b = JSON.parse(body);
        const set = Object.entries(b).map(([k, v]) => `${k} = ${typeof v === 'boolean' ? v : dq(String(v))}`).join(', ');
        const r = await psql(dbUrl, come(`with x as (update public.profili set ${set} where user_id = ${dq(id)} returning *) select coalesce(jsonb_agg(to_jsonb(x)), '[]') from x`));
        return r.ok ? send(200, r.out.split('\n').pop()) : send(400, { code: r.code, message: r.message });
      }
    }
    send(404, { message: 'non implementato nel gateway di prova' });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}

/** @param {string} supabaseUrl @param {string} [root] @param {boolean} [diretto] app come su GitHub Pages, senza Worker */
export function avviaApp(supabaseUrl, root = 'dist/web', diretto = false) {
  const env = { SUPABASE_URL: supabaseUrl, SUPABASE_ANON_KEY: 'anon-key-test', SUPABASE_SERVICE_ROLE_KEY: 'service-key-test', ALLOWED_ORIGINS: '', ENVIRONMENT: 'e2e' };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (diretto && url.pathname === '/config.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript' });
      res.end(`window.OFFICINA_CONFIG = ${JSON.stringify({ supabaseUrl, supabaseKey: 'anon-key-test', build: 'e2e' })};`);
      return;
    }
    if (diretto && url.pathname.startsWith('/api/')) { res.writeHead(404); res.end(); return; }
    if (diretto && (url.pathname === '/' || url.pathname === '/index.html')) {
      // Stessa CSP della build per GitHub Pages: connect-src con l'indirizzo di Supabase.
      res.writeHead(200, { 'Content-Type': MIME['.html'] });
      res.end(readFileSync(join(root, 'index.html'), 'utf8').replace("connect-src 'self'", `connect-src 'self' ${supabaseUrl}`));
      return;
    }
    if (url.pathname.startsWith('/api/')) {
      let body = '';
      for await (const c of req) body += c;
      const h = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string' && k !== 'origin') h.set(k, v);
      const r = await gestisci(new Request('http://localhost' + url.pathname + url.search, { method: req.method, headers: h, body: ['GET', 'HEAD'].includes(req.method || '') ? undefined : body }), env);
      res.writeHead(r.status, Object.fromEntries(r.headers));
      res.end(Buffer.from(await r.arrayBuffer()));
      return;
    }
    let p = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
    if (p.endsWith('/')) p += 'index.html';
    const f = join(root, p);
    if (!f.startsWith(normalize(root)) || !existsSync(f)) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': MIME[/** @type {keyof typeof MIME} */ (extname(f))] || 'application/octet-stream' });
    res.end(readFileSync(f));
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(server)));
}
