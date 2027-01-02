-- I due reparti di HRS (dal 01.01.2027): BELOEDIL e DELTAgroup.
--
-- Nell'app di JAS i due reparti sono due mondi separati. Chi lavora dove lo
-- dice gia' il servizio di PLAN; quello che invece va scritto nel database e'
-- il reparto delle PENDENZE e delle NOVITA', che un servizio non ce l'hanno.
--
-- Solo aggiunte: nessuna colonna tolta, nessun permesso stretto, il
-- collegamento PLAN <-> HRS resta intatto. I GRANT per colonna servono
-- perche' l'app di JAS entra da anonima: senza, la colonna nuova per lei
-- non esiste e il filtro non funziona (nessun errore, semplicemente niente).
--
-- Vuoto = di tutt'e due: le pendenze di prima del 2027 e le novita' che
-- riguardano tutta l'app restano visibili in tutt'e due i reparti.

-- ── Pendenze ────────────────────────────────────────────────────────────────
alter table public.hrs_pendenze add column if not exists azienda text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'hrs_pendenze_azienda_ck') then
    alter table public.hrs_pendenze
      add constraint hrs_pendenze_azienda_ck check (azienda is null or azienda in ('BEL','DEL'));
  end if;
end $$;

grant select (azienda) on public.hrs_pendenze to anon;            -- HRS legge
grant select (azienda) on public.hrs_pendenze to authenticated;   -- PLAN legge
grant insert (azienda), update (azienda) on public.hrs_pendenze to authenticated;  -- PLAN scrive

comment on column public.hrs_pendenze.azienda is
  'Reparto della pendenza: BEL = BELOEDIL, DEL = DELTAgroup. Vuoto = di tutt''e due (pendenze create prima del 2027).';

-- ── Novita' dell'app (il ✨ in alto) ─────────────────────────────────────────
alter table public.hrs_changelog add column if not exists azienda text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'hrs_changelog_azienda_ck') then
    alter table public.hrs_changelog
      add constraint hrs_changelog_azienda_ck check (azienda is null or azienda in ('BEL','DEL'));
  end if;
end $$;

grant select (azienda) on public.hrs_changelog to anon;
grant select (azienda) on public.hrs_changelog to authenticated;
grant insert (azienda), update (azienda) on public.hrs_changelog to authenticated;

comment on column public.hrs_changelog.azienda is
  'Reparto della novita'': BEL = BELOEDIL, DEL = DELTAgroup. Vuoto = riguarda tutt''e due.';
