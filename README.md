# Sistema de Control de Salida Vehicular (UGEL Churcampa)

Aplicación web con **login por roles** para gestionar el ciclo de vida completo de la
**Autorización de Salida Oficial - Camioneta Amarok (EGU-410)**: solicitud autollenada
del chofer, notificación por correo a Control Patrimonial, autorización, rastreo GPS
desde el celular del chofer, registro de retorno y cierre congelado del documento.

## Arquitectura: código en GitHub, datos en local

- **Motor (código):** `https://github.com/damonhawanna/control-de-salida-vehicular`
- **Demo pública (GitHub Pages):** `https://damonhawanna.github.io/control-de-salida-vehicular/`
  - Es una **vista previa estática con datos ficticios** (GitHub Pages no ejecuta Flask ni SQLite).
  - No contiene DNI, licencia ni celular reales.
- **Sistema real:** corre en la PC local (o future hosting con HTTPS). La base de datos
  `vehiculos.db` permanece **local**, nunca se sube al repositorio (`.gitignore` excluye `*.db`,
  Excel y fotos). Actualizar con `git pull` **no borra ni toca los datos**.

## Ciclo de vida del pase

```
SOLICITADA ──(Patrimonial autoriza)──▶ AUTORIZADA
     │                                     │
     └──(rechaza)──▶ RECHAZADA              │ (Chofer inicia salida + consentimiento GPS)
                                            ▼
                                        EN_CURSO  ──(mapa en vivo / track en el pase)
                                            │
                      (Chofer regresa: hora llegada, km, accesorios, novedades)
                                            ▼
                                        DEVUELTA
                                            │
                         (Patrimonial valida y conforma)
                                            ▼
                                        CERRADA  ──▶ HTML/PDF inmutable + SHA-256 + auditoría
```

También existe `ANULADA` para pases cancelados antes del cierre. Los pases antiguos con
estado `PENDIENTE` se muestran como `Solicitada (histórica)` y se integran al flujo.
Cada acción se registra en `audit_log` (quién, qué, cuándo, de qué estado a cuál), los
avisos en `notifications` y las posiciones en `track_points`.

## Roles y accesos iniciales

Los usuarios se crean **solo la primera vez** (si la tabla `users` está vacía):

| Usuario | Contraseña inicial | Rol | Permisos |
|---|---|---|---|
| `manzoni` | `Amarok2026!` | `CHOFER` | Solicitar con autollenado, iniciar salida (consentimiento GPS), activar rastreo, registrar retorno |
| `patrimonial` | `Patrimonio2026!` | `PATRIMONIAL` | Leer solicitudes, autorizar/rechazar, monitorear mapa en vivo, conformar y cerrar, anular, catálogos |

Cambie las contraseñas antes de usar en producción desde **Configuración** (como `ADMIN`)
o con las variables `SEED_CHOFER_PASSWORD` / `SEED_PATRIMONIAL_PASSWORD` antes del primer arranque.
El rol `ADMIN` tiene acceso completo; puede promover un usuario cambiar su `rol` en la BD.

## Flujo paso a paso

1. **Chofer (`manzoni`)** → *+ Solicitar autorización*: DNI, licencia, cargo, celular, placa
   EGU-410, código patrimonial, año/memorándum, distrito/provincia/región y km sugerido
   (último km + 1) vienen autocompletados. Completa destino y motivo → **Enviar solicitud**.
   Se genera un aviso por correo a Control Patrimonial.
2. **Control Patrimonial (`patrimonial`)** abre el enlace del correo o el panel, revisa la
   ficha y pulsa **✓ Autorizar salida** (o **Rechazar** con motivo). El chofer recibe el aviso.
3. **Chofer** abre el pase autorizado, confirma hora real de salida, km de salida y accesorios,
   acepta el **consentimiento de geolocalización (Ley N° 29733)** y pulsa **▶ Iniciar salida**.
   Se notifica a Patrimonial y se habilita el rastreo.
4. **Rastreo GPS (PWA)**: en el celular del chofer, *📍 Rastreo* → **● Activar rastreo GPS**
   envía latitud/longitud/precisión/velocidad cada ~10 s a `/api/track`. Patrimonial ve el
   recorrido en vivo en un mapa Leaflet + OpenStreetMap (sin API key) y el track queda
   guardado en el expediente del pase.
5. **Chofer**, al volver a la sede, registra fecha/hora de llegada, km de llegada, accesorios
   y observaciones → **✓ Registrar retorno**. Patrimonial recibe el aviso.
6. **Control Patrimonial** valida (incluye comparación automática odómetro vs distancia GPS;
   si difiere >25 % muestra alerta en la conformación) y pulsa **✓ Conformar y cerrar ciclo**.
   El sistema congela una copia HTML del pase oficial con **huella SHA-256**; desde ese
   momento *Imprimir / PDF* sirve exactamente esa copia inmutable.

## Correo electrónico (SMTP)

Sin SMTP configurado, el flujo **no se bloquea**: cada aviso queda registrado como `PENDIENTE`
en la tabla `notifications` y puede consultarse en la ficha del pase y en *Configuración*.

Para activar envíos reales, configure variables de entorno (ej. Gmail con contraseña de aplicación):

```powershell
$env:SMTP_HOST = "smtp.gmail.com"
$env:SMTP_PORT = "587"
$env:SMTP_USER = "cuenta@ugelchurcampa.gob.pe"
$env:SMTP_PASSWORD = "contraseña-de-aplicación"
$env:SMTP_FROM = "cuenta@ugelchurcampa.gob.pe"
$env:SMTP_TLS = "1"
$env:APP_BASE_URL = "http://localhost:5000"   # o la URL pública con HTTPS
$env:MAIL_PATRIMONIAL = "controlpatrimonial@ugelchurcampa.gob.pe"
$env:MAIL_CHOFER = "chofer@ugelchurcampa.gob.pe"
```

Pruebe con *Configuración → Enviar correo de prueba*.

## Rastreo GPS: alcance real y privacidad

- Es una **PWA** instalable en el celular usando `navigator.geolocation.watchPosition`.
- **Requiere HTTPS o `localhost`** para acceder a la ubicación.
- En iOS/Android el navegador **pausa el JavaScript cuando la pantalla se apaga o se cambia
  de app**: para viajes largos mantenga la pantalla activa (celular en el tablero). No sustituye
  un GPS vehicular con SIM si se requiere registro continuo 24/7.
- La geolocalización es dato personal sensible (Ley N° 29733): consentimiento explícito del
  chofer, acceso restringido a Control Patrimonial y retención limitada (`gps_retencion_dias`, 90 días).

## Ejecutar en local (Windows)

```powershell
cd "C:\Users\efe\Downloads\sistema-vehículo"
python -m pip install -r requirements.txt
python app.py
```
Abrir `http://localhost:5000` (para probar GPS desde el celular en la misma red, acceda
por `http://IP_DE_ESTA_PC:5000`; para geolocalización en el celular se recomienda HTTPS,
por ejemplo con un túnel o al publicar en hosting). También existe `run.bat`.

### Actualizar sin perder datos
```powershell
cd "C:\Users\efe\Downloads\sistema-vehículo"
git pull
python app.py
```

### Ubicación de la base de datos y respaldos
Por defecto `vehiculos.db` junto a `app.py`. Para otra ubicación:
```powershell
$env:DB_PATH = "D:\Datos\vehiculos.db"
python app.py
```
Haga copias periódicas de `vehiculos.db` (OneDrive, USB, servidor), preferiblemente con la app detenida.

## Variables de entorno

| Variable | Uso |
|---|---|
| `DB_PATH` | Ruta de `vehiculos.db` |
| `PORT` | Puerto (default `5000`) |
| `SECRET_KEY` | Clave de sesión (obligatoria en producción) |
| `SESSION_SECURE` | `1` para cookies solo HTTPS |
| `APP_ENV` | `production` desactiva debug y la muestra de credenciales de prueba |
| `APP_BASE_URL` | URL pública usada en los enlaces de los correos |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`, `SMTP_TLS` | Correo SMTP |
| `MAIL_PATRIMONIAL`, `MAIL_CHOFER` | Destinatarios de los avisos |
| `SEED_CHOFER_PASSWORD`, `SEED_PATRIMONIAL_PASSWORD` | Contraseñas iniciales (solo si no hay usuarios) |

## Migración futura a internet / hosting

- Servidor propio o PaaS (Render / Railway / Fly.io) con **HTTPS obligatorio** (geolocalización
  y cookies seguras lo requieren), definiendo `PORT`, `DB_PATH`, `SECRET_KEY`, `SESSION_SECURE=1`
  y las variables SMTP.
- Para concurrencia alta, migrar SQLite a PostgreSQL.
- La plantilla `templates/print.html` replica la hoja `CAMIONETA_ULTIMA` del Excel fuente
  (pase oficial A4 con amplios espacios para firma y sello).

## Seguridad

- Sesiones con cookies `HttpOnly`/`SameSite=Lax`, contraseñas con `werkzeug`, token CSRF
  por sesión en todos los POST y en `/api/track`.
- Control de acceso por rol y por propiedad del pase: el chofer solo ve sus propias solicitudes.
- Documento cerrado inmutable con huella SHA-256 y bitácora de auditoría.
