-- Officina Iodice – permessi espliciti (28/11/2026).
-- Su Supabase il ruolo "authenticated" riceve di base ogni permesso sulle tabelle di public.
-- La Row Level Security già blocca ciò che non è consentito; qui si tolgono anche i permessi
-- non necessari, così una cancellazione fisica viene rifiutata invece di non fare nulla.
revoke all on all tables in schema public from authenticated, anon;

grant select, insert, update on public.clienti, public.veicoli, public.lavori, public.appuntamenti, public.preventivi to authenticated;
grant select, insert, update, delete on public.preventivo_righe, public.contatori_preventivi, public.lavori_economia, public.lavoro_ricambi, public.lavoro_ricambi_prezzi to authenticated;
grant select, insert, delete on public.pagamenti, public.allegati to authenticated;
grant select, update on public.impostazioni to authenticated;
grant select, insert, update, delete on public.profili to authenticated;
grant select on public.storico_modifiche, public.lavori_saldo to authenticated;

-- Le nuove tabelle non ricevono permessi automatici: vanno concessi nella migrazione che le crea.
alter default privileges in schema public revoke all on tables from anon, authenticated;
