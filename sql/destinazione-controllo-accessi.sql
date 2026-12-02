-- ─────────────────────────────────────────────────────────────────────
-- Nuovo servizio da rifatturare: Controllo accessi
--
-- Sta accanto a PS, AS, Tappa 2: e' una destinazione come le altre, con
-- la stessa intestazione HRS e lo stesso CCG dell'1.50%.
-- L'ordine la mette al posto suo nell'elenco alfabetico che vede JAS:
-- Adrian, AS, Beloedil, Controllo accessi, PS, Serfontana, Tappa 2.
--
-- Non tocca permessi ne' policy: e' una riga in piu' in una tabella che
-- esiste gia'. Il collegamento PLAN - HRS resta quello che e'.
-- ─────────────────────────────────────────────────────────────────────

insert into public.hrs_destinazioni (codice, nome, intestazione, ccg_pct, speciale, attiva, ordine) values
  ('CA', 'Stadio Lugano — Controllo accessi', 'HRS Real Estate SA, Via San Salvatore 13, 6900 Paradiso', 1.50, null, true, 35)
on conflict (codice) do update
  set nome         = excluded.nome,
      intestazione = excluded.intestazione,
      ccg_pct      = excluded.ccg_pct,
      attiva       = excluded.attiva,
      ordine       = excluded.ordine;

-- Controprova: devono uscire sette cantieri piu' la voce DELTAgroup.
select codice, nome, ccg_pct, ordine
  from public.hrs_destinazioni
 where attiva
 order by ordine;
