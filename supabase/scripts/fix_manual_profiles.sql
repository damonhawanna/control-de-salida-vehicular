-- Corrección de perfiles cuando los usuarios de Auth se crearon manualmente
-- en el Dashboard sin user_metadata. Ejecutar en Supabase → SQL Editor → Run.
-- NO incluye comandos de PowerShell ni de terminal.

-- Perfil del chofer (vincula con people.dni = 80296294)
insert into public.profiles (id, username, nombre, rol, persona_id, email)
select u.id, 'manzoni', 'PEREZ QUINTANO, MANZONI', 'CHOFER',
       (select id from public.people where dni = '80296294' limit 1), u.email
from auth.users u
where u.email = '80296294@huancavelica.edu.pe'
  and not exists (select 1 from public.profiles p where p.id = u.id);

update public.profiles set
  username = 'manzoni',
  nombre = 'PEREZ QUINTANO, MANZONI',
  rol = 'CHOFER',
  persona_id = (select id from public.people where dni = '80296294' limit 1),
  email = '80296294@huancavelica.edu.pe'
where id in (select id from auth.users where email = '80296294@huancavelica.edu.pe');

-- Perfil de Control Patrimonial
insert into public.profiles (id, username, nombre, rol, persona_id, email)
select u.id, 'patrimonial', 'CONTROL PATRIMONIAL', 'PATRIMONIAL', null, u.email
from auth.users u
where u.email = 'sasy_148@hotmail.com'
  and not exists (select 1 from public.profiles p where p.id = u.id);

update public.profiles set
  username = 'patrimonial',
  nombre = 'CONTROL PATRIMONIAL',
  rol = 'PATRIMONIAL',
  persona_id = null,
  email = 'sasy_148@hotmail.com'
where id in (select id from auth.users where email = 'sasy_148@hotmail.com');

-- Correos de destino de las notificaciones
update public.settings set value = '80296294@huancavelica.edu.pe' where key = 'email_chofer';
update public.settings set value = 'sasy_148@hotmail.com' where key = 'email_patrimonial';

-- Verificación: debe mostrar 1 CHOFER con persona_id = 1 y 1 PATRIMONIAL
select id, username, nombre, rol, persona_id, email from public.profiles;
