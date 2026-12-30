-- Ejecutar solo en un proyecto Supabase de prueba aprobado.
-- Crear las cuentas en Auth y asignar roles desde el panel SQL con una cuenta administrativa.
create table public.people (
  id uuid primary key references auth.users(id),
  name text not null check (length(trim(name)) > 0),
  administrator boolean not null default false,
  weigher boolean not null default false,
  recorder boolean not null default false,
  active boolean not null default true
);

create table public.materials (
  name text primary key,
  discount_percent numeric(5,2) not null default 0 check (discount_percent between 0 and 100),
  price_kg numeric(14,2) check (price_kg >= 0),
  featured boolean not null default true
);

create table public.sites (
  name text primary key,
  active boolean not null default true
);

create table public.tares (
  name text primary key,
  kg numeric(14,2) not null check (kg > 0)
);

create table public.weighings (
  id uuid primary key default gen_random_uuid(),
  material text not null references public.materials(name),
  gross_kg numeric(14,2) not null check (gross_kg > 0),
  discount_kg numeric(14,2) not null check (discount_kg >= 0),
  net_kg numeric(14,2) generated always as (gross_kg-discount_kg) stored,
  price_kg numeric(14,2),
  total_cop numeric(16,2) generated always as ((gross_kg-discount_kg)*price_kg) stored,
  site text not null references public.sites(name),
  weighed_by uuid not null references public.people(id),
  recorded_by uuid not null default auth.uid() references public.people(id),
  recorded_at timestamptz not null default now(),
  provider text,
  detail text,
  check (gross_kg > discount_kg),
  check (price_kg is null or price_kg >= 0)
);

create table public.weighing_history (
  id bigint generated always as identity primary key,
  weighing_id uuid not null references public.weighings(id),
  old_value jsonb not null,
  new_value jsonb not null,
  reason text not null check (length(trim(reason)) > 0),
  changed_by uuid not null references public.people(id),
  changed_at timestamptz not null default now()
);

create function public.is_admin() returns boolean language sql stable security definer set search_path = ''
as $$ select exists(select 1 from public.people where id=auth.uid() and administrator and active) $$;
create function public.is_operator() returns boolean language sql stable security definer set search_path = ''
as $$ select exists(select 1 from public.people where id=auth.uid() and (weigher or recorder) and active) $$;
create function public.is_recorder() returns boolean language sql stable security definer set search_path = ''
as $$ select exists(select 1 from public.people where id=auth.uid() and recorder and active) $$;

create function public.insert_weighing(
  p_material text, p_gross numeric, p_discount numeric, p_site text,
  p_weighed_by uuid, p_provider text default null, p_detail text default null
) returns uuid language plpgsql security definer set search_path = ''
as $$
declare v_price numeric; v_id uuid;
begin
  if not (public.is_admin() or public.is_operator()) then raise exception 'Sin permiso'; end if;
  if p_weighed_by <> auth.uid() and not (public.is_admin() or public.is_recorder()) then raise exception 'Sin permiso para indicar otro pesador'; end if;
  if not exists(select 1 from public.people where id=p_weighed_by and active and (weigher or administrator)) then raise exception 'Pesador no autorizado'; end if;
  if not exists(select 1 from public.sites where name=p_site and active) then raise exception 'Sede no válida'; end if;
  select price_kg into v_price from public.materials where name=p_material;
  insert into public.weighings(material,gross_kg,discount_kg,price_kg,site,weighed_by,recorded_by,provider,detail)
  values(p_material,p_gross,p_discount,v_price,p_site,p_weighed_by,auth.uid(),p_provider,p_detail)
  returning id into v_id;
  return v_id;
end $$;

create function public.correct_weighing(
  p_id uuid, p_material text, p_gross numeric, p_discount numeric,
  p_site text, p_weighed_by uuid, p_reason text
) returns void language plpgsql security definer set search_path = ''
as $$
declare v_old public.weighings; v_new public.weighings;
begin
  if not public.is_admin() then raise exception 'Sin permiso'; end if;
  if length(trim(coalesce(p_reason,'')))=0 then raise exception 'Motivo obligatorio'; end if;
  select * into v_old from public.weighings where id=p_id for update;
  if not found then raise exception 'Pesaje no encontrado'; end if;
  if not exists(select 1 from public.people where id=p_weighed_by and active and (weigher or administrator)) then raise exception 'Pesador no autorizado'; end if;
  if not exists(select 1 from public.sites where name=p_site and active) then raise exception 'Sede no válida'; end if;
  update public.weighings set material=p_material,gross_kg=p_gross,discount_kg=p_discount,
    site=p_site,weighed_by=p_weighed_by
  where id=p_id returning * into v_new;
  insert into public.weighing_history(weighing_id,old_value,new_value,reason,changed_by)
  values(p_id,to_jsonb(v_old),to_jsonb(v_new),p_reason,auth.uid());
end $$;

alter table public.people enable row level security;
alter table public.materials enable row level security;
alter table public.sites enable row level security;
alter table public.weighings enable row level security;
alter table public.weighing_history enable row level security;
create policy people_read on public.people for select to authenticated using (public.is_admin() or (active and (weigher or administrator) and public.is_operator()) or id=auth.uid());
create policy people_admin on public.people for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy materials_read on public.materials for select to authenticated using (public.is_admin() or public.is_operator());
create policy materials_admin on public.materials for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy sites_read on public.sites for select to authenticated using (public.is_admin() or public.is_operator());
create policy sites_admin on public.sites for all to authenticated using (public.is_admin()) with check (public.is_admin());
alter table public.tares enable row level security;
create policy tares_read on public.tares for select to authenticated using (public.is_admin() or public.is_operator());
create policy tares_admin on public.tares for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy weighings_read on public.weighings for select to authenticated using (public.is_admin() or recorded_by=auth.uid() or weighed_by=auth.uid());
create policy history_read on public.weighing_history for select to authenticated using (public.is_admin());
revoke all on public.weighings,public.weighing_history from anon,authenticated;
grant select on public.weighings,public.weighing_history to authenticated;
grant select,insert,update on public.people,public.materials,public.sites to authenticated;
grant select,insert,update,delete on public.materials,public.tares to authenticated;
grant select on public.tares to authenticated;
grant delete on public.sites to authenticated;
revoke all on public.people,public.materials,public.sites,public.tares from anon;
revoke all on function public.insert_weighing(text,numeric,numeric,text,uuid,text,text) from public;
revoke all on function public.correct_weighing(uuid,text,numeric,numeric,text,uuid,text) from public;
grant execute on function public.insert_weighing(text,numeric,numeric,text,uuid,text,text) to authenticated;
grant execute on function public.correct_weighing(uuid,text,numeric,numeric,text,uuid,text) to authenticated;
