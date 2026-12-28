-- Datos base del sistema (idempotente). No contiene usuarios de Auth:
-- los crea supabase/scripts/seed_auth.mjs o el Dashboard de Supabase.

insert into public.vehicles (placa, marca, modelo, color, codigo_patrimonial, ubicacion_fisica, detalle_bien, activo)
values ('EGU-410', 'VOLKSWAGEN', 'AMAROK', 'ROJO', '67825000 - 0002', 'CONTROL PATRIMONIAL',
        'CAMIONETA: VOLKSWAGEN AMAROK, COLOR ROJO', true)
on conflict (placa) do nothing;

insert into public.people (nombres, dni, cargo, codigo_modular, licencia_nro, licencia_clase, celular, rol, activo)
values ('PEREZ QUINTANO, MANZONI', '80296294', 'CHOFER / CONDUCTOR', '80296294',
        'P80296294', 'AIIIc', '', 'CONDUCTOR', true)
on conflict (dni) do nothing;

insert into public.settings (key, value) values
  ('anio_texto', '"AÑO DE LA RECUPERACIÓN Y CONSOLIDACIÓN DE LA ECONOMÍA PERUANA"'),
  ('memo_texto', 'GOB.REG.HVCA/DREH/UGEL-CH.'),
  ('distrito', 'CHURCAMPA'),
  ('provincia', 'TAYACAJA'),
  ('region', 'HUANCAVELICA'),
  ('email_patrimonial', 'controlpatrimonial@ugelchurcampa.gob.pe'),
  ('email_chofer', 'chofer@ugelchurcampa.gob.pe'),
  ('gps_retencion_dias', '90')
on conflict (key) do nothing;
