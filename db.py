"""Capa de datos: esquema, migraciones incrementales y helpers compartidos."""
import hashlib
import os
import sqlite3
from datetime import datetime

from flask import current_app, g


def get_db():
    if "db" not in g:
        db = sqlite3.connect(current_app.config["DB_PATH"])
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys = ON")
        db.execute("PRAGMA journal_mode = WAL")
        g.db = db
    return g.db


def close_db(_exc=None):
    db = g.pop("db", None)
    if db is not None:
        db.close()


def now_iso():
    return datetime.now().isoformat(timespec="seconds")


def hash_text(texto):
    return hashlib.sha256(texto.encode("utf-8")).hexdigest()


SCHEMA = """
CREATE TABLE IF NOT EXISTS vehicles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    placa TEXT NOT NULL,
    marca TEXT,
    modelo TEXT,
    color TEXT,
    codigo_patrimonial TEXT,
    ubicacion_fisica TEXT,
    detalle_bien TEXT,
    activo INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS people (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nombres TEXT NOT NULL,
    dni TEXT,
    cargo TEXT,
    codigo_modular TEXT,
    licencia_nro TEXT,
    licencia_clase TEXT,
    celular TEXT,
    rol TEXT DEFAULT 'CONDUCTOR',
    activo INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS authorizations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    numero INTEGER NOT NULL,
    anio INTEGER NOT NULL,
    fecha TEXT NOT NULL,
    anio_texto TEXT,
    memo_nro TEXT,
    memo_texto TEXT,
    vehicle_id INTEGER NOT NULL,
    conductor_id INTEGER,
    solicitante_nombre TEXT,
    solicitante_cargo TEXT,
    motivo TEXT,
    distrito TEXT,
    provincia TEXT,
    region TEXT,
    lugar_destino TEXT,
    celular_chofer TEXT,
    km_salida TEXT,
    km_llegada TEXT,
    hora_salida TEXT,
    hora_devolucion TEXT,
    fecha_devolucion TEXT,
    observaciones_devolucion TEXT,
    extintor_salida INTEGER DEFAULT 0,
    extintor_devolucion INTEGER DEFAULT 0,
    tarjeta_propiedad_salida INTEGER DEFAULT 0,
    tarjeta_propiedad_devolucion INTEGER DEFAULT 0,
    llave_ruedas_gato_salida INTEGER DEFAULT 0,
    llave_ruedas_gato_devolucion INTEGER DEFAULT 0,
    llave_contacto_salida INTEGER DEFAULT 0,
    llave_contacto_devolucion INTEGER DEFAULT 0,
    estado TEXT NOT NULL DEFAULT 'SOLICITADA',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY(vehicle_id) REFERENCES vehicles(id),
    FOREIGN KEY(conductor_id) REFERENCES people(id),
    UNIQUE(numero, anio)
);

CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT
);

CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    nombre TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    rol TEXT NOT NULL CHECK(rol IN ('CHOFER', 'PATRIMONIAL', 'ADMIN')),
    persona_id INTEGER,
    email TEXT,
    activo INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    auth_id INTEGER NOT NULL,
    user_id INTEGER,
    action TEXT NOT NULL,
    from_estado TEXT,
    to_estado TEXT,
    detalle TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    auth_id INTEGER,
    destinatario TEXT,
    asunto TEXT,
    estado TEXT NOT NULL,
    error TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS track_points (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    auth_id INTEGER NOT NULL,
    lat REAL NOT NULL,
    lon REAL NOT NULL,
    accuracy REAL,
    speed REAL,
    captured_at TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_track_auth ON track_points(auth_id, id);
CREATE INDEX IF NOT EXISTS idx_audit_auth ON audit_log(auth_id, id);

CREATE TABLE IF NOT EXISTS documentos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    auth_id INTEGER NOT NULL UNIQUE,
    html TEXT NOT NULL,
    sha256 TEXT NOT NULL,
    created_at TEXT NOT NULL,
    created_by INTEGER
);
"""

MIGRACIONES = [
    ("people", "celular", "TEXT"),
    ("authorizations", "distrito", "TEXT"),
    ("authorizations", "provincia", "TEXT"),
    ("authorizations", "region", "TEXT"),
    ("authorizations", "lugar_destino", "TEXT"),
    ("authorizations", "celular_chofer", "TEXT"),
    ("authorizations", "km_salida", "TEXT"),
    ("authorizations", "km_llegada", "TEXT"),
    ("authorizations", "solicitado_por", "INTEGER"),
    ("authorizations", "autorizado_por", "INTEGER"),
    ("authorizations", "autorizado_at", "TEXT"),
    ("authorizations", "autorizacion_obs", "TEXT"),
    ("authorizations", "rechazado_motivo", "TEXT"),
    ("authorizations", "iniciado_at", "TEXT"),
    ("authorizations", "cerrado_por", "INTEGER"),
    ("authorizations", "cerrado_at", "TEXT"),
    ("authorizations", "conformacion_obs", "TEXT"),
    ("authorizations", "gps_consent_at", "TEXT"),
]

SEED_SETTINGS = {
    "anio_texto": '"AÑO DE LA RECUPERACIÓN Y CONSOLIDACIÓN DE LA ECONOMÍA PERUANA"',
    "memo_texto": "GOB.REG.HVCA/DREH/UGEL-CH.",
    "distrito": "CHURCAMPA",
    "provincia": "TAYACAJA",
    "region": "HUANCAVELICA",
    "email_patrimonial": "controlpatrimonial@ugelchurcampa.gob.pe",
    "gps_retencion_dias": "90",
}


def init_db(db_path):
    db = sqlite3.connect(db_path)
    db.row_factory = sqlite3.Row
    db.executescript(SCHEMA)
    for tabla, columna, tipo in MIGRACIONES:
        cols = {r[1] for r in db.execute(f"PRAGMA table_info({tabla})")}
        if columna not in cols:
            db.execute(f"ALTER TABLE {tabla} ADD COLUMN {columna} {tipo}")

    if db.execute("SELECT COUNT(*) FROM vehicles").fetchone()[0] == 0:
        db.execute(
            """INSERT INTO vehicles (placa, marca, modelo, color, codigo_patrimonial, ubicacion_fisica, detalle_bien, activo)
               VALUES (?,?,?,?,?,?,?,1)""",
            ("EGU-410", "VOLKSWAGEN", "AMAROK", "ROJO",
             "67825000 - 0002", "CONTROL PATRIMONIAL",
             "CAMIONETA: VOLKSWAGEN AMAROK, COLOR ROJO"),
        )
    if db.execute("SELECT COUNT(*) FROM people").fetchone()[0] == 0:
        db.execute(
            """INSERT INTO people (nombres, dni, cargo, codigo_modular, licencia_nro, licencia_clase, celular, rol, activo)
               VALUES (?,?,?,?,?,?,?,?,1)""",
            ("PEREZ QUINTANO, MANZONI", "80296294", "CHOFER / CONDUCTOR",
             "80296294", "P80296294", "AIIIc", "", "CONDUCTOR"),
        )

    for key, val in SEED_SETTINGS.items():
        if db.execute("SELECT COUNT(*) FROM settings WHERE key=?", (key,)).fetchone()[0] == 0:
            db.execute("INSERT INTO settings (key, value) VALUES (?, ?)", (key, val))

    db.commit()
    db.close()


def get_setting(key, default=""):
    row = get_db().execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
    return row["value"] if row and row["value"] is not None else default


def set_setting(key, value):
    db = get_db()
    db.execute(
        "INSERT INTO settings(key,value) VALUES(?,?) "
        "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        (key, value),
    )
    db.commit()


def next_numero(anio):
    row = get_db().execute(
        "SELECT COALESCE(MAX(numero), 0) + 1 AS n FROM authorizations WHERE anio=?", (anio,)
    ).fetchone()
    return row["n"]


def user_by_id(uid):
    if not uid:
        return None
    return get_db().execute("SELECT * FROM users WHERE id=?", (uid,)).fetchone()


def audit(auth_id, user_id, action, from_estado=None, to_estado=None, detalle=None):
    db = get_db()
    db.execute(
        """INSERT INTO audit_log (auth_id, user_id, action, from_estado, to_estado, detalle, created_at)
           VALUES (?,?,?,?,?,?,?)""",
        (auth_id, user_id, action, from_estado, to_estado, detalle, now_iso()),
    )


def log_notification(auth_id, destinatario, asunto, estado, error=None):
    db = get_db()
    db.execute(
        """INSERT INTO notifications (auth_id, destinatario, asunto, estado, error, created_at)
           VALUES (?,?,?,?,?,?)""",
        (auth_id, destinatario, asunto, estado, error, now_iso()),
    )
    db.commit()


def defaults_from_last():
    """Valores reutilizables de la última salida para autollenar la solicitud."""
    today = datetime.now()
    d = {
        "numero": next_numero(today.year),
        "anio": today.year,
        "fecha": today.strftime("%Y-%m-%d"),
        "anio_texto": get_setting("anio_texto", ""),
        "memo_texto": get_setting("memo_texto", ""),
        "distrito": get_setting("distrito", ""),
        "provincia": get_setting("provincia", ""),
        "region": get_setting("region", ""),
        "hora_salida": today.strftime("%H:%M"),
        "estado": "SOLICITADA",
        "ultimo_km": "",
        "km_salida": "",
    }
    db = get_db()
    last = db.execute("SELECT * FROM authorizations ORDER BY id DESC LIMIT 1").fetchone()
    veh = db.execute("SELECT * FROM vehicles WHERE activo=1 ORDER BY id LIMIT 1").fetchone()
    if veh:
        d["vehicle_id"] = veh["id"]
    per = db.execute(
        "SELECT * FROM people WHERE rol='CONDUCTOR' AND activo=1 ORDER BY id LIMIT 1"
    ).fetchone()
    if per:
        d["conductor_id"] = per["id"]
        d["celular_chofer"] = per["celular"] or ""
    if last:
        d["conductor_id"] = last["conductor_id"] or d.get("conductor_id")
        d["vehicle_id"] = last["vehicle_id"]
        d["celular_chofer"] = last["celular_chofer"] or d["celular_chofer"]
        d["ultimo_km"] = str(last["km_llegada"] or last["km_salida"] or "")
        if last["km_llegada"] and str(last["km_llegada"]).isdigit():
            d["km_salida"] = str(int(last["km_llegada"]) + 1)
        else:
            d["km_salida"] = last["km_salida"] or ""
    return d


AUTH_SQL = """
    SELECT a.*, v.placa, v.marca, v.modelo, v.color, v.codigo_patrimonial,
           v.ubicacion_fisica, v.detalle_bien,
           p.nombres AS conductor_nombre, p.dni AS conductor_dni,
           p.cargo AS conductor_cargo, p.codigo_modular AS conductor_codigo_modular,
           p.licencia_nro AS conductor_licencia, p.licencia_clase AS conductor_licencia_clase,
           p.celular AS conductor_celular
    FROM authorizations a
    JOIN vehicles v ON v.id = a.vehicle_id
    LEFT JOIN people p ON p.id = a.conductor_id
"""


def get_auth(auth_id):
    return get_db().execute(AUTH_SQL + " WHERE a.id = ?", (auth_id,)).fetchone()


def haversine_km(points):
    """Distancia total en km de una lista de puntos (lat, lon)."""
    import math
    total = 0.0
    for a, b in zip(points, points[1:]):
        lat1, lon1 = math.radians(float(a["lat"])), math.radians(float(a["lon"]))
        lat2, lon2 = math.radians(float(b["lat"])), math.radians(float(b["lon"]))
        dlat, dlon = lat2 - lat1, lon2 - lon1
        h = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
        total += 6371.0 * 2 * math.atan2(math.sqrt(h), math.sqrt(1 - h))
    return total
