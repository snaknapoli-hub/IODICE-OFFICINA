# Migrazione dalla v2.0

La v2.0 resta in uso e non viene toccata finché la nuova piattaforma non è verificata e approvata.

## Situazione al 23 novembre 2026

- I dati della v2.0 sono nel database interno dell'app su Claude (raccolte `clienti`, `veicoli`, `lavori`, `preventivi`, `appuntamenti`, `impostazioni`).
- Esportazione dell’archivio attuale fatta il 23/11/2026. Conteggi e importi sono nel rapporto consegnato a parte (non nel repository, perché sono dati economici reali).
- L'esportazione **non è nel repository** (contiene dati reali): è consegnata a parte.
- La copia ZIP della v2.0 ha un archivio locale separato: non contiene questi dati e non va usata come fonte.

## Procedura

1. **Esportazione aggiornata** il giorno del passaggio: chiedere a Claude, nella stessa conversazione dell'app, di esportare di nuovo tutte le raccolte in JSON (formato `{"collections": {...}}`). Da quel momento non inserire più dati nella v2.0.
2. **Conversione e controlli** (nessun accesso al database):
   ```bash
   node scripts/migrate-v2.mjs --input export.json --sql import.sql --report report.json
   ```
   Si ferma senza generare nulla se trova collegamenti rotti, targhe doppie o importi illeggibili.
3. **Prova su Supabase di test**: eseguire `import.sql` sul progetto di test (SQL Editor o `psql "$SUPABASE_DB_URL_TEST" -f import.sql`), poi:
   ```bash
   node scripts/verify-migration.mjs --input export.json --database-url "$SUPABASE_DB_URL_TEST"
   ```
   Deve stampare `VERIFICA MIGRAZIONE: nessuna differenza`.
4. **Controllo a vista** nell'app di test: totali di ogni commerciante, ricerca di 3 targhe, un lavoro pagato e uno da pagare.
5. **Produzione**: backup (vedi BACKUP-RIPRISTINO.md), stessa importazione e stessa verifica sul progetto di produzione.
6. **Approvazione del titolare**, poi uso della nuova app. La v2.0 resta consultabile in sola lettura per almeno 30 giorni.

## Come vengono convertiti i dati

| v2.0 | v3 |
| --- | --- |
| id (es. `cliA00000001`) | `legacy_id` + nuovo id stabile `md5('officina-iodice:'||id)::uuid` (ripetere l'importazione non crea doppioni) |
| importo testo (`"70"`, `"1.234,56"`) | `lavori_economia.importo_cent` (centesimi interi) |
| `pagato: true` | un pagamento dell'intero importo alla data di consegna |
| km testo (`"120.500"`) | intero 120500 |
| targa | maiuscole senza spazi, unica tra le auto attive |
| `tipo: "commerciante"` | `tipo = commerciante`, altrimenti `privato` |
| lavoro `consegnato` senza data di consegna | data di consegna = data ingresso (segnalato nel report) |
| numero preventivo già usato | importato come `V2-<numero>` |

## Prova eseguita

L'intera procedura (conversione → importazione su database pulito con le migrazioni v3 → verifica record per record) è stata eseguita con esito positivo, senza differenze, sia sui dati sintetici di `tests/fixtures/v2-sintetico.json` sia, solo in un database temporaneo locale poi distrutto, sull'esportazione reale del 23/11/2026. Non è stata fatta alcuna importazione su Supabase.
