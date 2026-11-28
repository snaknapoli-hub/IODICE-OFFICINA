-- Officina Iodice – ruoli, trigger, Row Level Security e funzioni di salvataggio atomiche.
-- Errori: PT400 dati non validi, PT403 permesso negato, PT404 non trovato, PT409 conflitto/duplicato.

-- Ruoli ----------------------------------------------------------------------
create or replace function app.ruolo() returns public.ruolo_utente
language sql stable security definer set search_path = '' as $$
  select p.ruolo from public.profili p where p.user_id = auth.uid() and p.attivo
$$;

create or replace function app.is_staff() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profili p where p.user_id = auth.uid() and p.attivo)
$$;

create or replace function app.is_titolare() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profili p where p.user_id = auth.uid() and p.attivo and p.ruolo = 'titolare')
$$;

create or replace function app.vede_economia() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profili p where p.user_id = auth.uid() and p.attivo and (p.ruolo = 'titolare' or p.vede_economia))
$$;

create or replace function app.richiedi_staff() returns void language plpgsql stable as $$
begin
  if not app.is_staff() then raise exception 'Accesso non autorizzato' using errcode = 'PT403'; end if;
end $$;

create or replace function app.richiedi_economia() returns void language plpgsql stable as $$
begin
  if not app.vede_economia() then raise exception 'Non sei autorizzato a gestire importi e pagamenti' using errcode = 'PT403'; end if;
end $$;

-- Trigger comuni ---------------------------------------------------------
create or replace function app.tocca() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    new.version := old.version + 1;
    new.created_at := old.created_at;
    new.created_by := old.created_by;
    if new.deleted_at is distinct from old.deleted_at and not app.is_titolare() and current_setting('app.bypass', true) is distinct from 'on' then
      raise exception 'Solo il titolare può eliminare o ripristinare' using errcode = 'PT403';
    end if;
  else
    new.created_by := coalesce(new.created_by, auth.uid());
  end if;
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end $$;

create or replace function app.storico() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  rid text;
  az text := tg_op;
begin
  if tg_op = 'DELETE' then
    rid := coalesce(to_jsonb(old)->>'id', to_jsonb(old)->>'lavoro_id', to_jsonb(old)->>'user_id');
  else
    rid := coalesce(to_jsonb(new)->>'id', to_jsonb(new)->>'lavoro_id', to_jsonb(new)->>'user_id');
  end if;
  if tg_op = 'UPDATE' and (to_jsonb(old) ? 'deleted_at') then
    if (to_jsonb(old)->>'deleted_at') is null and (to_jsonb(new)->>'deleted_at') is not null then az := 'SOFT_DELETE';
    elsif (to_jsonb(old)->>'deleted_at') is not null and (to_jsonb(new)->>'deleted_at') is null then az := 'RESTORE';
    end if;
  end if;
  insert into public.storico_modifiche (tabella, record_id, azione, utente, prima, dopo)
  values (tg_table_name, rid, az, auth.uid(),
          case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end,
          case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end);
  return null;
end $$;

create or replace function app.normalizza_veicolo() returns trigger language plpgsql as $$
begin
  new.targa := upper(regexp_replace(coalesce(new.targa, ''), '[^A-Za-z0-9]', '', 'g'));
  if new.telaio is not null then new.telaio := upper(trim(new.telaio)); end if;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['clienti', 'veicoli', 'lavori', 'preventivi', 'appuntamenti'] loop
    execute format('create trigger tocca before insert or update on public.%I for each row execute function app.tocca()', t);
  end loop;
  foreach t in array array['clienti', 'veicoli', 'lavori', 'lavori_economia', 'pagamenti', 'preventivi', 'appuntamenti', 'impostazioni', 'profili', 'lavoro_ricambi'] loop
    execute format('create trigger storico after insert or update or delete on public.%I for each row execute function app.storico()', t);
  end loop;
end $$;
create trigger normalizza before insert or update on public.veicoli for each row execute function app.normalizza_veicolo();

create or replace function app.tocca_impostazioni() returns trigger language plpgsql as $$
begin
  new.version := old.version + 1; new.updated_at := now(); new.updated_by := auth.uid(); return new;
end $$;
create trigger tocca before update on public.impostazioni for each row execute function app.tocca_impostazioni();

-- Prezzi dei ricambi installati: dato economico, tabella separata.
create table public.lavoro_ricambi_prezzi (
  ricambio_id uuid primary key references public.lavoro_ricambi (id) on delete cascade,
  prezzo_cent bigint not null check (prezzo_cent between 0 and 100000000)
);
alter table public.lavoro_ricambi drop column prezzo_cent;

-- Row Level Security -----------------------------------------------------
alter table public.profili enable row level security;
alter table public.impostazioni enable row level security;
alter table public.clienti enable row level security;
alter table public.veicoli enable row level security;
alter table public.lavori enable row level security;
alter table public.lavori_economia enable row level security;
alter table public.pagamenti enable row level security;
alter table public.lavoro_ricambi enable row level security;
alter table public.lavoro_ricambi_prezzi enable row level security;
alter table public.preventivi enable row level security;
alter table public.preventivo_righe enable row level security;
alter table public.contatori_preventivi enable row level security;
alter table public.appuntamenti enable row level security;
alter table public.allegati enable row level security;
alter table public.storico_modifiche enable row level security;

-- Nessun accesso per utenti anonimi.
revoke all on all tables in schema public from anon;
revoke all on all functions in schema public from anon;
revoke all on schema app from anon;
grant usage on schema app to authenticated;

create policy profili_leggi on public.profili for select to authenticated using (user_id = auth.uid() or app.is_titolare());
create policy profili_titolare on public.profili for all to authenticated using (app.is_titolare()) with check (app.is_titolare());

create policy impostazioni_leggi on public.impostazioni for select to authenticated using (app.is_staff());
create policy impostazioni_modifica on public.impostazioni for update to authenticated using (app.is_titolare()) with check (app.is_titolare());

-- Dati operativi: tutto il personale attivo; le righe eliminate le vede solo il titolare.
do $$
declare t text;
begin
  foreach t in array array['clienti', 'veicoli', 'lavori', 'appuntamenti'] loop
    execute format('create policy %1$s_leggi on public.%1$I for select to authenticated using (app.is_staff() and (deleted_at is null or app.is_titolare()))', t);
    execute format('create policy %1$s_inserisci on public.%1$I for insert to authenticated with check (app.is_staff() and deleted_at is null)', t);
    execute format('create policy %1$s_modifica on public.%1$I for update to authenticated using (app.is_staff()) with check (app.is_staff())', t);
  end loop;
end $$;

-- Dati economici: titolare o meccanico autorizzato.
create policy preventivi_leggi on public.preventivi for select to authenticated using (app.vede_economia() and (deleted_at is null or app.is_titolare()));
create policy preventivi_inserisci on public.preventivi for insert to authenticated with check (app.vede_economia() and deleted_at is null);
create policy preventivi_modifica on public.preventivi for update to authenticated using (app.vede_economia()) with check (app.vede_economia());
create policy righe_tutto on public.preventivo_righe for all to authenticated using (app.vede_economia()) with check (app.vede_economia());
create policy contatori_tutto on public.contatori_preventivi for all to authenticated using (app.vede_economia()) with check (app.vede_economia());
create policy economia_tutto on public.lavori_economia for all to authenticated using (app.vede_economia()) with check (app.vede_economia());
create policy pagamenti_leggi on public.pagamenti for select to authenticated using (app.vede_economia());
create policy pagamenti_inserisci on public.pagamenti for insert to authenticated with check (app.vede_economia());
create policy pagamenti_elimina on public.pagamenti for delete to authenticated using (app.vede_economia());
create policy ricambi_prezzi_tutto on public.lavoro_ricambi_prezzi for all to authenticated using (app.vede_economia()) with check (app.vede_economia());

create policy ricambi_leggi on public.lavoro_ricambi for select to authenticated using (app.is_staff());
create policy ricambi_inserisci on public.lavoro_ricambi for insert to authenticated with check (app.is_staff());
create policy ricambi_modifica on public.lavoro_ricambi for update to authenticated using (app.is_staff()) with check (app.is_staff());
create policy ricambi_elimina on public.lavoro_ricambi for delete to authenticated using (app.is_staff());

create policy allegati_leggi on public.allegati for select to authenticated using (app.is_staff());
create policy allegati_inserisci on public.allegati for insert to authenticated with check (app.is_staff());
create policy allegati_elimina on public.allegati for delete to authenticated using (app.is_titolare());

create policy storico_leggi on public.storico_modifiche for select to authenticated using (app.is_titolare());

grant select, insert, update on public.clienti, public.veicoli, public.lavori, public.appuntamenti, public.preventivi to authenticated;
grant select, insert, update, delete on public.preventivo_righe, public.contatori_preventivi, public.lavori_economia, public.lavoro_ricambi, public.lavoro_ricambi_prezzi to authenticated;
grant select, insert, delete on public.pagamenti, public.allegati to authenticated;
grant select, update on public.impostazioni to authenticated;
grant select, insert, update, delete on public.profili to authenticated;
grant select on public.storico_modifiche, public.lavori_saldo to authenticated;

-- Funzioni di salvataggio -----------------------------------------------------
-- Ogni funzione riceve un id generato dal dispositivo (ritentare non crea doppioni)
-- e la versione letta (se diversa da quella attuale: conflitto, nessuna sovrascrittura).

create or replace function app.uuid_campo(p jsonb, k text) returns uuid language plpgsql immutable as $$
begin
  if p->>k is null or p->>k = '' then return null; end if;
  return (p->>k)::uuid;
exception when invalid_text_representation then
  raise exception 'Identificativo non valido nel campo %', k using errcode = 'PT400';
end $$;

create or replace function app.data_campo(p jsonb, k text) returns date language plpgsql immutable as $$
begin
  if p->>k is null or p->>k = '' then return null; end if;
  return (p->>k)::date;
exception when others then
  raise exception 'Data non valida nel campo %', k using errcode = 'PT400';
end $$;

create or replace function app.intero_campo(p jsonb, k text) returns integer language plpgsql immutable as $$
declare s text := nullif(regexp_replace(coalesce(p->>k, ''), '[.\s]', '', 'g'), '');
begin
  if s is null then return null; end if;
  if s !~ '^\d+$' then raise exception 'Numero non valido nel campo %', k using errcode = 'PT400'; end if;
  return s::integer;
exception when numeric_value_out_of_range then
  raise exception 'Numero troppo grande nel campo %', k using errcode = 'PT400';
end $$;

create or replace function app.centesimi_campo(p jsonb, k text) returns bigint language plpgsql immutable as $$
begin
  if not (p ? k) or p->k = 'null'::jsonb then return null; end if;
  if jsonb_typeof(p->k) <> 'number' or (p->>k)::numeric <> trunc((p->>k)::numeric) or (p->>k)::numeric < 0 then
    raise exception 'Importo non valido nel campo % (servono centesimi interi)', k using errcode = 'PT400';
  end if;
  return (p->>k)::bigint;
end $$;

create or replace function app.controlla_versione(attuale integer, inviata jsonb, cosa text) returns void language plpgsql immutable as $$
begin
  if inviata is null or inviata = 'null'::jsonb then
    raise exception '% già esistente: ricarica i dati', cosa using errcode = 'PT409';
  end if;
  if (inviata #>> '{}')::integer <> attuale then
    raise exception '% modificato da un altro dispositivo: ricarica e riprova', cosa using errcode = 'PT409', detail = format('versione attuale %s', attuale);
  end if;
end $$;

create or replace function public.salva_cliente(p jsonb) returns public.clienti
language plpgsql security invoker set search_path = public, app as $$
declare
  v_id uuid := app.uuid_campo(p, 'id');
  r public.clienti;
  dup public.clienti;
begin
  perform app.richiedi_staff();
  if v_id is null then raise exception 'id mancante' using errcode = 'PT400'; end if;
  if coalesce(trim(p->>'nome'), '') = '' then raise exception 'Il nome è obbligatorio' using errcode = 'PT400'; end if;
  select * into r from public.clienti where id = v_id for update;
  select * into dup from public.clienti c
   where c.deleted_at is null and c.id <> v_id and lower(trim(c.nome)) = lower(trim(p->>'nome'))
     and coalesce(c.telefono_norm, '') = coalesce(app.norm_tel(p->>'telefono'), '');
  if found then raise exception 'Esiste già il cliente "%"', dup.nome using errcode = 'PT409', detail = dup.id::text; end if;
  if r.id is null then
    insert into public.clienti (id, tipo, nome, referente, telefono, email, cf, indirizzo, note)
    values (v_id, coalesce((p->>'tipo')::public.tipo_cliente, 'privato'), trim(p->>'nome'), nullif(p->>'referente', ''), nullif(p->>'telefono', ''),
            nullif(p->>'email', ''), nullif(p->>'cf', ''), nullif(p->>'indirizzo', ''), nullif(p->>'note', ''))
    returning * into r;
  else
    if (p->'version') is null and r.nome = trim(p->>'nome') then return r; end if; -- ritentativo dello stesso inserimento
    perform app.controlla_versione(r.version, p->'version', 'Cliente');
    update public.clienti set tipo = coalesce((p->>'tipo')::public.tipo_cliente, tipo), nome = trim(p->>'nome'), referente = nullif(p->>'referente', ''),
      telefono = nullif(p->>'telefono', ''), email = nullif(p->>'email', ''), cf = nullif(p->>'cf', ''), indirizzo = nullif(p->>'indirizzo', ''), note = nullif(p->>'note', '')
    where id = v_id returning * into r;
  end if;
  return r;
end $$;

create or replace function public.salva_veicolo(p jsonb) returns public.veicoli
language plpgsql security invoker set search_path = public, app as $$
declare
  v_id uuid := app.uuid_campo(p, 'id');
  v_targa text := upper(regexp_replace(coalesce(p->>'targa', ''), '[^A-Za-z0-9]', '', 'g'));
  r public.veicoli;
  dup public.veicoli;
begin
  perform app.richiedi_staff();
  if v_id is null then raise exception 'id mancante' using errcode = 'PT400'; end if;
  if v_targa !~ '^[A-Z0-9]{2,15}$' then raise exception 'Targa non valida' using errcode = 'PT400'; end if;
  if not exists (select 1 from public.clienti where id = app.uuid_campo(p, 'cliente_id') and deleted_at is null) then
    raise exception 'Cliente inesistente' using errcode = 'PT404';
  end if;
  select * into r from public.veicoli where id = v_id for update;
  select * into dup from public.veicoli where targa = v_targa and deleted_at is null and id <> v_id;
  if found then raise exception 'La targa % è già registrata', v_targa using errcode = 'PT409', detail = dup.id::text; end if;
  if r.id is null then
    insert into public.veicoli (id, cliente_id, targa, marca, modello, anno, km, alimentazione, telaio, revisione, tagliando, note)
    values (v_id, app.uuid_campo(p, 'cliente_id'), v_targa, nullif(p->>'marca', ''), nullif(p->>'modello', ''), app.intero_campo(p, 'anno'),
            app.intero_campo(p, 'km'), nullif(p->>'alimentazione', ''), nullif(p->>'telaio', ''), app.data_campo(p, 'revisione'), nullif(p->>'tagliando', ''), nullif(p->>'note', ''))
    returning * into r;
  else
    if (p->'version') is null and r.targa = v_targa then return r; end if;
    perform app.controlla_versione(r.version, p->'version', 'Veicolo');
    update public.veicoli set cliente_id = app.uuid_campo(p, 'cliente_id'), targa = v_targa, marca = nullif(p->>'marca', ''), modello = nullif(p->>'modello', ''),
      anno = app.intero_campo(p, 'anno'), km = app.intero_campo(p, 'km'), alimentazione = nullif(p->>'alimentazione', ''), telaio = nullif(p->>'telaio', ''),
      revisione = app.data_campo(p, 'revisione'), tagliando = nullif(p->>'tagliando', ''), note = nullif(p->>'note', '')
    where id = v_id returning * into r;
  end if;
  return r;
end $$;

-- Lavoro + eventuale nuovo veicolo + importo + pagamento in un'unica transazione.
create or replace function public.salva_lavoro(p jsonb) returns jsonb
language plpgsql security invoker set search_path = public, app as $$
declare
  v_id uuid := app.uuid_campo(p, 'id');
  v_cliente uuid := app.uuid_campo(p, 'cliente_id');
  v_veicolo uuid := app.uuid_campo(p, 'veicolo_id');
  v_stato public.stato_lavoro := coalesce(nullif(p->>'stato', '')::public.stato_lavoro, 'accettato');
  v_ingresso date := coalesce(app.data_campo(p, 'data_ingresso'), current_date);
  v_consegna date := app.data_campo(p, 'data_consegna');
  v_km integer := app.intero_campo(p, 'km');
  v_importo bigint;
  v_pagato bigint;
  r public.lavori;
  ve public.veicoli;
  economico boolean := (p ? 'importo_cent') or (p ? 'pagato');
begin
  perform app.richiedi_staff();
  if v_id is null then raise exception 'id mancante' using errcode = 'PT400'; end if;
  if coalesce(trim(p->>'descrizione'), '') = '' then raise exception 'Scrivi il lavoro' using errcode = 'PT400'; end if;
  if economico then perform app.richiedi_economia(); end if;
  if not exists (select 1 from public.clienti where id = v_cliente and deleted_at is null) then raise exception 'Cliente inesistente' using errcode = 'PT404'; end if;

  -- Nuovo veicolo nello stesso salvataggio (modulo rapido).
  if p ? 'nuovo_veicolo' and jsonb_typeof(p->'nuovo_veicolo') = 'object' then
    ve := public.salva_veicolo((p->'nuovo_veicolo') || jsonb_build_object('cliente_id', v_cliente, 'km', p->>'km'));
    v_veicolo := ve.id;
  end if;
  if v_veicolo is not null then
    select * into ve from public.veicoli where id = v_veicolo and deleted_at is null for update;
    if ve.id is null then raise exception 'Veicolo inesistente' using errcode = 'PT404'; end if;
    -- Un'auto che passa a un altro cliente (es. venduta da un commerciante) viene riassegnata.
    if ve.cliente_id <> v_cliente then
      update public.veicoli set cliente_id = v_cliente where id = v_veicolo;
    end if;
    if v_km is not null and (ve.km is null or v_km > ve.km) then
      update public.veicoli set km = v_km where id = v_veicolo;
    end if;
  end if;

  if v_stato = 'consegnato' and v_consegna is null then v_consegna := v_ingresso; end if;

  select * into r from public.lavori where id = v_id for update;
  if r.id is null then
    insert into public.lavori (id, cliente_id, veicolo_id, descrizione, eseguito, stato, data_ingresso, data_consegna, consegna_prevista, km, meccanico, note, preventivo_id)
    values (v_id, v_cliente, v_veicolo, trim(p->>'descrizione'), nullif(p->>'eseguito', ''), v_stato, v_ingresso, v_consegna,
            app.data_campo(p, 'consegna_prevista'), v_km, nullif(p->>'meccanico', ''), nullif(p->>'note', ''), app.uuid_campo(p, 'preventivo_id'))
    returning * into r;
  else
    if (p->'version') is null and r.descrizione = trim(p->>'descrizione') then
      return public.lavoro_json(r.id);
    end if;
    perform app.controlla_versione(r.version, p->'version', 'Lavoro');
    update public.lavori set cliente_id = v_cliente, veicolo_id = v_veicolo, descrizione = trim(p->>'descrizione'), eseguito = nullif(p->>'eseguito', ''),
      stato = v_stato, data_ingresso = v_ingresso, data_consegna = case when v_stato = 'consegnato' then v_consegna else app.data_campo(p, 'data_consegna') end,
      consegna_prevista = app.data_campo(p, 'consegna_prevista'), km = v_km, meccanico = nullif(p->>'meccanico', ''), note = nullif(p->>'note', ''),
      preventivo_id = app.uuid_campo(p, 'preventivo_id')
    where id = v_id returning * into r;
  end if;

  if p ? 'importo_cent' then
    v_importo := app.centesimi_campo(p, 'importo_cent');
    insert into public.lavori_economia (lavoro_id, importo_cent, updated_by) values (v_id, v_importo, auth.uid())
    on conflict (lavoro_id) do update set importo_cent = excluded.importo_cent, updated_at = now(), updated_by = auth.uid();
  end if;

  if p ? 'pagato' then
    select importo_cent into v_importo from public.lavori_economia where lavoro_id = v_id;
    select coalesce(sum(importo_cent), 0) into v_pagato from public.pagamenti where lavoro_id = v_id;
    if (p->>'pagato')::boolean then
      if coalesce(v_importo, 0) > v_pagato then
        insert into public.pagamenti (lavoro_id, importo_cent, data, created_by)
        values (v_id, v_importo - v_pagato, coalesce(v_consegna, current_date), auth.uid());
      end if;
    else
      delete from public.pagamenti where lavoro_id = v_id;
    end if;
  end if;

  return public.lavoro_json(v_id);
end $$;

-- Rappresentazione del lavoro restituita all'app (gli importi solo a chi può vederli).
create or replace function public.lavoro_json(p_id uuid) returns jsonb
language sql stable security invoker set search_path = public, app as $$
  select to_jsonb(l) || case when app.vede_economia() then jsonb_build_object(
           'importo_cent', s.importo_cent, 'pagato_cent', coalesce(s.pagato_cent, 0), 'residuo_cent', coalesce(s.residuo_cent, 0)) else '{}'::jsonb end
  from public.lavori l left join public.lavori_saldo s on s.lavoro_id = l.id
  where l.id = p_id
$$;

-- "Segna tutto pagato" di un cliente/commerciante: un'unica transazione.
create or replace function public.segna_pagati(p_cliente uuid) returns integer
language plpgsql security invoker set search_path = public, app as $$
declare n integer := 0; x record;
begin
  perform app.richiedi_economia();
  for x in
    select l.id, s.residuo_cent, coalesce(l.data_consegna, current_date) as d
    from public.lavori l join public.lavori_saldo s on s.lavoro_id = l.id
    where l.cliente_id = p_cliente and l.deleted_at is null and l.stato = 'consegnato' and s.residuo_cent > 0
    for update of l
  loop
    insert into public.pagamenti (lavoro_id, importo_cent, data, created_by) values (x.id, x.residuo_cent, current_date, auth.uid());
    n := n + 1;
  end loop;
  return n;
end $$;

-- Numero preventivo assegnato dal database: mai doppioni anche con più dispositivi.
create or replace function app.nuovo_numero_preventivo(p_data date) returns text
language plpgsql security invoker set search_path = public, app as $$
declare a integer := extract(year from coalesce(p_data, current_date))::integer; n integer;
begin
  insert into public.contatori_preventivi (anno, ultimo) values (a, 1)
  on conflict (anno) do update set ultimo = public.contatori_preventivi.ultimo + 1
  returning ultimo into n;
  return a::text || '-' || lpad(n::text, 3, '0');
end $$;

create or replace function public.salva_preventivo(p jsonb) returns jsonb
language plpgsql security invoker set search_path = public, app as $$
declare
  v_id uuid := app.uuid_campo(p, 'id');
  r public.preventivi;
  riga jsonb;
  i integer := 0;
  v_imp bigint := 0;
  v_sconto numeric := coalesce(nullif(p->>'sconto_pct', '')::numeric, 0);
  v_iva numeric := coalesce(nullif(p->>'iva_pct', '')::numeric, (select iva_pct from public.impostazioni where id = 1));
  v_base bigint;
  v_data date := coalesce(app.data_campo(p, 'data'), current_date);
begin
  perform app.richiedi_economia();
  if v_id is null then raise exception 'id mancante' using errcode = 'PT400'; end if;
  if jsonb_typeof(p->'righe') is distinct from 'array' or jsonb_array_length(p->'righe') = 0 then
    raise exception 'Aggiungi almeno una voce' using errcode = 'PT400';
  end if;
  if not exists (select 1 from public.clienti where id = app.uuid_campo(p, 'cliente_id') and deleted_at is null) then
    raise exception 'Cliente inesistente' using errcode = 'PT404';
  end if;
  select * into r from public.preventivi where id = v_id for update;
  if r.id is null then
    insert into public.preventivi (id, numero, cliente_id, veicolo_id, data, stato, sconto_pct, iva_pct, note, lavoro_id)
    values (v_id, app.nuovo_numero_preventivo(v_data), app.uuid_campo(p, 'cliente_id'), app.uuid_campo(p, 'veicolo_id'), v_data,
            coalesce(nullif(p->>'stato', '')::public.stato_preventivo, 'bozza'), v_sconto, v_iva, nullif(p->>'note', ''), app.uuid_campo(p, 'lavoro_id'))
    returning * into r;
  else
    if (p->'version') is null then return to_jsonb(r); end if;
    perform app.controlla_versione(r.version, p->'version', 'Preventivo');
    update public.preventivi set cliente_id = app.uuid_campo(p, 'cliente_id'), veicolo_id = app.uuid_campo(p, 'veicolo_id'), data = v_data,
      stato = coalesce(nullif(p->>'stato', '')::public.stato_preventivo, stato), sconto_pct = v_sconto, iva_pct = v_iva, note = nullif(p->>'note', ''),
      lavoro_id = app.uuid_campo(p, 'lavoro_id')
    where id = v_id returning * into r;
    delete from public.preventivo_righe where preventivo_id = v_id;
  end if;
  for riga in select * from jsonb_array_elements(p->'righe') loop
    i := i + 1;
    if jsonb_typeof(riga->'prezzo_cent') <> 'number' or (riga->>'prezzo_cent')::numeric < 0 or (riga->>'prezzo_cent')::numeric <> trunc((riga->>'prezzo_cent')::numeric) then
      raise exception 'Prezzo non valido alla voce %', i using errcode = 'PT400';
    end if;
    insert into public.preventivo_righe (preventivo_id, posizione, tipo, codice, descrizione, qta, prezzo_cent)
    values (v_id, i, coalesce(nullif(riga->>'tipo', '')::public.tipo_riga, 'ricambio'), nullif(riga->>'codice', ''), coalesce(riga->>'descrizione', ''),
            coalesce(nullif(riga->>'qta', '')::numeric, 1), (riga->>'prezzo_cent')::bigint);
    v_imp := v_imp + round(coalesce(nullif(riga->>'qta', '')::numeric, 1) * (riga->>'prezzo_cent')::bigint);
  end loop;
  v_base := v_imp - round(v_imp * v_sconto / 100);
  update public.preventivi set totale_cent = v_base + round(v_base * v_iva / 100) where id = v_id returning * into r;
  return to_jsonb(r) || jsonb_build_object('righe', (select jsonb_agg(to_jsonb(x) order by posizione) from public.preventivo_righe x where preventivo_id = v_id));
end $$;

create or replace function public.salva_appuntamento(p jsonb) returns public.appuntamenti
language plpgsql security invoker set search_path = public, app as $$
declare v_id uuid := app.uuid_campo(p, 'id'); r public.appuntamenti;
begin
  perform app.richiedi_staff();
  if v_id is null then raise exception 'id mancante' using errcode = 'PT400'; end if;
  if app.data_campo(p, 'data') is null then raise exception 'Inserisci il giorno' using errcode = 'PT400'; end if;
  if not exists (select 1 from public.clienti where id = app.uuid_campo(p, 'cliente_id') and deleted_at is null) then
    raise exception 'Cliente inesistente' using errcode = 'PT404';
  end if;
  select * into r from public.appuntamenti where id = v_id for update;
  if r.id is null then
    insert into public.appuntamenti (id, cliente_id, veicolo_id, data, ora, durata_min, motivo, note, stato, lavoro_id)
    values (v_id, app.uuid_campo(p, 'cliente_id'), app.uuid_campo(p, 'veicolo_id'), app.data_campo(p, 'data'), coalesce(nullif(p->>'ora', '')::time, '09:00'),
            coalesce(app.intero_campo(p, 'durata_min'), 60), nullif(p->>'motivo', ''), nullif(p->>'note', ''),
            coalesce(nullif(p->>'stato', '')::public.stato_appuntamento, 'programmato'), app.uuid_campo(p, 'lavoro_id'))
    returning * into r;
  else
    if (p->'version') is null then return r; end if;
    perform app.controlla_versione(r.version, p->'version', 'Appuntamento');
    update public.appuntamenti set cliente_id = app.uuid_campo(p, 'cliente_id'), veicolo_id = app.uuid_campo(p, 'veicolo_id'), data = app.data_campo(p, 'data'),
      ora = coalesce(nullif(p->>'ora', '')::time, ora), durata_min = coalesce(app.intero_campo(p, 'durata_min'), durata_min), motivo = nullif(p->>'motivo', ''),
      note = nullif(p->>'note', ''), stato = coalesce(nullif(p->>'stato', '')::public.stato_appuntamento, stato), lavoro_id = app.uuid_campo(p, 'lavoro_id')
    where id = v_id returning * into r;
  end if;
  return r;
end $$;

create or replace function public.salva_impostazioni(p jsonb) returns public.impostazioni
language plpgsql security invoker set search_path = public, app as $$
declare r public.impostazioni;
begin
  if not app.is_titolare() then raise exception 'Solo il titolare può cambiare le impostazioni' using errcode = 'PT403'; end if;
  select * into r from public.impostazioni where id = 1 for update;
  perform app.controlla_versione(r.version, p->'version', 'Impostazioni');
  update public.impostazioni set nome = coalesce(nullif(trim(p->>'nome'), ''), nome), indirizzo = nullif(p->>'indirizzo', ''), telefono = nullif(p->>'telefono', ''),
    piva = nullif(p->>'piva', ''), tariffa_oraria_cent = coalesce(app.centesimi_campo(p, 'tariffa_oraria_cent'), tariffa_oraria_cent),
    iva_pct = coalesce(nullif(p->>'iva_pct', '')::numeric, iva_pct)
  where id = 1 returning * into r;
  return r;
end $$;

-- Eliminazione logica con collegamenti: si può annullare con ripristina().
create or replace function public.elimina(p_tabella text, p_id uuid, p_version integer) returns timestamptz
language plpgsql security invoker set search_path = public, app as $$
declare ts timestamptz := clock_timestamp(); v integer;
begin
  if not app.is_titolare() then raise exception 'Solo il titolare può eliminare' using errcode = 'PT403'; end if;
  if p_tabella not in ('clienti', 'veicoli', 'lavori', 'preventivi', 'appuntamenti') then raise exception 'Tabella non ammessa' using errcode = 'PT400'; end if;
  execute format('select version from public.%I where id = $1 and deleted_at is null for update', p_tabella) into v using p_id;
  if v is null then raise exception 'Elemento non trovato o già eliminato' using errcode = 'PT404'; end if;
  if p_version is not null and v <> p_version then raise exception 'Modificato da un altro dispositivo: ricarica e riprova' using errcode = 'PT409'; end if;
  if p_tabella = 'clienti' then
    update public.appuntamenti set deleted_at = ts, deleted_by = auth.uid() where cliente_id = p_id and deleted_at is null;
    update public.preventivi set deleted_at = ts, deleted_by = auth.uid() where cliente_id = p_id and deleted_at is null;
    update public.lavori set deleted_at = ts, deleted_by = auth.uid() where cliente_id = p_id and deleted_at is null;
    update public.veicoli set deleted_at = ts, deleted_by = auth.uid() where cliente_id = p_id and deleted_at is null;
  elsif p_tabella = 'veicoli' then
    update public.appuntamenti set deleted_at = ts, deleted_by = auth.uid() where veicolo_id = p_id and deleted_at is null;
    update public.lavori set deleted_at = ts, deleted_by = auth.uid() where veicolo_id = p_id and deleted_at is null;
  end if;
  execute format('update public.%I set deleted_at = $1, deleted_by = auth.uid() where id = $2', p_tabella) using ts, p_id;
  return ts;
end $$;

create or replace function public.ripristina(p_tabella text, p_id uuid) returns void
language plpgsql security invoker set search_path = public, app as $$
declare ts timestamptz; cli uuid;
begin
  if not app.is_titolare() then raise exception 'Solo il titolare può ripristinare' using errcode = 'PT403'; end if;
  if p_tabella not in ('clienti', 'veicoli', 'lavori', 'preventivi', 'appuntamenti') then raise exception 'Tabella non ammessa' using errcode = 'PT400'; end if;
  execute format('select deleted_at from public.%I where id = $1', p_tabella) into ts using p_id;
  if ts is null then raise exception 'Elemento non eliminato' using errcode = 'PT404'; end if;
  if p_tabella <> 'clienti' then
    execute format('select cliente_id from public.%I where id = $1', p_tabella) into cli using p_id;
    if exists (select 1 from public.clienti where id = cli and deleted_at is not null) then
      raise exception 'Ripristina prima il cliente' using errcode = 'PT409';
    end if;
  end if;
  begin
    execute format('update public.%I set deleted_at = null, deleted_by = null where id = $1', p_tabella) using p_id;
    if p_tabella = 'clienti' then
      update public.veicoli set deleted_at = null, deleted_by = null where cliente_id = p_id and deleted_at = ts;
      update public.lavori set deleted_at = null, deleted_by = null where cliente_id = p_id and deleted_at = ts;
      update public.preventivi set deleted_at = null, deleted_by = null where cliente_id = p_id and deleted_at = ts;
      update public.appuntamenti set deleted_at = null, deleted_by = null where cliente_id = p_id and deleted_at = ts;
    elsif p_tabella = 'veicoli' then
      update public.lavori set deleted_at = null, deleted_by = null where veicolo_id = p_id and deleted_at = ts;
      update public.appuntamenti set deleted_at = null, deleted_by = null where veicolo_id = p_id and deleted_at = ts;
    end if;
  exception when unique_violation then
    raise exception 'Non si può ripristinare: targa o cliente già presente' using errcode = 'PT409';
  end;
end $$;

-- Ricerca targa veloce per il "Nuovo lavoro" dalla dashboard.
create or replace function public.cerca_targa(p_targa text) returns jsonb
language sql stable security invoker set search_path = public, app as $$
  select coalesce(jsonb_agg(jsonb_build_object('veicolo', to_jsonb(v), 'cliente', jsonb_build_object('id', c.id, 'nome', c.nome, 'tipo', c.tipo, 'telefono', c.telefono))), '[]'::jsonb)
  from public.veicoli v join public.clienti c on c.id = v.cliente_id
  where v.deleted_at is null and c.deleted_at is null
    and v.targa like '%' || upper(regexp_replace(coalesce(p_targa, ''), '[^A-Za-z0-9]', '', 'g')) || '%'
    and length(regexp_replace(coalesce(p_targa, ''), '[^A-Za-z0-9]', '', 'g')) >= 2
$$;

revoke all on function public.salva_cliente(jsonb), public.salva_veicolo(jsonb), public.salva_lavoro(jsonb), public.lavoro_json(uuid), public.segna_pagati(uuid),
  public.salva_preventivo(jsonb), public.salva_appuntamento(jsonb), public.salva_impostazioni(jsonb), public.elimina(text, uuid, integer),
  public.ripristina(text, uuid), public.cerca_targa(text) from public, anon;
grant execute on function public.salva_cliente(jsonb), public.salva_veicolo(jsonb), public.salva_lavoro(jsonb), public.lavoro_json(uuid), public.segna_pagati(uuid),
  public.salva_preventivo(jsonb), public.salva_appuntamento(jsonb), public.salva_impostazioni(jsonb), public.elimina(text, uuid, integer),
  public.ripristina(text, uuid), public.cerca_targa(text) to authenticated;
grant execute on all functions in schema app to authenticated;
