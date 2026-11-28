# Architettura e sicurezza

```
Telefono / PC (PWA)  ──HTTPS──▶  Cloudflare Worker /api  ──▶  Supabase (Auth + PostgreSQL con RLS + Storage)
   coda offline                  CORS, limiti, verifica          regole di accesso e salvataggi atomici
   localStorage                  chiave di servizio solo qui      nel database
```

## Dati

- Importi sempre in **centesimi interi**; il formato italiano `1.234,56` è letto da `packages/core/money.js`, usato da app, migrazione e test.
- I dati economici sono in tabelle separate (`lavori_economia`, `pagamenti`, `preventivi`, `lavoro_ricambi_prezzi`), così il meccanico non autorizzato non li riceve affatto, nemmeno chiamando l'API a mano.
- Cancellazioni **logiche** (`deleted_at`) con collegamenti: eliminare un cliente nasconde auto, lavori, preventivi e appuntamenti; `ripristina()` li riporta. Nessuno può cancellare righe fisicamente tramite l'API.
- Ogni inserimento, modifica, eliminazione e ripristino è registrato in `storico_modifiche` (visibile solo al titolare).
- Ogni record ha una `version`: se due dispositivi modificano la stessa cosa, il secondo riceve un avviso e niente viene sovrascritto.
- Ogni salvataggio usa un id creato dal dispositivo: se la rete cade e si ritenta, non nascono doppioni.
- Numeri dei preventivi assegnati dal database con un contatore per anno: niente numeri doppi (provato con 20 salvataggi simultanei).
- Anti-doppioni: targa unica tra le auto attive; stesso cliente (nome + telefono, con o senza +39) bloccato.

## Ruoli

| | Titolare | Meccanico | Meccanico autorizzato agli importi |
| --- | --- | --- | --- |
| Clienti, veicoli, lavori, km, note, appuntamenti | sì | sì | sì |
| Importi, pagamenti, preventivi, totali | sì | no | sì |
| Eliminare / ripristinare | sì | no | no |
| Impostazioni, utenti, backup, storico | sì | no | no |

Le regole sono nel database (Row Level Security su tutte le tabelle), non solo nell'interfaccia.

## Accesso

- Un solo accesso per dispositivo: il token si rinnova da solo; si esce da Impostazioni → Esci.
- Nessun account condiviso e nessun accesso anonimo: chi non ha un profilo attivo non vede nulla. Le registrazioni libere vanno disattivate in Supabase.
- Il login è limitato a 10 tentativi al minuto per indirizzo; le altre chiamate a 240 al minuto.

## API (Worker)

- Accetta solo origini in `ALLOWED_ORIGINS`, solo HTTPS, richieste fino a 256 KB.
- Inoltra il token dell'utente a Supabase: valgono i permessi del database.
- Solo un elenco chiuso di funzioni (`RPC_AMMESSE`); la chiave `service_role` è usata soltanto per creare gli accessi dei meccanici e non esce mai dal Worker.

## App e connessione

- Senza rete l'app mostra gli ultimi dati scaricati e mette le modifiche in coda; l'indicatore in alto dice quante sono in attesa (es. *OFFLINE · 1 IN ATTESA*). Una modifica risulta salvata solo dopo la conferma del server.
- Al ritorno della rete la coda parte in ordine; se il server rifiuta una modifica (conflitto, dato non valido, permesso) compare un avviso e la modifica non viene ripetuta.
- Il service worker conserva solo i file dell'app, mai i dati.
- Aggiornamento automatico dei dati ogni 30 secondi con l'app aperta e al ritorno in primo piano.

## Allegati

Archivio privato `allegati` in Supabase Storage (foto e PDF fino a 10 MB), leggibile solo dal personale. L'interfaccia per caricare le foto è nelle funzioni successive (vedi REPORT-TEST.md).
