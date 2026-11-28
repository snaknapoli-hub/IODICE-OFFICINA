import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { gestisci, _azzeraLimiti, RPC_AMMESSE } from '../../apps/api/src/index.js';

const env = { SUPABASE_URL: 'https://prova.supabase.co', SUPABASE_ANON_KEY: 'chiave-pubblica', SUPABASE_SERVICE_ROLE_KEY: 'chiave-segreta-servizio', ALLOWED_ORIGINS: 'https://app.esempio.it', ENVIRONMENT: 'test' };
const TOKEN = 'eyJhbGciOiJIUzI1NiJ9.utente.firma-di-prova';
let chiamate = [];
let risposta = () => new Response('{}', { status: 200 });
beforeEach(() => {
  _azzeraLimiti(); chiamate = [];
  globalThis.fetch = async (url, init) => { chiamate.push({ url: String(url), init }); return risposta(String(url), init); };
});
const req = (path, { method = 'GET', origin = 'https://app.esempio.it', token, body, ip = '1.2.3.4' } = {}) => {
  const h = new Headers();
  if (origin) h.set('Origin', origin);
  if (token) h.set('Authorization', `Bearer ${token}`);
  h.set('CF-Connecting-IP', ip);
  return new Request('https://api.esempio.it' + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
};

test('origine non autorizzata rifiutata', async () => {
  const r = await gestisci(req('/api/salute', { origin: 'https://sito-malevolo.example' }), env);
  assert.equal(r.status, 403);
  assert.equal(r.headers.get('Access-Control-Allow-Origin'), null);
});
test('HTTP rifiutato', async () => {
  const r = await gestisci(new Request('http://api.esempio.it/api/salute'), env);
  assert.equal(r.status, 403);
});
test('preflight CORS e intestazioni di sicurezza', async () => {
  const r = await gestisci(req('/api/dati', { method: 'OPTIONS' }), env);
  assert.equal(r.status, 204);
  assert.equal(r.headers.get('Access-Control-Allow-Origin'), 'https://app.esempio.it');
  const s = await gestisci(req('/api/salute'), env);
  assert.equal(s.headers.get('X-Frame-Options'), 'DENY');
  assert.equal(s.headers.get('Cache-Control'), 'no-store');
});
test('senza token: 401 e nessuna chiamata a Supabase', async () => {
  const r = await gestisci(req('/api/dati'), env);
  assert.equal(r.status, 401);
  assert.equal(chiamate.length, 0);
});
test('il token dell utente viene inoltrato, mai la chiave di servizio', async () => {
  risposta = () => new Response(JSON.stringify({ clienti: [] }), { status: 200 });
  const r = await gestisci(req('/api/dati', { token: TOKEN }), env);
  assert.equal(r.status, 200);
  const h = chiamate[0].init.headers;
  assert.equal(h.get('Authorization'), `Bearer ${TOKEN}`);
  assert.equal(h.get('apikey'), 'chiave-pubblica');
  assert.ok(!JSON.stringify([...h]).includes('chiave-segreta'));
});
test('solo le funzioni ammesse', async () => {
  const r = await gestisci(req('/api/rpc/esegui_sql', { method: 'POST', token: TOKEN, body: {} }), env);
  assert.equal(r.status, 404);
  assert.equal(chiamate.length, 0);
  assert.ok(RPC_AMMESSE.has('salva_lavoro'));
});
test('errori del database tradotti (conflitto → 409)', async () => {
  risposta = () => new Response(JSON.stringify({ code: 'PT409', message: 'Lavoro modificato da un altro dispositivo: ricarica e riprova' }), { status: 400 });
  const r = await gestisci(req('/api/rpc/salva_lavoro', { method: 'POST', token: TOKEN, body: { p: {} } }), env);
  assert.equal(r.status, 409);
  assert.match((await r.json()).errore, /altro dispositivo/);
});
test('richiesta troppo grande rifiutata', async () => {
  const r = await gestisci(req('/api/rpc/salva_lavoro', { method: 'POST', token: TOKEN, body: { p: 'x'.repeat(300000) } }), env);
  assert.equal(r.status, 413);
});
test('login: limite di tentativi per indirizzo', async () => {
  risposta = () => new Response('{"error":"invalid"}', { status: 400 });
  let ultimo;
  for (let i = 0; i < 11; i++) ultimo = await gestisci(req('/api/auth/login', { method: 'POST', body: { email: 'a@b.it', password: 'sbagliata' }, ip: '9.9.9.9' }), env);
  assert.equal(ultimo.status, 429);
  const altro = await gestisci(req('/api/auth/login', { method: 'POST', body: { email: 'a@b.it', password: 'x' }, ip: '8.8.8.8' }), env);
  assert.equal(altro.status, 401);
});
test('login riuscito restituisce solo i dati necessari', async () => {
  risposta = () => new Response(JSON.stringify({ access_token: 'a'.repeat(30), refresh_token: 'r', expires_in: 3600, user: { id: 'u1', email: 'a@b.it', app_metadata: { segreto: 1 } } }), { status: 200 });
  const r = await gestisci(req('/api/auth/login', { method: 'POST', body: { email: 'a@b.it', password: 'giusta' } }), env);
  const b = await r.json();
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(b.user), ['id', 'email']);
});
test('aggiunta utenti: solo il titolare', async () => {
  risposta = (url) => url.includes('dati_app') ? new Response(JSON.stringify({ profilo: { ruolo: 'meccanico' } })) : new Response('{}');
  const r = await gestisci(req('/api/utenti', { method: 'POST', token: TOKEN, body: { email: 'n@b.it', nome: 'N', password: 'passwordlunga1' } }), env);
  assert.equal(r.status, 403);
  assert.ok(!chiamate.some((c) => c.url.includes('/auth/v1/admin')));
});
test('aggiunta utenti dal titolare usa la chiave di servizio solo verso Supabase', async () => {
  risposta = (url) => {
    if (url.includes('dati_app')) return new Response(JSON.stringify({ profilo: { ruolo: 'titolare' } }));
    if (url.includes('/auth/v1/admin/users')) return new Response(JSON.stringify({ id: '00000000-0000-0000-0000-000000000009' }));
    return new Response(JSON.stringify([{ user_id: '00000000-0000-0000-0000-000000000009', nome: 'Nuovo', ruolo: 'meccanico' }]), { status: 201 });
  };
  const r = await gestisci(req('/api/utenti', { method: 'POST', token: TOKEN, body: { email: 'N@B.it', nome: 'Nuovo', password: 'passwordlunga1' } }), env);
  assert.equal(r.status, 201);
  const admin = chiamate.find((c) => c.url.includes('/auth/v1/admin/users'));
  assert.equal(admin.init.headers.get('Authorization'), 'Bearer chiave-segreta-servizio');
  assert.equal(JSON.parse(admin.init.body).email, 'n@b.it');
  const body = await r.text();
  assert.ok(!body.includes('chiave-segreta'));
});
