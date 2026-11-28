-- Officina Iodice – lettura dati per l'app, backup, archivio allegati privato.

-- Fotografia completa dei dati visibili all'utente (RLS applicata: il meccanico non riceve importi).
create or replace function public.dati_app() returns jsonb
language sql stable security invoker set search_path = public, app as $$
  select jsonb_build_object(
    'server_time', now(),
    'profilo', (select jsonb_build_object('user_id', p.user_id, 'nome', p.nome, 'ruolo', p.ruolo, 'vede_economia', app.vede_economia())
                from public.profili p where p.user_id = auth.uid() and p.attivo),
    'impostazioni', (select to_jsonb(i) from public.impostazioni i where i.id = 1),
    'clienti', coalesce((select jsonb_agg(to_jsonb(c) order by c.nome) from public.clienti c where c.deleted_at is null), '[]'::jsonb),
    'veicoli', coalesce((select jsonb_agg(to_jsonb(v) order by v.targa) from public.veicoli v where v.deleted_at is null), '[]'::jsonb),
    'lavori', coalesce((select jsonb_agg(to_jsonb(l) || case when app.vede_economia() then jsonb_build_object(
                          'importo_cent', s.importo_cent, 'pagato_cent', coalesce(s.pagato_cent, 0), 'residuo_cent', coalesce(s.residuo_cent, 0)) else '{}'::jsonb end
                        order by l.data_ingresso desc)
                        from public.lavori l left join public.lavori_saldo s on s.lavoro_id = l.id where l.deleted_at is null), '[]'::jsonb),
    'ricambi', coalesce((select jsonb_agg(to_jsonb(r) || case when app.vede_economia() then jsonb_build_object('prezzo_cent', pp.prezzo_cent) else '{}'::jsonb end)
                         from public.lavoro_ricambi r left join public.lavoro_ricambi_prezzi pp on pp.ricambio_id = r.id), '[]'::jsonb),
    'preventivi', coalesce((select jsonb_agg(to_jsonb(p) || jsonb_build_object('righe',
                             coalesce((select jsonb_agg(to_jsonb(x) order by x.posizione) from public.preventivo_righe x where x.preventivo_id = p.id), '[]'::jsonb)))
                           from public.preventivi p where p.deleted_at is null), '[]'::jsonb),
    'appuntamenti', coalesce((select jsonb_agg(to_jsonb(a) order by a.data, a.ora) from public.appuntamenti a where a.deleted_at is null), '[]'::jsonb)
  )
$$;

-- Backup completo per il titolare (comprende elementi eliminati, pagamenti e storico).
create or replace function public.esporta_backup() returns jsonb
language plpgsql stable security invoker set search_path = public, app as $$
begin
  if not app.is_titolare() then raise exception 'Solo il titolare può esportare il backup' using errcode = 'PT403'; end if;
  return jsonb_build_object(
    'formato', 'officina-iodice-backup', 'versione_formato', 1, 'creato', now(),
    'impostazioni', (select to_jsonb(i) from public.impostazioni i where id = 1),
    'profili', coalesce((select jsonb_agg(to_jsonb(x)) from public.profili x), '[]'::jsonb),
    'clienti', coalesce((select jsonb_agg(to_jsonb(x)) from public.clienti x), '[]'::jsonb),
    'veicoli', coalesce((select jsonb_agg(to_jsonb(x)) from public.veicoli x), '[]'::jsonb),
    'lavori', coalesce((select jsonb_agg(to_jsonb(x)) from public.lavori x), '[]'::jsonb),
    'lavori_economia', coalesce((select jsonb_agg(to_jsonb(x)) from public.lavori_economia x), '[]'::jsonb),
    'pagamenti', coalesce((select jsonb_agg(to_jsonb(x)) from public.pagamenti x), '[]'::jsonb),
    'lavoro_ricambi', coalesce((select jsonb_agg(to_jsonb(x)) from public.lavoro_ricambi x), '[]'::jsonb),
    'lavoro_ricambi_prezzi', coalesce((select jsonb_agg(to_jsonb(x)) from public.lavoro_ricambi_prezzi x), '[]'::jsonb),
    'preventivi', coalesce((select jsonb_agg(to_jsonb(x)) from public.preventivi x), '[]'::jsonb),
    'preventivo_righe', coalesce((select jsonb_agg(to_jsonb(x)) from public.preventivo_righe x), '[]'::jsonb),
    'contatori_preventivi', coalesce((select jsonb_agg(to_jsonb(x)) from public.contatori_preventivi x), '[]'::jsonb),
    'appuntamenti', coalesce((select jsonb_agg(to_jsonb(x)) from public.appuntamenti x), '[]'::jsonb),
    'allegati', coalesce((select jsonb_agg(to_jsonb(x)) from public.allegati x), '[]'::jsonb),
    'conteggi', jsonb_build_object(
      'clienti', (select count(*) from public.clienti where deleted_at is null),
      'veicoli', (select count(*) from public.veicoli where deleted_at is null),
      'lavori', (select count(*) from public.lavori where deleted_at is null),
      'importo_totale_cent', (select coalesce(sum(e.importo_cent), 0) from public.lavori_economia e join public.lavori l on l.id = e.lavoro_id where l.deleted_at is null),
      'pagato_cent', (select coalesce(sum(p.importo_cent), 0) from public.pagamenti p join public.lavori l on l.id = p.lavoro_id where l.deleted_at is null))
  );
end $$;

revoke all on function public.dati_app(), public.esporta_backup() from public, anon;
grant execute on function public.dati_app(), public.esporta_backup() to authenticated;

-- Archivio allegati privato (foto, documenti). Percorso: <lavoro_id>/<nome file>.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('allegati', 'allegati', false, 10485760, array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf'])
on conflict (id) do nothing;

create policy allegati_staff_leggi on storage.objects for select to authenticated
  using (bucket_id = 'allegati' and app.is_staff());
create policy allegati_staff_carica on storage.objects for insert to authenticated
  with check (bucket_id = 'allegati' and app.is_staff());
create policy allegati_titolare_elimina on storage.objects for delete to authenticated
  using (bucket_id = 'allegati' and app.is_titolare());
