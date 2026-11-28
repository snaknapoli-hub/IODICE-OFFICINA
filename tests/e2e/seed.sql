-- Dati SINTETICI per i test end-to-end.
insert into auth.users (id, email) values
 ('00000000-0000-0000-0000-0000000000a1', 'titolare@esempio.test'),
 ('00000000-0000-0000-0000-0000000000b2', 'meccanico@esempio.test');
insert into public.profili (user_id, nome, ruolo) values
 ('00000000-0000-0000-0000-0000000000a1', 'Titolare Prova', 'titolare'),
 ('00000000-0000-0000-0000-0000000000b2', 'Meccanico Prova', 'meccanico');
select set_config('app.bypass', 'on', false);
insert into public.clienti (id, nome, tipo, telefono) values
 ('10000000-0000-0000-0000-000000000001', 'Autosalone Sintetico', 'commerciante', '3330000001'),
 ('10000000-0000-0000-0000-000000000002', 'Privato Sintetico', 'privato', '');
insert into public.veicoli (id, cliente_id, targa, marca, modello, km) values
 ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'AA111AA', 'Fiat', 'Panda', 85000);
insert into public.lavori (id, cliente_id, veicolo_id, descrizione, stato, data_ingresso, data_consegna, km) values
 ('30000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'Tagliando sintetico', 'consegnato', current_date, current_date, 85000);
insert into public.lavori_economia (lavoro_id, importo_cent) values ('30000000-0000-0000-0000-000000000001', 7000);
