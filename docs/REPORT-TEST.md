# Report dei test – 23 novembre 2026

Tutti i risultati qui sotto sono stati ottenuti eseguendo davvero i comandi, in un ambiente locale con Node 22, PostgreSQL 16 e Chrome. Si sono usati solo dati sintetici, più una prova di migrazione sui dati reali fatta in un database temporaneo poi distrutto. **Nulla è stato pubblicato** su GitHub, CircleCI, Cloudflare o Supabase: nessun account era collegato.

## Risultati

| Controllo | Comando | Esito |
| --- | --- | --- |
| Tipi e sintassi | `npm run check` | superato |
| Test unitari: importi italiani, totali, IVA, riepilogo, migrazione, API (CORS, limiti, chiavi, permessi) | `npm run test:unit` | 26 su 26 |
| Migrazioni SQL su PostgreSQL 16 | `npm run test:db` | applicate senza errori |
| Permessi e funzioni del database (anonimo, utente senza profilo, titolare, meccanico, meccanico autorizzato) | `supabase/tests/10_funzioni_e_permessi.sql` | superato |
| Numerazione preventivi con 20 salvataggi simultanei | `supabase/tests/concorrenza.sh` | 20 numeri, tutti diversi |
| Migrazione dati sintetici v2 → v3 su database pulito, verifica record per record | `IMPORT_CHECK=tests/fixtures/v2-sintetico.json npm run test:db` | 0 differenze |
| Migrazione dei dati reali (solo database temporaneo locale) | stesso, con l'esportazione del 23/11 | 0 differenze su conteggi e importi (dettaglio nel rapporto consegnato a parte) |
| Prove nel browser: app → API → database con RLS | `npm run test:e2e` | 7 su 7 |

Le 7 prove nel browser coprono: password sbagliata; nuovo lavoro dalla Panoramica con targa nuova, cliente nuovo e importo "1.234,56" (salvato come 123456 centesimi); lavoro "ancora da fare" che resta Accettato; lavoro inserito senza rete, che resta in attesa anche dopo il ricaricamento e viene inviato al ritorno della connessione; due dispositivi che modificano lo stesso cliente (il secondo viene avvisato e non sovrascrive); meccanico senza importi, preventivi ed eliminazioni; eliminazione di un cliente con le sue auto e annullamento, tracciati nello storico, più il riepilogo mensile del commerciante.

## Ambiente di test reale (28 novembre 2026)

| Controllo | Dove | Esito |
| --- | --- | --- |
| Configurazione CircleCI compilata dal servizio CircleCI (`validate_config`, org `gh/snaknapoli-hub`) | CircleCI | valida |
| Progetto Supabase `officina-iodice-test` (Francoforte, piano gratuito) | Supabase | creato |
| 5 migrazioni applicate | Supabase test | senza errori |
| Advisor di sicurezza di Supabase | Supabase test | 0 segnalazioni (dopo la migrazione `20261128000100`) |
| 47 controlli di permessi e funzioni (`10_funzioni_e_permessi.sql`) in transazione annullata | Supabase test | tutti superati |
| Importazione sintetica + confronto (conteggi, importi, km, targhe, collegamenti, id stabili) in transazione annullata | Supabase test | identico all'atteso: 3 clienti, 4 veicoli, 4 lavori, 1.775,06 € totali, 1.234,56 € pagati, 0 collegamenti rotti |
| Database di test dopo le prove | Supabase test | vuoto (0 utenti, 0 clienti, 0 lavori) |

Problema trovato solo sull'ambiente reale e corretto: su Supabase il ruolo `authenticated` riceve di base tutti i permessi sulle tabelle. La Row Level Security impediva comunque le cancellazioni (0 righe toccate), ma il permesso esisteva: la migrazione `20261128000200_permessi_espliciti.sql` lo toglie e il banco di prova locale ora imita Supabase anche su questo punto (senza la correzione il test fallisce, con la correzione passa).

## Non verificato (serve l'ambiente reale)

| Cosa | Perché | Come verificarlo |
| --- | --- | --- |
| Esecuzione della pipeline CircleCI | il progetto non è ancora attivato su CircleCI (la configurazione è stata validata dal servizio) | attivare il progetto (vedi SETUP-PROPRIETARIO.md) e controllare che i 6 job siano verdi |
| Gitleaks, Semgrep, OSV-Scanner | strumenti non disponibili offline | girano in CircleCI; Semgrep potrebbe segnalare gli `innerHTML` dell'interfaccia, che passano sempre da `esc()`: valutare caso per caso, senza disattivare le regole |
| `package-lock.json` | senza accesso al registro npm non si può generare | `npm install` una volta, poi commit (la pipeline lo richiede) |
| Build del Worker con Wrangler | Wrangler non installato offline | `npm run build:api` dopo `npm install` |
| Regole dell'archivio allegati (Storage) | create, ma non provate | caricare un file dal progetto di test con un utente meccanico e uno senza profilo |
| Installazione PWA e service worker | richiedono HTTPS; le prove locali erano su http | dopo la pubblicazione su Pages: installare su un iPhone e un Android, poi provare in modalità aereo |
| Limite di richieste Cloudflare | il binding esiste solo su Cloudflare; in locale è stato provato il limitatore di riserva | 11 accessi sbagliati di fila sul test: l'ultimo deve rispondere "Troppi tentativi" |

## Problemi residui e prossimi passi

1. **Funzioni "priorità successiva" non ancora nell'interfaccia.** Il database è pronto per i ricambi installati (codice, descrizione, prezzo separato) e per gli allegati, ma mancano le schermate. Mancano anche magazzino con scorte minime, PDF di preventivi e riepiloghi, e promemoria revisioni/tagliandi.
2. **Cestino.** Il ripristino c'è (tasto Annulla, funzione `ripristina`, storico), ma manca una pagina che elenchi gli elementi eliminati.
3. **Aggiornamento tra dispositivi** ogni 30 secondi e quando si riapre l'app, non istantaneo. Si può passare a Supabase Realtime se servirà.
4. **Sessione salvata sul dispositivo** (localStorage). Il rischio è contenuto da una Content Security Policy rigida e senza script esterni. Chi usa un telefono condiviso deve uscire da Impostazioni → Esci.
5. **Logo** ritagliato da una foto: le icone dell'app sono poco nitide. Serve il file originale.
6. **Piano gratuito Supabase:** niente backup automatici scaricabili e pausa dopo una settimana di inattività. Per questo ci sono il backup dall'app e quello settimanale cifrato in CircleCI (vedi BACKUP-RIPRISTINO.md).
7. **Revisione obbligatoria delle pull request:** con un solo sviluppatore serve un secondo account GitHub, oppure si porta la revisione a 0 (vedi `scripts/github-setup.sh`).
