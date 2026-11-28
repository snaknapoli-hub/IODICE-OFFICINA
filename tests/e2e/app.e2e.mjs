// @ts-check
// Prove dell'app nel browser contro il database reale (dati sintetici). Avvio: tests/e2e/run.sh
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { avviaGateway, avviaApp, PASSWORD } from './stack.mjs';

/** @type {any} */ let pw;
// @ts-ignore: in CI playwright è una dipendenza di sviluppo; in locale si usa PLAYWRIGHT_PATH
try { pw = await import('playwright'); } catch { pw = await import(process.env.PLAYWRIGHT_PATH || '/opt/npm-tools/node_modules/playwright/index.mjs'); }
const DB = /** @type {string} */ (process.env.DATABASE_URL);
/** Modalità diretta: l'app parla con Supabase senza Worker (GitHub Pages). */
const DIRETTO = process.env.E2E_MODALITA === 'diretto';
const q = (/** @type {string} */ sql) => execFileSync('psql', [DB, '-X', '-At', '-c', sql], { encoding: 'utf8' }).trim();

/** @type {any} */ let browser; /** @type {any} */ let gw; /** @type {any} */ let app; let base = '';
before(async () => {
  gw = await avviaGateway(DB);
  app = await avviaApp(`http://127.0.0.1:${gw.address().port}`, 'dist/web', DIRETTO);
  base = `http://127.0.0.1:${app.address().port}`;
  browser = await pw.chromium.launch({ executablePath: process.env.CHROME_PATH || undefined });
});
after(async () => { await browser?.close(); gw?.close(); app?.close(); });

async function accedi(/** @type {string} */ email) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'it-IT' });
  const page = await ctx.newPage();
  /** @type {string[]} */ const errori = [];
  page.on('pageerror', (/** @type {Error} */ e) => errori.push(e.message));
  await page.goto(base + '/');
  await page.fill('#loginEmail', email);
  await page.fill('#loginPwd', PASSWORD);
  await page.click('#loginBtn');
  await page.waitForSelector('#appwrap:not([hidden])');
  await page.waitForFunction(() => document.querySelector('#modePill')?.textContent === 'SINCRONIZZATO');
  return { ctx, page, errori };
}

test('password sbagliata: accesso negato', async () => {
  const page = await browser.newPage();
  await page.goto(base + '/');
  await page.fill('#loginEmail', 'titolare@esempio.test');
  await page.fill('#loginPwd', 'sbagliata');
  await page.click('#loginBtn');
  await page.waitForSelector('#loginErr:not([hidden])');
  assert.match(await page.textContent('#loginErr'), /non corrette/);
  await page.close();
});

test('titolare: nuovo lavoro dalla targa con importo italiano, nuovo cliente e auto', async () => {
  const { ctx, page, errori } = await accedi('titolare@esempio.test');
  await page.fill('#tq', 'ZZ 123 ZZ');
  await page.click('[data-act="lavoro-targa"]');
  await page.selectOption('select[data-k="clienteSel"]', '__new');
  await page.fill('input[data-k="nc_nome"]', 'Cliente Nuovo E2E');
  await page.fill('input[data-k="marca"]', 'Opel');
  await page.fill('input[data-k="modello"]', 'Corsa');
  await page.fill('input[data-k="km"]', '120.500');
  await page.fill('textarea[data-k="descrizione"]', 'Frizione completa');
  await page.fill('input[data-k="importo"]', '1.234,56');
  await page.click('#sheetBody button[type="submit"]');
  await page.waitForFunction(() => document.querySelector('#modePill')?.textContent === 'SINCRONIZZATO');
  assert.equal(q(`select e.importo_cent from public.lavori l join public.lavori_economia e on e.lavoro_id = l.id where l.descrizione = 'Frizione completa'`), '123456');
  assert.equal(q(`select stato || '|' || (data_consegna is not null) from public.lavori where descrizione = 'Frizione completa'`), 'consegnato|true');
  assert.equal(q(`select km from public.veicoli where targa = 'ZZ123ZZ'`), '120500');
  assert.deepEqual(errori, []);
  await ctx.close();
});

test('titolare: lavoro ancora da fare resta aperto (non Consegnato)', async () => {
  const { ctx, page } = await accedi('titolare@esempio.test');
  await page.fill('#tq', 'AA111AA');
  await page.click('[data-act="lavoro-targa"]');
  await page.selectOption('select[data-k="finito"]', '0');
  await page.fill('textarea[data-k="descrizione"]', 'Rumore sospensione da verificare');
  await page.click('#sheetBody button[type="submit"]');
  await page.waitForFunction(() => document.querySelector('#modePill')?.textContent === 'SINCRONIZZATO');
  assert.equal(q(`select stato || '|' || (data_consegna is null) from public.lavori where descrizione = 'Rumore sospensione da verificare'`), 'accettato|true');
  await ctx.close();
});

test('senza rete: la modifica resta in attesa e parte al ritorno della connessione', async () => {
  const { ctx, page } = await accedi('titolare@esempio.test');
  const prima = Number(q(`select count(*) from public.lavori`));
  await ctx.setOffline(true);
  await page.evaluate(() => dispatchEvent(new Event('offline')));
  await page.fill('#tq', 'AA111AA');
  await page.click('[data-act="lavoro-targa"]');
  await page.fill('textarea[data-k="descrizione"]', 'Lavoro registrato offline');
  await page.fill('input[data-k="importo"]', '90');
  await page.click('#sheetBody button[type="submit"]');
  await page.waitForFunction(() => /OFFLINE · 1 IN ATTESA/.test(document.querySelector('#modePill')?.textContent || ''));
  assert.equal(Number(q(`select count(*) from public.lavori`)), prima, 'nulla sul server finché manca la rete');
  await page.reload().catch(() => {}); // anche ricaricando, la coda resta sul dispositivo
  await ctx.setOffline(false);
  await page.goto(base + '/');
  await page.waitForFunction(() => document.querySelector('#modePill')?.textContent === 'SINCRONIZZATO', null, { timeout: 20000 });
  assert.equal(Number(q(`select count(*) from public.lavori`)), prima + 1);
  assert.equal(q(`select e.importo_cent from public.lavori l join public.lavori_economia e on e.lavoro_id = l.id where l.descrizione = 'Lavoro registrato offline'`), '9000');
  await ctx.close();
});

test('due dispositivi modificano lo stesso cliente: il secondo viene avvisato, nessuna sovrascrittura', async () => {
  const a = await accedi('titolare@esempio.test');
  const b = await accedi('titolare@esempio.test');
  for (const x of [a, b]) {
    await x.page.click('.bnav [data-tab="clienti"]');
    await x.page.click('[data-act="open-cli"]:has-text("Privato Sintetico")');
    await x.page.click('[data-act="edit-cli"]');
  }
  await a.page.fill('input[data-k="telefono"]', '3331111111');
  await a.page.click('#sheetBody button[type="submit"]');
  await a.page.waitForFunction(() => document.querySelector('#modePill')?.textContent === 'SINCRONIZZATO');
  await b.page.fill('input[data-k="telefono"]', '3332222222');
  await b.page.click('#sheetBody button[type="submit"]');
  await b.page.waitForFunction(() => /altro dispositivo/.test(document.querySelector('#toast')?.textContent || ''));
  assert.equal(q(`select telefono from public.clienti where nome = 'Privato Sintetico'`), '3331111111');
  await a.ctx.close(); await b.ctx.close();
});

test('meccanico: niente importi, preventivi o eliminazioni', async () => {
  const { ctx, page, errori } = await accedi('meccanico@esempio.test');
  assert.equal(await page.locator('.bnav [data-tab="preventivi"]').count(), 0);
  await page.click('.bnav [data-tab="clienti"]');
  await page.click('[data-act="tab"][data-tab="commercianti"] >> nth=-1');
  await page.click('[data-act="open-cli"]:has-text("Autosalone Sintetico")');
  const testo = await page.textContent('#sheetBody');
  assert.ok(!/€/.test(testo || ''), 'nessun importo visibile');
  assert.equal(await page.locator('#sheetBody [data-act="del"]').count(), 0);
  await page.click('[data-act="accetta"]');
  assert.equal(await page.locator('input[data-k="importo"]').count(), 0);
  await page.fill('input[data-k="targa"]', 'AA111AA');
  await page.fill('textarea[data-k="descrizione"]', 'Controllo del meccanico');
  await page.click('#sheetBody button[type="submit"]');
  await page.waitForFunction(() => document.querySelector('#modePill')?.textContent === 'SINCRONIZZATO');
  assert.equal(q(`select count(*) from public.lavori where descrizione = 'Controllo del meccanico'`), '1');
  assert.deepEqual(errori, []);
  await ctx.close();
});

test('titolare: elimina e annulla; riepilogo mensile del commerciante', async () => {
  const { ctx, page } = await accedi('titolare@esempio.test');
  await page.click('.bnav [data-tab="clienti"]');
  await page.click('[data-act="tab"][data-tab="commercianti"] >> nth=-1');
  await page.click('[data-act="open-cli"]:has-text("Autosalone Sintetico")');
  await page.click('[data-act="riepilogo"]');
  const t = await page.inputValue('#rtesto');
  assert.match(t, /RIEPILOGO/);
  assert.match(t, /Totale: 160,00 €/); // 70 + 90 (offline)
  await page.click('[data-act="close-sheet"] >> nth=1');
  await page.click('[data-act="close-sheet"] >> nth=1');
  await page.click('.bnav [data-tab="clienti"]');
  await page.click('[data-act="open-cli"]:has-text("Cliente Nuovo E2E")');
  await page.click('#sheetBody [data-act="del"]');
  await page.click('#sheetBody [data-act="del"]');
  await page.waitForFunction(() => document.querySelector('#modePill')?.textContent === 'SINCRONIZZATO');
  assert.equal(q(`select deleted_at is not null from public.clienti where nome = 'Cliente Nuovo E2E'`), 't');
  assert.equal(q(`select count(*) from public.veicoli where targa = 'ZZ123ZZ' and deleted_at is not null`), '1');
  await page.click('#toast .tbtn');
  await page.waitForFunction(() => /Ripristinato/.test(document.querySelector('#toast')?.textContent || ''));
  assert.equal(q(`select deleted_at is null from public.clienti where nome = 'Cliente Nuovo E2E'`), 't');
  assert.equal(q(`select count(*) from public.storico_modifiche where azione in ('SOFT_DELETE','RESTORE') and tabella = 'clienti'`), '2');
  await ctx.close();
});

test('titolare: crea l\'accesso di un meccanico; il meccanico non può crearne', async () => {
  const { ctx, page, errori } = await accedi('titolare@esempio.test');
  await page.evaluate(() => /** @type {HTMLElement} */ (document.querySelector('[data-act="settings"]')).click());
  await page.click('#sheetBody [data-act="utenti"]');
  await page.waitForSelector('#sheetBody .list .card'); // elenco caricato: il modulo non verrà più ridisegnato
  await page.fill('#nuovoUtente input[name="nome"]', 'Meccanico Nuovo');
  await page.fill('#nuovoUtente input[name="email"]', 'nuovo@esempio.test');
  await page.fill('#nuovoUtente input[name="password"]', 'password-lunga-1');
  await page.click('#nuovoUtente button[type="submit"]');
  await page.waitForFunction(() => /Accesso creato/.test(document.querySelector('#toast')?.textContent || ''));
  assert.equal(q(`select ruolo || ':' || vede_economia from public.profili p join auth.users u on u.id = p.user_id where u.email = 'nuovo@esempio.test'`), 'meccanico:false');
  assert.deepEqual(errori, []);
  await ctx.close();

  const m = await accedi('meccanico@esempio.test');
  const esito = await m.page.evaluate(async () => {
    const mod = await import(/** @type {string} */ ('./lib/sync.js')); // nel browser, relativo alla pagina
    const a = new mod.Archivio({ onCambio() {}, onUscita() {}, onErrore() {} });
    try { await a.creaUtente({ nome: 'Intruso', email: 'intruso@esempio.test', password: 'password-lunga-2', ruolo: 'titolare' }); return 'creato'; }
    catch (e) { return String(/** @type {any} */ (e).status); }
  });
  assert.equal(esito, '403');
  assert.equal(q(`select count(*) from auth.users where email = 'intruso@esempio.test'`), '0');
  await m.ctx.close();
});
