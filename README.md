# Sistema de Salida de Vehículos (UGEL Churcampa)

Aplicación web local (multiusuario) para registrar y generar la **Autorización de Salida Oficial - Camioneta (Amarok)**.

## Arquitectura: código en GitHub, datos en local

- **Motor (código):** versionado en GitHub → `https://github.com/damonhawanna/control-de-salida-vehicular`
- **Sitio público (GitHub Pages):** `https://damonhawanna.github.io/control-de-salida-vehicular/`
  - GitHub Pages solo aloja archivos estáticos: publica una **demo interactiva** del formulario y la vista previa imprimible (`docs/index.html`), con datos de ejemplo guardados en el navegador.
  - El sistema operativo con la base de datos real corre en la PC local.
- **Base de datos:** `vehiculos.db` permanece **localmente**, nunca se sube al repositorio (`.gitignore` excluye `*.db`, Excel y fotos).
- Por eso actualizar el sistema con `git pull` **no borra ni toca los datos**.

### Actualizar el motor sin perder datos
```powershell
cd "C:\Users\efe\Downloads\sistema-vehículo"
git pull
python app.py
```
Si hay cambios en `requirements.txt`: `python -m pip install -r requirements.txt`.

### Ubicación de la base de datos
Por defecto se crea `vehiculos.db` junto a `app.py`. Para ponerla en otra carpeta (por ejemplo una carpeta compartida de la red local, o una unidad con respaldo):

```powershell
$env:DB_PATH = "D:\Datos\vehiculos.db"
python app.py
```

> Si se usa una carpeta compartida con varios equipos accediendo al mismo SQLite, conviene hacer copias de seguridad periódicas del archivo `.db`. Para acceso intensivo simultáneo, migrar luego a PostgreSQL/MySQL.

### Respaldos
Copiar periódicamente `vehiculos.db` a otra ubicación (OneDrive, USB, servidor). Antes de copiar, conviene detener la app o usar el comando de respaldo de SQLite para garantizar consistencia.

## Qué hace
- Registro de autorizaciones (número correlativo automático por año, fecha, memorándum, motivo).
- Catálogo de personal/conductores (autocompleta DNI, licencia, cargo).
- Datos del vehículo (Amarok EGU-410) precargados y editables.
- Checklist de accesorios (salida/devolución) y control de hora de salida/devolución.
- Generación del documento listo para **imprimir / guardar como PDF** con el formato oficial.
- Historial con búsqueda y estados (Pendiente / En curso / Devuelto).

## Requisitos
- Python 3.10+ (probado con 3.11)
- Dependencia: Flask (ver `requirements.txt`)

## Ejecutar en local (Windows)
```powershell
cd "C:\Users\efe\Downloads\sistema-vehículo"
python -m pip install -r requirements.txt
python app.py
```
Luego abrir en el navegador: http://localhost:5000

También puede usar `run.bat`.

## Acceso multiusuario en red local
La app escucha en `0.0.0.0:5000`. Otros equipos en la misma red pueden entrar con:
`http://IP_DE_ESTA_PC:5000`

(Permita el puerto 5000 en el firewall de Windows si es necesario.)

## Migración futura a servidor / hosting
Cuando se requiera acceso por internet:
- **Servidor propio / VPS:** ejecutar con `gunicorn` (Linux) o `waitress` (Windows) detrás de Nginx/IIS; configurar dominio y HTTPS.
- **Hosting PaaS:** Render/Railway/Fly.io/etc., definiendo `PORT` y `DB_PATH` por entorno.
- **Base de datos:** el esquema actual es SQLite; para concurrencia alta se recomienda migrar a PostgreSQL.

Variables de entorno:
- `PORT` (por defecto `5000`)
- `DB_PATH` (por defecto `vehiculos.db` junto a `app.py`)

## Datos iniciales
La base se crea automáticamente al iniciar y precarga el vehículo Amarok (EGU-410) y un conductor de ejemplo tomado del documento fuente.

## Nota
La plantilla de impresión replica la hoja `CAMIONETA_ULTIMA` del Excel fuente.
