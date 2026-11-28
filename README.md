# Officina Iodice – Gestionale v3

App per l'officina installabile su iPhone, Android e PC. Gestisce clienti, commercianti, veicoli, lavori, pagamenti, preventivi e agenda. È l'evoluzione della v2.0 e mantiene la stessa grafica (menu blu, Panoramica, logo, barra in basso sul telefono).

| Parte | Dove gira | Cartella |
| --- | --- | --- |
| App (PWA) | Cloudflare Pages | `apps/web` |
| API | Cloudflare Workers | `apps/api` |
| Database, accessi, file | Supabase (PostgreSQL, Auth, Storage) | `supabase/migrations` |
| Logica condivisa (importi, totali, targhe) | ovunque | `packages/core` |
| Controlli automatici | CircleCI | `.circleci/config.yml` |
| Migrazione dalla v2.0 | computer del tecnico | `scripts/` |

## Comandi

```bash
npm install            # la prima volta: crea package-lock.json (va messo nel repository)
npm run check          # controllo del codice
npm run test:unit      # test di importi, totali, migrazione, API
npm run test:db        # migrazioni + permessi + concorrenza su un PostgreSQL di prova
npm run test:e2e       # prove nel browser contro il database (dati sintetici)
npm run build:web      # app pronta in dist/web
```

## Documenti

- [Cosa deve fare il proprietario](docs/SETUP-PROPRIETARIO.md): account, chiavi, primi passi
- [Migrazione dalla v2.0](docs/MIGRAZIONE.md)
- [Backup, ripristino e aggiornamenti](docs/BACKUP-RIPRISTINO.md)
- [Architettura e sicurezza](docs/ARCHITETTURA.md)
- [Inventario della v2.0 e problemi corretti](docs/INVENTARIO-V2.md)
- [Report dei test e problemi residui](docs/REPORT-TEST.md)

## Regole

- Mai dati reali, password o chiavi nel repository: i test usano solo dati sintetici.
- Il database cambia solo con nuove migrazioni in `supabase/migrations`; quelle già pubblicate non si modificano.
- In produzione si pubblica solo da `main`, dopo i controlli verdi e l'approvazione manuale in CircleCI.
