-- ═══════════════════════════════════════════════════════════════════════
--  RIFATTURAZIONI — benne Puricelli, bolle allegate, listino
--  Da lanciare una volta sola nel SQL editor di Supabase.
--  Aggiunge soltanto: non tocca nessuna tabella o regola esistente,
--  quindi il collegamento PLAN ↔ HRS resta esattamente com'è.
-- ═══════════════════════════════════════════════════════════════════════

-- 1. Che tipo di fattura è, e le bolle scansionate allegate ─────────────
alter table public.hrs_fatture
  add column if not exists tipo text not null default 'materiali',
  add column if not exists bolle_path text;

comment on column public.hrs_fatture.tipo is
  'materiali = prezzo dal listino fornitore + ricarico; benne = listino fisso hrs_tariffe';
comment on column public.hrs_fatture.bolle_path is
  'PDF delle bolle scansionate: lo apre anche JAS dalla sua app';

-- 2. Sulla riga: quale voce di listino e quale contenitore ──────────────
alter table public.hrs_fattura_righe
  add column if not exists voce text,
  add column if not exists contenitore text;

comment on column public.hrs_fattura_righe.voce is
  'codice della voce di listino benne (viaggio_cassone, smalt_benna, escluso, …)';
comment on column public.hrs_fattura_righe.contenitore is
  'mc 8 / mc 20 / mc 30 — è della bolla, non della singola riga';

-- 3. Il listino delle benne ─────────────────────────────────────────────
-- Prezzi FISSI verso HRS: non si ricalcolano dal costo Puricelli.
create table if not exists public.hrs_tariffe (
  codice         text primary key,
  fornitore      text not null default 'Fratelli Puricelli SA',
  voce           text not null,
  um             text,
  prezzo         numeric,          -- prezzo unitario verso HRS
  moltiplicatore numeric,          -- solo per l'adeguamento 6%
  attiva         boolean not null default true,
  ordine         int not null default 0,
  aggiornata_at  timestamptz not null default now()
);

insert into public.hrs_tariffe (codice, voce, um, prezzo, moltiplicatore, ordine) values
  ('viaggio_benna',    'Viaggio — benna mc 8',                    'pz',      120.00, null, 1),
  ('viaggio_cassone',  'Viaggio — cassone',                       'pz',      137.41, null, 2),
  ('consegna_benna',   'Consegna / ritiro — benna mc 8',          'pz',      112.50, null, 3),
  ('consegna_cassone', 'Consegna / ritiro — cassone',             'pz',      145.99, null, 4),
  ('smalt_benna',      'Smaltimento scarti — bolla benna mc 8',   'ql',       28.50, null, 5),
  ('smalt_cassone',    'Smaltimento scarti — bolla cassone',      'ql',       32.63, null, 6),
  ('smalt_kg',         'Smaltimento speciali a peso',             'kg',        6.00, null, 7),
  ('smalt_beton',      'Smaltimento blocchi beton separati',      'mc',       87.00, null, 8),
  ('adeguamento',      'Adeguamento costi di trasporto 6%',       'a corpo',   null, 1.50, 9)
on conflict (codice) do nothing;

-- 4. Permessi — stesso schema delle altre tabelle rifatturazioni ────────
-- L'ufficio (authenticated) modifica il listino; l'app di JAS (anon) non
-- lo vede nemmeno: dal telefono non si toccano né prezzi né ricarichi.
alter table public.hrs_tariffe enable row level security;
revoke all on public.hrs_tariffe from anon, authenticated;
grant select, insert, update, delete on public.hrs_tariffe to authenticated;

drop policy if exists hrs_tariffe_rw on public.hrs_tariffe;
create policy hrs_tariffe_rw on public.hrs_tariffe for all to authenticated
  using (true) with check (true);

-- 5. Controllo finale ───────────────────────────────────────────────────
select 'tariffe caricate: ' || count(*)::text as esito from public.hrs_tariffe;
