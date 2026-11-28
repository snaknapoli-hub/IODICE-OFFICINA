// Edge Function "crea-utente": il titolare aggiunge un meccanico o un altro titolare.
// La chiave di servizio (SUPABASE_SERVICE_ROLE_KEY) la fornisce Supabase solo qui, lato server:
// non arriva mai al browser. Chi chiama deve avere una sessione valida ed essere titolare attivo.
// Origini ammesse: secret ORIGINI_AMMESSE (elenco separato da virgole, es. https://utente.github.io).

const URL_SB = Deno.env.get('SUPABASE_URL') ?? '';
const ANON = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SERVIZIO = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const ORIGINI = (Deno.env.get('ORIGINI_AMMESSE') ?? '').split(',').map((s) => s.trim()).filter(Boolean);

function intestazioni(origin: string | null): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
  if (origin && ORIGINI.includes(origin)) {
    h['Access-Control-Allow-Origin'] = origin;
    h['Vary'] = 'Origin';
    h['Access-Control-Allow-Headers'] = 'authorization, apikey, content-type, x-client-info';
    h['Access-Control-Allow-Methods'] = 'POST, OPTIONS';
  }
  return h;
}

const risposta = (dati: unknown, status: number, h: Record<string, string>) => new Response(JSON.stringify(dati), { status, headers: h });

Deno.serve(async (req) => {
  const origin = req.headers.get('Origin');
  const h = intestazioni(origin);
  if (origin && !ORIGINI.includes(origin)) return risposta({ message: 'Origine non autorizzata' }, 403, h);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
  if (req.method !== 'POST') return risposta({ message: 'Metodo non ammesso' }, 405, h);
  if (!URL_SB || !ANON || !SERVIZIO) return risposta({ message: 'Configurazione incompleta' }, 500, h);

  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token) return risposta({ message: 'Accesso richiesto' }, 401, h);

  // 1. Chi chiama? (verifica del token presso Supabase Auth)
  const io = await fetch(`${URL_SB}/auth/v1/user`, { headers: { apikey: ANON, Authorization: `Bearer ${token}` } });
  if (!io.ok) return risposta({ message: 'Sessione non valida' }, 401, h);
  const utente = await io.json();

  // 2. È titolare attivo? (letto con il suo token: vale la Row Level Security)
  const pr = await fetch(`${URL_SB}/rest/v1/profili?select=ruolo,attivo&user_id=eq.${encodeURIComponent(utente.id)}`, { headers: { apikey: ANON, Authorization: `Bearer ${token}` } });
  const profilo = pr.ok ? (await pr.json())[0] : null;
  if (profilo?.ruolo !== 'titolare' || profilo?.attivo === false) return risposta({ message: 'Solo il titolare può aggiungere utenti', code: 'PT403' }, 403, h);

  // 3. Dati del nuovo utente
  let b: Record<string, unknown> = {};
  try { b = await req.json(); } catch { return risposta({ message: 'JSON non valido' }, 400, h); }
  const email = String(b.email ?? '').trim().toLowerCase();
  const nome = String(b.nome ?? '').trim().slice(0, 120);
  const ruolo = b.ruolo === 'titolare' ? 'titolare' : 'meccanico';
  const password = typeof b.password === 'string' ? b.password : '';
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 200 || !nome) return risposta({ message: 'Nome ed email validi obbligatori', code: 'PT400' }, 400, h);
  if (password.length < 10 || password.length > 200) return risposta({ message: 'Password di almeno 10 caratteri', code: 'PT400' }, 400, h);

  // 4. Creazione account e profilo (chiave di servizio, solo qui)
  const s = { apikey: SERVIZIO, Authorization: `Bearer ${SERVIZIO}`, 'Content-Type': 'application/json' };
  const u = await fetch(`${URL_SB}/auth/v1/admin/users`, { method: 'POST', headers: s, body: JSON.stringify({ email, password, email_confirm: true }) });
  if (!u.ok) {
    const e = await u.json().catch(() => ({}));
    const esiste = u.status === 422 || /already/i.test(String(e.msg ?? e.message ?? ''));
    return risposta({ message: esiste ? 'Esiste già un utente con questa email' : 'Creazione utente non riuscita', code: esiste ? 'PT409' : undefined }, esiste ? 409 : 502, h);
  }
  const nuovo = await u.json();
  const p = await fetch(`${URL_SB}/rest/v1/profili`, { method: 'POST', headers: { ...s, Prefer: 'return=representation' }, body: JSON.stringify({ user_id: nuovo.id, nome, ruolo, vede_economia: b.vede_economia === true }) });
  if (!p.ok) {
    // Niente account senza profilo: si annulla la creazione.
    await fetch(`${URL_SB}/auth/v1/admin/users/${nuovo.id}`, { method: 'DELETE', headers: s });
    return risposta({ message: 'Creazione profilo non riuscita' }, 502, h);
  }
  return risposta((await p.json())[0], 201, h);
});
