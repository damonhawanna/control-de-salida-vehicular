# Sistema de Salida de Vehículos (UGEL Churcampa)

Aplicación web local (multiusuario) para registrar y generar la **Autorización de Salida Oficial - Camioneta (Amarok)**.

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

## Migración a servidor / hosting (siguiente paso)
La app está lista para migrarse:
- **Servidor propio / VPS:** ejecutar con `gunicorn` (Linux) o `waitress` (Windows) detrás de Nginx/IIS; configurar dominio y HTTPS.
- **Hosting PaaS:** Render/Railway/Fly.io/etc. Definir `PORT` por entorno.
- **Base de datos:** actualmente usa SQLite (`vehiculos.db`). Para varios usuarios concurrentes en internet se recomienda migrar a PostgreSQL (el esquema es simple).

Variables de entorno útiles:
- `PORT` (por defecto 5000)

## Datos
- Base de datos: `vehiculos.db` (se crea automáticamente al iniciar).
- Se precargan: vehículo Amarok (EGU-410) y un conductor de ejemplo (del documento).

## Nota
La plantilla de impresión replica la hoja `CAMIONETA_ULTIMA` del Excel fuente.
