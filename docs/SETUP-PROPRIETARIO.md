# Cosa deve fare il proprietario

Questi passaggi richiedono i tuoi account: non si possono fare dall'esterno. Tutti i servizi hanno un piano gratuito sufficiente; non attivare piani a pagamento.

Tempo stimato: circa un'ora la prima volta. Puoi farti aiutare da un tecnico: questo documento basta.

## 1. GitHub (codice)

1. Crea un account su github.com, se non ce l'hai.
2. Installa GitHub CLI (cli.github.com) ed esegui `gh auth login`.
3. Dalla cartella del progetto:
   ```bash
   npm install                      # crea package-lock.json
   git add package-lock.json && git commit -m "Blocca le versioni delle dipendenze"
   git branch develop
   bash scripts/github-setup.sh TUO-UTENTE-GITHUB
   ```
   Lo script crea il repository **privato** `officina-iodice` e protegge `main`.
4. In `.github/CODEOWNERS` sostituisci `@RESPONSABILE-TECNICO` con l'utente GitHub di chi rivede il codice.

## 2. Supabase (database): due progetti, test e produzione

1. Crea un account su supabase.com.
2. Il progetto di **test** esiste già: `officina-iodice-test` (Francoforte, `https://kmkgfahqqvewupcqtnvl.supabase.co`), con tutte le migrazioni applicate. Il progetto di **produzione** `officina-iodice` (stessa regione) si crea solo dopo l'approvazione del test.
3. Per ciascuno annota (Project Settings → API e Database):
   - Project URL (es. `https://abcd.supabase.co`)
   - chiave `anon` (pubblica)
   - chiave `service_role` (**segreta**: non condividerla, non metterla nel codice)
   - stringa di connessione al database (URI con password)
4. In Authentication → Providers lascia attivo solo **Email** e disattiva le registrazioni libere (*Allow new users to sign up*: off). Gli accessi li crea il titolare dall'app.
5. In Authentication → Policies imposta una password minima di 10 caratteri.

## 3. Cloudflare (app e API)

1. Crea un account su cloudflare.com.
2. Workers & Pages → crea un progetto Pages chiamato `officina-iodice` (caricamento diretto, senza collegare Git: pubblica CircleCI).
3. My Profile → API Tokens → crea un token con i permessi *Workers Scripts: Edit*, *Cloudflare Pages: Edit*, *Account Settings: Read*. Annota anche l'Account ID.
4. In `apps/api/wrangler.toml` sostituisci gli indirizzi `SOSTITUIRE-…` con gli URL dei progetti Supabase e degli indirizzi Pages.
5. Imposta i segreti dell'API (una volta per ambiente):
   ```bash
   npx wrangler secret put SUPABASE_ANON_KEY --config apps/api/wrangler.toml --env test
   npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY --config apps/api/wrangler.toml --env test
   npx wrangler secret put SUPABASE_ANON_KEY --config apps/api/wrangler.toml --env produzione
   npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY --config apps/api/wrangler.toml --env produzione
   ```

## 4. CircleCI (controlli automatici)

1. Accedi a circleci.com con GitHub e aggiungi il progetto `officina-iodice`.
2. Organization Settings → Contexts: crea `officina-test` e `officina-produzione`, ciascuno con:
   `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `SUPABASE_DB_URL` (stringa di connessione del progetto giusto), `API_BASE` (indirizzo del Worker di quell'ambiente).
3. Limita il contesto `officina-produzione` al branch `main` (Security group / Expression restriction).
4. Nel contesto `officina-produzione` aggiungi anche `BACKUP_PASSPHRASE` (una frase lunga, da conservare anche su carta: senza di essa i backup non si aprono).
5. Project Settings → Triggers: crea un trigger settimanale (es. lunedì 03:00) sul branch `main` con parametro `backup = true`.

## 5. Primo titolare

Dopo la prima pubblicazione su produzione, crea il tuo accesso una sola volta:
1. Supabase → Authentication → Users → *Add user* con la tua email e una password robusta (spunta *Auto confirm*).
2. SQL Editor → esegui (con la tua email):
   ```sql
   insert into public.profili (user_id, nome, ruolo)
   select id, 'Nome Cognome', 'titolare' from auth.users where email = 'TUA-EMAIL';
   ```
3. Apri l'app, accedi; i meccanici li aggiungi da **Impostazioni → Utenti e permessi**.

## 6. Installare l'app sui telefoni

- iPhone: apri l'indirizzo in Safari → Condividi → *Aggiungi alla schermata Home*.
- Android: Chrome → menu ⋮ → *Installa app*.
- PC: Chrome/Edge → icona di installazione nella barra dell'indirizzo.

## 7. Migrazione dei dati attuali

Segui [MIGRAZIONE.md](MIGRAZIONE.md). Fino alla tua approvazione continua a usare l'app attuale.
