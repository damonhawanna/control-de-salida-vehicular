# Sistema de Control de Salida Vehicular (UGEL Churcampa)

Gestión del ciclo de vida completo de la **Autorización de Salida Oficial - Camioneta Amarok (EGU-410)**:
solicitud autollenada del chofer, autorización de Control Patrimonial, rastreo GPS desde el
celular, registro de retorno, notificaciones por correo y cierre documental inmutable con SHA-256.

## Arquitectura: Supabase BaaS directo + GitHub Pages

- **Código y migraciones:** `https://github.com/damonhawanna/control-de-salida-vehicular`
- **Sistema operativo (GitHub Pages):** `https://damonhawanna.github.io/control-de-salida-vehicular/`
  (`docs/index.html` + `docs/app-supabase.js`)
- **Demo pública sin conexión:** `https://damonhawanna.github.io/control-de-salida-vehicular/demo.html`
  - Usa **datos ficticios** guardados solo en el navegador; no contiene DNI, licencia ni celular reales.
- **Backend (Supabase):** Auth (usuarios y sesiones), Postgres + RLS (datos y reglas),
  PostgREST (API automática), Realtime (mapa y panel en vivo), Storage (pases cerrados) y
  Edge Function `notify` (correos y verificación de huella).

```
Navegador / PWA (GitHub Pages, HTTPS)
        │  Supabase JS SDK (clave anon pública, protegida por RLS)
        ▼
Supabase ── Auth ── Postgres/RLS ── Realtime ── Storage (pases-cerrados)
        └── Edge Function "notify" (service_role) ── Resend (correo)
```

> La clave `service_role` **nunca** se coloca en el frontend; solo se usa en la Edge Function
> y en el script local `supabase/scripts/seed_auth.mjs`.

### Versión local / legacy (conservada)

`app.py`, `db.py`, `mailer.py` y `templates/` mantienen la aplicación Flask + SQLite que
funciona en la PC local con `vehiculos.db` (archivo ignorado por Git). No se eliminó ni se
sobrescribió: sigue siendo útil como respaldo operativo y referencia del pase imprimible.

## Ciclo de vida del pase

```
SOLICITADA ──(Patrimonial autoriza)──▶ AUTORIZADA
     │                                     │
     └──(rechaza)──▶ RECHAZADA              │ (Chofer inicia salida + consentimiento GPS)
                                            ▼
                                        EN_CURSO  ──(Realtime / mapa en vivo)
                                            │
                      (Chofer regresa: hora llegada, km, accesorios, novedades)
                                            ▼
                                        DEVUELTA
                                            │
                         (Patrimonial valida y conforma)
                                            ▼
                                        CERRADA  ──▶ HTML inmutable + SHA-256 + Storage + auditoría
```

También existe `ANULADA` para pases cancelados antes del cierre (`CERRADA` y `ANULADA` son
inmutables: la base rechaza cualquier UPDATE/DELETE). El trigger `authorizations_guard()`
valida roles y transiciones; `audit_authorizations()` registra automáticamente cada cambio
en `audit_log`; `documentos_immutable()` protege la copia congelada.

## Roles y accesos iniciales

| Usuario (o correo) | Contraseña inicial | Rol | Permisos |
|---|---|---|---|
| `manzoni` → `chofer@ugelchurcampa.gob.pe` | `Amarok2026!` | `CHOFER` | Solicitar con autollenado, iniciar salida (consentimiento GPS), activar rastreo, registrar retorno; solo ve sus pases |
| `patrimonial` → `controlpatrimonial@ugelchurcampa.gob.pe` | `Patrimonio2026!` | `PATRIMONIAL` | Ver todos los pases, autorizar/rechazar, monitorear GPS, conformar/cerrar, anular, catálogos y configuración |

El login acepta el usuario corto (`manzoni`, `patrimonial`) o el correo completo. El trigger
`handle_new_user()` sincroniza `auth.users` con `public.profiles` leyendo `raw_user_meta_data`
(`rol`, `username`, `nombre`, `persona_id`). Para crear más usuarios, agréguelos en
**Supabase → Authentication → Users** con `user_metadata` equivalents, o cambie el `rol` en
`public.profiles` (`ADMIN` tiene acceso completo). Cambie las contraseñas antes de producción.

## Puesta en marcha en Supabase

1. **Crear el proyecto** en [supabase.com](https://supabase.com) (región South America / São Paulo recomendada).
2. **Ejecutar la migración** en *SQL Editor* (o con Supabase CLI `supabase db push`):
   - `supabase/migrations/20261228000000_init_control_vehicular.sql`
   - `supabase/seed.sql` (catálogo: Amarok EGU-410, chofer, textos y parámetros institucionales)
3. **Crear los usuarios de Auth** con la *service_role* key (no exponer en el navegador):

   ```powershell
   $env:SUPABASE_URL = "https://TU-PROYECTO.supabase.co"
   $env:SUPABASE_SERVICE_ROLE_KEY = "TU-SERVICE-ROLE-KEY"
   node supabase/scripts/seed_auth.mjs
   ```

   Variables opcionales: `SEED_CHOFER_PASSWORD`, `SEED_PATRIMONIAL_PASSWORD`, `MAIL_CHOFER`,
   `MAIL_PATRIMONIAL`. El script es idempotente: actualiza si el correo ya existe.
4. **Configurar el frontend**: editar `docs/supabase-config.js` con `URL` y `ANON_KEY`
   (*Project Settings → API → Project URL / anon public*) y hacer push a GitHub.
5. **Redirect URLs** en *Authentication → URL Configuration → Redirect URLs*:
   `https://damonhawanna.github.io/control-de-salida-vehicular/**`
   (y `http://localhost:5000/**` si prueba en local).
6. **Desplegar la Edge Function** de correos:

   ```bash
   supabase functions deploy notify
   supabase secrets set RESEND_API_KEY=re_XXXXXXXX
   supabase secrets set MAIL_FROM="UGEL Churcampa <correo-verificado@dominio>"
   supabase secrets set APP_BASE_URL="https://damonhawanna.github.io/control-de-salida-vehicular"
   supabase secrets set MAIL_PATRIMONIAL="controlpatrimonial@ugelchurcampa.gob.pe"
   supabase secrets set MAIL_CHOFER="chofer@ugelchurcampa.gob.pe"
   ```

   Sin `RESEND_API_KEY` el ciclo **no se bloquea**: cada aviso queda como `PENDIENTE` en
   `public.notifications` y se consulta en la ficha del pase y en *Configuración*.

## Flujo paso a paso

1. **Chofer (`manzoni`)** → *+ Solicitar autorización*: conductor, DNI/licencia, cargo, placa
   EGU-410, código patrimonial, sede (distrito/provincia/región) y km sugerido (último km + 1)
   se autocompletan. Completa fecha/hora, memorándum, celular, destino y motivo → **Enviar solicitud**.
2. **Control Patrimonial** revisa la ficha y pulsa **✓ Autorizar salida** (o **Rechazar** con motivo).
   El chofer recibe el correo con el enlace al pase.
3. **Chofer** confirma hora real de salida, km de salida y accesorios, acepta el
   **consentimiento de geolocalización (Ley N° 29733)** y pulsa **▶ Iniciar salida y activar rastreo**.
   El token de consentimiento (`gps_consent_at`) queda registrado en la base y es obligatorio
   para pasar a `EN_CURSO`.
4. **Rastreo GPS (PWA)**: en el celular del chofer, *📍 Rastreo* → **● Activar rastreo GPS**
   envía latitud/longitud/precisión/velocidad cada ~10 s a `public.track_points` (RLS: solo
   chofer del pase en curso). Patrimonial ve el recorrido en vivo en Leaflet + OpenStreetMap
   por Supabase Realtime.
5. **Chofer**, al volver, registra fecha/hora de llegada, km de llegada, accesorios y novedades
   → **✓ Registrar retorno**.
6. **Control Patrimonial** valida (incluye comparación odómetro vs distancia GPS; si difiere
   >25 % agrega una alerta a la conformación) y pulsa **✓ Conformar y cerrar ciclo**. El
   frontend genera la copia HTML del pase oficial, calcula su SHA-256 y la inserta en
   `public.documentos`; al pasar a `CERRADA` la Edge Function verifica la huella y archiva el
   archivo en el bucket privado `pases-cerrados`. Desde ese momento *Imprimir / PDF* muestra
   exactamente esa copia inmutable.

## Pase oficial imprimible (A4)

El pase replica la hoja `CAMIONETA_ULTIMA` del Excel fuente: membrete con logo de la UGEL
Churcampa, año y memorándum, datos del chofer (DNI, código modular, licencia, celular),
detalle del trabajo, distrito/provincia/región, lugar de destino, datos del vehículo,
obligaciones patrimoniales, **cuatro bloques amplios para firma y sello** (Solicitante,
Chofer, V°B° de Administración, Control Patrimonial), devolución con firma/sello,
hora de salida y devolución, **km de salida de la sede y km de llegada al destino**,
y verificación de accesorios. Cabe en **una sola hoja A4** con márgenes de 8 mm.

## Rastreo GPS: alcance real y privacidad

- PWA instalable que usa `navigator.geolocation.watchPosition`.
- **Requiere HTTPS o `localhost`** para acceder a la ubicación (GitHub Pages ya es HTTPS).
- En iOS/Android el navegador **pausa el JavaScript al apagar la pantalla o cambiar de app**:
  mantenga la pantalla activa durante el viaje. No sustituye un GPS vehicular con SIM si se
  requiere registro continuo 24/7.
- Dato personal sensible (Ley N° 29733): consentimiento expreso, acceso restringido por RLS
  y retención limitada por `settings.gps_retencion_dias` (90 días). El administrador puede
  depurar posiciones antiguas ejecutando `select public.purge_track_points_antiguos();` en
  el SQL Editor, o programándolo con `pg_cron`.

## Seguridad

- Autenticación gestionada por Supabase Auth (JWT); todas las tablas tienen RLS activo.
- El chofer solo puede ver y operar sus propios pases; Patrimonial/Admin ven todos.
- Máquina de estados y permisos verificados en triggers de base de datos, no solo en la UI.
- Documento cerrado inmutable con huella SHA-256, copia en Storage privado y bitácora de auditoría.
- `docs/supabase-config.js` contiene únicamente la clave `anon` (pública); nunca `service_role`.

## Ejecutar la versión local Flask + SQLite (opcional)

```powershell
cd "C:\Users\efe\Downloads\sistema-vehículo"
python -m pip install -r requirements.txt
python app.py
```

Abrir `http://localhost:5000`. La base `vehiculos.db` queda local y es ignorada por Git;
`git pull` no la borra. Para respaldarla, copie `vehiculos.db` con la app detenida.
Variables locales: `DB_PATH`, `PORT`, `SECRET_KEY`, `SESSION_SECURE`, `APP_ENV`,
`APP_BASE_URL`, `SMTP_HOST`/`SMTP_PORT`/`SMTP_USER`/`SMTP_PASSWORD`/`SMTP_FROM`/`SMTP_TLS`,
`MAIL_PATRIMONIAL`, `MAIL_CHOFER`, `SEED_CHOFER_PASSWORD`, `SEED_PATRIMONIAL_PASSWORD`.
