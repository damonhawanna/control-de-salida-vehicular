import os
import sqlite3
from datetime import datetime
from flask import Flask, g, render_template, request, redirect, url_for, jsonify, abort

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
# La base de datos siempre vive en local; se puede ubicar en otra carpeta/unidad
# con la variable de entorno DB_PATH (ej. carpeta compartida de red).
DB_PATH = os.environ.get("DB_PATH") or os.path.join(BASE_DIR, "vehiculos.db")

app = Flask(__name__)
app.config["SECRET_KEY"] = "cambiar-en-produccion"


def get_db():
    if "db" not in g:
        g.db = sqlite3.connect(DB_PATH)
        g.db.row_factory = sqlite3.Row
        g.db.execute("PRAGMA foreign_keys = ON")
    return g.db


@app.teardown_appcontext
def close_db(_exc):
    db = g.pop("db", None)
    if db is not None:
        db.close()


def init_db():
    db = sqlite3.connect(DB_PATH)
    db.executescript(
        """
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
            estado TEXT NOT NULL DEFAULT 'PENDIENTE',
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
        """
    )
    # Migración incremental: agrega columnas nuevas sin borrar datos existentes
    migraciones = [
        ("people", "celular", "TEXT"),
        ("authorizations", "distrito", "TEXT"),
        ("authorizations", "provincia", "TEXT"),
        ("authorizations", "region", "TEXT"),
        ("authorizations", "lugar_destino", "TEXT"),
        ("authorizations", "celular_chofer", "TEXT"),
        ("authorizations", "km_salida", "TEXT"),
        ("authorizations", "km_llegada", "TEXT"),
    ]
    for tabla, columna, tipo in migraciones:
        cols = {r[1] for r in db.execute(f"PRAGMA table_info({tabla})")}
        if columna not in cols:
            db.execute(f"ALTER TABLE {tabla} ADD COLUMN {columna} {tipo}")
    # Seed defaults
    cur = db.execute("SELECT COUNT(*) FROM vehicles")
    if cur.fetchone()[0] == 0:
        db.execute(
            """INSERT INTO vehicles (placa, marca, modelo, color, codigo_patrimonial, ubicacion_fisica, detalle_bien, activo)
               VALUES (?,?,?,?,?,?,?,1)""",
            (
                "EGU-410",
                "VOLKSWAGEN",
                "AMAROK",
                "ROJO",
                "67825000 - 0002",
                "CONTROL PATRIMONIAL",
                "CAMIONETA: VOLKSWAGEN AMAROK, COLOR ROJO",
            ),
        )
    cur = db.execute("SELECT COUNT(*) FROM people")
    if cur.fetchone()[0] == 0:
        db.execute(
            """INSERT INTO people (nombres, dni, cargo, codigo_modular, licencia_nro, licencia_clase, rol, activo)
               VALUES (?,?,?,?,?,?,?,1)""",
            (
                "PEREZ QUINTANO, MANZONI",
                "80296294",
                "CHOFER / CONDUCTOR",
                "80296294",
                "P80296294",
                "AIIIc",
                "CONDUCTOR",
            ),
        )
    seed_settings = {
        "anio_texto": '"AÑO DE LA RECUPERACIÓN Y CONSOLIDACIÓN DE LA ECONOMÍA PERUANA"',
        "memo_texto": "GOB.REG.HVCA/DREH/UGEL-CH.",
        "distrito": "CHURCAMPA",
        "provincia": "TAYACAJA",
        "region": "HUANCAVELICA",
    }
    for key, val in seed_settings.items():
        cur = db.execute("SELECT COUNT(*) FROM settings WHERE key=?", (key,))
        if cur.fetchone()[0] == 0:
            db.execute("INSERT INTO settings (key, value) VALUES (?, ?)", (key, val))
    db.commit()
    db.close()


def get_setting(key, default=""):
    row = get_db().execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
    return row["value"] if row else default


def set_setting(key, value):
    db = get_db()
    db.execute(
        "INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        (key, value),
    )
    db.commit()


def next_numero(anio):
    row = get_db().execute(
        "SELECT COALESCE(MAX(numero), 0) + 1 AS n FROM authorizations WHERE anio=?", (anio,)
    ).fetchone()
    return row["n"]


def row_to_dict(row):
    return dict(row) if row else None


def defaults_from_last():
    """Valores reutilizables de la última salida para llenar rápido el formulario."""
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
        "estado": "PENDIENTE",
        "ultimo_km": "",
    }
    last = get_db().execute(
        "SELECT * FROM authorizations ORDER BY id DESC LIMIT 1"
    ).fetchone()
    if last:
        d["conductor_id"] = last["conductor_id"]
        d["vehicle_id"] = last["vehicle_id"]
        d["celular_chofer"] = last["celular_chofer"] or ""
        d["ultimo_km"] = str(last["km_llegada"] or last["km_salida"] or "")
        if last["km_llegada"] and str(last["km_llegada"]).isdigit():
            d["km_salida"] = str(int(last["km_llegada"]) + 1)
        else:
            d["km_salida"] = last["km_salida"] or ""
        for k in ("anio_texto", "memo_texto", "distrito", "provincia", "region"):
            if last[k]:
                d[k] = last[k]
    return d


@app.route("/")
def index():
    q = request.args.get("q", "").strip()
    estado = request.args.get("estado", "").strip()
    sql = """
        SELECT a.*, v.placa, v.detalle_bien, p.nombres AS conductor_nombre
        FROM authorizations a
        JOIN vehicles v ON v.id = a.vehicle_id
        LEFT JOIN people p ON p.id = a.conductor_id
        WHERE 1=1
    """
    params = []
    if q:
        sql += """ AND (
            CAST(a.numero AS TEXT) LIKE ? OR a.memo_nro LIKE ? OR a.motivo LIKE ?
            OR p.nombres LIKE ? OR v.placa LIKE ? OR a.solicitante_nombre LIKE ?
            OR a.lugar_destino LIKE ? OR a.distrito LIKE ? OR a.celular_chofer LIKE ?
        )"""
        like = f"%{q}%"
        params.extend([like] * 9)
    if estado:
        sql += " AND a.estado = ?"
        params.append(estado)
    sql += " ORDER BY a.fecha DESC, a.id DESC LIMIT 200"
    rows = get_db().execute(sql, params).fetchall()
    counts = {
        r["estado"]: r["n"]
        for r in get_db().execute("SELECT estado, COUNT(*) AS n FROM authorizations GROUP BY estado")
    }
    total = sum(counts.values())
    return render_template("index.html", rows=rows, q=q, estado=estado, counts=counts, total=total)


@app.route("/autorizaciones/nueva", methods=["GET", "POST"])
def nueva():
    db = get_db()
    vehicles = db.execute("SELECT * FROM vehicles WHERE activo=1 ORDER BY placa").fetchall()
    people = db.execute("SELECT * FROM people WHERE activo=1 ORDER BY nombres").fetchall()
    defaults = defaults_from_last()
    if vehicles and not defaults.get("vehicle_id"):
        defaults["vehicle_id"] = vehicles[0]["id"]
    if request.method == "POST":
        return guardar(None)
    return render_template("form.html", a=defaults, vehicles=vehicles, people=people, mode="nueva")


@app.route("/autorizaciones/<int:auth_id>/duplicar")
def duplicar(auth_id):
    """Prepara una salida nueva tomando datos reutilizables de una autorización."""
    db = get_db()
    src = db.execute("SELECT * FROM authorizations WHERE id=?", (auth_id,)).fetchone()
    if not src:
        abort(404)
    d = defaults_from_last()
    for k in ("vehicle_id", "conductor_id", "anio_texto", "memo_texto",
              "distrito", "provincia", "region", "lugar_destino", "celular_chofer"):
        if src[k]:
            d[k] = src[k]
    d["duplicada_de"] = src["id"]
    vehicles = db.execute("SELECT * FROM vehicles WHERE activo=1 ORDER BY placa").fetchall()
    people = db.execute("SELECT * FROM people WHERE activo=1 ORDER BY nombres").fetchall()
    return render_template("form.html", a=d, vehicles=vehicles, people=people, mode="nueva")


def _int(val):
    try:
        return int(val)
    except (TypeError, ValueError):
        return 0


def _checkbox(name):
    return 1 if request.form.get(name) == "on" else 0


def guardar(auth_id):
    db = get_db()
    fecha = request.form.get("fecha") or datetime.now().strftime("%Y-%m-%d")
    anio = int(fecha.split("-")[0])
    numero = _int(request.form.get("numero")) or next_numero(anio)

    # ensure unique numero/anio for new or changed
    existing = db.execute(
        "SELECT id FROM authorizations WHERE numero=? AND anio=? AND id != ?",
        (numero, anio, auth_id or -1),
    ).fetchone()
    if existing:
        # bump to next available
        numero = next_numero(anio)

    data = {
        "numero": numero,
        "anio": anio,
        "fecha": fecha,
        "anio_texto": request.form.get("anio_texto", "").strip(),
        "memo_nro": request.form.get("memo_nro", "").strip(),
        "memo_texto": request.form.get("memo_texto", "").strip(),
        "vehicle_id": _int(request.form.get("vehicle_id")),
        "conductor_id": _int(request.form.get("conductor_id")) or None,
        "solicitante_nombre": request.form.get("solicitante_nombre", "").strip(),
        "solicitante_cargo": request.form.get("solicitante_cargo", "").strip(),
        "motivo": request.form.get("motivo", "").strip(),
        "distrito": request.form.get("distrito", "").strip(),
        "provincia": request.form.get("provincia", "").strip(),
        "region": request.form.get("region", "").strip(),
        "lugar_destino": request.form.get("lugar_destino", "").strip(),
        "celular_chofer": request.form.get("celular_chofer", "").strip(),
        "km_salida": request.form.get("km_salida", "").strip(),
        "km_llegada": request.form.get("km_llegada", "").strip(),
        "hora_salida": request.form.get("hora_salida", "").strip(),
        "hora_devolucion": request.form.get("hora_devolucion", "").strip(),
        "fecha_devolucion": request.form.get("fecha_devolucion", "").strip(),
        "observaciones_devolucion": request.form.get("observaciones_devolucion", "").strip(),
        "extintor_salida": _checkbox("extintor_salida"),
        "extintor_devolucion": _checkbox("extintor_devolucion"),
        "tarjeta_propiedad_salida": _checkbox("tarjeta_propiedad_salida"),
        "tarjeta_propiedad_devolucion": _checkbox("tarjeta_propiedad_devolucion"),
        "llave_ruedas_gato_salida": _checkbox("llave_ruedas_gato_salida"),
        "llave_ruedas_gato_devolucion": _checkbox("llave_ruedas_gato_devolucion"),
        "llave_contacto_salida": _checkbox("llave_contacto_salida"),
        "llave_contacto_devolucion": _checkbox("llave_contacto_devolucion"),
        "estado": request.form.get("estado") or "PENDIENTE",
        "updated_at": datetime.now().isoformat(timespec="seconds"),
    }

    # recordar valores reutilizables para la próxima salida
    for key in ("anio_texto", "memo_texto", "distrito", "provincia", "region"):
        if data[key]:
            set_setting(key, data[key])

    if auth_id is None:
        data["created_at"] = data["updated_at"]
        cols = ", ".join(data.keys())
        placeholders = ", ".join(["?"] * len(data))
        cur = db.execute(
            f"INSERT INTO authorizations ({cols}) VALUES ({placeholders})",
            list(data.values()),
        )
        db.commit()
        new_id = cur.lastrowid
        return redirect(url_for("ver", auth_id=new_id))
    else:
        sets = ", ".join([f"{k}=?" for k in data.keys()])
        db.execute(
            f"UPDATE authorizations SET {sets} WHERE id=?",
            list(data.values()) + [auth_id],
        )
        db.commit()
        return redirect(url_for("ver", auth_id=auth_id))


@app.route("/autorizaciones/<int:auth_id>")
def ver(auth_id):
    db = get_db()
    a = db.execute(
        """
        SELECT a.*, v.placa, v.marca, v.modelo, v.color, v.codigo_patrimonial,
               v.ubicacion_fisica, v.detalle_bien,
               p.nombres AS conductor_nombre, p.dni AS conductor_dni,
               p.cargo AS conductor_cargo, p.codigo_modular AS conductor_codigo_modular,
               p.licencia_nro AS conductor_licencia, p.licencia_clase AS conductor_licencia_clase,
               p.celular AS conductor_celular
        FROM authorizations a
        JOIN vehicles v ON v.id = a.vehicle_id
        LEFT JOIN people p ON p.id = a.conductor_id
        WHERE a.id = ?
        """,
        (auth_id,),
    ).fetchone()
    if not a:
        abort(404)
    return render_template("ver.html", a=a)


@app.route("/autorizaciones/<int:auth_id>/editar", methods=["GET", "POST"])
def editar(auth_id):
    db = get_db()
    a = db.execute("SELECT * FROM authorizations WHERE id=?", (auth_id,)).fetchone()
    if not a:
        abort(404)
    if request.method == "POST":
        return guardar(auth_id)
    vehicles = db.execute("SELECT * FROM vehicles WHERE activo=1 ORDER BY placa").fetchall()
    people = db.execute("SELECT * FROM people WHERE activo=1 ORDER BY nombres").fetchall()
    return render_template("form.html", a=a, vehicles=vehicles, people=people, mode="editar")


@app.route("/autorizaciones/<int:auth_id>/eliminar", methods=["POST"])
def eliminar(auth_id):
    db = get_db()
    db.execute("DELETE FROM authorizations WHERE id=?", (auth_id,))
    db.commit()
    return redirect(url_for("index"))


@app.route("/autorizaciones/<int:auth_id>/print")
def imprimir(auth_id):
    db = get_db()
    a = db.execute(
        """
        SELECT a.*, v.placa, v.marca, v.modelo, v.color, v.codigo_patrimonial,
               v.ubicacion_fisica, v.detalle_bien,
               p.nombres AS conductor_nombre, p.dni AS conductor_dni,
               p.cargo AS conductor_cargo, p.codigo_modular AS conductor_codigo_modular,
               p.licencia_nro AS conductor_licencia, p.licencia_clase AS conductor_licencia_clase,
               p.celular AS conductor_celular
        FROM authorizations a
        JOIN vehicles v ON v.id = a.vehicle_id
        LEFT JOIN people p ON p.id = a.conductor_id
        WHERE a.id = ?
        """,
        (auth_id,),
    ).fetchone()
    if not a:
        abort(404)
    auto = request.args.get("auto")
    return render_template("print.html", a=a, auto=auto)


# --- Catalog: People ---
@app.route("/personas")
def personas():
    rows = get_db().execute("SELECT * FROM people ORDER BY activo DESC, nombres").fetchall()
    return render_template("personas.html", rows=rows)


@app.route("/personas/guardar", methods=["POST"])
def personas_guardar():
    db = get_db()
    pid = request.form.get("id")
    data = (
        request.form.get("nombres", "").strip(),
        request.form.get("dni", "").strip(),
        request.form.get("cargo", "").strip(),
        request.form.get("codigo_modular", "").strip(),
        request.form.get("licencia_nro", "").strip(),
        request.form.get("licencia_clase", "").strip(),
        request.form.get("celular", "").strip(),
        request.form.get("rol", "CONDUCTOR").strip(),
        1 if request.form.get("activo") == "on" else 0,
    )
    if pid:
        db.execute(
            """UPDATE people SET nombres=?, dni=?, cargo=?, codigo_modular=?, licencia_nro=?, licencia_clase=?, celular=?, rol=?, activo=?
               WHERE id=?""",
            data + (pid,),
        )
    else:
        db.execute(
            """INSERT INTO people (nombres,dni,cargo,codigo_modular,licencia_nro,licencia_clase,celular,rol,activo)
               VALUES (?,?,?,?,?,?,?,?,?)""",
            data,
        )
    db.commit()
    return redirect(url_for("personas"))


# --- Catalog: Vehicle (single Amarok, but editable) ---
@app.route("/vehiculo")
def vehiculo():
    v = get_db().execute("SELECT * FROM vehicles ORDER BY id LIMIT 1").fetchone()
    return render_template("vehiculo.html", v=v)


@app.route("/vehiculo/guardar", methods=["POST"])
def vehiculo_guardar():
    db = get_db()
    vid = request.form.get("id")
    data = (
        request.form.get("placa", "").strip(),
        request.form.get("marca", "").strip(),
        request.form.get("modelo", "").strip(),
        request.form.get("color", "").strip(),
        request.form.get("codigo_patrimonial", "").strip(),
        request.form.get("ubicacion_fisica", "").strip(),
        request.form.get("detalle_bien", "").strip(),
    )
    if vid:
        db.execute(
            """UPDATE vehicles SET placa=?, marca=?, modelo=?, color=?, codigo_patrimonial=?, ubicacion_fisica=?, detalle_bien=?
               WHERE id=?""",
            data + (vid,),
        )
        db.commit()
    return redirect(url_for("vehiculo"))


@app.route("/api/next-numero")
def api_next_numero():
    anio = _int(request.args.get("anio")) or datetime.now().year
    return jsonify({"numero": next_numero(anio), "anio": anio})


@app.route("/api/persona/<int:pid>")
def api_persona(pid):
    row = get_db().execute("SELECT * FROM people WHERE id=?", (pid,)).fetchone()
    if not row:
        return jsonify({}), 404
    return jsonify(row_to_dict(row))


@app.template_filter("fecha_larga")
def fecha_larga(value):
    if not value:
        return ""
    try:
        d = datetime.strptime(value, "%Y-%m-%d")
    except ValueError:
        return value
    meses = [
        "ENERO", "FEBRERO", "MARZO", "ABRIL", "MAYO", "JUNIO",
        "JULIO", "AGOSTO", "SETIEMBRE", "OCTUBRE", "NOVIEMBRE", "DICIEMBRE",
    ]
    dias = ["LUNES", "MARTES", "MIÉRCOLES", "JUEVES", "VIERNES", "SÁBADO", "DOMINGO"]
    return f"{dias[d.weekday()]}, {d.day:02d} DE {meses[d.month-1]} DE {d.year}"


@app.template_filter("dia")
def f_dia(value):
    if not value:
        return ""
    try:
        return datetime.strptime(value, "%Y-%m-%d").day
    except ValueError:
        return ""


@app.template_filter("mes")
def f_mes(value):
    if not value:
        return ""
    try:
        return datetime.strptime(value, "%Y-%m-%d").month
    except ValueError:
        return ""


@app.template_filter("anio")
def f_anio(value):
    if not value:
        return ""
    try:
        return datetime.strptime(value, "%Y-%m-%d").year % 100
    except ValueError:
        return ""


@app.template_filter("anio4")
def f_anio4(value):
    if not value:
        return ""
    try:
        return datetime.strptime(value, "%Y-%m-%d").year
    except ValueError:
        return ""


init_db()

if __name__ == "__main__":
    port = int(os.environ.get("PORT", 5000))
    # host 0.0.0.0 para acceso en red local / internet (cuando se exponga)
    app.run(host="0.0.0.0", port=port, debug=True)
