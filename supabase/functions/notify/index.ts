// UGEL Churcampa · Edge Function de notificaciones del ciclo de vida
// Valida JWT + rol + estado, archiva el documento cerrado en Storage y
// envía correos por Resend (o registra PENDIENTE si no hay API key).

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });

const hex = async (text: string) => {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    const authHeader = req.headers.get("Authorization") ?? "";
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: { user }, error: authErr } = await userClient.auth.getUser();
    if (authErr || !user) return json({ error: "Sesión inválida" }, 401);

    const { auth_id, evento } = await req.json() as { auth_id: number; evento: string };
    if (!auth_id || !evento) return json({ error: "auth_id y evento requeridos" }, 400);

    const { data: perfil } = await admin.from("profiles").select("*").eq("id", user.id).single();
    const rol = perfil?.rol ?? "CHOFER";

    const { data: a, error: aErr } = await admin.from("authorizations").select("*").eq("id", auth_id).single();
    if (aErr || !a) return json({ error: "Pase no encontrado" }, 404);

    const esDueno = rol === "PATRIMONIAL" || rol === "ADMIN" ||
      a.solicitado_por === user.id || a.conductor_id === perfil?.persona_id;
    if (!esDueno) return json({ error: "Sin acceso a este pase" }, 403);

    // Validar que el evento coincide con el estado real del pase
    const expected: Record<string, string[]> = {
      SOLICITADA: ["SOLICITADA", "PENDIENTE"],
      AUTORIZADA: ["AUTORIZADA"],
      RECHAZADA: ["RECHAZADA"],
      INICIADA: ["EN_CURSO"],
      DEVUELTA: ["DEVUELTA"],
      CERRADA: ["CERRADA"],
    };
    if (!expected[evento]?.includes(a.estado)) {
      return json({ error: `El evento ${evento} no corresponde al estado ${a.estado}` }, 409);
    }
    if (["AUTORIZADA", "RECHAZADA", "CERRADA"].includes(evento) &&
        !["PATRIMONIAL", "ADMIN"].includes(rol)) {
      return json({ error: "Solo Control Patrimonial puede emitir este aviso" }, 403);
    }

    const { data: settingsRows } = await admin.from("settings").select("key, value");
    const settings = Object.fromEntries((settingsRows ?? []).map((s) => [s.key, s.value]));
    const baseUrl = (Deno.env.get("APP_BASE_URL") ?? "").replace(/\/$/, "");
    const link = baseUrl ? `${baseUrl}/#/pase/${a.id}` : `#/pase/${a.id}`;
    const linkRastreo = baseUrl ? `${baseUrl}/#/rastreo/${a.id}` : `#/rastreo/${a.id}`;
    const destinoPatrimonial = Deno.env.get("MAIL_PATRIMONIAL") ?? settings.email_patrimonial ?? "";

    let choferEmail = Deno.env.get("MAIL_CHOFER") ?? settings.email_chofer ?? "";
    if (a.solicitado_por) {
      const { data: sol } = await admin.from("profiles").select("email").eq("id", a.solicitado_por).single();
      if (sol?.email) choferEmail = sol.email;
    }

    const folio = `N° ${a.numero}/${a.anio}`;
    const mensajes: Record<string, { to: string; subject: string; body: string }> = {
      SOLICITADA: {
        to: destinoPatrimonial,
        subject: `Nueva solicitud de salida ${folio} - Amarok EGU-410`,
        body: `Se registró una nueva solicitud de autorización de salida.\n\nFolio: ${folio}\nFecha: ${a.fecha}\nDestino: ${a.lugar_destino ?? "-"}\nMotivo: ${a.motivo ?? "-"}\n\nIngrese al sistema para leer y autorizar:\n${link}\n`,
      },
      AUTORIZADA: {
        to: choferEmail,
        subject: `Autorización de salida ${folio} APROBADA`,
        body: `Su solicitud fue autorizada por Control Patrimonial.\n\nFolio: ${folio}\nPase listo para imprimir: ${link}\nAl salir de la sede, active el rastreo GPS desde su celular.\n`,
      },
      RECHAZADA: {
        to: choferEmail,
        subject: `Solicitud ${folio} RECHAZADA`,
        body: `Su solicitud de salida fue rechazada.\n\nMotivo: ${a.rechazado_motivo ?? "-"}\n\nVer detalle: ${link}\n`,
      },
      INICIADA: {
        to: destinoPatrimonial,
        subject: `Salida EN CURSO ${folio} - Rastreo activo`,
        body: `El chofer inició la salida de la Amarok EGU-410.\nHora salida: ${a.hora_salida} · Km salida: ${a.km_salida}\n\nMonitorear recorrido: ${linkRastreo}\n`,
      },
      DEVUELTA: {
        to: destinoPatrimonial,
        subject: `Vehículo DEVUELTO ${folio} - Pendiente de conformar`,
        body: `El chofer registró el retorno de la Amarok EGU-410.\nHora llegada: ${a.hora_devolucion} · Km llegada: ${a.km_llegada}\n\nIngrese para validar y cerrar el documento: ${link}\n`,
      },
      CERRADA: {
        to: choferEmail,
        subject: `Pase de salida ${folio} CERRADO y conformado`,
        body: `Control Patrimonial conformó y cerró el ciclo del pase de salida.\n\nDocumento final: ${link}\n`,
      },
    };

    // Congelar copia en Storage al cerrar y verificar huella SHA-256
    if (evento === "CERRADA") {
      const { data: doc } = await admin.from("documentos").select("*").eq("auth_id", auth_id).single();
      if (!doc) return json({ error: "No existe documento congelado" }, 409);
      const hash = await hex(doc.html);
      if (hash !== doc.sha256) return json({ error: "Huella SHA-256 no coincide" }, 409);
      const path = `${a.id}/pase-${a.numero}-${a.anio}.html`;
      const { error: upErr } = await admin.storage
        .from("pases-cerrados")
        .upload(path, doc.html, { contentType: "text/html; charset=utf-8", upsert: true });
      if (!upErr) {
        await admin.from("documentos").update({ storage_path: path }).eq("auth_id", auth_id);
      }
    }

    const msg = mensajes[evento];
    let estado = "PENDIENTE";
    let error: string | null = "RESEND_API_KEY no configurada (aviso registrado)";
    const apiKey = Deno.env.get("RESEND_API_KEY");
    if (apiKey && msg.to) {
      try {
        const res = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            from: Deno.env.get("MAIL_FROM") ?? "UGEL Churcampa <onboarding@resend.dev>",
            to: [msg.to],
            subject: msg.subject,
            text: msg.body,
          }),
        });
        if (res.ok) {
          estado = "ENVIADO";
          error = null;
        } else {
          estado = "ERROR";
          error = (await res.text()).slice(0, 400);
        }
      } catch (e) {
        estado = "ERROR";
        error = String(e).slice(0, 400);
      }
    }

    await admin.from("notifications").insert({
      auth_id,
      destinatario: msg.to || null,
      asunto: msg.subject,
      estado,
      error,
    });

    return json({ ok: true, enviado: estado === "ENVIADO", estado });
  } catch (e) {
    return json({ error: String(e) }, 500);
  }
});
