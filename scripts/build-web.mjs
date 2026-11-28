#!/usr/bin/env node
// @ts-check
// Prepara il frontend in dist/web.
//   GitHub Pages (diretto su Supabase):
//     SUPABASE_URL=https://<progetto>.supabase.co SUPABASE_PUBLISHABLE_KEY=sb_publishable_... node scripts/build-web.mjs
//   Con il Worker Cloudflare:
//     API_BASE=https://officina-iodice-api.<account>.workers.dev node scripts/build-web.mjs
// La chiave pubblica non è un segreto: i permessi li decide il database. La chiave di servizio è rifiutata.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync, readdirSync } from 'node:fs';
import { execSync } from 'node:child_process';

const out = 'dist/web';
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync('apps/web', out, { recursive: true });
mkdirSync(`${out}/lib/core`, { recursive: true });
for (const f of ['money.js', 'domain.js']) cpSync(`packages/core/${f}`, `${out}/lib/core/${f}`);

const apiBase = (process.env.API_BASE || '').replace(/\/$/, '');
if (apiBase && !/^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(apiBase) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(apiBase)) {
  console.error('API_BASE deve essere un indirizzo https senza percorso'); process.exit(1);
}
const supabaseUrl = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
const supabaseKey = process.env.SUPABASE_PUBLISHABLE_KEY || '';
if (supabaseUrl || supabaseKey) {
  if (!/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(supabaseUrl) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(supabaseUrl)) {
    console.error('SUPABASE_URL deve essere https://<progetto>.supabase.co'); process.exit(1);
  }
  if (!supabaseKey) { console.error('Manca SUPABASE_PUBLISHABLE_KEY'); process.exit(1); }
  if (chiaveDiServizio(supabaseKey)) { console.error('RIFIUTATO: è una chiave di servizio, non va mai nel frontend'); process.exit(1); }
}
/** @param {string} k */
function chiaveDiServizio(k) {
  if (k.startsWith('sb_secret_')) return true;
  const parti = k.split('.');
  if (parti.length !== 3) return false;
  try { return JSON.parse(Buffer.from(parti[1], 'base64url').toString()).role !== 'anon'; } catch { return true; }
}
const origin = [apiBase ? new URL(apiBase).origin : '', supabaseUrl].filter(Boolean).join(' ');
let buildId = process.env.CIRCLE_SHA1 || '';
if (!buildId) { try { buildId = execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { buildId = 'locale'; } }
buildId = `${buildId.slice(0, 12)}-${Date.now().toString(36)}`;

const config = supabaseUrl ? { supabaseUrl, supabaseKey, build: buildId } : { apiBase, build: buildId };
writeFileSync(`${out}/config.js`, `window.OFFICINA_CONFIG = ${JSON.stringify(config)};\n`);
// GitHub Pages: niente elaborazione Jekyll, e pagina 404 che riporta all'app.
writeFileSync(`${out}/.nojekyll`, '');
const idx = readFileSync(`${out}/index.html`, 'utf8').replace('__API_ORIGIN__', origin);
writeFileSync(`${out}/index.html`, idx);
writeFileSync(`${out}/sw.js`, readFileSync(`${out}/sw.js`, 'utf8').replace('__BUILD_ID__', buildId));

// Intestazioni di sicurezza per Cloudflare Pages.
const csp = idx.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1] ?? '';
writeFileSync(`${out}/_headers`, `/*
  Content-Security-Policy: ${csp}; frame-ancestors 'none'
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: no-referrer
  Permissions-Policy: camera=(), microphone=(), geolocation=()
  Strict-Transport-Security: max-age=31536000; includeSubDomains
/sw.js
  Cache-Control: no-cache
/config.js
  Cache-Control: no-cache
`);
console.log(`build pronto in ${out} (${supabaseUrl ? 'diretto su ' + supabaseUrl : 'api: ' + (apiBase || 'stesso dominio')}, build ${buildId}): ${readdirSync(out).length} elementi`);
