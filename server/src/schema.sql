-- Schéma V0.3 — Optimisation de sa production
-- Idempotent : peut être rejoué. Toutes les tables métier portent farm_id
-- et sont protégées par Row-Level Security (FORCE) en plus des contrôles API.


create table if not exists schema_meta (key text primary key, value text not null);

create table if not exists territories (
  code text primary key,                 -- code ISO 3166 (MQ, GP, BB…)
  name_fr text not null,
  name_en text not null,
  timezone text not null,
  language text not null default 'fr',
  active boolean not null default false
);

create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  email_verified_at timestamptz,
  password_hash text not null,
  first_name text not null,
  last_name text not null,
  lang text not null default 'fr' check (lang in ('fr','en')),
  status text not null default 'active' check (status in ('active','suspended','deleted')),
  platform_role text not null default 'none' check (platform_role in ('none','admin','validator','analyst')),
  mfa_secret text,
  mfa_enabled boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists validator_territories (
  user_id uuid not null references users(id) on delete cascade,
  territory_code text not null references territories(code),
  primary key (user_id, territory_code)
);

create table if not exists sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  token_hash text not null unique,
  mfa_verified boolean not null default false,
  user_agent text,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create table if not exists auth_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references users(id) on delete cascade,
  kind text not null check (kind in ('verify_email','reset_password')),
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz
);

create table if not exists login_attempts (
  id bigserial primary key,
  email text not null,
  ip text,
  success boolean not null,
  at timestamptz not null default now()
);
create index if not exists login_attempts_email_at on login_attempts(email, at);

create table if not exists outbox_emails (
  id bigserial primary key,
  to_email text not null,
  subject text not null,
  body text not null,
  created_at timestamptz not null default now()
);
-- Suivi d’envoi (Brevo) : pending → sent | failed ; « logged » = aucun fournisseur configuré.
-- Les courriels existants avant cette évolution passent en « logged » : jamais renvoyés (liens périmés).
alter table outbox_emails add column if not exists status text not null default 'logged';
alter table outbox_emails alter column status set default 'pending';
alter table outbox_emails add column if not exists attempts integer not null default 0;
alter table outbox_emails add column if not exists next_attempt_at timestamptz not null default now();
alter table outbox_emails add column if not exists sent_at timestamptz;
alter table outbox_emails add column if not exists last_error text;
alter table outbox_emails add column if not exists provider_id text;
create index if not exists outbox_pending on outbox_emails(next_attempt_at) where status = 'pending';

create table if not exists notifications (
  id bigserial primary key,
  user_id uuid not null references users(id) on delete cascade,
  kind text not null,
  payload jsonb not null default '{}',
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists farms (
  id uuid primary key default gen_random_uuid(),
  territory_code text not null references territories(code),
  name text not null,
  locality text,
  objective text not null default 'mixed' check (objective in ('meat','reproduction','mixed')),
  conduct_system text,
  status text not null default 'active' check (status in ('active','suspended')),
  created_at timestamptz not null default now()
);

create table if not exists memberships (
  user_id uuid not null references users(id) on delete cascade,
  farm_id uuid not null references farms(id) on delete cascade,
  role text not null check (role in ('owner','collaborator','referent')),
  status text not null default 'active' check (status in ('active','revoked')),
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  primary key (user_id, farm_id)
);

create table if not exists invitations (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references farms(id) on delete cascade,
  email text not null,
  role text not null check (role in ('collaborator','referent')),
  invited_by uuid not null references users(id),
  status text not null default 'pending' check (status in ('pending','accepted','cancelled')),
  created_at timestamptz not null default now()
);

create table if not exists registration_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  status text not null default 'draft' check (status in ('draft','pending','info_requested','approved','rejected','suspended')),
  territory_code text not null references territories(code),
  farm_name text not null,
  locality text not null,
  production_type text not null,
  herd_size integer,
  message text,
  accepted_terms boolean not null default false,
  truthful_declaration boolean not null default false,
  assigned_to uuid references users(id),
  reviewer_id uuid references users(id),
  decision_reason text,
  farm_id uuid references farms(id),
  submitted_at timestamptz,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists registration_history (
  id bigserial primary key,
  request_id uuid not null references registration_requests(id) on delete cascade,
  actor_id uuid references users(id),
  from_status text,
  to_status text not null,
  reason text,
  at timestamptz not null default now()
);

create table if not exists breeds (
  code text primary key,
  label_fr text not null,
  label_en text not null,
  synonyms text[] not null default '{}',
  is_cross boolean not null default false
);

create table if not exists consents (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references farms(id) on delete cascade,
  purpose text not null check (purpose in ('collective_stats','technical_referent')),
  categories text[] not null,
  scope text not null default 'territory',
  policy_version text not null,
  granted_by uuid not null references users(id),
  granted_at timestamptz not null default now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  revoked_by uuid references users(id)
);

create table if not exists admin_access_grants (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid not null references users(id),
  farm_id uuid not null references farms(id) on delete cascade,
  justification text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create table if not exists settings (key text primary key, value jsonb not null);

create table if not exists audit_logs (
  id bigserial primary key,
  actor_id uuid,
  action text not null,
  resource text,
  resource_id text,
  farm_id uuid,
  result text not null default 'ok',
  details jsonb,
  ip text,
  at timestamptz not null default now()
);
create index if not exists audit_logs_at on audit_logs(at desc);

-- ===================== Données métier (farm-scoped) =====================

create table if not exists lots (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references farms(id) on delete cascade,
  name text not null,
  conduct_system text,
  created_at timestamptz not null default now(),
  unique (id, farm_id)
);

create table if not exists parcels (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references farms(id) on delete cascade,
  name text not null,
  area_ha numeric(10,3),
  occupation text not null default 'free' check (occupation in ('free','occupied','rest')),
  rest_since date,
  lot_id uuid,
  notes text,
  created_at timestamptz not null default now(),
  foreign key (lot_id, farm_id) references lots(id, farm_id)
);

-- Herbe qui domine la parcelle (repères INRA – Cemagref, Antilles 2003) : la qualité est estimée d'après les jours de repousse
alter table parcels add column if not exists herb text;

create table if not exists animals (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references farms(id) on delete cascade,
  internal_id text not null,
  official_id text,
  name text,
  sex text not null check (sex in ('M','F')),
  birth_date date,
  breed_code text references breeds(code),
  breed_declared text,
  objective text check (objective in ('meat','reproduction')),
  status text not null default 'active' check (status in ('active','sold','dead','culled')),
  exit_date date,
  exit_reason text,
  sire_id uuid,
  dam_id uuid,
  sire_external text,
  dam_external text,
  parentage_source text check (parentage_source in ('observed','declared','dna','unknown')),
  parentage_certainty text check (parentage_certainty in ('certain','probable','uncertain')),
  lot_id uuid,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, farm_id),
  unique (farm_id, internal_id),
  foreign key (sire_id, farm_id) references animals(id, farm_id),
  foreign key (dam_id, farm_id) references animals(id, farm_id),
  foreign key (lot_id, farm_id) references lots(id, farm_id)
);
create unique index if not exists animals_official_unique on animals(farm_id, official_id) where official_id is not null;

create table if not exists births (
  animal_id uuid primary key,
  farm_id uuid not null,
  litter_size integer check (litter_size between 1 and 6),
  birth_weight_kg numeric(6,2) check (birth_weight_kg > 0),
  vitality text check (vitality in ('good','weak','assisted_survival')),
  colostrum text check (colostrum in ('yes','no','unknown')),
  assistance text check (assistance in ('none','light','heavy','vet')),
  foreign key (animal_id, farm_id) references animals(id, farm_id) on delete cascade
);

create table if not exists weighings (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null,
  animal_id uuid not null,
  date date not null,
  weight_kg numeric(7,2) not null check (weight_kg > 0),
  height_cm numeric(6,1) check (height_cm > 0),
  length_cm numeric(6,1) check (length_cm > 0),
  operator_id uuid references users(id),
  source text not null default 'manual' check (source in ('manual','offline_sync','import','demo')),
  client_uuid uuid unique,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (animal_id, farm_id) references animals(id, farm_id) on delete cascade
);
create index if not exists weighings_animal_date on weighings(animal_id, date);

create table if not exists feeding_events (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references farms(id) on delete cascade,
  animal_id uuid,
  lot_id uuid,
  feed text not null,
  quantity_kg numeric(10,3) not null check (quantity_kg >= 0),
  basis text not null default 'fresh' check (basis in ('fresh','dm')),
  kind text not null default 'distributed' check (kind in ('distributed','consumed')),
  frequency text,
  water text,
  start_date date not null,
  end_date date,
  cost_eur numeric(10,2) check (cost_eur >= 0),
  note text,
  author_id uuid references users(id),
  created_at timestamptz not null default now(),
  check (end_date is null or end_date >= start_date),
  foreign key (animal_id, farm_id) references animals(id, farm_id) on delete cascade,
  foreign key (lot_id, farm_id) references lots(id, farm_id) on delete cascade
);

create table if not exists health_events (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null,
  animal_id uuid not null,
  date date not null,
  type text not null check (type in ('observation','analysis','treatment','followup')),
  symptoms text,
  diagnosis_status text not null default 'none' check (diagnosis_status in ('none','suspected','confirmed')),
  diagnosis text,
  analysis_type text,
  analysis_result text,
  famacha integer check (famacha between 1 and 5),
  body_condition numeric(2,1) check (body_condition between 1 and 5),
  treatment text,
  product text,
  dose text,
  withdrawal_days integer check (withdrawal_days >= 0),
  followup_date date,
  author_id uuid references users(id),
  note text,
  created_at timestamptz not null default now(),
  foreign key (animal_id, farm_id) references animals(id, farm_id) on delete cascade
);

create table if not exists repro_events (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null,
  ewe_id uuid not null,
  type text not null check (type in ('mating','pregnancy_check','lambing','weaning','abortion')),
  date date not null,
  ram_id uuid,
  result text,
  born_alive integer check (born_alive >= 0),
  born_dead integer check (born_dead >= 0),
  weaned integer check (weaned >= 0),
  note text,
  author_id uuid references users(id),
  created_at timestamptz not null default now(),
  foreign key (ewe_id, farm_id) references animals(id, farm_id) on delete cascade,
  foreign key (ram_id, farm_id) references animals(id, farm_id)
);

-- Historique des corrections (audit des valeurs avant/après)
create table if not exists record_history (
  id bigserial primary key,
  farm_id uuid not null references farms(id) on delete cascade,
  table_name text not null,
  record_id uuid not null,
  actor_id uuid,
  action text not null,
  before jsonb,
  after jsonb,
  reason text,
  at timestamptz not null default now()
);

-- ===================== Boutique et stocks =====================

-- Fournisseurs partenaires et produits négociés par la plateforme (catalogue commun, géré par l'administrateur)
create table if not exists suppliers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  contact_name text,
  phone text,
  email text,
  territory_code text references territories(code),
  notes text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists products (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid not null references suppliers(id),
  name text not null,
  category text not null check (category in ('hay','grain','feed','mineral','bedding','health','other')),
  unit text not null,
  unit_weight_kg numeric(10,2) check (unit_weight_kg > 0),
  price_eur numeric(10,2) check (price_eur >= 0),
  -- quantité réservée par le fournisseur aux éleveurs de l'application ; ordered_quantity = commandes non annulées
  reserved_quantity integer not null default 0 check (reserved_quantity >= 0),
  ordered_quantity integer not null default 0 check (ordered_quantity >= 0),
  delivery_days integer not null default 7 check (delivery_days between 0 and 120),
  territory_code text references territories(code),
  description text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- Stocks de chaque exploitation (données privées, RLS)
create table if not exists stock_items (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references farms(id) on delete cascade,
  name text not null,
  category text not null check (category in ('hay','grain','feed','mineral','bedding','health','other')),
  unit text not null,
  consumption_qty numeric(10,3) check (consumption_qty > 0),
  consumption_days numeric(8,2) check (consumption_days > 0),
  alert_units numeric(10,3) not null default 1 check (alert_units >= 0),
  lead_days integer not null default 7 check (lead_days between 0 and 120),
  product_id uuid references products(id) on delete set null,
  last_alert_at timestamptz,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (id, farm_id)
);

create table if not exists stock_movements (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null,
  item_id uuid not null,
  type text not null check (type in ('count','in','out')),
  quantity numeric(10,3) not null check (quantity >= 0),
  date date not null,
  note text,
  order_id uuid,
  author_id uuid references users(id),
  created_at timestamptz not null default now(),
  foreign key (item_id, farm_id) references stock_items(id, farm_id) on delete cascade
);
create index if not exists stock_movements_item on stock_movements(item_id, date);

-- Nettoyage de la bergerie : paillage (paille fraîche par-dessus) ou curage (fumier retiré)
create table if not exists barn_cleanings (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references farms(id) on delete cascade,
  date date not null,
  kind text not null check (kind in ('bedding','mucking')),
  note text,
  stock_movement_id uuid,
  author_id uuid references users(id),
  created_at timestamptz not null default now()
);
create index if not exists barn_cleanings_farm on barn_cleanings(farm_id, date desc);

create table if not exists orders (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references farms(id) on delete cascade,
  product_id uuid not null references products(id),
  quantity integer not null check (quantity > 0),
  unit_price_eur numeric(10,2),
  status text not null default 'requested' check (status in ('requested','confirmed','delivered','cancelled')),
  note text,
  decision_note text,
  delivery_date date,
  requested_by uuid references users(id),
  handled_by uuid references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists orders_farm on orders(farm_id, created_at desc);


-- Lutte : période de mise en contact bélier × brebis (date = début, end_date = fin facultative)
alter table repro_events add column if not exists end_date date;
-- Saillie constatée par l'éleveur (jour précis dans la période de lutte) : la mise bas est alors calculée depuis ce jour
alter table repro_events add column if not exists observed_date date;
-- Mise bas saisie hors connexion : identifiant client pour ne jamais créer deux fois la même mise bas
alter table repro_events add column if not exists client_uuid uuid;
create unique index if not exists repro_events_client_uuid on repro_events(farm_id, client_uuid) where client_uuid is not null;

-- ===================== Vétérinaires, parasitisme, coproscopie =====================
alter table animals add column if not exists species text not null default 'ovine';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'animals_species_check') then
    alter table animals add constraint animals_species_check check (species in ('ovine','caprine'));
  end if;
end $$;
alter table farms add column if not exists ede_number text;

-- Profil vétérinaire : vérifié par l'administrateur (n° d'inscription à l'Ordre) avant toute signature
create table if not exists vet_profiles (
  user_id uuid primary key references users(id) on delete cascade,
  ordinal_number text not null,
  clinic text not null,
  territory_code text references territories(code),
  phone text,
  status text not null default 'pending' check (status in ('pending','verified','rejected','suspended')),
  decision_note text,
  decided_by uuid references users(id),
  decided_at timestamptz,
  created_at timestamptz not null default now()
);

-- Accès de consultation accordé par l'éleveur (portées, durée, révocable)
create table if not exists vet_access (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references farms(id) on delete cascade,
  vet_id uuid not null references users(id) on delete cascade,
  scopes text[] not null,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  granted_by uuid references users(id),
  created_at timestamptz not null default now()
);
create index if not exists vet_access_vet on vet_access(vet_id, expires_at);
create index if not exists vet_access_farm on vet_access(farm_id, expires_at);

-- Code à usage unique montré au vétérinaire sur place (15 min)
create table if not exists vet_access_codes (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references farms(id) on delete cascade,
  code_hash text not null,
  scopes text[] not null,
  duration_hours integer not null,
  created_by uuid references users(id),
  expires_at timestamptz not null,
  used_at timestamptz,
  used_by uuid references users(id),
  attempts integer not null default 0
);

-- Codes de confirmation de signature (SMS ou courriel)
create table if not exists sign_codes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  purpose text not null,
  target_id text not null,
  code_hash text not null,
  channel text not null,
  expires_at timestamptz not null,
  attempts integer not null default 0,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

-- Seuils parasitaires : valeurs par défaut tant qu'aucun avis vétérinaire signé
create table if not exists parasite_settings (
  farm_id uuid not null references farms(id) on delete cascade,
  species text not null check (species in ('ovine','caprine')),
  vals jsonb not null,
  comment text,
  vet_id uuid references users(id),
  vet_name text,
  vet_ordinal text,
  signature_png text,
  validated_at timestamptz,
  version integer not null default 1,
  primary key (farm_id, species)
);
create table if not exists parasite_settings_history (
  id bigserial primary key,
  farm_id uuid not null references farms(id) on delete cascade,
  species text not null,
  vals jsonb not null,
  comment text,
  vet_id uuid references users(id),
  vet_name text,
  vet_ordinal text,
  validated_at timestamptz not null,
  version integer not null
);

-- Examen parasitaire « 5 points » (FAMACHA, état corporel, diarrhée, mâchoire, nez)
create table if not exists parasite_exams (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null,
  animal_id uuid not null,
  date date not null,
  famacha smallint check (famacha between 1 and 5),
  bcs numeric(2,1) check (bcs between 1 and 5),
  dag smallint check (dag between 0 and 3),
  jaw_edema boolean not null default false,
  nasal boolean not null default false,
  decision text not null check (decision in ('treat','watch','none')),
  reasons text[] not null default '{}',
  note text,
  author_id uuid references users(id),
  created_at timestamptz not null default now(),
  foreign key (animal_id, farm_id) references animals(id, farm_id) on delete cascade
);
create index if not exists parasite_exams_farm_date on parasite_exams(farm_id, date desc);

-- Fichiers (PDF source du laboratoire, rapports signés) : stockés en base, empreinte SHA-256
create table if not exists files (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references farms(id) on delete cascade,
  kind text not null check (kind in ('copro_source','copro_signed')),
  name text not null,
  mime text not null,
  size integer not null,
  sha256 text not null,
  data bytea not null,
  uploaded_by uuid references users(id),
  created_at timestamptz not null default now()
);

create table if not exists copro_reports (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references farms(id) on delete cascade,
  number text not null unique,
  phase text not null default 'J0' check (phase in ('J0','J14','other')),
  parent_id uuid references copro_reports(id),
  species text not null default 'ovine' check (species in ('ovine','caprine')),
  sample_date date not null,
  sample_mode text,
  reason text,
  status text not null default 'draft' check (status in ('draft','signed')),
  vet_id uuid references users(id),
  lab_name text,
  lab_ref text,
  received_date date,
  method text,
  detection_limit integer,
  lab_comment text,
  interpretation text,
  source_file_id uuid references files(id),
  ai_extraction jsonb,
  signature_png text,
  signed_at timestamptz,
  signed_vet_name text,
  signed_vet_ordinal text,
  signed_clinic text,
  pdf_file_id uuid references files(id),
  content_hash text,
  farmer_ack_at timestamptz,
  farmer_ack_by uuid references users(id),
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists copro_results (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references copro_reports(id) on delete cascade,
  farm_id uuid not null,
  animal_id uuid,
  raw_label text,
  famacha smallint,
  bcs numeric(2,1),
  strongyles_epg integer check (strongyles_epg >= 0),
  nematodirus_epg integer check (nematodirus_epg >= 0),
  coccidia text,
  confidence text check (confidence in ('high','medium','low')),
  corrected boolean not null default false,
  position integer not null default 0,
  foreign key (animal_id, farm_id) references animals(id, farm_id)
);
create sequence if not exists copro_number_seq;


-- ===================== Saillies entre élevages =====================
-- Annonce de reproducteur (catalogue public des éleveurs) et/ou code privé ; les données de l'autre élevage
-- ne sont lues que par le serveur (contexte « breeding_service »), jamais directement par l'utilisateur.
create table if not exists breeding_listings (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references farms(id) on delete cascade,
  animal_id uuid not null,
  status text not null default 'active' check (status in ('active','paused','withdrawn')),
  available_until date,
  locality text,
  territory_code text references territories(code),
  modality text not null default 'onsite' check (modality in ('onsite','travel','both')),
  conditions text,
  views integer not null default 0,
  simulations integer not null default 0,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (animal_id, farm_id) references animals(id, farm_id) on delete cascade
);
create unique index if not exists breeding_listings_one_per_animal on breeding_listings(animal_id) where status <> 'withdrawn';
create table if not exists breeding_codes (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references farms(id) on delete cascade,
  animal_id uuid not null,
  code text not null unique,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  foreign key (animal_id, farm_id) references animals(id, farm_id) on delete cascade
);
create table if not exists breeding_proposals (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid references breeding_listings(id) on delete set null,
  code_id uuid references breeding_codes(id) on delete set null,
  from_farm_id uuid not null references farms(id) on delete cascade,
  from_animal_id uuid not null,
  to_farm_id uuid not null references farms(id) on delete cascade,
  to_animal_id uuid not null,
  message text,
  status text not null default 'pending' check (status in ('pending','accepted','declined','cancelled')),
  response_message text,
  snapshot jsonb not null,
  created_by uuid references users(id),
  responded_by uuid references users(id),
  created_at timestamptz not null default now(),
  responded_at timestamptz
);
create index if not exists breeding_proposals_to on breeding_proposals(to_farm_id, created_at desc);
create index if not exists breeding_proposals_from on breeding_proposals(from_farm_id, created_at desc);

-- ===================== Row-Level Security =====================

create or replace function app_uid() returns uuid language sql stable as $$
  select nullif(current_setting('app.user_id', true), '')::uuid
$$;

-- Vétérinaire vérifié disposant d'un accès de consultation en cours
create or replace function app_vet_can(f uuid) returns boolean language sql stable as $$
  select exists (select 1 from vet_access va join vet_profiles vp on vp.user_id = va.vet_id join farms fa on fa.id = va.farm_id
                 where va.farm_id = f and va.vet_id = app_uid() and va.revoked_at is null and va.expires_at > now()
                   and vp.status = 'verified' and fa.status = 'active')
$$;

create or replace function app_can_read(f uuid) returns boolean language sql stable as $$
  select
    exists (select 1 from memberships m join farms fa on fa.id = m.farm_id
            where m.farm_id = f and m.user_id = app_uid() and m.status = 'active' and fa.status = 'active')
    or exists (select 1 from admin_access_grants g
               where g.farm_id = f and g.admin_id = app_uid() and g.expires_at > now())
    or app_vet_can(f)
    or (current_setting('app.ctx', true) = 'aggregate'
        and exists (select 1 from consents c join farms fa on fa.id = c.farm_id
                    where c.farm_id = f and fa.status = 'active' and c.purpose = 'collective_stats'
                      and c.revoked_at is null and (c.expires_at is null or c.expires_at > now())))
$$;

create or replace function app_can_write(f uuid) returns boolean language sql stable as $$
  select exists (select 1 from memberships m join farms fa on fa.id = m.farm_id
                 where m.farm_id = f and m.user_id = app_uid() and m.status = 'active'
                   and fa.status = 'active' and m.role in ('owner','collaborator'))
$$;

do $$
declare t text;
begin
  foreach t in array array['lots','parcels','animals','births','weighings','feeding_events','health_events','repro_events','record_history','stock_items','stock_movements','barn_cleanings']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('drop policy if exists p_read on %I', t);
    execute format('drop policy if exists p_insert on %I', t);
    execute format('drop policy if exists p_update on %I', t);
    execute format('drop policy if exists p_delete on %I', t);
    execute format('create policy p_read on %I for select using (app_can_read(farm_id))', t);
    execute format('create policy p_insert on %I for insert with check (app_can_write(farm_id))', t);
    execute format('create policy p_update on %I for update using (app_can_write(farm_id)) with check (app_can_write(farm_id))', t);
    execute format('create policy p_delete on %I for delete using (app_can_write(farm_id))', t);
  end loop;
end $$;

-- Service de stock (alertes planifiées, livraison d'une commande) : accès limité aux tables de stock,
-- uniquement dans une transaction ouverte par le serveur avec app.ctx = 'stock_service'.
do $$
declare t text;
begin
  foreach t in array array['stock_items','stock_movements']
  loop
    execute format('drop policy if exists p_stock_service on %I', t);
    execute format('create policy p_stock_service on %I for all using (current_setting(''app.ctx'', true) = ''stock_service'') with check (current_setting(''app.ctx'', true) = ''stock_service'')', t);
  end loop;
end $$;

create or replace function app_is_admin() returns boolean language sql stable as $$
  select exists (select 1 from users where id = app_uid() and platform_role = 'admin' and status = 'active')
$$;

-- Commandes : visibles par les membres de l'exploitation et par l'administrateur qui les traite
alter table orders enable row level security;
alter table orders force row level security;
drop policy if exists p_read on orders;
drop policy if exists p_insert on orders;
drop policy if exists p_update on orders;
create policy p_read on orders for select using (app_can_read(farm_id) or app_is_admin());
create policy p_insert on orders for insert with check (app_can_write(farm_id));
create policy p_update on orders for update using (app_can_write(farm_id) or app_is_admin()) with check (app_can_write(farm_id) or app_is_admin());


-- Parasitisme et coproscopie : lecture par l'exploitation (et le vétérinaire en consultation),
-- écriture par l'exploitation ou par le vétérinaire en consultation (signature contrôlée par l'API).
do $$
declare t text;
begin
  foreach t in array array['parasite_exams','parasite_settings','parasite_settings_history','files','copro_reports','copro_results']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('drop policy if exists p_read on %I', t);
    execute format('drop policy if exists p_write on %I', t);
    execute format('create policy p_read on %I for select using (app_can_read(farm_id))', t);
    execute format('create policy p_write on %I for all using (app_can_write(farm_id) or app_vet_can(farm_id)) with check (app_can_write(farm_id) or app_vet_can(farm_id))', t);
  end loop;
end $$;

-- Un rapport signé est figé : seule la prise de connaissance de l'éleveur peut encore être enregistrée.
create or replace function copro_signed_guard() returns trigger language plpgsql as $$
begin
  if tg_table_name = 'copro_reports' then
    if old.status = 'signed' and (tg_op = 'DELETE' or (to_jsonb(new) - 'farmer_ack_at' - 'farmer_ack_by' - 'updated_at')
                                      is distinct from (to_jsonb(old) - 'farmer_ack_at' - 'farmer_ack_by' - 'updated_at')) then
      raise exception 'report_signed' using errcode = '55000';
    end if;
  else
    if exists (select 1 from copro_reports r where r.status = 'signed'
               and r.id = case when tg_op = 'INSERT' then new.report_id else old.report_id end) then
      raise exception 'report_signed' using errcode = '55000';
    end if;
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists copro_reports_guard on copro_reports;
create trigger copro_reports_guard before update or delete on copro_reports for each row execute function copro_signed_guard();
drop trigger if exists copro_results_guard on copro_results;
create trigger copro_results_guard before insert or update or delete on copro_results for each row execute function copro_signed_guard();

-- Page publique « Vérifier un document » : uniquement les rapports signés, dans une transaction app.ctx = 'verify'
drop policy if exists p_verify on copro_reports;
create policy p_verify on copro_reports for select using (current_setting('app.ctx', true) = 'verify' and status = 'signed');

-- Service de saillie : lecture des animaux, pesées, naissances et reproduction d'un autre élevage,
-- uniquement dans une transaction ouverte par le serveur (app.ctx = 'breeding_service').
do $$
declare t text;
begin
  foreach t in array array['animals','weighings','births','repro_events']
  loop
    execute format('drop policy if exists p_breeding_service on %I', t);
    execute format('create policy p_breeding_service on %I for select using (current_setting(''app.ctx'', true) = ''breeding_service'')', t);
  end loop;
end $$;


-- ===================== Santé : photos, analyses choisies, préconisations du vétérinaire =====================
alter table files drop constraint if exists files_kind_check;
-- liste complète (la contrainte est rejouée à chaque démarrage : elle doit accepter tous les types existants)
alter table files add constraint files_kind_check check (kind in ('copro_source','copro_signed','health_photo','animal_photo','weighing_photo','birth_photo','treatment_photo'));
alter table files add column if not exists health_event_id uuid references health_events(id) on delete cascade;
create index if not exists files_health_event on files(health_event_id) where health_event_id is not null;

alter table health_events add column if not exists treatment_kind text;
alter table health_events add column if not exists molecule text;
alter table health_events add column if not exists duration_days integer;
alter table health_events add column if not exists recall_date date;
alter table health_events add column if not exists recommendation_id uuid;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'health_events_treatment_kind_check') then
    alter table health_events add constraint health_events_treatment_kind_check check (treatment_kind is null or treatment_kind in
      ('dewormer','anticoccidial','antibiotic','anti_inflammatory','vaccine','supplement','external_parasites','other'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'health_events_duration_check') then
    alter table health_events add constraint health_events_duration_check check (duration_days is null or duration_days between 1 and 365);
  end if;
end $$;

-- Analyses retenues par l'exploitation (codes du référentiel + analyses libres)
create table if not exists health_prefs (
  farm_id uuid primary key references farms(id) on delete cascade,
  analyses text[] not null default '{}',
  custom_analyses text[] not null default '{}',
  updated_by uuid references users(id),
  updated_at timestamptz not null default now()
);

-- Préconisations saisies par le vétérinaire en consultation (analyses, vermifuges, compléments)
create table if not exists vet_recommendations (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references farms(id) on delete cascade,
  kind text not null check (kind in ('analysis','dewormer','supplement')),
  species text check (species in ('ovine','caprine')),
  animal_ids uuid[] not null default '{}',
  code text,
  label text not null,
  product text,
  dose text,
  start_date date not null,
  duration_days integer check (duration_days between 1 and 365),
  recall_days integer[] not null default '{}',
  withdrawal_days integer check (withdrawal_days between 0 and 365),
  note text,
  status text not null default 'active' check (status in ('active','done','cancelled')),
  vet_id uuid references users(id),
  vet_name text,
  vet_ordinal text,
  done_at timestamptz,
  done_by uuid references users(id),
  created_at timestamptz not null default now()
);
create index if not exists vet_recommendations_farm on vet_recommendations(farm_id, status);

do $$
declare t text;
begin
  foreach t in array array['health_prefs','vet_recommendations']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('drop policy if exists p_read on %I', t);
    execute format('drop policy if exists p_write on %I', t);
    execute format('create policy p_read on %I for select using (app_can_read(farm_id))', t);
    execute format('create policy p_write on %I for all using (app_can_write(farm_id) or app_vet_can(farm_id)) with check (app_can_write(farm_id) or app_vet_can(farm_id))', t);
  end loop;
end $$;


-- ===================== Traitements : qui décide, dose selon le poids, déclaration de responsabilité =====================
alter table health_events add column if not exists decided_by text;
alter table health_events add column if not exists delivery text;
alter table health_events add column if not exists prescription_ref text;
alter table health_events add column if not exists weight_kg numeric(6,2);
alter table health_events add column if not exists dose_ml numeric(8,2);
alter table health_events add column if not exists route text;
alter table health_events add column if not exists withdrawal_milk_days integer;
alter table health_events add column if not exists milk_excluded boolean not null default false;
alter table health_events add column if not exists batch_id uuid;
alter table health_events add column if not exists declaration jsonb;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'health_events_decided_by_check') then
    alter table health_events add constraint health_events_decided_by_check check (decided_by is null or decided_by in ('vet','farmer'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'health_events_delivery_check') then
    alter table health_events add constraint health_events_delivery_check check (delivery is null or delivery in ('prescription','care_protocol','none'));
  end if;
  -- automédication : la déclaration de responsabilité est obligatoire
  if not exists (select 1 from pg_constraint where conname = 'health_events_selfmed_check') then
    alter table health_events add constraint health_events_selfmed_check check (decided_by is distinct from 'farmer' or (declaration is not null and delivery is not null));
  end if;
end $$;
alter table vet_recommendations add column if not exists kg_per_ml numeric(8,3);
alter table vet_recommendations add column if not exists route text;

-- ===================== Santé ludique : photo de l'animal, observation par zone =====================
alter table animals add column if not exists photo_file_id uuid references files(id) on delete set null;
alter table health_events add column if not exists body_zone text;
alter table health_events add column if not exists signs text[];
alter table health_events add column if not exists severity text;
alter table health_events add column if not exists resolved_at date;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'health_events_severity_check') then
    alter table health_events add constraint health_events_severity_check check (severity is null or severity in ('mild','watch','urgent'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'health_events_zone_check') then
    alter table health_events add constraint health_events_zone_check check (body_zone is null or body_zone in ('head','fleece','belly','rear','legs','udder'));
  end if;
end $$;

-- ===================== Référentiels =====================

insert into territories (code, name_fr, name_en, timezone, language, active) values
  ('MQ','Martinique','Martinique','America/Martinique','fr', true),
  ('GP','Guadeloupe','Guadeloupe','America/Guadeloupe','fr', true),
  ('BB','Barbade','Barbados','America/Barbados','en', false),
  ('LC','Sainte-Lucie','Saint Lucia','America/St_Lucia','en', false),
  ('DM','Dominique','Dominica','America/Dominica','en', false),
  ('TT','Trinité-et-Tobago','Trinidad and Tobago','America/Port_of_Spain','en', false),
  ('JM','Jamaïque','Jamaica','America/Jamaica','en', false)
on conflict (code) do nothing;

insert into breeds (code, label_fr, label_en, synonyms, is_cross) values
  ('BLACKBELLY','Black Belly','Barbados Blackbelly','{"Blackbelly","Barbados Black Belly","Tête noire"}', false),
  ('MARTINIK','Mouton Martinik','Martinik Hair Sheep','{"Martinik","Créole"}', false),
  ('SAINT_MARTIN','Saint-Martin','St. Croix / Saint-Martin','{"St Martin","Saint Martin","St. Croix"}', false),
  ('ILE_DE_FRANCE','Île-de-France','Île-de-France','{"IDF"}', false),
  ('DORPER','Dorper','Dorper','{}', false),
  ('BB_X_IDF','Black Belly × Île-de-France','Blackbelly × Île-de-France','{}', true),
  ('SM_X_IDF','Saint-Martin × Île-de-France','Saint-Martin × Île-de-France','{}', true),
  ('CROSS_OTHER','Autre croisement','Other cross','{}', true),
  ('UNKNOWN','Inconnue','Unknown','{}', false)
on conflict (code) do nothing;

insert into settings (key, value) values
  ('aggregation_min_farms', '5'),
  ('consent_policy_version', '"2026-11-v1"'),
  ('weighing_protocol_days', '[0,7,14,21,30,45,60,90,120]'),
  ('weighing_tolerance_days', '3'),
  ('interpolation_max_gap_days', '30'),
  ('inbreeding_warn_percent', '6.25'),
  ('inbreeding_max_percent', '12.5')
on conflict (key) do nothing;

-- ===================== Mon cheptel : entrée (né ici / acheté), âge approximatif, sortie précise =====================
alter table animals add column if not exists origin text;
alter table animals add column if not exists entry_date date;
alter table animals add column if not exists entry_from text;
alter table animals add column if not exists birth_date_approx boolean not null default false;
alter table animals add column if not exists exit_kind text;
alter table animals add column if not exists exit_buyer text;
alter table animals add column if not exists exit_price numeric(10,2);
alter table animals add column if not exists death_cause text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'animals_origin_check') then
    alter table animals add constraint animals_origin_check check (origin is null or origin in ('born','bought'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'animals_exit_kind_check') then
    alter table animals add constraint animals_exit_kind_check check (exit_kind is null or exit_kind in ('sale_breeding','sale_slaughter','dead','culled'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'animals_death_cause_check') then
    alter table animals add constraint animals_death_cause_check check (death_cause is null or death_cause in ('disease','accident','lambing','predator','unknown'));
  end if;
end $$;

-- ===================== Races : espèce, groupe, nouvelles races ovines et caprines, croisements à plusieurs races =====================
alter table breeds add column if not exists species text not null default 'ovine';
alter table breeds add column if not exists grp text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'breeds_species_check') then
    alter table breeds add constraint breeds_species_check check (species in ('ovine','caprine','both'));
  end if;
end $$;
-- Croisement : races qui le composent (2 à 4), dans l'ordre choisi ; breed_code vaut alors le code du croisement connu ou CROSS_OTHER
alter table animals add column if not exists breed_mix text[];
update breeds set label_fr = 'Barbados Blackbelly', synonyms = '{"Black Belly","Blackbelly","Barbados Black Belly","Tête noire"}' where code = 'BLACKBELLY' and label_fr = 'Black Belly';
update breeds set label_fr = 'Barbados Blackbelly × Île-de-France' where code = 'BB_X_IDF' and label_fr = 'Black Belly × Île-de-France';
update breeds set label_fr = 'Martinik' where code = 'MARTINIK' and label_fr = 'Mouton Martinik';
update breeds set label_en = 'Saint-Martin', synonyms = '{"St Martin","Saint Martin"}' where code = 'SAINT_MARTIN' and label_en = 'St. Croix / Saint-Martin';
update breeds set species = 'both' where code in ('UNKNOWN','CROSS_OTHER');
insert into breeds (code, label_fr, label_en, synonyms, is_cross, species, grp) values
  ('TYPE_BB','Type Black Belly','Black Belly type','{}', false, 'ovine', 'local'),
  ('TYPE_BLANC','Type blanc','White type','{}', false, 'ovine', 'local'),
  ('TYPE_CREOLE','Type créole','Creole type','{"Créole"}', false, 'ovine', 'local'),
  ('TYPE_SM','Type Saint-Martin (fauve uni)','Saint-Martin type (plain fawn)','{}', false, 'ovine', 'local'),
  ('AMERICAN_BLACKBELLY','American Blackbelly','American Blackbelly','{}', false, 'ovine', 'hair'),
  ('SAINTE_CROIX','Sainte-Croix','St. Croix','{"St Croix","Saint Croix","St. Croix"}', false, 'ovine', 'hair'),
  ('KATAHDIN','Katahdin','Katahdin','{}', false, 'ovine', 'hair'),
  ('BASCO_BEARNAISE','Basco-Béarnaise','Basco-Béarnaise','{}', false, 'ovine', 'wool'),
  ('CHAROLLAIS','Charollais','Charollais','{}', false, 'ovine', 'wool'),
  ('CORSE','Corse','Corsican','{}', false, 'ovine', 'wool'),
  ('LACAUNE_LAIT','Lacaune lait','Lacaune (dairy)','{}', false, 'ovine', 'wool'),
  ('LACAUNE_VIANDE','Lacaune viande','Lacaune (meat)','{}', false, 'ovine', 'wool'),
  ('LIMOUSINE','Limousine','Limousine','{}', false, 'ovine', 'wool'),
  ('MANECH_TN','Manech tête noire','Black-faced Manech','{}', false, 'ovine', 'wool'),
  ('MANECH_TR','Manech tête rousse','Red-faced Manech','{}', false, 'ovine', 'wool'),
  ('MERINOS_ARLES','Mérinos d’Arles','Arles Merino','{"Merinos d''Arles"}', false, 'ovine', 'wool'),
  ('NOIRE_VELAY','Noire du Velay','Black Velay','{}', false, 'ovine', 'wool'),
  ('RAVA','Rava','Rava','{}', false, 'ovine', 'wool'),
  ('SUFFOLK','Suffolk','Suffolk','{}', false, 'ovine', 'wool'),
  ('TEXEL','Texel','Texel','{}', false, 'ovine', 'wool'),
  ('VENDEEN','Vendéen','Vendéen','{}', false, 'ovine', 'wool'),
  ('C_CREOLE','Créole','Creole','{}', false, 'caprine', 'local'),
  ('C_PEI','Péï','Péï','{"Pei"}', false, 'caprine', 'local'),
  ('C_ALPINE','Alpine','Alpine','{"Alpine chamoisée"}', false, 'caprine', 'fr'),
  ('C_LORRAINE','Chèvre de Lorraine','Lorraine goat','{"Lorraine"}', false, 'caprine', 'fr'),
  ('C_FOSSES','Chèvre des Fossés','Fossés goat','{"Fossés"}', false, 'caprine', 'fr'),
  ('C_SAVOIE','Chèvre des Savoie','Savoie goat','{"Savoie"}', false, 'caprine', 'fr'),
  ('C_MASSIF_CENTRAL','Chèvre du Massif central','Massif Central goat','{"Massif central"}', false, 'caprine', 'fr'),
  ('C_ROVE','Chèvre du Rove','Rove goat','{"Rove"}', false, 'caprine', 'fr'),
  ('C_CORSE','Corse','Corsican goat','{}', false, 'caprine', 'fr'),
  ('C_POITEVINE','Poitevine','Poitevine','{}', false, 'caprine', 'fr'),
  ('C_PROVENCALE','Provençale','Provençale','{}', false, 'caprine', 'fr'),
  ('C_PYRENEENNE','Pyrénéenne','Pyrenean goat','{}', false, 'caprine', 'fr'),
  ('C_SAANEN','Saanen','Saanen','{}', false, 'caprine', 'world'),
  ('C_ANGORA','Angora','Angora','{}', false, 'caprine', 'world'),
  ('C_BOER','Boer','Boer','{}', false, 'caprine', 'world'),
  ('C_ANGLO_NUBIAN','Anglo-nubienne','Anglo-Nubian','{"Nubienne"}', false, 'caprine', 'world'),
  ('C_BEETAL','Beetal','Beetal','{}', false, 'caprine', 'world'),
  ('C_KIKO','Kiko','Kiko','{}', false, 'caprine', 'world'),
  ('C_NIGERIAN_DWARF','Naine nigériane','Nigerian Dwarf','{}', false, 'caprine', 'world'),
  ('C_OBERHASLI','Oberhasli','Oberhasli','{}', false, 'caprine', 'world'),
  ('C_SAVANNA','Savanna','Savanna','{}', false, 'caprine', 'world'),
  ('C_SPANISH','Spanish','Spanish','{}', false, 'caprine', 'world'),
  ('C_TOGGENBURG','Toggenburg','Toggenburg','{}', false, 'caprine', 'world')
on conflict (code) do nothing;
update breeds set grp = 'hair' where code in ('BLACKBELLY','MARTINIK','SAINT_MARTIN','DORPER') and grp is null;
update breeds set grp = 'wool' where code = 'ILE_DE_FRANCE' and grp is null;
update breeds set grp = 'cross' where is_cross and grp is null;
update breeds set grp = 'other' where code = 'UNKNOWN' and grp is null;
-- Usum (Ussum) : race ovine à poil, demandée par les éleveurs
insert into breeds (code, label_fr, label_en, synonyms, is_cross, species, grp) values
  ('USUM','Usum','Usum','{"Ussum"}', false, 'ovine', 'hair')
on conflict (code) do nothing;

-- ===================== Alimentation : ration habituelle par lot, « Donné » en un toucher =====================
-- Une ration par lot : aliments (du stock ou non) et quantité par bête et par jour.
-- « Donné » crée les distributions du jour et retire du stock ce qui vient du stock (si l'éleveur le souhaite).
-- Au pâturage, la ration est en pause : rien n'est retiré du stock.
create table if not exists feeding_plans (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references farms(id) on delete cascade,
  lot_id uuid not null,
  items jsonb not null default '[]',
  times text[] not null default '{morning}',
  water boolean not null default false,
  end_date date,
  pasture boolean not null default false,
  parcel_id uuid,
  pasture_since date,
  author_id uuid references users(id),
  updated_at timestamptz not null default now(),
  unique (farm_id, lot_id),
  foreign key (lot_id, farm_id) references lots(id, farm_id) on delete cascade
);
alter table feeding_plans add column if not exists created_at timestamptz not null default now();
alter table feeding_events add column if not exists batch_id uuid;
alter table feeding_events add column if not exists source text;
alter table feeding_events add column if not exists stock_item_id uuid;
alter table feeding_events add column if not exists stock_movement_id uuid;
alter table feeding_events add column if not exists heads integer;
create index if not exists feeding_events_batch on feeding_events(batch_id) where batch_id is not null;
create index if not exists feeding_events_lot_date on feeding_events(lot_id, start_date);
alter table stock_items add column if not exists unit_kg numeric(10,3) check (unit_kg > 0);
alter table stock_items add column if not exists unit_price numeric(10,2) check (unit_price >= 0);
-- Consommation prévue par les rations (unités / jour), recalculée à chaque ration enregistrée ou distribution.
alter table stock_items add column if not exists plan_rate_per_day numeric(12,4);
alter table feeding_plans enable row level security;
alter table feeding_plans force row level security;
drop policy if exists p_read on feeding_plans;
drop policy if exists p_insert on feeding_plans;
drop policy if exists p_update on feeding_plans;
drop policy if exists p_delete on feeding_plans;
create policy p_read on feeding_plans for select using (app_can_read(farm_id));
create policy p_insert on feeding_plans for insert with check (app_can_write(farm_id));
create policy p_update on feeding_plans for update using (app_can_write(farm_id)) with check (app_can_write(farm_id));
create policy p_delete on feeding_plans for delete using (app_can_write(farm_id));
-- Rythme de la ration : chaque jour ou pour 2 à 7 jours (remise un jour fixe), et ration automatique
alter table feeding_plans add column if not exists every_days smallint not null default 1;
alter table feeding_plans drop constraint if exists feeding_plans_every_days_check;
alter table feeding_plans add constraint feeding_plans_every_days_check check (every_days between 1 and 7);
alter table feeding_plans add column if not exists anchor_date date;
alter table feeding_plans add column if not exists auto boolean not null default false;
alter table feeding_plans add column if not exists auto_since date;
alter table feeding_events add column if not exists meal text;
alter table feeding_events drop constraint if exists feeding_events_meal_check;
alter table feeding_events add constraint feeding_events_meal_check check (meal is null or meal in ('morning','evening'));
alter table feeding_events add column if not exists cover_days smallint;
-- une sortie de stock pour plusieurs jours : la consommation n'est pas extrapolée avant la fin de la période
alter table stock_movements add column if not exists cover_until date;
-- Stock : commande passée (rappel en pause jusqu'à la livraison prévue) ; inventaire : quantité estimée au moment du comptage
alter table stock_items add column if not exists ordered_on date;
alter table stock_items add column if not exists ordered_until date;
alter table stock_movements add column if not exists expected numeric(10,3);
-- Boutique : jours de livraison du fournisseur (ISO 1 = lundi … 7 = dimanche ; vide = tous les jours), dates sans livraison,
-- qui choisit la date (l'éleveur puis confirmation, ou le fournisseur seul)
alter table suppliers add column if not exists delivery_weekdays smallint[] not null default '{}';
alter table suppliers add column if not exists closed_dates date[] not null default '{}';
alter table suppliers add column if not exists date_mode text not null default 'farmer';
-- Commande : date souhaitée par l'éleveur, date fixée à la confirmation, article du stock lié
alter table orders add column if not exists requested_date date;
alter table orders add column if not exists planned_date date;
alter table orders add column if not exists stock_item_id uuid references stock_items(id) on delete set null;

-- ===================== Concours des jeunes (croissance 0–90 jours) =====================
alter table files drop constraint if exists files_kind_check;
alter table files add constraint files_kind_check check (kind in ('copro_source','copro_signed','health_photo','animal_photo','weighing_photo','birth_photo','treatment_photo'));
alter table weighings add column if not exists photo_file_id uuid references files(id) on delete set null;
alter table weighings add column if not exists diet text[];
alter table births add column if not exists photo_file_id uuid references files(id) on delete set null;
alter table health_events add column if not exists product_lot text;
alter table health_events add column if not exists product_photo_id uuid references files(id) on delete set null;

create table if not exists contests (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  species text not null check (species in ('ovine','caprine','both')),
  birth_from date not null,
  birth_to date not null,
  close_date date not null,
  register_max_days integer not null default 30 check (register_max_days between 1 and 90),
  deworm_from_day integer not null default 30 check (deworm_from_day between 0 and 100),
  deworm_to_day integer not null default 60 check (deworm_to_day between 0 and 100),
  penalty_g_per_day numeric(6,2) not null default 5 check (penalty_g_per_day >= 0),
  tolerance_pct numeric(5,2) not null default 3 check (tolerance_pct between 0 and 50),
  podium_size integer not null default 3 check (podium_size between 1 and 10),
  status text not null default 'open' check (status in ('open','published')),
  results jsonb,
  published_at timestamptz,
  published_by uuid references users(id),
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (birth_to >= birth_from),
  check (deworm_to_day >= deworm_from_day)
);

create table if not exists contest_validators (
  contest_id uuid not null references contests(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  kind text not null check (kind in ('vet','referent')),
  added_by uuid references users(id),
  created_at timestamptz not null default now(),
  primary key (contest_id, user_id)
);

create table if not exists contest_entries (
  id uuid primary key default gen_random_uuid(),
  contest_id uuid not null references contests(id) on delete cascade,
  farm_id uuid not null,
  animal_id uuid not null,
  species text not null,
  sex text not null check (sex in ('M','F')),
  litter integer not null check (litter between 1 and 3),
  consent_at timestamptz not null default now(),
  registered_by uuid references users(id),
  status text not null default 'active' check (status in ('active','withdrawn','excluded')),
  excluded_reason text,
  excluded_by uuid references users(id),
  control_weight_kg numeric(7,2) check (control_weight_kg > 0),
  control_date date,
  control_photo_id uuid,
  control_tag_checked boolean,
  control_signature text,
  control_note text,
  control_by uuid references users(id),
  control_at timestamptz,
  gap_accepted_by uuid references users(id),
  gap_accepted_at timestamptz,
  health_status text check (health_status in ('good','not_good')),
  health_checks jsonb,
  health_note text,
  health_signature text,
  health_date date,
  health_by uuid references users(id),
  health_at timestamptz,
  created_at timestamptz not null default now(),
  unique (contest_id, animal_id),
  foreign key (animal_id, farm_id) references animals(id, farm_id) on delete cascade
);
create index if not exists contest_entries_farm on contest_entries(farm_id);
-- Date et poids de naissance figés à l'inscription (une modification ultérieure est signalée à l'organisateur)
alter table contest_entries add column if not exists entry_birth_date date;
alter table contest_entries add column if not exists entry_birth_weight_kg numeric(6,2);

-- Photos prises par le validateur (pesée de contrôle) : hors des fichiers de l'exploitation
create table if not exists contest_files (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null references contest_entries(id) on delete cascade,
  mime text not null,
  size integer not null,
  sha256 text not null,
  data bytea not null,
  uploaded_by uuid references users(id),
  created_at timestamptz not null default now()
);

-- Droits : l'éleveur voit et gère ses inscriptions ; l'organisateur et les validateurs passent par le serveur
-- (app.ctx = 'contest_service'), qui limite la lecture aux animaux inscrits.
alter table contests enable row level security;
alter table contests force row level security;
drop policy if exists p_read on contests;
drop policy if exists p_service on contests;
create policy p_read on contests for select using (app_uid() is not null);
create policy p_service on contests for all using (current_setting('app.ctx', true) = 'contest_service') with check (current_setting('app.ctx', true) = 'contest_service');

alter table contest_validators enable row level security;
alter table contest_validators force row level security;
drop policy if exists p_read on contest_validators;
drop policy if exists p_service on contest_validators;
create policy p_read on contest_validators for select using (user_id = app_uid());
create policy p_service on contest_validators for all using (current_setting('app.ctx', true) = 'contest_service') with check (current_setting('app.ctx', true) = 'contest_service');

alter table contest_entries enable row level security;
alter table contest_entries force row level security;
drop policy if exists p_read on contest_entries;
drop policy if exists p_insert on contest_entries;
drop policy if exists p_update on contest_entries;
drop policy if exists p_service on contest_entries;
create policy p_read on contest_entries for select using (app_can_read(farm_id));
create policy p_insert on contest_entries for insert with check (app_can_write(farm_id));
create policy p_update on contest_entries for update using (app_can_write(farm_id)) with check (app_can_write(farm_id));
create policy p_service on contest_entries for all using (current_setting('app.ctx', true) = 'contest_service') with check (current_setting('app.ctx', true) = 'contest_service');

alter table contest_files enable row level security;
alter table contest_files force row level security;
drop policy if exists p_service on contest_files;
create policy p_service on contest_files for all using (current_setting('app.ctx', true) = 'contest_service') with check (current_setting('app.ctx', true) = 'contest_service');

do $$
declare t text;
begin
  foreach t in array array['animals','weighings','births','health_events','repro_events','files','feeding_plans','lots']
  loop
    execute format('drop policy if exists p_contest_service on %I', t);
    execute format('create policy p_contest_service on %I for select using (current_setting(''app.ctx'', true) = ''contest_service'')', t);
  end loop;
end $$;

-- ---------- Bandeau d'annonces (accueil) : messages de l'administrateur + partenaires ----------
create table if not exists ticker_messages (
  id uuid primary key default gen_random_uuid(),
  text text not null check (length(text) between 1 and 200),
  link text,
  starts_on date,
  ends_on date,
  active boolean not null default true,
  position integer not null default 0,
  created_by uuid references users(id),
  created_at timestamptz not null default now()
);
create table if not exists ticker_partners (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 80),
  url text,
  logo bytea,
  logo_mime text,
  active boolean not null default true,
  position integer not null default 0,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
do $$ declare t text; begin
  foreach t in array array['ticker_messages','ticker_partners'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('drop policy if exists p_read on %I', t);
    execute format('drop policy if exists p_admin on %I', t);
    execute format('create policy p_read on %I for select using (app_uid() is not null)', t);
    execute format('create policy p_admin on %I for all using (app_is_admin()) with check (app_is_admin())', t);
  end loop;
end $$;
insert into settings (key, value) values ('ticker_speed', '"normal"') on conflict (key) do nothing;

-- ---------- Mes comptes : charges, recettes, coût de revient (réservé au responsable) ----------
alter table animals add column if not exists purchase_price numeric(10,2);
alter table stock_movements add column if not exists unit_price numeric(10,2);
alter table farms add column if not exists campaign_start_month integer not null default 1;
alter table farms add column if not exists finance_collaborators boolean not null default false;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'animals_purchase_price_check') then
    alter table animals add constraint animals_purchase_price_check check (purchase_price is null or purchase_price >= 0);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'stock_movements_unit_price_check') then
    alter table stock_movements add constraint stock_movements_unit_price_check check (unit_price is null or unit_price >= 0);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'farms_campaign_start_month_check') then
    alter table farms add constraint farms_campaign_start_month_check check (campaign_start_month between 1 and 12);
  end if;
end $$;
create table if not exists finance_entries (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references farms(id) on delete cascade,
  kind text not null check (kind in ('expense','income')),
  category text not null,
  amount numeric(12,2) not null check (amount > 0),
  vat numeric(12,2) check (vat is null or vat >= 0),
  date date not null,
  party text,
  label text,
  lot_id uuid references lots(id) on delete set null,
  note text,
  receipt bytea,
  receipt_mime text,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((kind = 'expense' and category in ('feed','health','animals','equipment','fuel','utilities','labour','insurance','other'))
      or (kind = 'income' and category in ('sales','aid','products','other')))
);
create index if not exists finance_entries_farm on finance_entries(farm_id, date);
create or replace function app_can_finance(f uuid) returns boolean language sql stable as $$
  select exists (select 1 from memberships m join farms fa on fa.id = m.farm_id
                 where m.farm_id = f and m.user_id = app_uid() and m.status = 'active' and fa.status = 'active'
                   and (m.role = 'owner' or (m.role = 'collaborator' and fa.finance_collaborators)))
$$;
alter table finance_entries enable row level security;
alter table finance_entries force row level security;
drop policy if exists p_finance on finance_entries;
create policy p_finance on finance_entries for all using (app_can_finance(farm_id)) with check (app_can_finance(farm_id));

-- ---------- Documents de l'animal (fiche de cession, pedigree, facture, certificat…) ----------
alter table animals add column if not exists origin_record jsonb;
create table if not exists animal_documents (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references farms(id) on delete cascade,
  animal_id uuid not null references animals(id) on delete cascade,
  kind text not null check (kind in ('cession','pedigree','invoice','sanitary','other')),
  name text not null,
  mime text not null check (mime in ('image/jpeg','image/png','application/pdf')),
  size integer not null,
  sha256 text not null,
  data bytea not null,
  source text not null default 'upload' check (source in ('upload','transfer')),
  created_by uuid references users(id),
  created_at timestamptz not null default now()
);
create index if not exists animal_documents_animal on animal_documents(animal_id, created_at);
alter table animal_documents enable row level security;
alter table animal_documents force row level security;
drop policy if exists p_read on animal_documents;
drop policy if exists p_write on animal_documents;
create policy p_read on animal_documents for select using (app_can_read(farm_id));
create policy p_write on animal_documents for all using (app_can_write(farm_id)) with check (app_can_write(farm_id));

-- ---------- Transfert d'un animal vendu vers l'exploitation de l'acheteur (code à usage unique) ----------
create table if not exists animal_transfers (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  from_farm_id uuid not null references farms(id) on delete cascade,
  from_farm_name text not null,
  buyer_name text,
  sale_date date,
  include jsonb not null default '{}',
  status text not null default 'pending' check (status in ('pending','accepted','refused','cancelled')),
  expires_at timestamptz not null default now() + interval '30 days',
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  accepted_farm_id uuid references farms(id) on delete set null,
  decided_by uuid references users(id),
  decided_at timestamptz
);
create index if not exists animal_transfers_farm on animal_transfers(from_farm_id, created_at);
create table if not exists animal_transfer_items (
  id uuid primary key default gen_random_uuid(),
  transfer_id uuid not null references animal_transfers(id) on delete cascade,
  animal_id uuid references animals(id) on delete set null,
  snapshot jsonb not null,
  accepted_animal_id uuid references animals(id) on delete set null
);
create index if not exists animal_transfer_items_t on animal_transfer_items(transfer_id);
create table if not exists animal_transfer_files (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references animal_transfer_items(id) on delete cascade,
  kind text not null check (kind in ('cession','pedigree','invoice','sanitary','other','photo')),
  name text not null,
  mime text not null,
  size integer not null,
  sha256 text not null,
  data bytea not null
);
create index if not exists animal_transfer_files_item on animal_transfer_files(item_id);
-- Le vendeur gère ses transferts ; l'acheteur n'y accède que par le serveur (app.ctx = 'transfer_service'), avec le code.
alter table animal_transfers enable row level security;
alter table animal_transfers force row level security;
drop policy if exists p_seller on animal_transfers;
drop policy if exists p_service on animal_transfers;
create policy p_seller on animal_transfers for all using (app_can_write(from_farm_id)) with check (app_can_write(from_farm_id));
create policy p_service on animal_transfers for all using (current_setting('app.ctx', true) = 'transfer_service') with check (current_setting('app.ctx', true) = 'transfer_service');
alter table animal_transfer_items enable row level security;
alter table animal_transfer_items force row level security;
drop policy if exists p_seller on animal_transfer_items;
drop policy if exists p_service on animal_transfer_items;
create policy p_seller on animal_transfer_items for all
  using (exists (select 1 from animal_transfers t where t.id = transfer_id and app_can_write(t.from_farm_id)))
  with check (exists (select 1 from animal_transfers t where t.id = transfer_id and app_can_write(t.from_farm_id)));
create policy p_service on animal_transfer_items for all using (current_setting('app.ctx', true) = 'transfer_service') with check (current_setting('app.ctx', true) = 'transfer_service');
alter table animal_transfer_files enable row level security;
alter table animal_transfer_files force row level security;
drop policy if exists p_seller on animal_transfer_files;
drop policy if exists p_service on animal_transfer_files;
create policy p_seller on animal_transfer_files for all
  using (exists (select 1 from animal_transfer_items i join animal_transfers t on t.id = i.transfer_id where i.id = item_id and app_can_write(t.from_farm_id)))
  with check (exists (select 1 from animal_transfer_items i join animal_transfers t on t.id = i.transfer_id where i.id = item_id and app_can_write(t.from_farm_id)));
create policy p_service on animal_transfer_files for all using (current_setting('app.ctx', true) = 'transfer_service') with check (current_setting('app.ctx', true) = 'transfer_service');

-- ---------- Catalogue des aliments (référentiel commun, sans données d'exploitation) ----------
-- Aide à la saisie des achats faits hors boutique : nom usuel, catégorie de stock et conditionnements courants (poids indicatif).
create table if not exists feed_catalog (
  code text primary key,
  category text not null check (category in ('hay','grain','feed','mineral','bedding','health','other')),
  name_fr text not null,
  name_en text not null,
  units jsonb not null default '[]', -- [{ "unit": "petite botte", "kg": 20 }, …] ; le premier est proposé par défaut
  region text,                        -- null = toute la France ; 'dom' = surtout outre-mer
  sort integer not null default 100
);
insert into feed_catalog (code, category, name_fr, name_en, units, region, sort) values
  ('HAY_NAT1',   'hay', 'Foin de prairie naturelle (1re coupe)', 'Natural meadow hay (1st cut)', '[{"unit":"petite botte","kg":20},{"unit":"balle ronde","kg":250},{"unit":"kg","kg":1}]', null, 10),
  ('HAY_REGAIN', 'hay', 'Foin de regain (2e coupe)', 'Aftermath hay (2nd cut)', '[{"unit":"petite botte","kg":18},{"unit":"balle ronde","kg":230},{"unit":"kg","kg":1}]', null, 11),
  ('HAY_PT',     'hay', 'Foin de prairie temporaire (ray-grass, dactyle, fétuque)', 'Temporary grassland hay (ryegrass, cocksfoot, fescue)', '[{"unit":"petite botte","kg":20},{"unit":"balle ronde","kg":250},{"unit":"kg","kg":1}]', null, 12),
  ('HAY_LUZ',    'hay', 'Foin de luzerne', 'Alfalfa hay', '[{"unit":"petite botte","kg":22},{"unit":"balle ronde","kg":300},{"unit":"kg","kg":1}]', null, 13),
  ('HAY_CRAU',   'hay', 'Foin de Crau (AOP)', 'Crau hay (PDO)', '[{"unit":"petite botte","kg":25},{"unit":"kg","kg":1}]', null, 14),
  ('HAY_FLEOLE', 'hay', 'Foin de fléole', 'Timothy hay', '[{"unit":"petite botte","kg":20},{"unit":"kg","kg":1}]', null, 15),
  ('HAY_SAINF',  'hay', 'Foin de sainfoin', 'Sainfoin hay', '[{"unit":"petite botte","kg":20},{"unit":"balle ronde","kg":250},{"unit":"kg","kg":1}]', null, 16),
  ('HAY_TREFLE', 'hay', 'Foin de trèfle / prairie multi-espèces', 'Clover / multi-species hay', '[{"unit":"petite botte","kg":20},{"unit":"balle ronde","kg":250},{"unit":"kg","kg":1}]', null, 17),
  ('HAY_PANGOLA','hay', 'Foin de pangola', 'Pangola grass hay', '[{"unit":"petite botte","kg":15},{"unit":"balle ronde","kg":220},{"unit":"kg","kg":1}]', 'dom', 18),
  ('HAY_BRACH',  'hay', 'Foin de brachiaria / herbe de Guinée', 'Brachiaria / Guinea grass hay', '[{"unit":"petite botte","kg":15},{"unit":"balle ronde","kg":220},{"unit":"kg","kg":1}]', 'dom', 19),
  ('HAY_ENRUB',  'hay', 'Enrubannage (balle ronde)', 'Haylage (wrapped bale)', '[{"unit":"balle ronde","kg":500},{"unit":"kg","kg":1}]', null, 20),
  ('HAY_LUZDES', 'hay', 'Luzerne déshydratée (balles)', 'Dehydrated alfalfa (bales)', '[{"unit":"balle","kg":30},{"unit":"kg","kg":1}]', null, 21),
  ('HAY_PAILLE', 'hay', 'Paille alimentaire (céréales)', 'Feeding straw', '[{"unit":"petite botte","kg":12},{"unit":"balle ronde","kg":200},{"unit":"kg","kg":1}]', null, 22),
  ('FEED_BREBIS','feed', 'Granulés brebis (entretien)', 'Ewe pellets (maintenance)', '[{"unit":"sac","kg":25},{"unit":"kg","kg":1},{"unit":"big bag","kg":500}]', null, 30),
  ('FEED_BREB_L','feed', 'Granulés brebis allaitantes / laitières', 'Lactating ewe pellets', '[{"unit":"sac","kg":25},{"unit":"kg","kg":1},{"unit":"big bag","kg":500}]', null, 31),
  ('FEED_AGN_D', 'feed', 'Granulés agneaux démarrage', 'Lamb starter pellets', '[{"unit":"sac","kg":25},{"unit":"kg","kg":1}]', null, 32),
  ('FEED_AGN_C', 'feed', 'Granulés agneaux croissance / engraissement', 'Lamb grower / finisher pellets', '[{"unit":"sac","kg":25},{"unit":"kg","kg":1},{"unit":"big bag","kg":500}]', null, 33),
  ('FEED_CHEV',  'feed', 'Granulés chèvres', 'Goat pellets', '[{"unit":"sac","kg":25},{"unit":"kg","kg":1},{"unit":"big bag","kg":500}]', null, 34),
  ('FEED_CHEV_L','feed', 'Granulés chèvres laitières', 'Dairy goat pellets', '[{"unit":"sac","kg":25},{"unit":"kg","kg":1},{"unit":"big bag","kg":500}]', null, 35),
  ('FEED_CHVX',  'feed', 'Granulés chevreaux', 'Kid pellets', '[{"unit":"sac","kg":25},{"unit":"kg","kg":1}]', null, 36),
  ('FEED_MIXTE', 'feed', 'Granulés ovins-caprins (mixte)', 'Sheep & goat pellets (mixed)', '[{"unit":"sac","kg":25},{"unit":"kg","kg":1}]', null, 37),
  ('FEED_FLOC',  'feed', 'Aliment floconné / mash', 'Flaked feed / muesli', '[{"unit":"sac","kg":25},{"unit":"kg","kg":1}]', null, 38),
  ('FEED_LACT',  'feed', 'Lait en poudre (agneaux / chevreaux)', 'Milk replacer (lambs / kids)', '[{"unit":"sac","kg":25},{"unit":"kg","kg":1}]', null, 39),
  ('FEED_BOUCH', 'feed', 'Bouchons de luzerne', 'Alfalfa pellets', '[{"unit":"sac","kg":25},{"unit":"kg","kg":1},{"unit":"big bag","kg":600}]', null, 40),
  ('FEED_PULPE', 'feed', 'Pulpe de betterave déshydratée', 'Dried beet pulp', '[{"unit":"sac","kg":25},{"unit":"kg","kg":1},{"unit":"big bag","kg":600}]', null, 41),
  ('GR_ORGE',    'grain', 'Orge', 'Barley', '[{"unit":"sac","kg":25},{"unit":"kg","kg":1},{"unit":"big bag","kg":800}]', null, 50),
  ('GR_AVOINE',  'grain', 'Avoine', 'Oats', '[{"unit":"sac","kg":25},{"unit":"kg","kg":1},{"unit":"big bag","kg":600}]', null, 51),
  ('GR_MAIS',    'grain', 'Maïs grain', 'Grain maize', '[{"unit":"sac","kg":25},{"unit":"kg","kg":1},{"unit":"big bag","kg":900}]', null, 52),
  ('GR_TRITI',   'grain', 'Triticale', 'Triticale', '[{"unit":"sac","kg":25},{"unit":"kg","kg":1},{"unit":"big bag","kg":800}]', null, 53),
  ('GR_BLE',     'grain', 'Blé', 'Wheat', '[{"unit":"sac","kg":25},{"unit":"kg","kg":1},{"unit":"big bag","kg":800}]', null, 54),
  ('GR_MELANGE', 'grain', 'Mélange fermier (céréales + protéagineux)', 'Farm mix (cereals + pulses)', '[{"unit":"sac","kg":25},{"unit":"kg","kg":1},{"unit":"big bag","kg":800}]', null, 55),
  ('GR_FEVER',   'grain', 'Féverole', 'Faba bean', '[{"unit":"sac","kg":25},{"unit":"kg","kg":1},{"unit":"big bag","kg":800}]', null, 56),
  ('GR_POIS',    'grain', 'Pois protéagineux', 'Field peas', '[{"unit":"sac","kg":25},{"unit":"kg","kg":1},{"unit":"big bag","kg":800}]', null, 57),
  ('GR_T_SOJA',  'grain', 'Tourteau de soja', 'Soybean meal', '[{"unit":"sac","kg":25},{"unit":"kg","kg":1}]', null, 58),
  ('GR_T_COLZA', 'grain', 'Tourteau de colza', 'Rapeseed meal', '[{"unit":"sac","kg":25},{"unit":"kg","kg":1},{"unit":"big bag","kg":700}]', null, 59),
  ('GR_T_TOURN', 'grain', 'Tourteau de tournesol', 'Sunflower meal', '[{"unit":"sac","kg":25},{"unit":"kg","kg":1}]', null, 60),
  ('GR_SON',     'grain', 'Son de blé', 'Wheat bran', '[{"unit":"sac","kg":25},{"unit":"kg","kg":1}]', null, 61),
  ('MIN_SEL',    'mineral', 'Pierre à lécher (sel)', 'Salt lick', '[{"unit":"pierre","kg":10},{"unit":"pièce","kg":5}]', null, 70),
  ('MIN_BLOC',   'mineral', 'Bloc à lécher ovins / caprins', 'Sheep / goat lick block', '[{"unit":"bloc","kg":20},{"unit":"pièce","kg":10}]', null, 71),
  ('MIN_SEAU',   'mineral', 'Seau à lécher', 'Lick bucket', '[{"unit":"seau","kg":22}]', null, 72),
  ('MIN_POUDRE', 'mineral', 'Minéral en poudre / semoulette', 'Mineral powder', '[{"unit":"sac","kg":25},{"unit":"kg","kg":1}]', null, 73),
  ('MIN_GRAN',   'mineral', 'Minéral en granulés', 'Mineral pellets', '[{"unit":"sac","kg":25},{"unit":"kg","kg":1}]', null, 74),
  ('BED_PAILLE', 'bedding', 'Paille de blé (litière)', 'Wheat straw (bedding)', '[{"unit":"petite botte","kg":12},{"unit":"balle ronde","kg":200},{"unit":"balle carrée","kg":350}]', null, 80),
  ('BED_COPEAU', 'bedding', 'Copeaux de bois', 'Wood shavings', '[{"unit":"balle","kg":20},{"unit":"sac","kg":15}]', null, 81),
  ('BED_MISC',   'bedding', 'Miscanthus', 'Miscanthus', '[{"unit":"sac","kg":20},{"unit":"balle","kg":250}]', null, 82),
  ('BED_LIN',    'bedding', 'Paillettes de lin / chanvre', 'Flax / hemp bedding', '[{"unit":"balle","kg":20}]', null, 83),
  ('BED_BAGASSE','bedding', 'Bagasse de canne', 'Sugarcane bagasse', '[{"unit":"balle","kg":20},{"unit":"sac","kg":15}]', 'dom', 84),
  -- produits du commerce (marque) : valeurs de l'étiquette dans feedValues.ts
  ('BR_NALOVI',  'feed', 'Nalovi Nourrice NO TC G25 (Terrena)', 'Nalovi Nourrice NO TC G25 (Terrena)', '[{"unit":"sac","kg":25},{"unit":"kg","kg":1}]', null, 42),
  ('BR_FLOC425', 'feed', 'Flocons 425 (Dynavena)', 'Flocons 425 (Dynavena)', '[{"unit":"sac","kg":25},{"unit":"kg","kg":1}]', null, 43),
  ('BR_LUZP19',  'hay', 'Luzerne déshydratée LUZ P19 F26 (Alfalor)', 'Dehydrated alfalfa LUZ P19 F26 (Alfalor)', '[{"unit":"sac","kg":25},{"unit":"kg","kg":1}]', null, 21)
on conflict (code) do update set category = excluded.category, name_fr = excluded.name_fr, name_en = excluded.name_en, units = excluded.units, region = excluded.region, sort = excluded.sort;
alter table stock_items add column if not exists catalog_code text references feed_catalog(code) on delete set null;

-- ---------- Prix d'achat hors taxe + TVA (facture HT) ----------
-- unit_price reste le prix payé TTC (repris dans « Mes comptes ») ; HT et taux gardés pour l'historique.
alter table stock_movements add column if not exists unit_price_ht numeric(12,4) check (unit_price_ht is null or unit_price_ht >= 0);
alter table stock_movements add column if not exists vat_rate numeric(5,2) check (vat_rate is null or (vat_rate >= 0 and vat_rate <= 30));
alter table stock_items add column if not exists vat_rate numeric(5,2) check (vat_rate is null or (vat_rate >= 0 and vat_rate <= 30));
do $$ begin
  -- TTC calculé depuis le HT : 4 décimales pour que quantité × prix retombe sur le total de la facture
  if (select numeric_scale from information_schema.columns where table_name = 'stock_movements' and column_name = 'unit_price') < 4 then
    alter table stock_movements alter column unit_price type numeric(12,4);
  end if;
end $$;

-- ---------- Réponses aux rappels « À faire aujourd'hui » ----------
-- snooze : revient à `until` ; ack : masqué jusqu'au lendemain ; ordered : commande validée (jusqu'à la livraison, 15 j au plus) ;
-- skip : « Je ne l'ai pas fait », le rappel s'arrête (pesée sautée notée sur la fiche).
create table if not exists task_responses (
  farm_id uuid not null references farms(id) on delete cascade,
  task_key text not null check (length(task_key) between 1 and 200),
  action text not null check (action in ('snooze','ack','skip','ordered')),
  until timestamptz,
  user_id uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (farm_id, task_key)
);
alter table task_responses enable row level security;
alter table task_responses force row level security;
drop policy if exists p_read on task_responses;
drop policy if exists p_insert on task_responses;
drop policy if exists p_update on task_responses;
drop policy if exists p_delete on task_responses;
create policy p_read on task_responses for select using (app_can_read(farm_id));
create policy p_insert on task_responses for insert with check (app_can_write(farm_id));
create policy p_update on task_responses for update using (app_can_write(farm_id)) with check (app_can_write(farm_id));
create policy p_delete on task_responses for delete using (app_can_write(farm_id));

-- ---------- Factures lues automatiquement (Mes comptes) ----------
-- draft : lue, en attente de vérification (effacée après 2 jours) ; saved : enregistrée en lignes de comptes et entrées de stock.
create table if not exists invoices (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references farms(id) on delete cascade,
  status text not null default 'draft' check (status in ('draft','saved')),
  supplier text,
  number text,
  date date,
  total_ttc numeric(12,2),
  total_vat numeric(12,2),
  file bytea not null,
  mime text not null check (mime in ('image/jpeg','image/png','application/pdf')),
  sha256 text not null,
  extraction jsonb,
  source_entry_id uuid,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  saved_at timestamptz
);
create index if not exists invoices_farm on invoices(farm_id, status, date);
alter table invoices enable row level security;
alter table invoices force row level security;
drop policy if exists p_finance on invoices;
create policy p_finance on invoices for all using (app_can_finance(farm_id)) with check (app_can_finance(farm_id));
alter table finance_entries add column if not exists invoice_id uuid references invoices(id) on delete set null;
alter table stock_movements add column if not exists invoice_id uuid references invoices(id) on delete set null;

-- ---------- Bergerie par lots : disposition des cases (de gauche à droite) ----------
-- slots : [{ "kind": "lot", "lot_id": "…", "width": "narrow|normal|wide" } | { "kind": "empty", "label": "Couloir", "width": "…" }]
create table if not exists barn_layouts (
  farm_id uuid primary key references farms(id) on delete cascade,
  slots jsonb not null default '[]',
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table barn_layouts enable row level security;
alter table barn_layouts force row level security;
drop policy if exists p_read on barn_layouts;
drop policy if exists p_write on barn_layouts;
create policy p_read on barn_layouts for select using (app_can_read(farm_id));
create policy p_write on barn_layouts for all using (app_can_write(farm_id)) with check (app_can_write(farm_id));

-- ---------- Repères de race et protocoles d'alimentation (vétérinaire) ----------
-- Repères par race propres à l'élevage (remplacent les repères publiés), fixés par le vétérinaire.
create table if not exists breed_refs (
  farm_id uuid not null references farms(id) on delete cascade,
  breed_code text not null references breeds(code),
  adult_kg_f numeric(5,1) check (adult_kg_f between 10 and 250),
  adult_kg_m numeric(5,1) check (adult_kg_m between 10 and 250),
  gain_min integer check (gain_min between 0 and 800),
  gain_max integer check (gain_max between 0 and 800),
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (farm_id, breed_code)
);
-- Réglages d'alimentation de l'élevage fixés par le vétérinaire (coefficient d'activité au pâturage, en %).
create table if not exists feeding_settings (
  farm_id uuid primary key references farms(id) on delete cascade,
  grazing_pct integer check (grazing_pct between 0 and 100),
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now()
);
-- Demande de protocole envoyée par l'éleveur à son vétérinaire.
create table if not exists feeding_protocol_requests (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references farms(id) on delete cascade,
  lot_id uuid references lots(id) on delete set null,
  animal_ids uuid[] not null default '{}',
  objective text not null check (objective in ('fattening','production','maintenance')),
  note text,
  status text not null default 'open' check (status in ('open','answered','cancelled')),
  protocol_id uuid,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);
-- Protocole rédigé et signé par le vétérinaire ; steps : [{ "week_from": 1, "week_to": 2, "title": "…",
--   "items": [{ "food": "pellets", "label": "Granulés", "qty": 0.2, "qty_to": 0.4 }] }] (qty vide = à volonté)
create table if not exists feeding_protocols (
  id uuid primary key default gen_random_uuid(),
  farm_id uuid not null references farms(id) on delete cascade,
  request_id uuid references feeding_protocol_requests(id) on delete set null,
  lot_id uuid references lots(id) on delete set null,
  animal_ids uuid[] not null,
  objective text not null check (objective in ('fattening','production','maintenance')),
  start_date date not null,
  weeks integer not null check (weeks between 1 and 52),
  steps jsonb not null default '[]',
  target_kg numeric(6,1) check (target_kg > 0),
  weigh_days integer[] not null default '{}',
  note text,
  status text not null default 'active' check (status in ('active','done','cancelled')),
  applied_step integer,
  vet_id uuid references users(id),
  vet_name text,
  vet_ordinal text,
  created_at timestamptz not null default now(),
  closed_at timestamptz
);
create index if not exists feeding_protocols_farm on feeding_protocols(farm_id, status);
do $$
declare t text;
begin
  foreach t in array array['breed_refs','feeding_settings','feeding_protocol_requests','feeding_protocols']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('drop policy if exists p_read on %I', t);
    execute format('drop policy if exists p_write on %I', t);
    execute format('create policy p_read on %I for select using (app_can_read(farm_id))', t);
    execute format('create policy p_write on %I for all using (app_can_write(farm_id) or app_vet_can(farm_id)) with check (app_can_write(farm_id) or app_vet_can(farm_id))', t);
  end loop;
end $$;
-- Productivité des mères : critères d'examen choisis par l'éleveur, brebis « gardées » pour une durée.
create table if not exists ewe_criteria (
  farm_id uuid primary key references farms(id) on delete cascade,
  criteria jsonb not null,
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now()
);
create table if not exists ewe_keeps (
  farm_id uuid not null references farms(id) on delete cascade,
  ewe_id uuid not null,
  until date not null,
  reason text,
  codes text[] not null default '{}',
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (farm_id, ewe_id),
  foreign key (ewe_id, farm_id) references animals(id, farm_id) on delete cascade
);
do $$
declare t text;
begin
  foreach t in array array['ewe_criteria','ewe_keeps']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('drop policy if exists p_read on %I', t);
    execute format('drop policy if exists p_write on %I', t);
    execute format('create policy p_read on %I for select using (app_can_read(farm_id))', t);
    execute format('create policy p_write on %I for all using (app_can_write(farm_id)) with check (app_can_write(farm_id))', t);
  end loop;
end $$;

-- L'argent par lot : changements de lot (pour partager l'aliment selon les jours passés dans chaque lot) et objectifs de l'élevage
create table if not exists animal_lot_moves (
  id bigserial primary key,
  farm_id uuid not null references farms(id) on delete cascade,
  animal_id uuid not null,
  from_lot uuid,
  to_lot uuid,
  date date not null default current_date,
  created_at timestamptz not null default now(),
  foreign key (animal_id, farm_id) references animals(id, farm_id) on delete cascade
);
create index if not exists animal_lot_moves_farm on animal_lot_moves(farm_id, animal_id, date);
create or replace function app_track_lot_move() returns trigger language plpgsql as $$
begin
  if new.lot_id is distinct from old.lot_id then
    insert into animal_lot_moves (farm_id, animal_id, from_lot, to_lot) values (new.farm_id, new.id, old.lot_id, new.lot_id);
  end if;
  return new;
end $$;
drop trigger if exists animals_lot_move on animals;
create trigger animals_lot_move after update of lot_id on animals for each row execute function app_track_lot_move();
create table if not exists farm_goals (
  farm_id uuid primary key references farms(id) on delete cascade,
  goals jsonb not null,
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now()
);
do $$
declare t text;
begin
  foreach t in array array['animal_lot_moves','farm_goals']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format('drop policy if exists p_read on %I', t);
    execute format('drop policy if exists p_write on %I', t);
    execute format('create policy p_read on %I for select using (app_can_read(farm_id))', t);
    execute format('create policy p_write on %I for all using (app_can_write(farm_id)) with check (app_can_write(farm_id))', t);
  end loop;
end $$;

-- ---------- Mises bas déduites des fiches d'agneaux ----------
-- Quand un agneau a une mère et une date de naissance, la mère doit avoir une mise bas à cette date (± 3 jours).
-- Si l'éleveur ne l'a pas notée, on l'ajoute, marquée « derived » ; elle suit la fiche des agneaux
-- (corrigée ou retirée quand la mère ou la date change). Une mise bas saisie par l'éleveur n'est jamais modifiée.
alter table repro_events add column if not exists derived boolean not null default false;
create or replace function app_derive_lambing(p_dam uuid, p_farm uuid, p_date date, p_n int, p_sire uuid, p_names text) returns uuid language plpgsql as $$
declare v_id uuid;
begin
  if exists (select 1 from repro_events where ewe_id = p_dam and type = 'lambing' and not derived and abs(date - p_date) <= 3) then return null; end if;
  select id into v_id from repro_events where ewe_id = p_dam and type = 'lambing' and derived and abs(date - p_date) <= 3 order by abs(date - p_date) limit 1;
  if v_id is null then
    insert into repro_events (farm_id, ewe_id, type, date, ram_id, born_alive, born_dead, note, derived)
      values (p_farm, p_dam, 'lambing', p_date, p_sire, p_n, 0, p_names, true) returning id into v_id;
  else
    update repro_events set date = p_date, ram_id = p_sire, born_alive = p_n, note = p_names
      where id = v_id and (date, ram_id, born_alive, note) is distinct from (p_date, p_sire, p_n, p_names);
  end if;
  return v_id;
end $$;
create or replace function app_sync_lambings(p_dam uuid) returns void language plpgsql as $$
declare
  v_farm uuid; k record;
  c_date date; c_n int := 0; c_sire uuid; c_names text[] := '{}';
  keep uuid[] := '{}'; v uuid;
begin
  if p_dam is null then return; end if;
  select farm_id into v_farm from animals where id = p_dam and sex = 'F';
  if v_farm is null then return; end if;
  for k in select birth_date, sire_id, coalesce(name, internal_id) as label from animals
            where dam_id = p_dam and farm_id = v_farm and birth_date is not null order by birth_date, internal_id loop
    if c_date is not null and k.birth_date - c_date > 3 then
      v := app_derive_lambing(p_dam, v_farm, c_date, c_n, c_sire, array_to_string(c_names, ', '));
      if v is not null then keep := keep || v; end if;
      c_date := null; c_n := 0; c_sire := null; c_names := '{}';
    end if;
    if c_date is null then c_date := k.birth_date; end if;
    c_n := c_n + 1; c_sire := coalesce(c_sire, k.sire_id); c_names := c_names || k.label;
  end loop;
  if c_date is not null then
    v := app_derive_lambing(p_dam, v_farm, c_date, c_n, c_sire, array_to_string(c_names, ', '));
    if v is not null then keep := keep || v; end if;
  end if;
  delete from repro_events where ewe_id = p_dam and type = 'lambing' and derived and not (id = any(keep));
end $$;
create or replace function app_animal_lambing_sync() returns trigger language plpgsql as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then perform app_sync_lambings(old.dam_id); end if;
  if tg_op in ('INSERT', 'UPDATE') and (tg_op = 'INSERT' or new.dam_id is distinct from old.dam_id) then perform app_sync_lambings(new.dam_id); end if;
  return null;
end $$;
drop trigger if exists animals_lambing_sync on animals;
create trigger animals_lambing_sync after insert or delete or update of dam_id, birth_date, sire_id, name, internal_id on animals
  for each row execute function app_animal_lambing_sync();
create or replace function app_manual_lambing_sync() returns trigger language plpgsql as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then perform app_sync_lambings(old.ewe_id); end if;
  if tg_op in ('INSERT', 'UPDATE') then perform app_sync_lambings(new.ewe_id); end if;
  return null;
end $$;
drop trigger if exists repro_manual_lambing_ins on repro_events;
drop trigger if exists repro_manual_lambing_upd on repro_events;
drop trigger if exists repro_manual_lambing_del on repro_events;
create trigger repro_manual_lambing_ins after insert on repro_events for each row when (new.type = 'lambing' and not new.derived) execute function app_manual_lambing_sync();
create trigger repro_manual_lambing_upd after update of date, type, ewe_id on repro_events for each row when (not new.derived and (new.type = 'lambing' or old.type = 'lambing')) execute function app_manual_lambing_sync();
create trigger repro_manual_lambing_del after delete on repro_events for each row when (old.type = 'lambing' and not old.derived) execute function app_manual_lambing_sync();
-- Rattrapage unique (au démarrage) : contexte « lambing_sync », limité à la lecture des animaux et aux mises bas déduites.
drop policy if exists p_lambing_sync on animals;
create policy p_lambing_sync on animals for select using (current_setting('app.ctx', true) = 'lambing_sync');
drop policy if exists p_lambing_sync on repro_events;
create policy p_lambing_sync on repro_events for all using (current_setting('app.ctx', true) = 'lambing_sync') with check (current_setting('app.ctx', true) = 'lambing_sync' and derived);
