-- =====================================================
-- ParkSaathi database schema
-- =====================================================

-- ---------- TABLES ----------

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  role text not null default 'driver' check (role in ('driver','verifier','admin')),
  created_at timestamptz not null default now()
);

create table public.parking_areas (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  address text,
  locality text,
  latitude double precision not null,
  longitude double precision not null,
  total_capacity integer not null check (total_capacity >= 0),
  available_spaces integer,
  vehicle_types text[] not null default '{car,two-wheeler}',
  parking_restrictions text,
  verification_status text not null default 'pending'
    check (verification_status in ('pending','verified','rejected')),
  availability_status text not null default 'unknown'
    check (availability_status in ('available','limited','full','unavailable','unknown')),
  last_verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint spaces_valid check (
    available_spaces is null
    or (available_spaces >= 0 and available_spaces <= total_capacity)
  )
);

create table public.parking_reports (
  id uuid primary key default gen_random_uuid(),
  parking_area_id uuid not null references public.parking_areas(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  report_type text not null check (report_type in (
    'available','partially_occupied','full','blocked',
    'incorrect_info','restriction_problem')),
  reported_available_spaces integer check (reported_available_spaces is null or reported_available_spaces >= 0),
  description text check (description is null or char_length(description) <= 500),
  review_status text not null default 'pending'
    check (review_status in ('pending','approved','rejected','flagged')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id)
);

create table public.parking_verifications (
  id uuid primary key default gen_random_uuid(),
  parking_area_id uuid not null references public.parking_areas(id) on delete cascade,
  verifier_id uuid not null references auth.users(id),
  verification_result text not null check (verification_result in ('verified','rejected','needs_update')),
  verified_capacity integer check (verified_capacity is null or verified_capacity >= 0),
  verified_available_spaces integer check (verified_available_spaces is null or verified_available_spaces >= 0),
  notes text,
  created_at timestamptz not null default now()
);

create index on public.parking_reports (parking_area_id, created_at desc);
create index on public.parking_areas (verification_status);

-- ---------- AUTO-CREATE PROFILE ON SIGNUP ----------

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name)
  values (new.id, new.raw_user_meta_data->>'full_name');
  return new;
end; $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- AUTO-UPDATE updated_at ----------

create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end; $$;

create trigger parking_areas_updated
  before update on public.parking_areas
  for each row execute function public.set_updated_at();

-- ---------- ROLE HELPER FUNCTIONS ----------

create or replace function public.is_admin()
returns boolean language sql security definer stable set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role = 'admin');
$$;

create or replace function public.is_staff()
returns boolean language sql security definer stable set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role in ('admin','verifier'));
$$;

-- ---------- ROW LEVEL SECURITY ----------

alter table public.profiles enable row level security;
alter table public.parking_areas enable row level security;
alter table public.parking_reports enable row level security;
alter table public.parking_verifications enable row level security;

-- profiles: you can read your own; admins read all. Nobody can change their own role.
create policy "read own profile" on public.profiles
  for select using (id = auth.uid() or public.is_admin());

-- parking_areas: public sees verified only; staff see everything; only admins write
create policy "public read verified areas" on public.parking_areas
  for select using (verification_status = 'verified' or public.is_staff());
create policy "admin insert areas" on public.parking_areas
  for insert with check (public.is_admin());
create policy "staff update areas" on public.parking_areas
  for update using (public.is_staff()) with check (public.is_staff());
create policy "admin delete areas" on public.parking_areas
  for delete using (public.is_admin());

-- parking_reports: anyone can submit a PENDING report; only staff read/review
create policy "anyone submit report" on public.parking_reports
  for insert with check (
    review_status = 'pending'
    and (user_id is null or user_id = auth.uid())
  );
create policy "staff read reports" on public.parking_reports
  for select using (public.is_staff());
create policy "staff review reports" on public.parking_reports
  for update using (public.is_staff()) with check (public.is_staff());

-- parking_verifications: staff only
create policy "staff read verifications" on public.parking_verifications
  for select using (public.is_staff());
create policy "staff add verifications" on public.parking_verifications
  for insert with check (public.is_staff() and verifier_id = auth.uid());

-- ---------- DEMO SEED DATA ----------
-- WARNING: these are PLACEHOLDER locations for demo only.
-- Replace with real, physically verified locations for the pilot.
-- Label them as "demo data" in your presentation.

insert into public.parking_areas
 (name, locality, address, latitude, longitude, total_capacity, available_spaces,
  vehicle_types, parking_restrictions, verification_status, availability_status, last_verified_at)
values
 ('Demo Lane A - Sitabuldi', 'Sitabuldi', 'Side lane near Sitabuldi main road (demo)', 21.1458, 79.0882, 20, 12, '{car,two-wheeler}', 'No parking after 9 PM', 'verified', 'available', now()),
 ('Demo Lane B - Dharampeth', 'Dharampeth', 'Side lane near Dharampeth (demo)', 21.1362, 79.0624, 15, 3, '{two-wheeler}', 'Two-wheelers only', 'verified', 'limited', now()),
 ('Demo Lane C - Sadar', 'Sadar', 'Side lane near Sadar (demo)', 21.1600, 79.0850, 10, 0, '{car}', 'Cars only, narrow entry', 'verified', 'full', now());