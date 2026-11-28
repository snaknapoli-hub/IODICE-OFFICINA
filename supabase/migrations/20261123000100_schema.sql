-- Officina Iodice – schema principale
-- Importi in centesimi interi. Cancellazioni logiche (deleted_at). Versione per i conflitti.

create extension if not exists pgcrypto;

create schema if not exists app;
comment on schema app is 'Funzioni interne (non esposte via API)';

-- Telefono normalizzato per riconoscere i doppioni: "+39 333 1234567", "0039 3331234567" e "333 1234567" coincidono.
create or replace function app.norm_tel(t text) returns text language sql immutable as $$
  select nullif(regexp_replace(regexp_replace(regexp_replace(coalesce(t, ''), '\D', '', 'g'), '^00', ''), '^39(3\d{8,9})$', '\1'), '')
$$;

-- Tipi ------------------------------------------------------------------
create type public.ruolo_utente as enum ('titolare', 'meccanico');
create type public.tipo_cliente as enum ('privato', 'commerciante');
create type public.stato_lavoro as enum ('accettato', 'lavorazione', 'ricambi', 'pronto', 'consegnato');
create type public.stato_preventivo as enum ('bozza', 'inviato', 'accettato', 'rifiutato');
create type public.stato_appuntamento as enum ('programmato', 'arrivato', 'annullato');
create type public.tipo_riga as enum ('ricambio', 'manodopera');

-- Utenti e ruoli ----------------------------------------------------------
create table public.profili (
  user_id uuid primary key references auth.users (id) on delete cascade,
  nome text not null check (length(trim(nome)) between 1 and 120),
  ruolo public.ruolo_utente not null default 'meccanico',
  vede_economia boolean not null default false,
  attivo boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on column public.profili.vede_economia is 'Il titolare può autorizzare un meccanico a vedere importi e pagamenti';

-- Impostazioni (una sola riga) ------------------------------------------
create table public.impostazioni (
  id smallint primary key default 1 check (id = 1),
  nome text not null default 'Officina Iodice',
  indirizzo text,
  telefono text,
  piva text,
  tariffa_oraria_cent integer not null default 4500 check (tariffa_oraria_cent between 0 and 10000000),
  iva_pct numeric(5,2) not null default 22 check (iva_pct between 0 and 100),
  version integer not null default 1,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
insert into public.impostazioni (id) values (1);

-- Colonne comuni: id, legacy_id, created/updated, version, deleted ------

create table public.clienti (
  id uuid primary key default gen_random_uuid(),
  legacy_id text unique,
  tipo public.tipo_cliente not null default 'privato',
  nome text not null check (length(trim(nome)) between 1 and 200),
  referente text,
  telefono text check (telefono is null or length(telefono) <= 40),
  telefono_norm text generated always as (app.norm_tel(telefono)) stored,
  email text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  cf text,
  indirizzo text,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  updated_by uuid,
  version integer not null default 1,
  deleted_at timestamptz,
  deleted_by uuid
);
-- Anti-duplicato: stesso nome e stesso telefono (o stesso nome senza telefono) non ammessi tra i clienti attivi.
create unique index clienti_no_duplicati on public.clienti (lower(trim(nome)), coalesce(telefono_norm, '')) where deleted_at is null;

create table public.veicoli (
  id uuid primary key default gen_random_uuid(),
  legacy_id text unique,
  cliente_id uuid not null references public.clienti (id) on delete restrict,
  targa text not null check (targa ~ '^[A-Z0-9]{2,15}$'),
  marca text,
  modello text,
  anno smallint check (anno is null or anno between 1900 and 2100),
  km integer check (km is null or km between 0 and 5000000),
  alimentazione text,
  telaio text check (telaio is null or length(telaio) <= 32),
  revisione date,
  tagliando text,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  updated_by uuid,
  version integer not null default 1,
  deleted_at timestamptz,
  deleted_by uuid
);
create unique index veicoli_targa_unica on public.veicoli (targa) where deleted_at is null;
create index veicoli_cliente on public.veicoli (cliente_id);

create table public.preventivi (
  id uuid primary key default gen_random_uuid(),
  legacy_id text unique,
  numero text not null,
  cliente_id uuid not null references public.clienti (id) on delete restrict,
  veicolo_id uuid references public.veicoli (id) on delete restrict,
  data date not null default current_date,
  stato public.stato_preventivo not null default 'bozza',
  sconto_pct numeric(5,2) not null default 0 check (sconto_pct between 0 and 100),
  iva_pct numeric(5,2) not null default 22 check (iva_pct between 0 and 100),
  totale_cent bigint not null default 0 check (totale_cent >= 0),
  note text,
  lavoro_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  updated_by uuid,
  version integer not null default 1,
  deleted_at timestamptz,
  deleted_by uuid
);
create unique index preventivi_numero_unico on public.preventivi (numero);

create table public.preventivo_righe (
  id uuid primary key default gen_random_uuid(),
  preventivo_id uuid not null references public.preventivi (id) on delete cascade,
  posizione smallint not null check (posizione > 0),
  tipo public.tipo_riga not null default 'ricambio',
  codice text,
  descrizione text not null default '',
  qta numeric(10,2) not null default 1 check (qta > 0),
  prezzo_cent bigint not null default 0 check (prezzo_cent between 0 and 100000000),
  unique (preventivo_id, posizione)
);

create table public.contatori_preventivi (
  anno integer primary key,
  ultimo integer not null default 0 check (ultimo >= 0)
);

create table public.lavori (
  id uuid primary key default gen_random_uuid(),
  legacy_id text unique,
  cliente_id uuid not null references public.clienti (id) on delete restrict,
  veicolo_id uuid references public.veicoli (id) on delete restrict,
  descrizione text not null check (length(trim(descrizione)) between 1 and 4000),
  eseguito text,
  stato public.stato_lavoro not null default 'accettato',
  data_ingresso date not null default current_date,
  data_consegna date,
  consegna_prevista date,
  km integer check (km is null or km between 0 and 5000000),
  meccanico text,
  note text,
  preventivo_id uuid references public.preventivi (id) on delete set null deferrable initially deferred,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  updated_by uuid,
  version integer not null default 1,
  deleted_at timestamptz,
  deleted_by uuid,
  constraint consegnato_con_data check (stato <> 'consegnato' or data_consegna is not null)
);
create index lavori_cliente on public.lavori (cliente_id);
create index lavori_veicolo on public.lavori (veicolo_id);
alter table public.preventivi add constraint preventivi_lavoro_fk foreign key (lavoro_id) references public.lavori (id) on delete set null deferrable initially deferred;

-- Dati economici separati: visibili solo a titolare o meccanici autorizzati.
create table public.lavori_economia (
  lavoro_id uuid primary key references public.lavori (id) on delete cascade,
  importo_cent bigint check (importo_cent is null or importo_cent between 0 and 100000000),
  updated_at timestamptz not null default now(),
  updated_by uuid
);

create table public.pagamenti (
  id uuid primary key default gen_random_uuid(),
  lavoro_id uuid not null references public.lavori (id) on delete cascade,
  importo_cent bigint not null check (importo_cent > 0 and importo_cent <= 100000000),
  data date not null default current_date,
  metodo text,
  note text,
  created_at timestamptz not null default now(),
  created_by uuid
);
create index pagamenti_lavoro on public.pagamenti (lavoro_id);

create table public.lavoro_ricambi (
  id uuid primary key default gen_random_uuid(),
  lavoro_id uuid not null references public.lavori (id) on delete cascade,
  codice text,
  marca text,
  descrizione text not null default '',
  qta numeric(10,2) not null default 1 check (qta > 0),
  prezzo_cent bigint check (prezzo_cent is null or prezzo_cent between 0 and 100000000),
  created_at timestamptz not null default now(),
  created_by uuid
);

create table public.appuntamenti (
  id uuid primary key default gen_random_uuid(),
  legacy_id text unique,
  cliente_id uuid not null references public.clienti (id) on delete restrict,
  veicolo_id uuid references public.veicoli (id) on delete restrict,
  data date not null,
  ora time not null default '09:00',
  durata_min integer not null default 60 check (durata_min between 5 and 1440),
  motivo text,
  note text,
  stato public.stato_appuntamento not null default 'programmato',
  lavoro_id uuid references public.lavori (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  updated_by uuid,
  version integer not null default 1,
  deleted_at timestamptz,
  deleted_by uuid
);
create index appuntamenti_data on public.appuntamenti (data);

create table public.allegati (
  id uuid primary key default gen_random_uuid(),
  lavoro_id uuid not null references public.lavori (id) on delete cascade,
  storage_path text not null unique,
  nome text not null,
  mime text,
  byte integer check (byte is null or byte between 0 and 20000000),
  created_at timestamptz not null default now(),
  created_by uuid
);

-- Storico modifiche -------------------------------------------------------
create table public.storico_modifiche (
  id bigint generated always as identity primary key,
  tabella text not null,
  record_id text not null,
  azione text not null check (azione in ('INSERT', 'UPDATE', 'DELETE', 'SOFT_DELETE', 'RESTORE')),
  utente uuid,
  at timestamptz not null default now(),
  prima jsonb,
  dopo jsonb
);
create index storico_record on public.storico_modifiche (tabella, record_id);

-- Viste di comodo ---------------------------------------------------------
create view public.lavori_saldo with (security_invoker = true) as
select e.lavoro_id,
       e.importo_cent,
       coalesce(p.pagato, 0)::bigint as pagato_cent,
       greatest(coalesce(e.importo_cent, 0) - coalesce(p.pagato, 0), 0)::bigint as residuo_cent
from public.lavori_economia e
left join (select lavoro_id, sum(importo_cent) as pagato from public.pagamenti group by lavoro_id) p using (lavoro_id);
