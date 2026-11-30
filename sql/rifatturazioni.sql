-- ═══════════════════════════════════════════════════════════════════════
-- RIFATTURAZIONI — tabelle nuove per le fatture fornitore di materiali
--
-- Paolo carica le fatture dal tab HRS di PLAN; JAS, dalla sua app, indica
-- per ogni riga a chi va rifatturata. Da qui escono il riepilogo per
-- cantiere e il resoconto per HRS Real Estate.
--
-- QUESTO SCRIPT AGGIUNGE SOLTANTO. Non tocca agents, shifts, services ne'
-- nessuna tabella esistente: il collegamento diretto fra PLAN e l'app HRS
-- resta esattamente com'e'.
--
-- Chi vede cosa:
--   PLAN (authenticated) → tutto, su tutte e tre le tabelle.
--   app HRS (anon, login a PIN) → legge fatture e righe, e puo' scrivere
--   SOLO le colonne della destinazione. Non puo' cambiare un importo, non
--   puo' cancellare una fattura: il permesso e' dato colonna per colonna.
-- ═══════════════════════════════════════════════════════════════════════

-- ── 1) Destinazioni ────────────────────────────────────────────────────
-- In tabella e non nel codice: aggiungere o togliere un cantiere domani
-- e' una riga di SQL, non un rilascio delle app.
create table if not exists public.hrs_destinazioni (
  codice       text primary key,
  nome         text not null,
  intestazione text,
  ccg_pct      numeric(5,2) not null default 1.50,
  speciale     text,            -- 'esclusa' = costo DELTAgroup, non si rifattura
  attiva       boolean not null default true,
  ordine       int not null default 100
);

insert into public.hrs_destinazioni (codice, nome, intestazione, ccg_pct, speciale, ordine) values
  ('ADRIAN',     'Adrian',                 'HRS Real Estate SA, Via San Salvatore 13, 6900 Paradiso', 1.50, null, 10),
  ('AS',         'Stadio Lugano — AS',     'HRS Real Estate SA, Via San Salvatore 13, 6900 Paradiso', 1.50, null, 20),
  ('BELOEDIL',   'Beloedil SA',            'Beloedil SA',                                             0.00, null, 30),
  ('PS',         'Stadio Lugano — PS',     'HRS Real Estate SA, Via San Salvatore 13, 6900 Paradiso', 1.50, null, 40),
  ('SERFONTANA', 'Serfontana',             'HRS Real Estate SA, Via San Salvatore 13, 6900 Paradiso', 1.50, null, 50),
  ('T2',         'Stadio Lugano — Tappa 2','HRS Real Estate SA, Via San Salvatore 13, 6900 Paradiso', 1.50, null, 60),
  ('DELTA',      'Non si rifattura (DELTAgroup)', null,                                               0.00, 'esclusa', 90)
on conflict (codice) do nothing;

-- ── 2) Fattura fornitore ───────────────────────────────────────────────
create table if not exists public.hrs_fatture (
  id            uuid primary key default gen_random_uuid(),
  fornitore     text not null,
  numero        text not null,
  data          date,
  mese          text,                       -- competenza, formato '2026-08'
  cantiere      text,                       -- il cantiere scritto dal fornitore
  netto         numeric(12,2),              -- totale netto di fattura (quadratura)
  iva           numeric(12,2),
  totale        numeric(12,2),
  ricarico_pct  numeric(5,2) not null default 20.00,  -- +20% sul listino lordo
  dest_default  text references public.hrs_destinazioni(codice),  -- "tutto PS"
  annotazioni   text,
  file_path     text,                       -- PDF nel bucket hrs-fatture
  stato         text not null default 'da-smistare',  -- da-smistare | completa | chiusa
  created_at    timestamptz not null default now(),
  created_by    text,
  unique (fornitore, numero)
);

-- ── 3) Righe della fattura ─────────────────────────────────────────────
create table if not exists public.hrs_fattura_righe (
  id             uuid primary key default gen_random_uuid(),
  fattura_id     uuid not null references public.hrs_fatture(id) on delete cascade,
  nr             text,
  articolo       text,
  descrizione    text,
  um             text,
  qta            numeric(12,3),
  listino        numeric(12,2),   -- prezzo di listino LORDO: base del ricarico
  ribasso        numeric(5,2),    -- sconto fornitore %, solo informativo
  netto_unit     numeric(12,2),   -- quanto paga DELTAgroup, per il margine
  importo        numeric(12,2),   -- netto riga in fattura, per la quadratura
  iva_pct        numeric(5,2),
  ordine         text,
  bolla          text,
  data_fornitura date,
  ritirata_da    text,            -- il nome scritto in fattura
  durevole       boolean not null default false,  -- attrezzatura: voce separata
  -- ↓ le uniche colonne che l'app HRS puo' scrivere ↓
  destinazione   text references public.hrs_destinazioni(codice),
  rifatturare    text not null default 'si',      -- si | no | da-decidere
  nota           text,
  assegnata_da   text,
  assegnata_at   timestamptz,
  created_at     timestamptz not null default now()
);

create index if not exists hrs_fattura_righe_fattura_idx on public.hrs_fattura_righe (fattura_id);
create index if not exists hrs_fattura_righe_articolo_idx on public.hrs_fattura_righe (articolo);
create index if not exists hrs_fatture_mese_idx on public.hrs_fatture (mese);

-- ── 4) Permessi ────────────────────────────────────────────────────────
-- Supabase concede da solo tutto ad anon e authenticated sulle tabelle
-- nuove: prima si toglie, poi si da' solo quello che serve.
alter table public.hrs_destinazioni   enable row level security;
alter table public.hrs_fatture        enable row level security;
alter table public.hrs_fattura_righe  enable row level security;

revoke all on public.hrs_destinazioni, public.hrs_fatture, public.hrs_fattura_righe from anon, authenticated;

-- PLAN: tutto
grant select, insert, update, delete on public.hrs_fatture, public.hrs_fattura_righe to authenticated;
grant select on public.hrs_destinazioni to authenticated;

drop policy if exists hrs_fatture_auth_all on public.hrs_fatture;
create policy hrs_fatture_auth_all on public.hrs_fatture
  for all to authenticated using (true) with check (true);

drop policy if exists hrs_fattura_righe_auth_all on public.hrs_fattura_righe;
create policy hrs_fattura_righe_auth_all on public.hrs_fattura_righe
  for all to authenticated using (true) with check (true);

drop policy if exists hrs_destinazioni_auth_read on public.hrs_destinazioni;
create policy hrs_destinazioni_auth_read on public.hrs_destinazioni
  for select to authenticated using (true);

-- App HRS: legge tutto, scrive solo la destinazione
grant select on public.hrs_destinazioni, public.hrs_fatture, public.hrs_fattura_righe to anon;
grant update (destinazione, rifatturare, nota, assegnata_da, assegnata_at)
  on public.hrs_fattura_righe to anon;

drop policy if exists hrs_destinazioni_anon_read on public.hrs_destinazioni;
create policy hrs_destinazioni_anon_read on public.hrs_destinazioni
  for select to anon using (true);

drop policy if exists hrs_fatture_anon_read on public.hrs_fatture;
create policy hrs_fatture_anon_read on public.hrs_fatture
  for select to anon using (true);

drop policy if exists hrs_fattura_righe_anon_read on public.hrs_fattura_righe;
create policy hrs_fattura_righe_anon_read on public.hrs_fattura_righe
  for select to anon using (true);

drop policy if exists hrs_fattura_righe_anon_update on public.hrs_fattura_righe;
create policy hrs_fattura_righe_anon_update on public.hrs_fattura_righe
  for update to anon using (true) with check (true);

-- ── 5) I PDF delle fatture ─────────────────────────────────────────────
-- Contenitore NON pubblico: i prezzi dei fornitori non stanno su un link
-- aperto. PLAN carica, l'app HRS apre il PDF con un link firmato.
insert into storage.buckets (id, name, public)
  values ('hrs-fatture', 'hrs-fatture', false)
  on conflict (id) do nothing;

drop policy if exists hrs_fatture_storage_auth on storage.objects;
create policy hrs_fatture_storage_auth on storage.objects
  for all to authenticated using (bucket_id = 'hrs-fatture') with check (bucket_id = 'hrs-fatture');

drop policy if exists hrs_fatture_storage_anon_read on storage.objects;
create policy hrs_fatture_storage_anon_read on storage.objects
  for select to anon using (bucket_id = 'hrs-fatture');

-- ── 6) Verifica ────────────────────────────────────────────────────────
select tablename, policyname, roles::text, cmd
from pg_policies
where schemaname = 'public'
  and tablename in ('hrs_destinazioni','hrs_fatture','hrs_fattura_righe')
order by tablename, policyname;

select codice, nome, ccg_pct from public.hrs_destinazioni order by ordine;
