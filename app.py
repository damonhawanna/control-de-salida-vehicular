"""Sistema de Control de Salida de Vehículos - UGEL Churcampa (Amarok EGU-410).

Ciclo de vida: SOLICITADA -> AUTORIZADA -> EN_CURSO -> DEVUELTA -> CERRADA
(con RECHAZADA / ANULADA como ramas terminales).
"""
import os
import secrets
from datetime import datetime, timedelta
from functools import wraps

from flask import (
    Flask, abort, g, jsonify, redirect, render_template, request,
    session, url_for, flash, make_response,
)
from werkzeug.security import check_password_hash, generate_password_hash

from db import (
    audit, close_db, defaults_from_last, get_auth, get_db, get_setting,
    hash_text, haversine_km, init_db, log_notification, next_numero,
    now_iso, set_setting, user_by_id,
)
import mailer

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.environ.get("DB_PATH") or os.path.join(BASE_DIR, "vehiculos.db")


def get_setting_fallback(default):
    """Lee settings antes de que exista el contexto de app (solo para defaults)."""
    try:
        import sqlite3
        if os.path.exists(DB_PATH):
            db = sqlite3.connect(DB_PATH)
            row = db.execute("SELECT value FROM settings WHERE key='email_patrimonial'").fetchone()
            db.close()
            if row and row[0]:
                return row[0]
    except Exception:
        pass
    return default


app = Flask(__name__)
app.config.update(
    DB_PATH=DB_PATH,
    SECRET_KEY=os.environ.get("SECRET_KEY", "dev-cambiar-en-produccion"),
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_SECURE=os.environ.get("SESSION_SECURE", "0") == "1",
    PERMANENT_SESSION_LIFETIME=timedelta(hours=12),
    MAX_CONTENT_LENGTH=2 * 1024 * 1024,
    MAIL_PATRIMONIAL=os.environ.get("MAIL_PATRIMONIAL")
    or get_setting_fallback("controlpatrimonial@ugelchurcampa.gob.pe"),
)
app.teardown_appcontext(close_db)

ESTADOS = {
    "SOLICITADA": "Solicitada",
    "PENDIENTE": "Solicitada (histórica)",
    "AUTORIZADA": "Autorizada",
    "EN_CURSO": "En curso",
    "DEVUELTA": "Devuelta",
    "CERRADA": "Cerrada",
    "RECHAZADA": "Rechazada",
    "ANULADA": "Anulada",
}
SOLICITUD_ESTADOS = ("SOLICITADA", "PENDIENTE")


def seed_users():
    """Crea los dos usuarios iniciales solo si la tabla está vacía."""
    db = get_db()
    if db.execute("SELECT COUNT(*) FROM users").fetchone()[0]:
        return
    p = db.execute("SELECT id FROM people ORDER BY id LIMIT 1").fetchone()
    chofer_pw = os.environ.get("SEED_CHOFER_PASSWORD", "Amarok2026!")
    patr_pw = os.environ.get("SEED_PATRIMONIAL_PASSWORD", "Patrimonio2026!")
    db.execute(
        """INSERT INTO users (username, nombre, password_hash, rol, persona_id, email, activo, created_at)
           VALUES (?,?,?,?,?,?,1,?)""",
        ("manzoni", "PEREZ QUINTANO, MANZONI",
         generate_password_hash(chofer_pw), "CHOFER",
         p["id"] if p else None,
         os.environ.get("MAIL_CHOFER", "chofer@ugelchurcampa.gob.pe"), now_iso()),
    )
    db.execute(
        """INSERT INTO users (username, nombre, password_hash, rol, persona_id, email, activo, created_at)
           VALUES (?,?,?,?,?,?,1,?)""",
        ("patrimonial", "CONTROL PATRIMONIAL",
         generate_password_hash(patr_pw), "PATRIMONIAL",
         None, get_setting("email_patrimonial"), now_iso()),
    )
    db.commit()


def _int(val):
    try:
        return int(val)
    except (TypeError, ValueError):
        return 0


def _checkbox(name):
    return 1 if request.form.get(name) == "on" else 0


@app.before_request
def prepare_request():
    if "csrf_token" not in session:
        session["csrf_token"] = secrets.token_hex(24)
    g.user = user_by_id(session.get("user_id"))
    # Endpoints públicos
    endpoint = request.endpoint or ""
    if endpoint in ("login", "static", "health", "manifest", "service_worker"):
        return None
    if not g.user or not g.user["activo"]:
        if request.path.startswith("/api/"):
            return jsonify({"error": "Sesión expirada"}), 401
        return redirect(url_for("login", next=request.full_path.rstrip("?")))
    if request.method in ("POST", "PUT", "DELETE"):
        token = request.form.get("csrf_token") or request.headers.get("X-CSRF-Token", "")
        if not secrets.compare_digest(token, session["csrf_token"]):
            if request.path.startswith("/api/"):
                return jsonify({"error": "Token CSRF inválido"}), 403
            abort(403)
    return None


def role_required(*roles):
    def deco(fn):
        @wraps(fn)
        def wrapper(*args, **kwargs):
            if g.user["rol"] not in roles and g.user["rol"] != "ADMIN":
                abort(403)
            return fn(*args, **kwargs)
        return wrapper
    return deco


def can_view_auth(a):
    if g.user["rol"] in ("PATRIMONIAL", "ADMIN"):
        return True
    return a["solicitado_por"] == g.user["id"] or a["conductor_id"] == g.user["persona_id"]


def get_owned_auth(auth_id):
    a = get_auth(auth_id)
    if not a:
        abort(404)
    if not can_view_auth(a):
        abort(403)
    return a


@app.context_processor
def inject_globals():
    return {
        "current_user": getattr(g, "user", None),
        "csrf_token": session.get("csrf_token", ""),
        "ESTADOS": ESTADOS,
        "user_by_id": user_by_id,
        "is_dev": os.environ.get("APP_ENV", "development") != "production",
    }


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
    try:
        return datetime.strptime(value, "%Y-%m-%d").day
    except (ValueError, TypeError):
        return ""


@app.template_filter("mes")
def f_mes(value):
    try:
        return datetime.strptime(value, "%Y-%m-%d").month
    except (ValueError, TypeError):
        return ""


@app.template_filter("anio")
def f_anio(value):
    try:
        return datetime.strptime(value, "%Y-%m-%d").year % 100
    except (ValueError, TypeError):
        return ""


@app.template_filter("anio4")
def f_anio4(value):
    try:
        return datetime.strptime(value, "%Y-%m-%d").year
    except (ValueError, TypeError):
        return ""


# ---------------- Login / sesión ----------------
@app.route("/login", methods=["GET", "POST"])
def login():
    if request.method == "POST":
        username = request.form.get("username", "").strip().lower()
        password = request.form.get("password", "")
        user = get_db().execute(
            "SELECT * FROM users WHERE lower(username)=? AND activo=1", (username,)
        ).fetchone()
        if user and check_password_hash(user["password_hash"], password):
            session.clear()
            session["csrf_token"] = secrets.token_hex(24)
            session["user_id"] = user["id"]
            session.permanent = True
            nxt = request.form.get("next", "")
            if nxt and nxt.startswith("/") and not nxt.startswith("//"):
                return redirect(nxt)
            return redirect(url_for("index"))
        flash("Usuario o contraseña incorrectos.", "error")
    return render_template("login.html", next=request.args.get("next", ""))


@app.route("/logout", methods=["POST"])
def logout():
    session.clear()
    return redirect(url_for("login"))


@app.route("/health")
def health():
    return jsonify({"ok": True})


# ---------------- Panel principal ----------------
@app.route("/")
def index():
    db = get_db()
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
    if g.user["rol"] == "CHOFER":
        sql += " AND (a.solicitado_por=? OR a.conductor_id=?)"
        params.extend([g.user["id"], g.user["persona_id"]])
    if q:
        sql += """ AND (
            CAST(a.numero AS TEXT) LIKE ? OR a.memo_nro LIKE ? OR a.motivo LIKE ?
            OR p.nombres LIKE ? OR v.placa LIKE ? OR a.lugar_destino LIKE ?
            OR a.distrito LIKE ? OR a.celular_chofer LIKE ?
        )"""
        params.extend([f"%{q}%"] * 8)
    if estado:
        if estado == "SOLICITADA":
            sql += " AND a.estado IN ('SOLICITADA','PENDIENTE')"
        else:
            sql += " AND a.estado = ?"
            params.append(estado)
    sql += " ORDER BY a.fecha DESC, a.id DESC LIMIT 200"
    rows = db.execute(sql, params).fetchall()
    where = "" if g.user["rol"] != "CHOFER" else " WHERE solicitado_por=? OR conductor_id=?"
    cparams = [] if g.user["rol"] != "CHOFER" else [g.user["id"], g.user["persona_id"]]
    counts = {
        r["estado"]: r["n"]
        for r in db.execute(
            "SELECT estado, COUNT(*) AS n FROM authorizations" + where + " GROUP BY estado", cparams
        )
    }
    # En curso activo (para el banner de rastreo)
    en_curso = db.execute(
        "SELECT id, numero, anio FROM authorizations WHERE estado='EN_CURSO' ORDER BY id DESC LIMIT 1"
    ).fetchone()
    return render_template(
        "index.html", rows=rows, q=q, estado=estado, counts=counts,
        total=sum(counts.values()), en_curso=en_curso,
    )


# ---------------- Paso 1: Chofer solicita (autollenado) ----------------
@app.route("/solicitudes/nueva", methods=["GET", "POST"])
@role_required("CHOFER", "PATRIMONIAL", "ADMIN")
def nueva():
    db = get_db()
    defaults = defaults_from_last()
    vehicles = db.execute("SELECT * FROM vehicles WHERE activo=1 ORDER BY placa").fetchall()
    people = db.execute("SELECT * FROM people WHERE activo=1 ORDER BY nombres").fetchall()
    # El chofer ve fijados sus datos y el único vehículo (Amarok)
    if g.user["rol"] == "CHOFER":
        defaults["conductor_id"] = g.user["persona_id"]
        if vehicles:
            defaults["vehicle_id"] = vehicles[0]["id"]
    if request.method == "POST":
        fecha = request.form.get("fecha") or datetime.now().strftime("%Y-%m-%d")
        anio = int(fecha.split("-")[0])
        numero = _int(request.form.get("numero")) or next_numero(anio)
        if db.execute(
            "SELECT id FROM authorizations WHERE numero=? AND anio=?", (numero, anio)
        ).fetchone():
            numero = next_numero(anio)
        per = db.execute("SELECT * FROM people WHERE id=?", (defaults["conductor_id"],)).fetchone()
        data = {
            "numero": numero, "anio": anio, "fecha": fecha,
            "anio_texto": get_setting("anio_texto"),
            "memo_nro": request.form.get("memo_nro", "").strip(),
            "memo_texto": get_setting("memo_texto"),
            "vehicle_id": _int(request.form.get("vehicle_id")) or defaults.get("vehicle_id"),
            "conductor_id": defaults["conductor_id"],
            "solicitante_nombre": request.form.get("solicitante_nombre", "").strip()
            or (per["nombres"] if per else ""),
            "motivo": request.form.get("motivo", "").strip(),
            "distrito": get_setting("distrito"),
            "provincia": get_setting("provincia"),
            "region": get_setting("region"),
            "lugar_destino": request.form.get("lugar_destino", "").strip(),
            "celular_chofer": request.form.get("celular_chofer", "").strip()
            or (per["celular"] if per else ""),
            "km_salida": request.form.get("km_salida", "").strip(),
            "hora_salida": request.form.get("hora_salida", "").strip(),
            "estado": "SOLICITADA",
            "solicitado_por": g.user["id"],
            "created_at": now_iso(), "updated_at": now_iso(),
        }
        if not data["lugar_destino"] or not data["motivo"]:
            flash("Complete el lugar de destino y el motivo de la salida.", "error")
            return render_template(
                "solicitud.html", a={**defaults, **request.form},
                vehicles=vehicles, people=people,
            )
        cols = ", ".join(data)
        cur = db.execute(
            f"INSERT INTO authorizations ({cols}) VALUES ({', '.join(['?']*len(data))})",
            list(data.values()),
        )
        db.commit()
        new_id = cur.lastrowid
        audit(new_id, g.user["id"], "SOLICITAR", None, "SOLICITADA",
              "Solicitud creada por el chofer con autollenado")
        mailer.notify_solicitud(get_auth(new_id))
        flash("Solicitud enviada a Control Patrimonial por correo.", "ok")
        return redirect(url_for("ver", auth_id=new_id))
    return render_template(
        "solicitud.html", a=defaults, vehicles=vehicles, people=people,
    )


@app.route("/autorizaciones/<int:auth_id>/duplicar")
@role_required("CHOFER", "PATRIMONIAL", "ADMIN")
def duplicar(auth_id):
    src = get_owned_auth(auth_id)
    d = defaults_from_last()
    for k in ("vehicle_id", "conductor_id", "lugar_destino", "celular_chofer", "km_salida"):
        if src[k]:
            d[k] = src[k]
    d["duplicada_de"] = src["id"]
    vehicles = get_db().execute("SELECT * FROM vehicles WHERE activo=1 ORDER BY placa").fetchall()
    people = get_db().execute("SELECT * FROM people WHERE activo=1 ORDER BY nombres").fetchall()
    if g.user["rol"] == "CHOFER":
        d["conductor_id"] = g.user["persona_id"]
    return render_template("solicitud.html", a=d, vehicles=vehicles, people=people)


# ---------------- Paso 2: Control Patrimonial autoriza / rechaza ----------------
@app.route("/autorizaciones/<int:auth_id>/autorizar", methods=["POST"])
@role_required("PATRIMONIAL", "ADMIN")
def autorizar(auth_id):
    a = get_owned_auth(auth_id)
    if a["estado"] not in SOLICITUD_ESTADOS:
        flash("Esta solicitud no está pendiente de autorización.", "error")
        return redirect(url_for("ver", auth_id=auth_id))
    db = get_db()
    obs = request.form.get("autorizacion_obs", "").strip()
    db.execute(
        """UPDATE authorizations SET estado='AUTORIZADA', autorizado_por=?, autorizado_at=?,
           autorizacion_obs=?, updated_at=? WHERE id=?""",
        (g.user["id"], now_iso(), obs, now_iso(), auth_id),
    )
    db.commit()
    audit(auth_id, g.user["id"], "AUTORIZAR", a["estado"], "AUTORIZADA", obs)
    chofer = db.execute("SELECT email FROM users WHERE id=?", (a["solicitado_por"],)).fetchone()
    mailer.notify_autorizada(get_auth(auth_id), chofer["email"] if chofer else None)
    flash("Salida AUTORIZADA. Se notificó al chofer por correo.", "ok")
    return redirect(url_for("ver", auth_id=auth_id))


@app.route("/autorizaciones/<int:auth_id>/rechazar", methods=["POST"])
@role_required("PATRIMONIAL", "ADMIN")
def rechazar(auth_id):
    a = get_owned_auth(auth_id)
    if a["estado"] not in SOLICITUD_ESTADOS:
        flash("Esta solicitud no está pendiente de autorización.", "error")
        return redirect(url_for("ver", auth_id=auth_id))
    motivo = request.form.get("rechazado_motivo", "").strip()
    if not motivo:
        flash("Indique el motivo del rechazo.", "error")
        return redirect(url_for("ver", auth_id=auth_id))
    db = get_db()
    db.execute(
        """UPDATE authorizations SET estado='RECHAZADA', rechazado_motivo=?, updated_at=?
           WHERE id=?""",
        (motivo, now_iso(), auth_id),
    )
    db.commit()
    audit(auth_id, g.user["id"], "RECHAZAR", a["estado"], "RECHAZADA", motivo)
    chofer = db.execute("SELECT email FROM users WHERE id=?", (a["solicitado_por"],)).fetchone()
    mailer.notify_rechazada(get_auth(auth_id), chofer["email"] if chofer else None, motivo)
    flash("Solicitud RECHAZADA y notificada al chofer.", "ok")
    return redirect(url_for("ver", auth_id=auth_id))


# ---------------- Paso 3: Chofer inicia salida ----------------
@app.route("/autorizaciones/<int:auth_id>/iniciar", methods=["POST"])
@role_required("CHOFER", "ADMIN")
def iniciar(auth_id):
    a = get_owned_auth(auth_id)
    if a["estado"] != "AUTORIZADA":
        flash("La salida debe estar autorizada por Control Patrimonial antes de iniciar.", "error")
        return redirect(url_for("ver", auth_id=auth_id))
    if not request.form.get("gps_consent"):
        flash("Debe aceptar el consentimiento de geolocalización para iniciar el rastreo.", "error")
        return redirect(url_for("ver", auth_id=auth_id))
    km = request.form.get("km_salida", "").strip()
    if not km or not km.isdigit():
        flash("Ingrese el kilometraje de salida de la sede principal.", "error")
        return redirect(url_for("ver", auth_id=auth_id))
    hora = request.form.get("hora_salida", "").strip() or datetime.now().strftime("%H:%M")
    db = get_db()
    db.execute(
        """UPDATE authorizations SET estado='EN_CURSO', km_salida=?, hora_salida=?,
           iniciado_at=?, gps_consent_at=?, updated_at=?,
           extintor_salida=?, tarjeta_propiedad_salida=?,
           llave_ruedas_gato_salida=?, llave_contacto_salida=? WHERE id=?""",
        (km, hora, now_iso(), now_iso(), now_iso(),
         _checkbox("extintor_salida"), _checkbox("tarjeta_propiedad_salida"),
         _checkbox("llave_ruedas_gato_salida"), _checkbox("llave_contacto_salida"), auth_id),
    )
    db.commit()
    audit(auth_id, g.user["id"], "INICIAR_SALIDA", "AUTORIZADA", "EN_CURSO",
          f"Km salida {km} · Hora {hora} · Consentimiento GPS aceptado")
    mailer.notify_iniciada(get_auth(auth_id))
    flash("Salida EN CURSO. Active el rastreo desde su celular.", "ok")
    return redirect(url_for("rastreo", auth_id=auth_id))


# ---------------- Paso 4: Chofer registra retorno ----------------
@app.route("/autorizaciones/<int:auth_id>/devolver", methods=["POST"])
@role_required("CHOFER", "ADMIN")
def devolver(auth_id):
    a = get_owned_auth(auth_id)
    if a["estado"] != "EN_CURSO":
        flash("Solo se puede registrar el retorno de una salida en curso.", "error")
        return redirect(url_for("ver", auth_id=auth_id))
    km = request.form.get("km_llegada", "").strip()
    hora = request.form.get("hora_devolucion", "").strip()
    if not km or not km.isdigit():
        flash("Ingrese el kilometraje de llegada a la sede.", "error")
        return redirect(url_for("ver", auth_id=auth_id))
    if a["km_salida"] and int(km) < int(a["km_salida"]):
        flash("El kilometraje de llegada no puede ser menor al de salida.", "error")
        return redirect(url_for("ver", auth_id=auth_id))
    if not hora:
        flash("Ingrese la hora de llegada.", "error")
        return redirect(url_for("ver", auth_id=auth_id))
    db = get_db()
    db.execute(
        """UPDATE authorizations SET estado='DEVUELTA', km_llegada=?, hora_devolucion=?,
           fecha_devolucion=?, observaciones_devolucion=?, updated_at=?,
           extintor_devolucion=?, tarjeta_propiedad_devolucion=?,
           llave_ruedas_gato_devolucion=?, llave_contacto_devolucion=? WHERE id=?""",
        (km, hora,
         request.form.get("fecha_devolucion") or datetime.now().strftime("%Y-%m-%d"),
         request.form.get("observaciones_devolucion", "").strip(), now_iso(),
         _checkbox("extintor_devolucion"), _checkbox("tarjeta_propiedad_devolucion"),
         _checkbox("llave_ruedas_gato_devolucion"), _checkbox("llave_contacto_devolucion"),
         auth_id),
    )
    db.commit()
    audit(auth_id, g.user["id"], "REGISTRAR_RETORNO", "EN_CURSO", "DEVUELTA",
          f"Km llegada {km} · Hora {hora}")
    mailer.notify_devuelta(get_auth(auth_id))
    flash("Retorno registrado. Control Patrimonial fue notificado para conformar.", "ok")
    return redirect(url_for("ver", auth_id=auth_id))


# ---------------- Paso 5: Control Patrimonial cierra y congela ----------------
@app.route("/autorizaciones/<int:auth_id>/cerrar", methods=["POST"])
@role_required("PATRIMONIAL", "ADMIN")
def cerrar(auth_id):
    a = get_owned_auth(auth_id)
    if a["estado"] != "DEVUELTA":
        flash("El documento solo puede cerrarse después del retorno del chofer.", "error")
        return redirect(url_for("ver", auth_id=auth_id))
    db = get_db()
    obs = request.form.get("conformacion_obs", "").strip()
    diff_km = ""
    if a["km_salida"] and a["km_llegada"]:
        recorrido = int(a["km_llegada"]) - int(a["km_salida"])
        pts = db.execute(
            "SELECT lat, lon FROM track_points WHERE auth_id=? ORDER BY id", (auth_id,)
        ).fetchall()
        if len(pts) >= 2:
            gps_km = haversine_km(pts)
            if gps_km > 0 and abs(recorrido - gps_km) / max(recorrido, 1) > 0.25:
                diff_km = (f"Alerta: odómetro {recorrido} km vs rastreo GPS {gps_km:.1f} km. ")
                obs = (obs + "\n" if obs else "") + diff_km.strip()

    html = render_template("print.html", a=a, auto=None, snapshot=True, doc_hash="__HASH__")
    html = html.replace("__HASH__", hash_text(html))
    doc_hash = hash_text(html)
    db.execute(
        """INSERT INTO documentos (auth_id, html, sha256, created_at, created_by)
           VALUES (?,?,?,?,?) ON CONFLICT(auth_id) DO UPDATE SET
           html=excluded.html, sha256=excluded.sha256, created_at=excluded.created_at,
           created_by=excluded.created_by""",
        (auth_id, html, doc_hash, now_iso(), g.user["id"]),
    )
    db.execute(
        """UPDATE authorizations SET estado='CERRADA', cerrado_por=?, cerrado_at=?,
           conformacion_obs=?, updated_at=? WHERE id=?""",
        (g.user["id"], now_iso(), obs, now_iso(), auth_id),
    )
    db.commit()
    audit(auth_id, g.user["id"], "CERRAR_CICLO", "DEVUELTA", "CERRADA",
          (diff_km + obs) or "Documento conformado y congelado")
    chofer = db.execute("SELECT email FROM users WHERE id=?", (a["solicitado_por"],)).fetchone()
    mailer.notify_cerrada(get_auth(auth_id), chofer["email"] if chofer else None)
    if diff_km:
        flash("Ciclo CERRADO con alerta de diferencia entre odómetro y GPS.", "error")
    else:
        flash("Ciclo CERRADO. El documento quedó congelado con huella SHA-256.", "ok")
    return redirect(url_for("ver", auth_id=auth_id))


@app.route("/autorizaciones/<int:auth_id>/anular", methods=["POST"])
@role_required("PATRIMONIAL", "ADMIN")
def anular(auth_id):
    a = get_owned_auth(auth_id)
    if a["estado"] in ("CERRADA", "ANULADA"):
        flash("Un documento cerrado no puede anularse.", "error")
        return redirect(url_for("ver", auth_id=auth_id))
    motivo = request.form.get("motivo", "").strip()
    if not motivo:
        flash("Indique el motivo de anulación.", "error")
        return redirect(url_for("ver", auth_id=auth_id))
    db = get_db()
    db.execute(
        "UPDATE authorizations SET estado='ANULADA', rechazado_motivo=?, updated_at=? WHERE id=?",
        (motivo, now_iso(), auth_id),
    )
    db.commit()
    audit(auth_id, g.user["id"], "ANULAR", a["estado"], "ANULADA", motivo)
    flash("Autorización ANULADA.", "ok")
    return redirect(url_for("ver", auth_id=auth_id))


# ---------------- Consulta, impresión y rastreo ----------------
@app.route("/autorizaciones/<int:auth_id>")
def ver(auth_id):
    a = get_owned_auth(auth_id)
    db = get_db()
    historial = db.execute(
        """SELECT l.*, u.username, u.nombre AS usuario_nombre
           FROM audit_log l LEFT JOIN users u ON u.id=l.user_id
           WHERE l.auth_id=? ORDER BY l.id""", (auth_id,)
    ).fetchall()
    avisos = db.execute(
        "SELECT * FROM notifications WHERE auth_id=? ORDER BY id DESC LIMIT 10", (auth_id,)
    ).fetchall()
    doc = db.execute("SELECT sha256, created_at FROM documentos WHERE auth_id=?", (auth_id,)).fetchone()
    pts = db.execute(
        "SELECT lat, lon FROM track_points WHERE auth_id=? ORDER BY id", (auth_id,)
    ).fetchall()
    km_gps = haversine_km(pts) if len(pts) >= 2 else 0
    return render_template(
        "ver.html", a=a, historial=historial, avisos=avisos, doc=doc,
        puntos_gps=len(pts), km_gps=km_gps,
    )


@app.route("/autorizaciones/<int:auth_id>/print")
def imprimir(auth_id):
    a = get_owned_auth(auth_id)
    if a["estado"] == "CERRADA":
        doc = get_db().execute(
            "SELECT html FROM documentos WHERE auth_id=?", (auth_id,)
        ).fetchone()
        if doc:
            return make_response(doc["html"])
    return render_template("print.html", a=a, auto=request.args.get("auto"), snapshot=False)


@app.route("/autorizaciones/<int:auth_id>/rastreo")
def rastreo(auth_id):
    a = get_owned_auth(auth_id)
    rows = get_db().execute(
        "SELECT lat, lon, accuracy, speed, captured_at, created_at "
        "FROM track_points WHERE auth_id=? ORDER BY id", (auth_id,)
    ).fetchall()
    data = {
        "estado": a["estado"],
        "count": len(rows),
        "km_gps": round(haversine_km(rows), 2) if len(rows) >= 2 else 0,
        "last": dict(rows[-1]) if rows else None,
        "points": [{"lat": r["lat"], "lon": r["lon"], "at": r["captured_at"]} for r in rows],
    }
    return render_template("rastreo.html", a=a, track_data=data)


@app.route("/api/track", methods=["POST"])
@role_required("CHOFER", "ADMIN")
def api_track():
    data = request.get_json(silent=True) or {}
    auth_id = _int(data.get("auth_id"))
    a = get_owned_auth(auth_id)
    if a["estado"] != "EN_CURSO":
        return jsonify({"error": "El viaje no está en curso"}), 409
    try:
        lat = float(data.get("lat"))
        lon = float(data.get("lon"))
    except (TypeError, ValueError):
        return jsonify({"error": "Coordenadas inválidas"}), 400
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        return jsonify({"error": "Coordenadas fuera de rango"}), 400
    db = get_db()
    ultimo = db.execute(
        "SELECT created_at FROM track_points WHERE auth_id=? ORDER BY id DESC LIMIT 1", (auth_id,)
    ).fetchone()
    ts = datetime.now().isoformat(timespec="milliseconds")
    if ultimo:
        try:
            delta = (datetime.fromisoformat(ts) - datetime.fromisoformat(ultimo["created_at"])).total_seconds()
            if delta < 8:
                return jsonify({"ok": True, "skipped": True})
        except ValueError:
            pass
    db.execute(
        """INSERT INTO track_points (auth_id, lat, lon, accuracy, speed, captured_at, created_at)
           VALUES (?,?,?,?,?,?,?)""",
        (auth_id, lat, lon,
         float(data["accuracy"]) if data.get("accuracy") is not None else None,
         float(data["speed"]) if data.get("speed") is not None else None,
         str(data.get("captured_at") or ts), ts),
    )
    db.commit()
    count = db.execute("SELECT COUNT(*) FROM track_points WHERE auth_id=?", (auth_id,)).fetchone()[0]
    return jsonify({"ok": True, "count": count})


@app.route("/api/track/<int:auth_id>")
def api_track_get(auth_id):
    a = get_owned_auth(auth_id)
    db = get_db()
    rows = db.execute(
        "SELECT lat, lon, accuracy, speed, captured_at, created_at "
        "FROM track_points WHERE auth_id=? ORDER BY id", (auth_id,)
    ).fetchall()
    return jsonify({
        "estado": a["estado"],
        "count": len(rows),
        "km_gps": round(haversine_km(rows), 2) if len(rows) >= 2 else 0,
        "last": dict(rows[-1]) if rows else None,
        "points": [{"lat": r["lat"], "lon": r["lon"], "at": r["captured_at"]} for r in rows],
    })


# ---------------- Catálogos (compatibles con el sistema anterior) ----------------
@app.route("/personas")
@role_required("CHOFER", "PATRIMONIAL", "ADMIN")
def personas():
    rows = get_db().execute("SELECT * FROM people ORDER BY activo DESC, nombres").fetchall()
    return render_template("personas.html", rows=rows)


@app.route("/personas/guardar", methods=["POST"])
@role_required("PATRIMONIAL", "ADMIN")
def personas_guardar():
    db = get_db()
    pid = request.form.get("id")
    data = (
        request.form.get("nombres", "").strip(), request.form.get("dni", "").strip(),
        request.form.get("cargo", "").strip(), request.form.get("codigo_modular", "").strip(),
        request.form.get("licencia_nro", "").strip(), request.form.get("licencia_clase", "").strip(),
        request.form.get("celular", "").strip(), request.form.get("rol", "CONDUCTOR").strip(),
        1 if request.form.get("activo") == "on" else 0,
    )
    if pid:
        db.execute(
            """UPDATE people SET nombres=?, dni=?, cargo=?, codigo_modular=?, licencia_nro=?,
               licencia_clase=?, celular=?, rol=?, activo=? WHERE id=?""",
            data + (pid,),
        )
    else:
        db.execute(
            """INSERT INTO people (nombres,dni,cargo,codigo_modular,licencia_nro,licencia_clase,celular,rol,activo)
               VALUES (?,?,?,?,?,?,?,?,?)""", data,
        )
    db.commit()
    return redirect(url_for("personas"))


@app.route("/vehiculo")
@role_required("CHOFER", "PATRIMONIAL", "ADMIN")
def vehiculo():
    v = get_db().execute("SELECT * FROM vehicles ORDER BY id LIMIT 1").fetchone()
    return render_template("vehiculo.html", v=v)


@app.route("/vehiculo/guardar", methods=["POST"])
@role_required("PATRIMONIAL", "ADMIN")
def vehiculo_guardar():
    db = get_db()
    vid = request.form.get("id")
    data = (
        request.form.get("placa", "").strip(), request.form.get("marca", "").strip(),
        request.form.get("modelo", "").strip(), request.form.get("color", "").strip(),
        request.form.get("codigo_patrimonial", "").strip(),
        request.form.get("ubicacion_fisica", "").strip(),
        request.form.get("detalle_bien", "").strip(),
    )
    if vid:
        db.execute(
            """UPDATE vehicles SET placa=?, marca=?, modelo=?, color=?, codigo_patrimonial=?,
               ubicacion_fisica=?, detalle_bien=? WHERE id=?""", data + (vid,),
        )
        db.commit()
    return redirect(url_for("vehiculo"))


@app.route("/api/next-numero")
@role_required("CHOFER", "PATRIMONIAL", "ADMIN")
def api_next_numero():
    anio = _int(request.args.get("anio")) or datetime.now().year
    return jsonify({"numero": next_numero(anio), "anio": anio})


# ---------------- Configuración (ADMIN) ----------------
@app.route("/config", methods=["GET", "POST"])
@role_required("ADMIN")
def config():
    db = get_db()
    if request.method == "POST":
        for key in ("anio_texto", "memo_texto", "distrito", "provincia", "region", "email_patrimonial"):
            if key in request.form:
                set_setting(key, request.form[key].strip())
        uid = request.form.get("user_id")
        pw = request.form.get("password", "").strip()
        if uid and len(pw) >= 8:
            db.execute("UPDATE users SET password_hash=? WHERE id=?", (generate_password_hash(pw), uid))
            db.commit()
            flash("Contraseña actualizada.", "ok")
        if request.form.get("test_email"):
            ok = mailer.send_email(
                get_setting("email_patrimonial"),
                "Prueba de correo - Sistema de Salida UGEL Churcampa",
                "Si recibe este mensaje, la configuración SMTP está funcionando.",
            )
            flash("Correo de prueba ENVIADO." if ok else "Correo PENDIENTE/ERROR: revise SMTP_HOST.", "ok" if ok else "error")
        return redirect(url_for("config"))
    return render_template(
        "config.html",
        settings={k: get_setting(k) for k in
                  ("anio_texto", "memo_texto", "distrito", "provincia", "region", "email_patrimonial")},
        users=db.execute("SELECT id, username, nombre, rol, email FROM users").fetchall(),
        avisos=db.execute("SELECT * FROM notifications ORDER BY id DESC LIMIT 20").fetchall(),
    )


@app.route("/manifest.json")
def manifest():
    return jsonify({
        "name": "Control de Salida - UGEL Churcampa",
        "short_name": "Pase Amarok",
        "start_url": "/",
        "display": "standalone",
        "background_color": "#f4f7fb",
        "theme_color": "#1a5fb4",
        "icons": [],
    })


@app.route("/sw.js")
def service_worker():
    resp = make_response(
        "self.addEventListener('install', e => self.skipWaiting());\n"
        "self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));\n"
    )
    resp.headers["Content-Type"] = "application/javascript"
    return resp


init_db(DB_PATH)
with app.app_context():
    seed_users()

if __name__ == "__main__":
    port = int(os.environ.get("PORT", 5000))
    app.run(host="0.0.0.0", port=port, debug=os.environ.get("APP_ENV", "development") != "production")
