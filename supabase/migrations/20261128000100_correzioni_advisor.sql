-- Officina Iodice – correzioni segnalate dagli advisor di Supabase (28/11/2026).

-- 1. Sicurezza: percorso di ricerca fisso per tutte le funzioni interne.
alter function app.norm_tel(text) set search_path = '';
alter function app.richiedi_staff() set search_path = '';
alter function app.richiedi_economia() set search_path = '';
alter function app.tocca() set search_path = '';
alter function app.normalizza_veicolo() set search_path = '';
alter function app.tocca_impostazioni() set search_path = '';
alter function app.uuid_campo(jsonb, text) set search_path = '';
alter function app.data_campo(jsonb, text) set search_path = '';
alter function app.intero_campo(jsonb, text) set search_path = '';
alter function app.centesimi_campo(jsonb, text) set search_path = '';
alter function app.controlla_versione(integer, jsonb, text) set search_path = '';

-- 2. Prestazioni: indici sui collegamenti tra tabelle.
create index if not exists allegati_lavoro on public.allegati (lavoro_id);
create index if not exists appuntamenti_cliente on public.appuntamenti (cliente_id);
create index if not exists appuntamenti_veicolo on public.appuntamenti (veicolo_id);
create index if not exists appuntamenti_lavoro on public.appuntamenti (lavoro_id);
create index if not exists lavori_preventivo on public.lavori (preventivo_id);
create index if not exists lavoro_ricambi_lavoro on public.lavoro_ricambi (lavoro_id);
create index if not exists preventivi_cliente on public.preventivi (cliente_id);
create index if not exists preventivi_veicolo on public.preventivi (veicolo_id);
create index if not exists preventivi_lavoro on public.preventivi (lavoro_id);

-- 3. Prestazioni: regole dei profili valutate una volta per query, una sola regola di lettura.
drop policy if exists profili_leggi on public.profili;
drop policy if exists profili_titolare on public.profili;
create policy profili_leggi on public.profili for select to authenticated
  using (user_id = (select auth.uid()) or (select app.is_titolare()));
create policy profili_inserisci on public.profili for insert to authenticated
  with check ((select app.is_titolare()));
create policy profili_modifica on public.profili for update to authenticated
  using ((select app.is_titolare())) with check ((select app.is_titolare()));
create policy profili_elimina on public.profili for delete to authenticated
  using ((select app.is_titolare()));
