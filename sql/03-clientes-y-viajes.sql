-- Actualización del esquema 01. Ejecutar una vez como propietario.
begin;

create function public.is_active_staff() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select from public.people where id = auth.uid() and active)
$$;
revoke all on function public.is_active_staff() from public, anon;
grant execute on function public.is_active_staff() to authenticated;

create table public.clients (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> ''),
  kind text not null check (kind in ('persona','empresa')),
  phone text, document text, notes text,
  active boolean not null default true
);

create table public.trips (
  id uuid primary key,
  client_id uuid not null references public.clients,
  operation text not null check (operation in ('compra','venta')),
  site text not null references public.sites,
  responsible_id uuid not null references public.people,
  recorded_by uuid not null references public.people,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text generated always as
    (case when finished_at is null then 'abierto' else 'finalizado' end) stored,
  check (finished_at is null or finished_at >= started_at)
);
create index trips_client_start on public.trips(client_id, started_at desc);
alter table public.weighings add column trip_id uuid references public.trips;
create index weighings_trip on public.weighings(trip_id, recorded_at);

alter table public.clients enable row level security;
alter table public.trips enable row level security;
revoke all on public.clients, public.trips from public, anon, authenticated;
grant select, insert on public.clients to authenticated;
grant update(name,kind,phone,document,notes,active) on public.clients to authenticated;
grant select on public.trips to authenticated;
create policy clients_staff on public.clients for all to authenticated
  using (public.is_active_staff()) with check (public.is_active_staff());
create policy trips_read on public.trips for select to authenticated using (public.is_active_staff());

create policy materials_staff on public.materials for all to authenticated
  using (public.is_active_staff()) with check (public.is_active_staff());
create policy tares_staff on public.tares for all to authenticated
  using (public.is_active_staff()) with check (public.is_active_staff());
create policy sites_staff_read on public.sites for select to authenticated using (public.is_active_staff());
-- Los nombres de trabajadores inactivos también identifican el historial.
create policy people_staff_read on public.people for select to authenticated using (public.is_active_staff());
drop policy weighings_read on public.weighings;
create policy weighings_read on public.weighings for select to authenticated using (public.is_active_staff());

-- El identificador lo genera el navegador ANTES del envío y lo reutiliza al reintentar.
create function public.start_trip(p_id uuid,p_client uuid,p_operation text,p_site text,p_responsible uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare t public.trips;
begin
  if not public.is_active_staff() then raise exception 'Se requiere una cuenta activa'; end if;
  if not exists (select from public.trips where id=p_id) then
    if not exists(select from public.clients where id=p_client and active for share)
      then raise exception 'Cliente inactivo o inexistente'; end if;
    if not exists(select from public.sites where name=p_site and active for share)
      then raise exception 'Sede inactiva o inexistente'; end if;
    if not exists(select from public.people where id=p_responsible and active for share)
      then raise exception 'Trabajador inactivo o inexistente'; end if;
    insert into public.trips(id,client_id,operation,site,responsible_id,recorded_by)
    values(p_id,p_client,p_operation,p_site,p_responsible,auth.uid()) on conflict (id) do nothing;
  end if;
  select * into strict t from public.trips where id=p_id;
  if row(t.client_id,t.operation,t.site,t.responsible_id,t.recorded_by) is distinct from
     row(p_client,p_operation,p_site,p_responsible,auth.uid()) then raise exception 'Identificador de viaje en uso'; end if;
  return t.id;
end $$;

create function public.add_trip_weighing(p_id uuid,p_trip uuid,p_material text,p_gross numeric,p_discount numeric,p_detail text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare t public.trips; w public.weighings; price numeric;
begin
  if not public.is_active_staff() then raise exception 'Se requiere una cuenta activa'; end if;
  -- El cierre y las altas toman el mismo bloqueo hasta terminar su transacción.
  select * into strict t from public.trips where id=p_trip for update;
  select * into w from public.weighings where id=p_id;
  if found then
    if row(w.trip_id,w.material,w.gross_kg,w.discount_kg,w.detail,w.recorded_by) is distinct from
       row(p_trip,p_material,p_gross,p_discount,p_detail,auth.uid()) then raise exception 'Identificador de pesaje en uso'; end if;
    return w.id;
  end if;
  if t.finished_at is not null then raise exception 'El viaje está finalizado'; end if;
  select price_kg into strict price from public.materials where name=p_material;
  insert into public.weighings(id,trip_id,material,gross_kg,discount_kg,detail,price_kg,site,weighed_by,recorded_by)
  values(p_id,t.id,p_material,p_gross,p_discount,p_detail,price,t.site,t.responsible_id,auth.uid());
  return p_id;
end $$;

create function public.finish_trip(p_trip uuid) returns uuid language plpgsql security definer set search_path = '' as $$
declare t public.trips;
begin
  if not public.is_active_staff() then raise exception 'Se requiere una cuenta activa'; end if;
  select * into strict t from public.trips where id=p_trip for update;
  if t.finished_at is null then
    update public.trips set finished_at=clock_timestamp() where id=t.id;
  end if;
  return t.id;
end $$;

-- Conservar la corrección administrativa con motivo, auditoría y precio histórico.
create or replace function public.correct_weighing(
  p_id uuid,p_material text,p_gross numeric,p_discount numeric,p_site text,p_weighed_by uuid,p_reason text
) returns void language plpgsql security definer set search_path = '' as $$
declare old_row public.weighings; new_row public.weighings;
begin
  if not public.is_admin() then raise exception 'Solo un administrador puede corregir pesajes'; end if;
  if nullif(btrim(p_reason),'') is null then raise exception 'Motivo obligatorio'; end if;
  select * into strict old_row from public.weighings where id=p_id for update;
  if old_row.trip_id is not null and (p_site,p_weighed_by) is distinct from (old_row.site,old_row.weighed_by)
    then raise exception 'La sede y el responsable corresponden al viaje'; end if;
  if p_site is distinct from old_row.site and not exists(select from public.sites where name=p_site and active)
    then raise exception 'Sede no válida'; end if;
  if p_weighed_by is distinct from old_row.weighed_by and not exists(select from public.people where id=p_weighed_by and active)
    then raise exception 'Trabajador no válido'; end if;
  update public.weighings set material=p_material,gross_kg=p_gross,discount_kg=p_discount,site=p_site,weighed_by=p_weighed_by
  where id=p_id returning * into new_row;
  insert into public.weighing_history(weighing_id,old_value,new_value,reason,changed_by)
  values(p_id,to_jsonb(old_row),to_jsonb(new_row),p_reason,auth.uid());
end $$;

revoke execute on function public.insert_weighing(text,numeric,numeric,text,uuid,text,text) from public,anon,authenticated;
revoke all on function public.start_trip(uuid,uuid,text,text,uuid), public.add_trip_weighing(uuid,uuid,text,numeric,numeric,text),
  public.finish_trip(uuid), public.correct_weighing(uuid,text,numeric,numeric,text,uuid,text) from public,anon;
grant execute on function public.start_trip(uuid,uuid,text,text,uuid), public.add_trip_weighing(uuid,uuid,text,numeric,numeric,text),
  public.finish_trip(uuid), public.correct_weighing(uuid,text,numeric,numeric,text,uuid,text) to authenticated;
notify pgrst, 'reload schema';
commit;
