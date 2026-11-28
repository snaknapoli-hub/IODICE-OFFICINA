# Backup, ripristino e aggiornamenti

## Backup

| Tipo | Chi | Quando | Come |
| --- | --- | --- | --- |
| Backup completo in JSON | titolare | ogni settimana | App → Impostazioni → **Scarica backup**; conservarlo fuori dal telefono (es. chiavetta o cloud personale) |
| Elenco lavori per Excel | titolare | quando serve | Impostazioni → **Esporta lavori (Excel)** |
| Copia del database | automatico | prima di ogni pubblicazione | CircleCI salva un `pg_dump` tra gli artefatti del job `pubblica` |
| Copia settimanale cifrata | automatico | ogni settimana | workflow `backup` di CircleCI (da programmare: Project Settings → Triggers, parametro `backup=true`; serve `BACKUP_PASSPHRASE` nel contesto `officina-produzione`) |

**Attenzione:** il piano gratuito di Supabase non include backup automatici scaricabili. Per questo servono il backup settimanale dall'app e quello cifrato di CircleCI. Gli artefatti di CircleCI restano disponibili per un periodo limitato: scaricare periodicamente il file `.gpg` e conservarlo altrove. Per decifrarlo: `gpg -d file.dump.gpg > file.dump`.

Il piano gratuito mette in pausa i progetti non usati per una settimana (si riattivano dalla dashboard) e consente 2 progetti attivi: esattamente test e produzione.

Il backup JSON contiene anche gli elementi eliminati, i pagamenti e i conteggi di controllo (`conteggi`).

### Verificare un backup

```bash
node -e "const b=require('./officina-iodice-backup-AAAA-MM-GG.json');console.log(b.formato,b.creato,b.conteggi)"
```
I conteggi devono coincidere con quelli che si vedono nell'app.

## Ripristino

- **Un cliente, un'auto o un lavoro eliminato per errore**: subito dopo l'eliminazione compare *Annulla*. Più tardi: SQL Editor → `select public.ripristina('clienti', 'ID');` eseguito come titolare, oppure da storico (`storico_modifiche`). Eliminando un cliente si nascondono anche le sue auto e i suoi lavori; il ripristino li riporta tutti.
- **Una modifica sbagliata**: in `storico_modifiche` ci sono i valori prima e dopo di ogni modifica, con utente e ora.
- **Tutto il database** (solo in caso di guasto grave, dopo aver avvisato tutti di non usare l'app):
  1. Scaricare l'artefatto `backup-pre-deploy/pre-deploy.dump` o l'ultimo `backup-settimanale` (da decifrare) da CircleCI.
  2. Provare prima sul progetto di test: `pg_restore --clean --if-exists --no-owner -d "$SUPABASE_DB_URL_TEST" pre-deploy.dump`.
  3. Controllare i conteggi, poi ripetere sulla produzione.

## Aggiornamenti dell'app

1. Le modifiche si fanno su un branch, con pull request verso `develop`.
2. CircleCI esegue i controlli; se tutto è verde, `develop` viene pubblicato nell'ambiente di **test**.
3. Dopo la prova sul test, pull request da `develop` a `main`.
4. Su `main`, CircleCI ripete i controlli e aspetta l'**approvazione manuale** (pulsante *Approve* in CircleCI).
5. Solo dopo l'approvazione: backup del database, nuove migrazioni, API, app, controllo di salute.

### Tornare alla versione precedente (rollback)

- App: Cloudflare → Pages → `officina-iodice` → Deployments → versione precedente → *Rollback*.
- API: `npx wrangler rollback --config apps/api/wrangler.toml --env produzione`.
- Database: le migrazioni non si annullano da sole; si scrive una nuova migrazione correttiva. In casi gravi, ripristino dal `pg_dump` fatto prima della pubblicazione.
