-- Corrección de perfiles cuando los usuarios de Auth se crearon manualmente
-- en el Dashboard sin user_metadata. Ejecutar en Supabase → SQL Editor → Run.
-- Crea perfiles faltantes para TODOS los usuarios de Auth y asigna roles por correo.

-- 1) Crear perfil faltante para cualquier usuario de Auth que no tenga fila en profiles
insert into public.profiles (id, username, nombre, rol, persona_id, email)
select
  u.id,
  coalesce(nullif(lower(u.raw_user_meta_data->>'username'), ''), split_part(u.email, '@', 1)),
  coalesce(nullif(u.raw_user_meta_data->>'nombre', ''), split_part(u.email, '@', 1)),
  case when lower(u.email) = 'sasy_148@hotmail.com' then 'PATRIMONIAL' else 'CHOFER' end,
  case when lower(u.email) like '80296294@%'
       then (select id from public.people where dni = '80296294' limit 1)
       else null end,
  lower(u.email)
from auth.users u
where not exists (select 1 from public.profiles p where p.id = u.id)
on conflict (id) do nothing;

-- 2) Chofer: vincular con people.dni = 80296294
update public.profiles p set
  username = 'manzoni',
  nombre = 'PEREZ QUINTANO, MANZONI',
  rol = 'CHOFER',
  persona_id = (select id from public.people where dni = '80296294' limit 1),
  email = lower(u.email)
from auth.users u
where p.id = u.id and lower(u.email) = '80296294@huancavelica.edu.pe';

-- 3) Control Patrimonial
update public.profiles p set
  username = 'patrimonial',
  nombre = 'CONTROL PATRIMONIAL',
  rol = 'PATRIMONIAL',
  persona_id = null,
  email = lower(u.email)
from auth.users u
where p.id = u.id and lower(u.email) = 'sasy_148@hotmail.com';

-- 3b) Normalizar cualquier rol inválido (ej. "elegir") a CHOFER
update public.profiles
set rol = case
  when upper(rol) = 'PATRIMONIAL' then 'PATRIMONIAL'
  when upper(rol) = 'ADMIN' then 'ADMIN'
  else 'CHOFER'
end
where upper(coalesce(rol, '')) not in ('CHOFER', 'PATRIMONIAL', 'ADMIN');

-- 4) Correos de destino de las notificaciones
update public.settings set value = '80296294@huancavelica.edu.pe' where key = 'email_chofer';
update public.settings set value = 'sasy_148@hotmail.com' where key = 'email_patrimonial';

-- 5) Diagnóstico / verificación final
select p.id, p.username, p.nombre, p.rol, p.persona_id, u.email, u.email_confirmed_at
from auth.users u
left join public.profiles p on p.id = u.id
order by u.created_at;
