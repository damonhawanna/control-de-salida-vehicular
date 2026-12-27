"""Envío de correos SMTP con registro en la tabla notifications.

Sin SMTP configurado, los avisos se registran como PENDIENTE para que el
flujo funcione en local y quede evidencia de cada notificación.
"""
import os
import smtplib
from email.message import EmailMessage

from flask import current_app

from db import get_setting, log_notification


def patrimonial_email():
    return (os.environ.get("MAIL_PATRIMONIAL", "").strip()
            or get_setting("email_patrimonial", "")
            or current_app.config.get("MAIL_PATRIMONIAL", ""))


def send_email(to, subject, body, auth_id=None, html=None):
    to = (to or "").strip()
    if not to:
        return False

    host = os.environ.get("SMTP_HOST", "").strip()
    port = int(os.environ.get("SMTP_PORT", "587"))
    user = os.environ.get("SMTP_USER", "").strip()
    password = os.environ.get("SMTP_PASSWORD", "").strip()
    sender = os.environ.get("SMTP_FROM", "").strip() or user or "sistema@ugelchurcampa.gob.pe"
    use_tls = os.environ.get("SMTP_TLS", "1") != "0"

    msg = EmailMessage()
    msg["From"] = sender
    msg["To"] = to
    msg["Subject"] = subject
    msg.set_content(body)
    if html:
        msg.add_alternative(html, subtype="html")

    if not host:
        log_notification(auth_id, to, subject, "PENDIENTE",
                         "SMTP_HOST no configurado (modo local)")
        current_app.logger.info("Correo PENDIENTE (sin SMTP) para %s: %s", to, subject)
        return False

    try:
        if port == 465:
            with smtplib.SMTP_SSL(host, port, timeout=10) as smtp:
                if user:
                    smtp.login(user, password)
                smtp.send_message(msg)
        else:
            with smtplib.SMTP(host, port, timeout=10) as smtp:
                smtp.ehlo()
                if use_tls:
                    smtp.starttls()
                    smtp.ehlo()
                if user:
                    smtp.login(user, password)
                smtp.send_message(msg)
        log_notification(auth_id, to, subject, "ENVIADO")
        return True
    except Exception as exc:
        log_notification(auth_id, to, subject, "ERROR", str(exc)[:400])
        current_app.logger.warning("Fallo al enviar correo a %s: %s", to, exc)
        return False


def link(path):
    base = os.environ.get("APP_BASE_URL", "").rstrip("/")
    return f"{base}{path}" if base else path


def notify_solicitud(auth):
    to = patrimonial_email()
    url = link(f"/autorizaciones/{auth['id']}")
    return send_email(
        to,
        f"Nueva solicitud de salida N° {auth['numero']}/{auth['anio']} - Amarok EGU-410",
        f"Se registró una nueva solicitud de autorización de salida.\n\n"
        f"N°: {auth['numero']}/{auth['anio']}\n"
        f"Fecha: {auth['fecha']}\n"
        f"Destino: {auth['lugar_destino'] or '-'}\n"
        f"Motivo: {auth['motivo'] or '-'}\n\n"
        f"Ingrese al sistema para leer y autorizar:\n{url}\n",
        auth_id=auth["id"],
    )


def notify_autorizada(auth, chofer_email):
    url = link(f"/autorizaciones/{auth['id']}/print")
    return send_email(
        chofer_email,
        f"Autorización de salida N° {auth['numero']}/{auth['anio']} APROBADA",
        f"Su solicitud fue autorizada por Control Patrimonial.\n\n"
        f"Pase de salida: {url}\n"
        f"Al salir de la sede, ingrese a Rastreo e inicie el registro de ubicación.\n",
        auth_id=auth["id"],
    )


def notify_rechazada(auth, chofer_email, motivo):
    url = link(f"/autorizaciones/{auth['id']}")
    return send_email(
        chofer_email,
        f"Solicitud N° {auth['numero']}/{auth['anio']} RECHAZADA",
        f"Su solicitud de salida fue rechazada.\n\nMotivo: {motivo}\n\nVer detalle: {url}\n",
        auth_id=auth["id"],
    )


def notify_iniciada(auth):
    to = patrimonial_email()
    url = link(f"/autorizaciones/{auth['id']}/rastreo")
    return send_email(
        to,
        f"Salida EN CURSO N° {auth['numero']}/{auth['anio']} - Rastreo activo",
        f"El chofer inició la salida de la Amarok EGU-410.\n"
        f"Hora salida: {auth['hora_salida']} · Km salida: {auth['km_salida']}\n\n"
        f"Monitorear recorrido: {url}\n",
        auth_id=auth["id"],
    )


def notify_devuelta(auth):
    to = patrimonial_email()
    url = link(f"/autorizaciones/{auth['id']}")
    return send_email(
        to,
        f"Vehículo DEVUELTO N° {auth['numero']}/{auth['anio']} - Pendiente de conformar",
        f"El chofer registró el retorno de la Amarok EGU-410.\n"
        f"Hora llegada: {auth['hora_devolucion']} · Km llegada: {auth['km_llegada']}\n\n"
        f"Ingrese para validar y cerrar el documento: {url}\n",
        auth_id=auth["id"],
    )


def notify_cerrada(auth, chofer_email):
    url = link(f"/autorizaciones/{auth['id']}/print")
    return send_email(
        chofer_email,
        f"Pase de salida N° {auth['numero']}/{auth['anio']} CERRADO y conformado",
        f"Control Patrimonial conformó y cerró el ciclo del pase de salida.\n\n"
        f"Documento final: {url}\n",
        auth_id=auth["id"],
    )
