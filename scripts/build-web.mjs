#!/usr/bin/env node
// @ts-check
// Prepara il frontend per Cloudflare Pages in dist/web.
//   API_BASE=https://officina-iodice-api.<account>.workers.dev node scripts/build-web.mjs
// Senza API_BASE l'app chiama /api sullo stesso dominio (Worker su route del dominio).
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
const origin = apiBase ? new URL(apiBase).origin : '';
let buildId = process.env.CIRCLE_SHA1 || '';
if (!buildId) { try { buildId = execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { buildId = 'locale'; } }
buildId = `${buildId.slice(0, 12)}-${Date.now().toString(36)}`;

writeFileSync(`${out}/config.js`, `window.OFFICINA_CONFIG = ${JSON.stringify({ apiBase, build: buildId })};\n`);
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
console.log(`build pronto in ${out} (api: ${apiBase || 'stesso dominio'}, build ${buildId}): ${readdirSync(out).length} elementi`);
