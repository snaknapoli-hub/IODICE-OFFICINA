# Inventario della v2.0 (23/11/2026)

## Funzioni presenti e conservate nella v3

Panoramica con ricerca per targa · clienti privati e commercianti · modulo rapido "Nuovo lavoro" (targa, km, lavoro, importo, data, pagato) · veicoli e storico interventi · stati dei lavori (Accettato, In lavorazione, Attesa ricambi, Pronto al ritiro, Consegnato) · pagato / da incassare e "Segna tutto pagato" · agenda settimanale e appuntamenti · preventivi con ricambi, manodopera, sconto, IVA · collegamenti WhatsApp (auto pronta, promemoria, preventivo) · scadenze revisione · impostazioni officina · grafica con menu blu e logo.

## Dove stavano i dati

Database documentale dell'app su Claude, raccolte JSON: `clienti`, `veicoli`, `lavori`, `preventivi`, `appuntamenti`, documento `impostazioni/officina`. Tutti i campi sono testo (anche importi e km). Accesso: chi ha il link e l'accesso come Collaboratore.

## Problemi trovati nella v2.0 e come sono risolti nella v3

| # | Problema nella v2.0 | Effetto | Soluzione v3 |
| --- | --- | --- | --- |
| 1 | `"1.234,56"` letto come 1,234 | importi sopra 999,99 € sbagliati se scritti con il punto delle migliaia | lettura italiana in `money.js`, importi in centesimi, test dedicati |
| 2 | totali in numeri con la virgola mobile | possibili differenze di 1 centesimo | tutti i calcoli in centesimi interi, arrotondamento IVA uguale in app e database |
| 3 | eliminando un cliente restavano i suoi lavori e preventivi senza collegamento | dati orfani | eliminazione logica a cascata e ripristinabile, vincoli di chiave esterna |
| 4 | targa e cliente controllati solo nel telefono | doppioni da due dispositivi | vincoli unici nel database |
| 5 | numero preventivo calcolato sul telefono (massimo + 1) | numeri doppi con due dispositivi | contatore atomico nel database |
| 6 | l'ultimo salvataggio vince | modifiche altrui sovrascritte senza avviso | versione per record, avviso di conflitto |
| 7 | senza rete il salvataggio falliva con un avviso, ma l'app mostrava il dato come salvato | dati persi | coda offline persistente, indicatore "in attesa" |
| 8 | stessi permessi per tutti | nessun controllo su importi ed eliminazioni | ruoli titolare/meccanico nel database |
| 9 | aprendo un lavoro aperto dal modulo rapido e salvando, diventava "Consegnato" | stato sbagliato | i lavori aperti si aprono con gli stati; il modulo rapido chiede "già finito / ancora da fare" |

Dati attuali: nessun collegamento rotto, nessuna targa doppia, tutti gli importi leggibili (verificato sull'esportazione del 23/11/2026).
