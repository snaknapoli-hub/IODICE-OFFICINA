# App su GitHub Pages (modalità diretta su Supabase)

L'app è un sito statico su GitHub Pages che parla direttamente con Supabase.
Il Worker Cloudflare non serve più (il codice resta in `apps/api` come alternativa).

```
telefono / PC  →  GitHub Pages (solo file statici)  →  Supabase (Auth, Postgres con RLS)
                                                    →  Edge Function crea-utente (chiave di servizio, solo server)
```

## Sicurezza

- Nel browser c'è solo la **chiave pubblica** (`sb_publishable_…`): non è un segreto, da sola non dà accesso ai dati.
- Ogni lettura e scrittura passa dalla Row Level Security e dalle funzioni del database, con il token dell'utente che ha fatto l'accesso. Nessun accesso anonimo: senza account non si legge nulla.
- La build **rifiuta** chiavi di servizio (`sb_secret_…` o JWT con ruolo diverso da `anon`).
- Creare un account richiede la chiave di servizio: lo fa solo la Edge Function `crea-utente`, che verifica che chi chiama sia titolare attivo. Origini ammesse nel secret `ORIGINI_AMMESSE` (es. `https://snaknapoli-hub.github.io`).
- Il limite ai tentativi di accesso è quello di Supabase Auth.
- GitHub Pages non applica il file `_headers`: le regole di sicurezza della pagina (CSP) sono nel tag `<meta>` di `index.html`.

## Build

```
SUPABASE_URL=https://<progetto>.supabase.co SUPABASE_PUBLISHABLE_KEY=sb_publishable_... npm run build:web
```

Il contenuto di `dist/web` va nel branch `gh-pages`.

## Ambienti

| Ambiente | Progetto Supabase | Indirizzo |
|---|---|---|
| Test | `kmkgfahqqvewupcqtnvl` (solo dati sintetici) | https://snaknapoli-hub.github.io/IODICE-OFFICINA/ |
| Produzione | da creare dopo l'approvazione | da decidere |

## Prove

`tests/e2e/run.sh` esegue le prove nel browser due volte: con il Worker e in modalità diretta
(app e finto Supabase su origini diverse, con CORS e CSP come su GitHub Pages).
