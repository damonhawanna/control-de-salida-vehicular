-- =============================================================================
-- UGEL Churcampa · Control de Salida Vehicular (Amarok EGU-410)
-- Backend Supabase BaaS: esquema, RLS por rol, máquina de estados, auditoría,
-- Realtime y Storage para documentos cerrados.
-- =============================================================================

create extension if not exists pgcrypto;

-- ----------------------------- Catálogos -----------------------------------
create table if not exists public.vehicles (
  id bigint generated always as identity primary key,
  placa text not null unique,
  marca text,
  modelo text,
  color text,
  codigo_patrimonial text,
  ubicacion_fisica text,
  detalle_bien text,
  activo boolean not null default true
);

create table if not exists public.people (
  id bigint generated always as identity primary key,
  nombres text not null,
  dni text unique,
  cargo text,
  codigo_modular text,
  licencia_nro text,
  licencia_clase text,
  celular text,
  rol text not null default 'CONDUCTOR' check (rol in ('CONDUCTOR', 'SOLICITANTE', 'OTRO')),
  activo boolean not null default true
);

create table if not exists public.settings (
  key text primary key,
  value text
);

-- Perfil de cada usuario de Supabase Auth
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text unique not null,
  nombre text not null,
  rol text not null default 'CHOFER' check (rol in ('CHOFER', 'PATRIMONIAL', 'ADMIN')),
  persona_id bigint references public.people(id),
  email text,
  activo boolean not null default true,
  created_at timestamptz not null default now()
);

-- -------------------------- Pases de salida --------------------------------
create table if not exists public.authorizations (
  id bigint generated always as identity primary key,
  numero integer not null,
  anio integer not null,
  fecha date not null default current_date,
  anio_texto text,
  memo_nro text,
  memo_texto text,
  vehicle_id bigint not null references public.vehicles(id),
  conductor_id bigint references public.people(id),
  solicitante_nombre text,
  solicitante_cargo text,
  motivo text,
  distrito text,
  provincia text,
  region text,
  lugar_destino text,
  celular_chofer text,
  km_salida integer,
  km_llegada integer,
  hora_salida text,
  hora_devolucion text,
  fecha_devolucion date,
  observaciones_devolucion text,
  extintor_salida boolean not null default false,
  extintor_devolucion boolean not null default false,
  tarjeta_propiedad_salida boolean not null default false,
  tarjeta_propiedad_devolucion boolean not null default false,
  llave_ruedas_gato_salida boolean not null default false,
  llave_ruedas_gato_devolucion boolean not null default false,
  llave_contacto_salida boolean not null default false,
  llave_contacto_devolucion boolean not null default false,
  estado text not null default 'SOLICITADA'
    check (estado in ('SOLICITADA','PENDIENTE','AUTORIZADA','EN_CURSO','DEVUELTA','CERRADA','RECHAZADA','ANULADA')),
  solicitado_por uuid references public.profiles(id),
  autorizado_por uuid references public.profiles(id),
  autorizado_at timestamptz,
  autorizacion_obs text,
  rechazado_motivo text,
  iniciado_at timestamptz,
  gps_consent_at timestamptz,
  cerrado_por uuid references public.profiles(id),
  cerrado_at timestamptz,
  conformacion_obs text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (numero, anio)
);

create index if not exists idx_auth_estado on public.authorizations(estado);
create index if not exists idx_auth_solicitado on public.authorizations(solicitado_por);
create index if not exists idx_auth_conductor on public.authorizations(conductor_id);

-- ------------------------- Trazabilidad y GPS ------------------------------
create table if not exists public.audit_log (
  id bigint generated always as identity primary key,
  auth_id bigint not null references public.authorizations(id),
  user_id uuid references public.profiles(id),
  action text not null,
  from_estado text,
  to_estado text,
  detalle text,
  created_at timestamptz not null default now()
);
create index if not exists idx_audit_auth on public.audit_log(auth_id, id);

create table if not exists public.notifications (
  id bigint generated always as identity primary key,
  auth_id bigint references public.authorizations(id),
  destinatario text,
  asunto text,
  estado text not null check (estado in ('ENVIADO', 'PENDIENTE', 'ERROR')),
  error text,
  created_at timestamptz not null default now()
);

create table if not exists public.track_points (
  id bigint generated always as identity primary key,
  auth_id bigint not null references public.authorizations(id),
  lat double precision not null check (lat between -90 and 90),
  lon double precision not null check (lon between -180 and 180),
  accuracy real,
  speed real,
  captured_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists idx_track_auth on public.track_points(auth_id, id);

create table if not exists public.documentos (
  id bigint generated always as identity primary key,
  auth_id bigint not null unique references public.authorizations(id),
  html text not null,
  sha256 text not null,
  storage_path text,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id)
);

-- -------------------------- Funciones helper -------------------------------
create or replace function public.mi_rol()
returns text language sql stable security definer set search_path = public as $$
  select rol from public.profiles where id = auth.uid();
$$;

create or replace function public.mi_persona_id()
returns bigint language sql stable security definer set search_path = public as $$
  select persona_id from public.profiles where id = auth.uid();
$$;

create or replace function public.es_dueno(p_auth_id bigint)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.authorizations a
    where a.id = p_auth_id
      and (
        public.mi_rol() in ('PATRIMONIAL', 'ADMIN')
        or a.solicitado_por = auth.uid()
        or a.conductor_id = public.mi_persona_id()
      )
  );
$$;

-- Numeración correlativa concurrente por año
create or replace function public.siguiente_numero(p_anio integer)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  perform pg_advisory_xact_lock(hashtext('auth-numero-' || p_anio));
  select coalesce(max(numero), 0) + 1 into n
  from public.authorizations where anio = p_anio;
  return n;
end;
$$;

-- Crea el perfil automáticamente al registrarse / crear un usuario en Auth
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_rol text := upper(coalesce(meta->>'rol', 'CHOFER'));
  v_nombre text := coalesce(nullif(meta->>'nombre', ''), split_part(new.email, '@', 1));
  v_username text := coalesce(nullif(lower(meta->>'username'), ''), split_part(new.email, '@', 1));
  v_persona bigint := null;
begin
  if (meta->>'persona_id') ~ '^[0-9]+$' then
    v_persona := (meta->>'persona_id')::bigint;
  end if;
  if v_rol in ('CHOFER', 'PATRIMONIAL', 'ADMIN') then
    null;
  else
    v_rol := 'CHOFER'; -- "elegir" u otros valores quedan como CHOFER
  end if;
  insert into public.profiles (id, username, nombre, rol, persona_id, email)
  values (new.id, v_username, v_nombre, v_rol, v_persona, new.email)
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------- Máquina de estados y auditoría ---------------------
create or replace function public.authorizations_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_rol text := public.mi_rol();
begin
  -- Documentos cerrados / anulados son inmutables
  if old.estado in ('CERRADA', 'ANULADA') then
    raise exception 'Un pase CERRADA o ANULADA no puede modificarse';
  end if;

  if new.updated_at is null then
    new.updated_at := now();
  end if;

  -- Edición de campos sin cambio de estado: solo Patrimonial/Admin puede rectificar
  if new.estado = old.estado then
    if v_rol not in ('PATRIMONIAL', 'ADMIN') then
      raise exception 'Solo Control Patrimonial puede editar un pase sin cambiar su estado';
    end if;
    return new;
  end if;

  -- Transiciones permitidas y rol requerido
  if new.estado in ('AUTORIZADA', 'RECHAZADA', 'CERRADA')
     and v_rol not in ('PATRIMONIAL', 'ADMIN') then
    raise exception 'Solo Control Patrimonial puede autorizar, rechazar o cerrar';
  end if;

  if new.estado = 'ANULADA' and v_rol not in ('PATRIMONIAL', 'ADMIN') then
    raise exception 'Solo Control Patrimonial puede anular';
  end if;

  if new.estado = 'EN_CURSO' then
    if old.estado <> 'AUTORIZADA' or v_rol not in ('CHOFER', 'ADMIN') then
      raise exception 'Solo el chofer puede iniciar una salida autorizada';
    end if;
    if new.gps_consent_at is null then
      raise exception 'Se requiere consentimiento GPS antes de iniciar la salida';
    end if;
  end if;

  if new.estado = 'DEVUELTA' then
    if old.estado <> 'EN_CURSO' or v_rol not in ('CHOFER', 'ADMIN') then
      raise exception 'Solo el chofer puede registrar el retorno de una salida en curso';
    end if;
  end if;

  if new.estado = 'CERRADA' then
    if old.estado <> 'DEVUELTA' then
      raise exception 'El pase debe estar DEVUELTA antes de cerrarse';
    end if;
    if not exists (select 1 from public.documentos d where d.auth_id = new.id) then
      raise exception 'Debe congelarse el documento antes de cerrar el ciclo';
    end if;
  end if;

  if old.estado in ('SOLICITADA', 'PENDIENTE')
     and new.estado not in ('AUTORIZADA', 'RECHAZADA', 'ANULADA') then
    raise exception 'Transición inválida desde SOLICITADA';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_authorizations_guard on public.authorizations;
create trigger trg_authorizations_guard
  before update on public.authorizations
  for each row execute function public.authorizations_guard();

create or replace function public.audit_authorizations()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.audit_log (auth_id, user_id, action, from_estado, to_estado, created_at)
  values (
    new.id, auth.uid(),
    case when tg_op = 'INSERT' then 'SOLICITAR' else 'CAMBIAR_ESTADO' end,
    case when tg_op = 'UPDATE' then old.estado else null end,
    new.estado,
    now()
  );
  return new;
end;
$$;

drop trigger if exists trg_authorizations_audit on public.authorizations;
create trigger trg_authorizations_audit
  after insert or update of estado on public.authorizations
  for each row execute function public.audit_authorizations();

create or replace function public.documentos_immutable()
returns trigger language plpgsql as $$
begin
  -- Se permite asignar una sola vez la ruta de Storage del archivo ya congelado
  if old.storage_path is null and new.storage_path is not null
     and old.html = new.html and old.sha256 = new.sha256
     and old.auth_id = new.auth_id and old.created_at = new.created_at
     and old.created_by = new.created_by then
    return new;
  end if;
  raise exception 'El documento cerrado es inmutable';
end;
$$;

drop trigger if exists trg_documentos_immutable on public.documentos;
create trigger trg_documentos_immutable
  before update or delete on public.documentos
  for each row execute function public.documentos_immutable();

-- ------------------------------- RLS ---------------------------------------
alter table public.vehicles enable row level security;
alter table public.people enable row level security;
alter table public.settings enable row level security;
alter table public.profiles enable row level security;
alter table public.authorizations enable row level security;
alter table public.audit_log enable row level security;
alter table public.notifications enable row level security;
alter table public.track_points enable row level security;
alter table public.documentos enable row level security;

-- Catálogos: lectura para autenticados, escritura solo Patrimonial/Admin
drop policy if exists "catalogos_read" on public.vehicles;
create policy "catalogos_read" on public.vehicles for select to authenticated using (true);
drop policy if exists "catalogos_write" on public.vehicles;
create policy "catalogos_write" on public.vehicles for all to authenticated
  using (public.mi_rol() in ('PATRIMONIAL','ADMIN'))
  with check (public.mi_rol() in ('PATRIMONIAL','ADMIN'));

drop policy if exists "catalogos_read" on public.people;
create policy "catalogos_read" on public.people for select to authenticated using (true);
drop policy if exists "catalogos_write" on public.people;
create policy "catalogos_write" on public.people for all to authenticated
  using (public.mi_rol() in ('PATRIMONIAL','ADMIN'))
  with check (public.mi_rol() in ('PATRIMONIAL','ADMIN'));

drop policy if exists "settings_read" on public.settings;
create policy "settings_read" on public.settings for select to authenticated using (true);
drop policy if exists "settings_write" on public.settings;
create policy "settings_write" on public.settings for all to authenticated
  using (public.mi_rol() in ('PATRIMONIAL','ADMIN'))
  with check (public.mi_rol() in ('PATRIMONIAL','ADMIN'));

-- Perfiles: propio, o todos para Patrimonial/Admin
drop policy if exists "profiles_select" on public.profiles;
create policy "profiles_select" on public.profiles for select to authenticated
  using (id = auth.uid() or public.mi_rol() in ('PATRIMONIAL','ADMIN'));

-- Pases: chofer solo los suyos; patrimonial todos
drop policy if exists "auth_select" on public.authorizations;
create policy "auth_select" on public.authorizations for select to authenticated
  using (public.es_dueno(id));

drop policy if exists "auth_insert" on public.authorizations;
create policy "auth_insert" on public.authorizations for insert to authenticated
  with check (
    estado = 'SOLICITADA'
    and solicitado_por = auth.uid()
    and public.mi_rol() in ('CHOFER','ADMIN')
  );

drop policy if exists "auth_update" on public.authorizations;
create policy "auth_update" on public.authorizations for update to authenticated
  using (public.es_dueno(id))
  with check (public.es_dueno(id));

-- Bitácora: solo lectura, acorde al pase (escrita por trigger)
drop policy if exists "audit_select" on public.audit_log;
create policy "audit_select" on public.audit_log for select to authenticated
  using (public.es_dueno(auth_id));

-- Notificaciones: lectura según pase (escrita por Edge Function con service_role)
drop policy if exists "notif_select" on public.notifications;
create policy "notif_select" on public.notifications for select to authenticated
  using (auth_id is null or public.es_dueno(auth_id));

-- GPS: lectura según pase; inserción solo del chofer con viaje EN_CURSO
drop policy if exists "track_select" on public.track_points;
create policy "track_select" on public.track_points for select to authenticated
  using (public.es_dueno(auth_id));

drop policy if exists "track_insert" on public.track_points;
create policy "track_insert" on public.track_points for insert to authenticated
  with check (
    public.mi_rol() in ('CHOFER','ADMIN')
    and exists (
      select 1 from public.authorizations a
      where a.id = auth_id
        and a.estado = 'EN_CURSO'
        and (a.solicitado_por = auth.uid() or a.conductor_id = public.mi_persona_id())
    )
  );

-- Documento congelado: lectura según pase; inserción solo al conformar (DEVUELTA)
drop policy if exists "doc_select" on public.documentos;
create policy "doc_select" on public.documentos for select to authenticated
  using (public.es_dueno(auth_id));

drop policy if exists "doc_insert" on public.documentos;
create policy "doc_insert" on public.documentos for insert to authenticated
  with check (
    public.mi_rol() in ('PATRIMONIAL','ADMIN')
    and created_by = auth.uid()
    and exists (select 1 from public.authorizations a where a.id = auth_id and a.estado = 'DEVUELTA')
  );

-- Retención limitada de geolocalización (Ley N° 29733)
create or replace function public.purge_track_points_antiguos()
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_dias integer := coalesce(
    (select nullif(value, '')::integer from public.settings where key = 'gps_retencion_dias'), 90);
  v_borrados integer;
begin
  if public.mi_rol() not in ('PATRIMONIAL', 'ADMIN') then
    raise exception 'Solo Control Patrimonial puede depurar registros GPS';
  end if;
  delete from public.track_points
  where created_at < now() - make_interval(days => greatest(v_dias, 1));
  get diagnostics v_borrados = row_count;
  return v_borrados;
end;
$$;

revoke all on function public.purge_track_points_antiguos() from anon, authenticated;
grant execute on function public.purge_track_points_antiguos() to authenticated;

-- ------------------------------ Realtime -----------------------------------
do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'authorizations') then
    alter publication supabase_realtime add table public.authorizations;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'track_points') then
    alter publication supabase_realtime add table public.track_points;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications') then
    alter publication supabase_realtime add table public.notifications;
  end if;
end $$;

-- ------------------------------ Storage ------------------------------------
insert into storage.buckets (id, name, public, file_size_limit)
values ('pases-cerrados', 'pases-cerrados', false, 1048576)
on conflict (id) do nothing;

drop policy if exists "pases_storage_read" on storage.objects;
create policy "pases_storage_read" on storage.objects for select to authenticated
  using (
    bucket_id = 'pases-cerrados'
    and (storage.foldername(name))[1] ~ '^[0-9]+$'
    and public.es_dueno((storage.foldername(name))[1]::bigint)
  );

-- ----------------------------- Permisos -------------------------------------
-- En proyectos con Postgres 17 las tablas nuevas no reciben automáticamente
-- SELECT/INSERT/UPDATE/DELETE para los roles de la API. Las políticas RLS
-- anteriores siguen decidiendo qué fila puede ver o modificar cada usuario.
grant usage on schema public to authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;

alter default privileges in schema public
  grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public
  grant all on tables to service_role;
alter default privileges in schema public
  grant usage, select on sequences to authenticated, service_role;
