-- Test del database con dati sintetici. Ogni controllo fallito interrompe con errore.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- Utenti di prova
insert into auth.users (id, email) values
 ('00000000-0000-0000-0000-0000000000a1', 'titolare@example.test'),
 ('00000000-0000-0000-0000-0000000000b2', 'meccanico@example.test'),
 ('00000000-0000-0000-0000-0000000000c3', 'estraneo@example.test');
insert into public.profili (user_id, nome, ruolo) values
 ('00000000-0000-0000-0000-0000000000a1', 'Titolare Prova', 'titolare'),
 ('00000000-0000-0000-0000-0000000000b2', 'Meccanico Prova', 'meccanico');

create or replace function pg_temp.come(u text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', u, false);
  execute 'set role authenticated';
end $$;
create or replace function pg_temp.atteso(cond boolean, msg text) returns void language plpgsql as $$
begin if not coalesce(cond, false) then raise exception 'TEST FALLITO: %', msg; end if; end $$;
create or replace function pg_temp.errore(sqltxt text, codice text, msg text) returns void language plpgsql as $$
begin
  begin execute sqltxt;
  exception when others then
    if sqlstate = codice then return; end if;
    raise exception 'TEST FALLITO: % (errore % invece di %: %)', msg, sqlstate, codice, sqlerrm;
  end;
  raise exception 'TEST FALLITO: % (nessun errore)', msg;
end $$;

-- 1. Anonimo e utente senza profilo non vedono nulla ---------------------
select pg_temp.come('00000000-0000-0000-0000-0000000000c3');
select pg_temp.errore($$select public.salva_cliente('{"id":"11111111-1111-1111-1111-111111111111","nome":"X"}')$$, 'PT403', 'utente senza profilo non salva');
select pg_temp.atteso((select count(*) from public.clienti) = 0, 'utente senza profilo non legge clienti');
reset role;
set role anon;
select pg_temp.errore($$select * from public.clienti$$, '42501', 'anonimo non legge clienti');
reset role;

-- 2. Titolare: cliente, veicolo, lavoro rapido consegnato con importo italiano già in centesimi
select pg_temp.come('00000000-0000-0000-0000-0000000000a1');
select public.salva_cliente('{"id":"10000000-0000-0000-0000-000000000001","nome":"Commerciante Sintetico","tipo":"commerciante","telefono":"333 0000001"}');
select pg_temp.errore($$select public.salva_cliente('{"id":"10000000-0000-0000-0000-000000000099","nome":" commerciante sintetico ","telefono":"+39 333 0000001"}')$$, 'PT409', 'cliente duplicato bloccato (stesso nome e telefono normalizzato)');
-- (39 aggiunto: telefono_norm diverso → per il controllo usiamo lo stesso formato)
select pg_temp.errore($$select public.salva_cliente('{"id":"10000000-0000-0000-0000-000000000098","nome":"Commerciante sintetico","telefono":"3330000001"}')$$, 'PT409', 'cliente duplicato bloccato');

select public.salva_lavoro('{"id":"30000000-0000-0000-0000-000000000001","cliente_id":"10000000-0000-0000-0000-000000000001",
  "nuovo_veicolo":{"id":"20000000-0000-0000-0000-000000000001","targa":"zz 000 aa","marca":"Marca","modello":"Modello"},
  "descrizione":"Olio e filtri","stato":"consegnato","km":"120.500","importo_cent":123456,"pagato":false}');
select pg_temp.atteso((select targa from public.veicoli where id = '20000000-0000-0000-0000-000000000001') = 'ZZ000AA', 'targa normalizzata');
select pg_temp.atteso((select km from public.veicoli where id = '20000000-0000-0000-0000-000000000001') = 120500, 'km del veicolo aggiornati dal lavoro');
select pg_temp.atteso((select data_consegna from public.lavori where id = '30000000-0000-0000-0000-000000000001') = current_date, 'consegnato riceve la data di consegna');
select pg_temp.atteso((select residuo_cent from public.lavori_saldo where lavoro_id = '30000000-0000-0000-0000-000000000001') = 123456, 'residuo = 1.234,56 €');

-- Ritentativo dello stesso inserimento (rete instabile): nessun doppione
select public.salva_lavoro('{"id":"30000000-0000-0000-0000-000000000001","cliente_id":"10000000-0000-0000-0000-000000000001","veicolo_id":"20000000-0000-0000-0000-000000000001","descrizione":"Olio e filtri","stato":"consegnato","importo_cent":123456}');
select pg_temp.atteso((select count(*) from public.lavori) = 1, 'ritentativo non duplica il lavoro');

-- Targa duplicata bloccata
select pg_temp.errore($$select public.salva_veicolo('{"id":"20000000-0000-0000-0000-000000000009","cliente_id":"10000000-0000-0000-0000-000000000001","targa":"ZZ-000-AA"}')$$, 'PT409', 'targa duplicata bloccata');

-- Pagato: crea il pagamento del residuo; non pagato: lo toglie
select public.salva_lavoro(jsonb_build_object('id','30000000-0000-0000-0000-000000000001','version',(select version from public.lavori where id='30000000-0000-0000-0000-000000000001'),
  'cliente_id','10000000-0000-0000-0000-000000000001','veicolo_id','20000000-0000-0000-0000-000000000001','descrizione','Olio e filtri','stato','consegnato','pagato',true));
select pg_temp.atteso((select pagato_cent from public.lavori_saldo where lavoro_id='30000000-0000-0000-0000-000000000001') = 123456, 'pagato = importo');
select pg_temp.atteso((select count(*) from public.pagamenti) = 1, 'un solo pagamento');

-- Importo non intero o negativo rifiutato
select pg_temp.errore($$select public.salva_lavoro('{"id":"30000000-0000-0000-0000-000000000002","cliente_id":"10000000-0000-0000-0000-000000000001","descrizione":"x","importo_cent":12.5}')$$, 'PT400', 'importo con decimali di centesimo rifiutato');
select pg_temp.errore($$select public.salva_lavoro('{"id":"30000000-0000-0000-0000-000000000002","cliente_id":"10000000-0000-0000-0000-000000000001","descrizione":"x","importo_cent":-100}')$$, 'PT400', 'importo negativo rifiutato');

-- Conflitto: versione vecchia
select pg_temp.errore($$select public.salva_lavoro('{"id":"30000000-0000-0000-0000-000000000001","version":1,"cliente_id":"10000000-0000-0000-0000-000000000001","descrizione":"Modifica vecchia"}')$$, 'PT409', 'modifica con versione vecchia rifiutata');

-- Lavoro aperto: resta aperto (nessun Consegnato automatico)
select public.salva_lavoro('{"id":"30000000-0000-0000-0000-000000000003","cliente_id":"10000000-0000-0000-0000-000000000001","veicolo_id":"20000000-0000-0000-0000-000000000001","descrizione":"Frizione","stato":"lavorazione"}');
select pg_temp.atteso((select stato from public.lavori where id='30000000-0000-0000-0000-000000000003') = 'lavorazione' and (select data_consegna from public.lavori where id='30000000-0000-0000-0000-000000000003') is null, 'lavoro aperto non consegnato');
select pg_temp.errore($$update public.lavori set stato='consegnato' where id='30000000-0000-0000-0000-000000000003'$$, '23514', 'consegnato senza data rifiutato dal vincolo');

-- Preventivi: numerazione e totali
select public.salva_preventivo('{"id":"40000000-0000-0000-0000-000000000001","cliente_id":"10000000-0000-0000-0000-000000000001","data":"2026-11-23","sconto_pct":10,"iva_pct":22,
  "righe":[{"tipo":"ricambio","descrizione":"Pastiglie","qta":2,"prezzo_cent":4000},{"tipo":"manodopera","descrizione":"Montaggio","qta":1.5,"prezzo_cent":4500}]}');
select public.salva_preventivo('{"id":"40000000-0000-0000-0000-000000000002","cliente_id":"10000000-0000-0000-0000-000000000001","data":"2026-11-23","righe":[{"descrizione":"x","qta":1,"prezzo_cent":100}]}');
select pg_temp.atteso((select numero from public.preventivi where id='40000000-0000-0000-0000-000000000001') = '2026-001', 'primo numero 2026-001');
select pg_temp.atteso((select numero from public.preventivi where id='40000000-0000-0000-0000-000000000002') = '2026-002', 'secondo numero 2026-002');
-- imponibile 8000+6750=14750; sconto 1475 → 13275; IVA 22% = 2920.5 → 2921; totale 16196
select pg_temp.atteso((select totale_cent from public.preventivi where id='40000000-0000-0000-0000-000000000001') = 16196, 'totale preventivo 161,96 €');

-- 3. Meccanico: lavora sui veicoli ma non vede importi ----------------------
reset role;
select pg_temp.come('00000000-0000-0000-0000-0000000000b2');
select pg_temp.atteso((select count(*) from public.lavori) = 2, 'meccanico vede i lavori');
select pg_temp.atteso((select count(*) from public.lavori_economia) = 0, 'meccanico non vede importi');
select pg_temp.atteso((select count(*) from public.pagamenti) = 0, 'meccanico non vede pagamenti');
select pg_temp.atteso((select count(*) from public.preventivi) = 0, 'meccanico non vede preventivi');
select pg_temp.atteso(not ((public.dati_app()->'lavori'->0) ? 'importo_cent'), 'dati_app senza importi per il meccanico');
select pg_temp.errore($$select public.salva_lavoro('{"id":"30000000-0000-0000-0000-000000000004","cliente_id":"10000000-0000-0000-0000-000000000001","descrizione":"x","importo_cent":100}')$$, 'PT403', 'meccanico non imposta importi');
select public.salva_lavoro('{"id":"30000000-0000-0000-0000-000000000004","cliente_id":"10000000-0000-0000-0000-000000000001","veicolo_id":"20000000-0000-0000-0000-000000000001","descrizione":"Controllo freni","stato":"accettato","km":"121000"}');
select pg_temp.errore($$select public.elimina('lavori','30000000-0000-0000-0000-000000000004',null)$$, 'PT403', 'meccanico non elimina');
select pg_temp.errore($$update public.lavori set deleted_at = now() where id='30000000-0000-0000-0000-000000000004'$$, 'PT403', 'meccanico non elimina nemmeno con update diretto');
select pg_temp.errore($$delete from public.lavori where id='30000000-0000-0000-0000-000000000004'$$, '42501', 'nessuna cancellazione fisica');
select pg_temp.errore($$select public.salva_impostazioni('{"version":1,"nome":"x"}')$$, 'PT403', 'meccanico non cambia impostazioni');
select pg_temp.atteso((select count(*) from public.storico_modifiche) = 0, 'meccanico non legge lo storico');

-- Il titolare autorizza il meccanico a vedere gli importi
reset role;
select pg_temp.come('00000000-0000-0000-0000-0000000000a1');
update public.profili set vede_economia = true where user_id = '00000000-0000-0000-0000-0000000000b2';
reset role;
select pg_temp.come('00000000-0000-0000-0000-0000000000b2');
select pg_temp.atteso((select count(*) from public.lavori_economia) >= 1, 'meccanico autorizzato vede importi');
update public.profili set ruolo = 'titolare' where user_id = '00000000-0000-0000-0000-0000000000b2';
reset role;
select pg_temp.atteso((select ruolo from public.profili where user_id='00000000-0000-0000-0000-0000000000b2') = 'meccanico', 'meccanico non si promuove a titolare');

-- 4. Eliminazione protetta e reversibile ---------------------------------
select pg_temp.come('00000000-0000-0000-0000-0000000000a1');
select public.elimina('clienti', '10000000-0000-0000-0000-000000000001', null);
select pg_temp.atteso((select count(*) from public.lavori where deleted_at is null) = 0, 'eliminando il cliente si nascondono i suoi lavori');
select pg_temp.atteso((select count(*) from public.veicoli where deleted_at is null) = 0, 'e i suoi veicoli');
select pg_temp.atteso((select count(*) from public.lavori) = 3, 'nessuna riga cancellata fisicamente');
select public.ripristina('clienti', '10000000-0000-0000-0000-000000000001');
select pg_temp.atteso((select count(*) from public.lavori where deleted_at is null) = 3 and (select count(*) from public.veicoli where deleted_at is null) = 1, 'ripristino completo');
select pg_temp.atteso((select count(*) from public.storico_modifiche where azione = 'SOFT_DELETE') >= 1, 'eliminazione tracciata');
select pg_temp.atteso((select count(*) from public.storico_modifiche where azione = 'RESTORE') >= 1, 'ripristino tracciato');

-- segna tutto pagato: solo i consegnati con residuo
select public.salva_lavoro(jsonb_build_object('id','30000000-0000-0000-0000-000000000001','version',(select version from public.lavori where id='30000000-0000-0000-0000-000000000001'),
  'cliente_id','10000000-0000-0000-0000-000000000001','veicolo_id','20000000-0000-0000-0000-000000000001','descrizione','Olio e filtri','stato','consegnato','pagato',false));
select pg_temp.atteso(public.segna_pagati('10000000-0000-0000-0000-000000000001') = 1, 'segna pagati: un lavoro');
select pg_temp.atteso((select sum(residuo_cent) from public.lavori_saldo) = 0, 'nessun residuo');

-- cerca targa
select pg_temp.atteso(jsonb_array_length(public.cerca_targa('zz000')) = 1, 'ricerca targa parziale');

-- backup
select pg_temp.atteso((public.esporta_backup()->'conteggi'->>'lavori')::int = 3, 'backup con conteggi');
reset role;
select pg_temp.come('00000000-0000-0000-0000-0000000000b2');
select pg_temp.errore($$select public.esporta_backup()$$, 'PT403', 'meccanico non esporta il backup');
reset role;
\echo 'test funzioni e permessi: OK'
