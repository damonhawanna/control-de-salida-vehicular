/* UGEL Churcampa · Frontend Supabase BaaS (Auth + PostgREST + Realtime + Storage) */
(function () {
  "use strict";

  const cfg = window.SUPABASE_CONFIG || {};
  const CONFIGURED = Boolean(
    cfg.URL && !cfg.URL.includes("TU-PROYECTO") &&
    cfg.ANON_KEY && !cfg.ANON_KEY.includes("TU-CLAVE") &&
    window.supabase
  );
  const sb = CONFIGURED
    ? window.supabase.createClient(cfg.URL, cfg.ANON_KEY, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
      })
    : null;

  const ESTADOS = {
    SOLICITADA: "Solicitada", PENDIENTE: "Solicitada (histórica)",
    AUTORIZADA: "Autorizada", EN_CURSO: "En curso", DEVUELTA: "Devuelta",
    CERRADA: "Cerrada", RECHAZADA: "Rechazada", ANULADA: "Anulada",
  };
  const APP_BASE = location.href.split(/[?#]/)[0];
  const state = {
    user: null, profile: null, settings: {}, vehicles: [], people: [],
    trackChannel: null, estadoChannel: null, authChannel: null, watchId: null, lastSent: 0,
    map: null, line: null, marker: null, currentAuth: null,
  };

  // ------------------------------- Utilidades ------------------------------
  const $ = (sel) => document.querySelector(sel);
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  const pad = (n) => String(n).padStart(2, "0");
  const nowTime = () => { const d = new Date(); return pad(d.getHours()) + ":" + pad(d.getMinutes()); };
  const today = () => { const d = new Date(); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); };
  const badge = (estado) => `<span class="badge badge-${String(estado || "").toLowerCase()}">${esc(ESTADOS[estado] || estado || "")}</span>`;
  const chk = (v) => (v ? "X" : "");
  const isRol = (...roles) => state.profile && roles.includes(state.profile.rol);
  const fLarga = (f) => {
    if (!f) return "";
    const [a, m, d] = String(f).slice(0, 10).split("-");
    const meses = ["ENERO","FEBRERO","MARZO","ABRIL","MAYO","JUNIO","JULIO","AGOSTO","SETIEMBRE","OCTUBRE","NOVIEMBRE","DICIEMBRE"];
    const dt = new Date(Number(a), Number(m) - 1, Number(d));
    const dias = ["DOMINGO","LUNES","MARTES","MIÉRCOLES","JUEVES","VIERNES","SÁBADO"];
    if (isNaN(dt.getTime())) return f;
    return `${dias[dt.getDay()]}, ${pad(dt.getDate())} DE ${meses[dt.getMonth()]} DE ${a}`;
  };
  const fPartes = (f) => { const p = String(f || "").split("-"); return { d: p[2] || "", m: p[1] || "", a: (p[0] || "").slice(-2) }; };
  async function sha256(text) {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  function haversine(pts) {
    let total = 0;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      const r = Math.PI / 180;
      const dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
      const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
      total += 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
    }
    return total;
  }
  function flash(msg, tipo = "ok") {
    const slot = $("#flash-slot");
    slot.innerHTML = `<div class="flash flash-${tipo}">${esc(msg)}</div>`;
    clearTimeout(flash._t);
    flash._t = setTimeout(() => { slot.innerHTML = ""; }, 6000);
  }
  const AUTH_MSGS = {
    "Invalid login credentials": "Correo o contraseña incorrectos.",
    "Email not confirmed": "Su correo aún no está confirmado. Confírmelo en Supabase → Authentication.",
    "User not found": "No existe una cuenta con ese correo.",
    "Invalid email": "El correo ingresado no es válido.",
  };
  function fmtError(e) {
    const msg = (e && (e.message || e.error_description)) || String(e || "Error");
    return AUTH_MSGS[msg] || msg;
  }
  function openDocument(title, html) {
    $("#modal-title").textContent = title;
    // Un iframe aísla el CSS del pase oficial y permite imprimir solo ese documento.
    $("#modal-body").innerHTML =
      `<iframe id="doc-frame" title="Pase oficial" style="width:100%; height:78vh; border:1px solid var(--line); background:#fff;"></iframe>` +
      `<div class="actions" style="margin-top:12px;">` +
      `<button class="btn btn-brand" type="button" id="btn-print-frame">Imprimir / Guardar como PDF</button>` +
      `<button class="btn" type="button" onclick="closeModal()">Cerrar</button></div>`;
    const frame = $("#doc-frame");
    frame.srcdoc = html;
    $("#btn-print-frame").onclick = () => {
      frame.contentWindow.focus();
      frame.contentWindow.print();
    };
    $("#map-modal").style.display = "block";
  }
  window.closeModal = () => {
    $("#map-modal").style.display = "none";
    $("#modal-body").innerHTML = "";
  };

  // ------------------------------ Sesión / datos ---------------------------
  function renderTopbar() {
    if (!state.user || !state.profile) { $("#topbar-slot").innerHTML = ""; return; }
    const p = state.profile;
    $("#topbar-slot").innerHTML = `
      <nav class="topbar">
        <div class="brand">
          <img src="logo-ugel.png" alt="Logo UGEL Churcampa" class="brand-logo">
          <div>
            <div class="brand-title">Control de Salida Vehicular</div>
            <div class="brand-sub">UGEL Churcampa · Camioneta Amarok EGU-410</div>
          </div>
        </div>
        <div class="nav-links">
          <a href="#/" class="nav-link">Pases de salida</a>
          ${isRol("CHOFER", "ADMIN") ? '<a href="#/solicitar" class="nav-link btn-primary">+ Solicitar salida</a>' : ""}
          <a href="demo.html" class="nav-link">Demo</a>
          ${isRol("PATRIMONIAL", "ADMIN") ? '<a href="#/config" class="nav-link">Configuración</a>' : ""}
          <span class="user-chip">${esc(p.nombre)} · <strong>${esc(p.rol)}</strong></span>
          <button class="btn btn-sm" data-act="logout" type="button">Salir</button>
        </div>
      </nav>`;
  }

  async function loadBase() {
    const { data: prof, error: e1 } = await sb.from("profiles").select("*").eq("id", state.user.id).single();
    if (e1 || !prof) throw new Error("No se encontró su perfil en public.profiles. Contacte al administrador.");
    state.profile = prof;
    const [s, v, p] = await Promise.all([
      sb.from("settings").select("key,value"),
      sb.from("vehicles").select("*").eq("activo", true).order("placa"),
      sb.from("people").select("*").eq("activo", true).order("nombres"),
    ]);
    state.settings = Object.fromEntries((s.data || []).map((x) => [x.key, x.value]));
    state.vehicles = v.data || [];
    state.people = p.data || [];
    renderTopbar();
  }

  function subscribeAuths() {
    if (!sb || state.authChannel) return;
    state.authChannel = sb.channel("auths-live")
      .on("postgres_changes", { event: "*", schema: "public", table: "authorizations" }, () => {
        if (location.hash === "#/" || location.hash === "") renderDashboard();
      })
      .subscribe();
  }

  function stopTracking() {
    if (state.watchId !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(state.watchId);
      state.watchId = null;
    }
    [state.trackChannel, state.estadoChannel].forEach((ch) => ch && sb.removeChannel(ch));
    state.trackChannel = null; state.estadoChannel = null;
  }

  function cleanView() { stopTracking(); }

  // ------------------------------- Enrutador -------------------------------
  async function router() {
    if (!CONFIGURED) { renderSetup(); return; }
    const { data: { user } } = await sb.auth.getUser();
    state.user = user;
    if (!user) { renderLogin(); return; }
    try { await loadBase(); } catch (e) { $("#app").innerHTML = `<div class="flash flash-error">${esc(fmtError(e))}</div>`; return; }
    subscribeAuths();
    const hash = location.hash || "#/";
    const parts = hash.replace(/^#\/?/, "").split("/").filter(Boolean);
    cleanView();
    if (parts[0] === "solicitar") await renderSolicitud();
    else if (parts[0] === "pase" && parts[1]) await renderPase(Number(parts[1]));
    else if (parts[0] === "rastreo" && parts[1]) await renderRastreo(Number(parts[1]));
    else if (parts[0] === "config") await renderConfig();
    else await renderDashboard();
  }

  sb && sb.auth.onAuthStateChange((_evt, session) => {
    if (!session) { state.user = null; state.profile = null; renderTopbar(); }
    if (location.hash === "#/" || location.hash === "") router();
  });

  // ------------------------- Vista: configuración initial ------------------
  function renderSetup() {
    $("#topbar-slot").innerHTML = "";
    $("#app").innerHTML = `
      <div class="page-header"><div><h1>Conectar con Supabase</h1>
      <p>El backend aún no tiene las credenciales públicas del proyecto.</p></div></div>
      <div class="card" style="max-width:760px;">
        <div class="section-title">Pasos de configuración</div>
        <ol style="line-height:1.9; font-size:14px;">
          <li>Cree el proyecto en <strong>supabase.com</strong> y ejecute la migración
              <code>supabase/migrations/20261228000000_init_control_vehicular.sql</code> y <code>supabase/seed.sql</code>.</li>
          <li>Cree los usuarios con <code>supabase/scripts/seed_auth.mjs</code> (o en Authentication → Users).</li>
          <li>Copie <strong>Project URL</strong> y <strong>anon public key</strong> en
              <code>docs/supabase-config.js</code> y haga push a GitHub.</li>
          <li>En Supabase → Authentication → URL Configuration agregue
              <code>${esc(APP_BASE)}**</code> como Redirect URL.</li>
        </ol>
        <p class="muted" style="font-size:13px;">La clave <code>anon</code> es pública y está protegida por RLS.
        Nunca publique la clave <code>service_role</code> en el frontend.</p>
        <a class="btn" href="demo.html">Abrir demo sin conexión</a>
      </div>`;
  }

  // ------------------------------- Vista: Login ----------------------------
  function renderLogin() {
    $("#topbar-slot").innerHTML = "";
    $("#app").innerHTML = `
      <div class="login-wrap"><div class="card login-card" style="max-width:430px; padding:28px;">
        <div style="text-align:center; margin-bottom:16px;">
          <img src="logo-ugel.png" alt="Logo UGEL Churcampa" style="width:96px; height:96px; object-fit:contain;">
        </div>
        <div style="text-align:center; margin-bottom:20px;">
          <div class="brand-title" style="font-size:20px;">Control de Salida Vehicular</div>
          <div class="brand-sub">UGEL Churcampa · Amarok EGU-410</div>
        </div>
        <h1 style="margin:0 0 6px; font-size:22px;">Ingresar al sistema</h1>
        <p class="muted" style="margin:0 0 18px; font-size:13px;">Use su cuenta de Chofer o de Control Patrimonial.</p>
        <form data-form="login">
          <div class="field"><label>Correo o usuario</label>
            <input type="text" name="username" required autofocus autocomplete="username" placeholder="manzoni / patrimonial"></div>
          <div class="field" style="margin-top:14px;"><label>Contraseña</label>
            <input type="password" name="password" required autocomplete="current-password"></div>
          <button class="btn btn-brand" type="submit" style="width:100%; margin-top:20px; padding:12px;">Ingresar</button>
        </form>
        <div class="note" style="margin-top:18px; font-size:12px;">
          Use la cuenta institucional asignada por Control Patrimonial. Si olvidó su contraseña,
          solicite el restablecimiento al administrador del sistema.
        </div>
        <div style="text-align:center; margin-top:14px;"><a href="demo.html" style="font-size:12px;">Ver demo sin conexión</a></div>
      </div></div>`;
  }

  // ----------------------------- Vista: Panel ------------------------------
  async function renderDashboard() {
    $("#app").innerHTML = `<div class="note">Cargando pases de salida...</div>`;
    const q = new URLSearchParams(location.search).get("q") || "";
    let query = sb.from("authorizations").select("*").order("fecha", { ascending: false }).order("id", { ascending: false }).limit(200);
    if (q) query = query.or(`memo_nro.ilike.%${q}%,motivo.ilike.%${q}%,lugar_destino.ilike.%${q}%`);
    const { data: rows, error } = await query;
    if (error) { $("#app").innerHTML = `<div class="flash flash-error">${esc(fmtError(error))}</div>`; return; }
    const counts = {};
    (rows || []).forEach((r) => { counts[r.estado] = (counts[r.estado] || 0) + 1; });
    const enCurso = (rows || []).find((r) => r.estado === "EN_CURSO");
    const vehMap = Object.fromEntries(state.vehicles.map((v) => [v.id, v]));
    const perMap = Object.fromEntries(state.people.map((p) => [p.id, p]));

    $("#app").innerHTML = `
      ${enCurso && isRol("PATRIMONIAL", "ADMIN") ? `
      <div class="live-banner"><div><span class="pulse"></span>
        <strong>Salida EN CURSO · N° ${enCurso.numero}/${enCurso.anio}</strong>
        <div style="font-size:12px; opacity:.9;">El chofer puede estar enviando ubicación en vivo.</div></div>
        <a class="btn" href="#/rastreo/${enCurso.id}">Ver rastreo en vivo →</a></div>` : ""}
      <div class="page-header"><div><h1>Pases de salida</h1>
        <p>${isRol("CHOFER") ? "Sus solicitudes y autorizaciones de la camioneta oficial." : "Solicitudes, autorizaciones, monitoreo y cierre del ciclo documental."}</p></div>
        ${isRol("CHOFER", "ADMIN") ? '<a class="btn btn-green" href="#/solicitar">+ Solicitar autorización</a>' : ""}</div>
      <div class="stats" style="grid-template-columns:repeat(6,minmax(0,1fr));">
        <div class="stat total"><div class="n">${(rows || []).length}</div><div class="l">Total</div></div>
        <div class="stat pendiente"><div class="n">${(counts.SOLICITADA || 0) + (counts.PENDIENTE || 0)}</div><div class="l">Solicitadas</div></div>
        <div class="stat autorizada"><div class="n">${counts.AUTORIZADA || 0}</div><div class="l">Autorizadas</div></div>
        <div class="stat en_curso"><div class="n">${counts.EN_CURSO || 0}</div><div class="l">En curso</div></div>
        <div class="stat devuelto"><div class="n">${counts.DEVUELTA || 0}</div><div class="l">Devueltas</div></div>
        <div class="stat cerrada"><div class="n">${counts.CERRADA || 0}</div><div class="l">Cerradas</div></div>
      </div>
      <div class="card">
        <form class="filters" data-form="buscar">
          <div class="field" style="min-width:260px; flex:1;"><label>Buscar</label>
            <input type="text" name="q" value="${esc(q)}" placeholder="Memo, destino, motivo..."></div>
          <div class="field"><label>&nbsp;</label><button class="btn btn-brand" type="submit">Buscar</button></div>
          <div class="field"><label>&nbsp;</label><a class="btn" href="#/">Limpiar</a></div>
        </form>
        <div style="overflow:auto;"><table><thead><tr>
          <th>N° / Fecha</th><th>Destino y motivo</th><th>Horario</th><th>Kilometraje</th><th>Estado</th><th style="min-width:230px;">Acciones</th>
        </tr></thead><tbody>
        ${(rows || []).map((r) => `
          <tr>
            <td style="white-space:nowrap;"><strong style="font-size:16px;">N° ${r.numero}/${r.anio}</strong>
              <div class="muted" style="font-size:12px;">${esc(r.fecha)} · Memo ${esc(r.memo_nro || "-")}</div></td>
            <td style="max-width:320px;"><strong>${esc(r.lugar_destino || "Sin destino")}</strong>
              <div class="muted" style="font-size:12px;">${esc((r.motivo || "").slice(0, 100))}</div>
              <div class="muted" style="font-size:11px;">${esc(perMap[r.conductor_id]?.nombres || "")}</div></td>
            <td style="white-space:nowrap; font-size:13px;"><div>Salida: ${esc(r.hora_salida || "—")}</div>
              <div>Llegada: ${esc(r.hora_devolucion || "—")}</div></td>
            <td style="white-space:nowrap;">${r.km_salida || r.km_llegada ? `<strong>${esc(r.km_salida ?? "—")}</strong> → ${esc(r.km_llegada ?? "—")}` : '<span class="muted">—</span>'}</td>
            <td>${badge(r.estado)}</td>
            <td><div class="actions">
              <a class="btn btn-sm btn-brand" href="#/pase/${r.id}">Abrir</a>
              ${r.estado === "EN_CURSO" ? `<a class="btn btn-sm btn-green" href="#/rastreo/${r.id}">Rastreo</a>` : ""}
              <button class="btn btn-sm" data-act="print" data-id="${r.id}" type="button">Pase PDF</button>
            </div></td>
          </tr>`).join("") || '<tr><td colspan="6" class="muted" style="padding:28px; text-align:center;">No hay pases registrados.</td></tr>'}
        </tbody></table></div>
      </div>`;
  }

  // ------------------------- Vista: Nueva solicitud ------------------------
  async function renderSolicitud() {
    const anio = new Date().getFullYear();
    const [{ data: numData }, { data: last }] = await Promise.all([
      sb.rpc("siguiente_numero", { p_anio: anio }),
      sb.from("authorizations").select("*").order("id", { ascending: false }).limit(1).maybeSingle(),
    ]);
    const per = state.people.find((p) => p.id === state.profile.persona_id) || state.people[0] || {};
    const veh = state.vehicles[0] || {};
    const s = state.settings;
    const ultimoKm = last ? (last.km_llegada || last.km_salida || "") : "";
    const kmSugerido = last && last.km_llegada ? String(Number(last.km_llegada) + 1) : (ultimoKm || "");
    const celular = (last && last.celular_chofer) || per.celular || "";

    $("#app").innerHTML = `
      <div class="page-header"><div><h1>Solicitar autorización de salida</h1>
        <p>Los datos del chofer, vehículo y ubicación se completan automáticamente.</p></div>
        <a class="btn" href="#/">← Volver</a></div>
      <div class="stepper">
        <span class="step active">1 · Solicitud (Chofer)</span><span class="step">2 · Autorización (Patrimonial)</span>
        <span class="step">3 · Salida y rastreo</span><span class="step">4 · Retorno (Chofer)</span><span class="step">5 · Cierre (Patrimonial)</span>
      </div>
      <form class="card" data-form="solicitud">
        <div class="section-title">Datos autocompletados (no editable)</div>
        <div class="grid grid-3">
          <div class="field"><label>Conductor</label><input value="${esc(per.nombres || "")}" readonly></div>
          <div class="field"><label>DNI / Licencia</label><input value="${esc(per.dni || "")} · ${esc(per.licencia_nro || "")} (${esc(per.licencia_clase || "")})" readonly></div>
          <div class="field"><label>Cargo</label><input value="${esc(per.cargo || "")}" readonly></div>
        </div>
        <div class="grid grid-3" style="margin-top:14px;">
          <div class="field"><label>Vehículo</label><input value="${esc(veh.placa || "")} · ${esc(veh.detalle_bien || "")}" readonly></div>
          <div class="field"><label>Código patrimonial</label><input value="${esc(veh.codigo_patrimonial || "")}" readonly></div>
          <div class="field"><label>Ubicación (sede)</label><input value="${esc([s.distrito, s.provincia, s.region].join(" / "))}" readonly></div>
        </div>
        <div class="hr"></div>
        <div class="section-title">Datos del viaje a completar</div>
        <div class="grid grid-4">
          <div class="field"><label>Fecha de la salida *</label><input type="date" name="fecha" value="${today()}" required></div>
          <div class="field"><label>Hora estimada de salida *</label>
            <div class="input-row"><input type="time" name="hora_salida" value="${nowTime()}" required>
              <button class="btn" type="button" data-act="now" data-target="hora_salida">Ahora</button></div></div>
          <div class="field"><label>Memorándum N°</label><input type="text" name="memo_nro" placeholder="Ej. 1174"><span class="help">${esc(s.memo_texto || "")}</span></div>
          <div class="field"><label>Celular del chofer</label><input type="text" name="celular_chofer" value="${esc(celular)}" placeholder="Para contacto y avisos"></div>
        </div>
        <div class="field" style="margin-top:14px;"><label>Lugar de destino *</label>
          <input type="text" name="lugar_destino" required placeholder="Ej. I.E. Juan Velazco Alvarado - Antacalla, Anco"></div>
        <div class="field" style="margin-top:14px;"><label>Detalle del trabajo / motivo *</label>
          <textarea name="motivo" rows="3" required placeholder="Describa la comisión de servicio..."></textarea></div>
        <div class="grid grid-2" style="margin-top:14px;">
          <div class="field"><label>Kilometraje estimado de salida (sede)</label>
            <div class="input-row"><input type="number" name="km_salida" value="${esc(kmSugerido)}" min="0">
              ${ultimoKm ? `<button class="btn" type="button" data-act="set-km" data-val="${esc(ultimoKm)}">Últ. ${esc(ultimoKm)}</button>` : ""}</div>
            <span class="help">Continuidad: ${esc(ultimoKm || "sin registro previo")}. Se valida al salir.</span></div>
          <div class="field"><label>Solicitante (opcional)</label><input type="text" name="solicitante_nombre" placeholder="Otro servidor"></div>
        </div>
        <input type="hidden" name="numero" value="${numData ?? 1}">
        <div class="form-actions">
          <button class="btn btn-brand" type="submit">Enviar solicitud a Control Patrimonial</button>
          <a class="btn" href="#/">Cancelar</a>
          <span class="muted" style="font-size:12px; margin-left:auto;">Recibirá un correo cuando sea autorizada</span>
        </div>
      </form>`;
  }

  // ----------------------------- Vista: Pase -------------------------------
  async function loadPase(id) {
    const [a, hist, notif, doc, pts] = await Promise.all([
      sb.from("authorizations").select("*").eq("id", id).single(),
      sb.from("audit_log").select("*").eq("auth_id", id).order("id"),
      sb.from("notifications").select("*").eq("auth_id", id).order("id", { ascending: false }).limit(10),
      sb.from("documentos").select("sha256, created_at, storage_path").eq("auth_id", id).maybeSingle(),
      sb.from("track_points").select("lat,lon").eq("auth_id", id).order("id"),
    ]);
    if (a.error) throw new Error(fmtError(a.error));
    return { a: a.data, hist: hist.data || [], notif: notif.data || [], doc: doc.data, pts: pts.data || [] };
  }

  async function renderPase(id) {
    $("#app").innerHTML = `<div class="note">Cargando pase...</div>`;
    let data;
    try { data = await loadPase(id); } catch (e) { $("#app").innerHTML = `<div class="flash flash-error">${esc(fmtError(e))}</div>`; return; }
    state.currentAuth = data.a;
    const { a, hist, notif, doc, pts } = data;
    const per = state.people.find((p) => p.id === a.conductor_id) || {};
    const veh = state.vehicles.find((v) => v.id === a.vehicle_id) || {};
    const kmGps = pts.length > 1 ? haversine(pts) : 0;
    const actual = a.estado === "SOLICITADA" || a.estado === "PENDIENTE" ? 0
      : a.estado === "AUTORIZADA" ? 1 : a.estado === "EN_CURSO" ? 2 : a.estado === "DEVUELTA" ? 3 : 4;

    $("#app").innerHTML = `
      <div class="hero-summary">
        <div><div class="big">Pase de salida N° ${a.numero}/${a.anio}</div>
          <div class="sub">${badge(a.estado)} &nbsp; ${esc(fLarga(a.fecha))} · Amarok ${esc(veh.placa || "EGU-410")}</div></div>
        <div class="actions">
          ${a.estado === "EN_CURSO" ? `<a class="btn" href="#/rastreo/${a.id}">📍 Rastreo / Mapa</a>` : ""}
          <button class="btn" data-act="print" data-id="${a.id}" type="button">Imprimir / PDF</button>
        </div>
      </div>
      <div class="stepper">
        ${["1 · Solicitud","2 · Autorización","3 · Salida / GPS","4 · Retorno","5 · Cierre"].map((l, i) =>
          `<span class="step ${i === actual ? "active" : (i < actual ? "done" : "")}">${l}</span>`).join("")}
      </div>

      ${a.estado === "SOLICITADA" && isRol("PATRIMONIAL", "ADMIN") ? `
      <div class="card action-card"><div class="section-title">Revisión y autorización · Control Patrimonial</div>
        <p class="muted" style="font-size:13px;">Verifique los datos de la solicitud antes de autorizar.</p>
        <form data-form="autorizar" data-id="${a.id}">
          <div class="field"><label>Observación de autorización (opcional)</label>
            <input type="text" name="autorizacion_obs" placeholder="Ej. Autorizado para comisión oficial"></div>
          <div class="actions" style="margin-top:14px;">
            <button class="btn btn-green" type="submit">✓ Autorizar salida</button></div>
        </form>
        <form data-form="rechazar" data-id="${a.id}" style="margin-top:12px; max-width:460px;">
          <div class="field"><label>Motivo del rechazo *</label><input type="text" name="rechazado_motivo" required></div>
          <button class="btn btn-danger btn-sm" type="submit" style="margin-top:8px;">Rechazar solicitud</button>
        </form>
      </div>` : ""}

      ${a.estado === "AUTORIZADA" && isRol("CHOFER", "ADMIN") ? `
      <div class="card action-card"><div class="section-title">Iniciar salida · Chofer</div>
        <p class="muted" style="font-size:13px;">Autorizada el ${esc(a.autorizado_at || "-")}. Confirme los datos al retirar la camioneta.</p>
        <form data-form="iniciar" data-id="${a.id}">
          <div class="grid grid-3">
            <div class="field"><label>Hora de salida *</label>
              <div class="input-row"><input type="time" name="hora_salida" value="${esc(a.hora_salida || nowTime())}" required>
                <button class="btn" type="button" data-act="now" data-target="hora_salida">Ahora</button></div></div>
            <div class="field"><label>Km salida (sede) *</label>
              <input type="number" name="km_salida" value="${esc(a.km_salida || "")}" min="0" required></div>
            <div class="field"><label>Celular de contacto</label>
              <input value="${esc(a.celular_chofer || per.celular || "-")}" readonly></div>
          </div>
          <div class="section-title" style="margin-top:18px;">Accesorios entregados (salida)</div>
          <div class="check-group">
            <label><input type="checkbox" name="extintor_salida" checked> Extintor</label>
            <label><input type="checkbox" name="tarjeta_propiedad_salida" checked> Tarjeta de propiedad</label>
            <label><input type="checkbox" name="llave_ruedas_gato_salida" checked> Llave de ruedas y gato</label>
            <label><input type="checkbox" name="llave_contacto_salida" checked> Llave de contacto</label>
          </div>
          <label class="consent-box"><input type="checkbox" name="gps_consent" required>
            <span>Autorizo el registro de geolocalización de mi celular durante esta comisión de servicio,
            para el monitoreo del recorrido de la Amarok por Control Patrimonial (Ley N° 29733).
            El registro es de acceso restringido y se conserva por el plazo institucional.</span></label>
          <div class="form-actions"><button class="btn btn-green" type="submit">▶ Iniciar salida y activar rastreo</button></div>
        </form>
      </div>` : ""}

      ${a.estado === "EN_CURSO" && isRol("CHOFER", "ADMIN") ? `
      <div class="card action-card"><div class="section-title">Registrar retorno a la entidad · Chofer</div>
        <p class="muted" style="font-size:13px;">Complete al regresar; se notificará a Control Patrimonial para conformar el pase.</p>
        <form data-form="devolver" data-id="${a.id}">
          <div class="grid grid-3">
            <div class="field"><label>Fecha de llegada *</label><input type="date" name="fecha_devolucion" value="${today()}" required></div>
            <div class="field"><label>Hora de llegada *</label>
              <div class="input-row"><input type="time" name="hora_devolucion" value="${nowTime()}" required>
                <button class="btn" type="button" data-act="now" data-target="hora_devolucion">Ahora</button></div></div>
            <div class="field"><label>Km de llegada (sede) *</label>
              <input type="number" name="km_llegada" value="${esc(a.km_salida || "")}" min="${esc(a.km_salida || 0)}" required>
              <span class="help">Km salida: ${esc(a.km_salida ?? "-")}</span></div>
          </div>
          <div class="section-title" style="margin-top:18px;">Accesorios verificados al retorno</div>
          <div class="check-group">
            <label><input type="checkbox" name="extintor_devolucion" checked> Extintor</label>
            <label><input type="checkbox" name="tarjeta_propiedad_devolucion" checked> Tarjeta de propiedad</label>
            <label><input type="checkbox" name="llave_ruedas_gato_devolucion" checked> Llave de ruedas y gato</label>
            <label><input type="checkbox" name="llave_contacto_devolucion" checked> Llave de contacto</label>
          </div>
          <div class="field" style="margin-top:10px;"><label>Observaciones / novedades del viaje</label>
            <textarea name="observaciones_devolucion" rows="2"></textarea></div>
          <div class="form-actions" style="margin-top:14px;">
            <button class="btn btn-brand" type="submit">✓ Registrar retorno</button>
            <a class="btn" href="#/rastreo/${a.id}">Ver rastreo</a></div>
        </form>
      </div>` : ""}

      ${a.estado === "DEVUELTA" && isRol("PATRIMONIAL", "ADMIN") ? `
      <div class="card action-card"><div class="section-title">Conformación y cierre · Control Patrimonial</div>
        <p class="muted" style="font-size:13px;">Valide kilometraje, accesorios y recorrido GPS (${pts.length} puntos · ${kmGps.toFixed(1)} km estimados).
        Al cerrar, el documento se congela con SHA-256 y se archiva en Storage.</p>
        <form data-form="cerrar" data-id="${a.id}">
          <div class="field"><label>Observación de conformación (opcional)</label>
            <input type="text" name="conformacion_obs" placeholder="Ej. Conforme, sin novedades"></div>
          <div class="actions" style="margin-top:14px;">
            <button class="btn btn-green" type="submit">✓ Conformar y cerrar ciclo</button></div>
        </form>
      </div>` : ""}

      ${["SOLICITADA", "AUTORIZADA", "EN_CURSO", "DEVUELTA"].includes(a.estado) && isRol("PATRIMONIAL", "ADMIN") ? `
      <details style="margin:12px 0;"><summary class="muted" style="font-size:12px; cursor:pointer;">Anular este pase</summary>
        <form data-form="anular" data-id="${a.id}" style="max-width:440px; margin-top:8px;">
          <div class="field"><label>Motivo de anulación</label><input type="text" name="motivo" required></div>
          <button class="btn btn-danger btn-sm" type="submit" style="margin-top:8px;">Anular</button>
        </form></details>` : ""}

      ${["RECHAZADA", "ANULADA"].includes(a.estado) ? `<div class="flash flash-error">Motivo: ${esc(a.rechazado_motivo || "Sin motivo registrado")}</div>` : ""}

      <div class="grid grid-2">
        <div class="card"><div class="section-title">Conductor / Usuario</div>
          <div class="kv">
            <div class="k">Nombres</div><div class="v big-value">${esc(per.nombres || "-")}</div>
            <div class="k">Cargo</div><div class="v">${esc(per.cargo || "-")}</div>
            <div class="k">DNI / Código modular</div><div class="v">${esc(per.dni || "-")} / ${esc(per.codigo_modular || "-")}</div>
            <div class="k">Licencia</div><div class="v">${esc(per.licencia_nro || "-")} ${per.licencia_clase ? `(${esc(per.licencia_clase)})` : ""}</div>
            <div class="k">Celular</div><div class="v">${esc(a.celular_chofer || per.celular || "-")}</div>
          </div></div>
        <div class="card"><div class="section-title">Viaje y destino</div>
          <div class="kv">
            <div class="k">Ubicación</div><div class="v">${esc([a.distrito, a.provincia, a.region].filter(Boolean).join(" / "))}</div>
            <div class="k">Lugar de destino</div><div class="v big-value">${esc(a.lugar_destino || "-")}</div>
            <div class="k">Memorándum</div><div class="v">${esc(a.memo_nro || "-")} ${a.memo_texto ? `/ ${esc(a.memo_texto)}` : ""}</div>
            <div class="k">Hora salida</div><div class="v">${esc(a.hora_salida || "-")}</div>
            <div class="k">Km salida / llegada</div><div class="v">${esc(a.km_salida ?? "-")} → ${esc(a.km_llegada ?? "-")}</div>
            <div class="k">Hora / fecha llegada</div><div class="v">${esc(a.fecha_devolucion || "-")} · ${esc(a.hora_devolucion || "-")}</div>
          </div></div>
      </div>
      <div class="card"><div class="section-title">Detalle del trabajo / motivo</div>
        <div style="white-space:pre-wrap; font-size:15px; line-height:1.5;">${esc(a.motivo || "-")}</div></div>
      <div class="grid grid-2">
        <div class="card"><div class="section-title">Vehículo</div>
          <div class="kv">
            <div class="k">Placa</div><div class="v big-value">${esc(veh.placa || "EGU-410")}</div>
            <div class="k">Código patrimonial</div><div class="v">${esc(veh.codigo_patrimonial || "-")}</div>
            <div class="k">Ubicación física</div><div class="v">${esc(veh.ubicacion_fisica || "-")}</div>
            <div class="k">Detalle</div><div class="v">${esc(veh.detalle_bien || "-")}</div>
          </div></div>
        <div class="card"><div class="section-title">Devolución y rastreo</div>
          <div class="kv">
            <div class="k">Observaciones</div><div class="v" style="white-space:pre-wrap;">${esc(a.observaciones_devolucion || "-")}</div>
            <div class="k">Rastreo GPS</div><div class="v">${pts.length} puntos · ${kmGps.toFixed(1)} km estimados ${a.gps_consent_at ? "· consentimiento registrado" : ""}</div>
            <div class="k">Conformación</div><div class="v" style="white-space:pre-wrap;">${esc(a.conformacion_obs || a.cerrado_at || "Pendiente")}</div>
            ${doc ? `<div class="k">Huella del documento</div><div class="v"><code style="font-size:11px;">SHA-256 ${esc(doc.sha256.slice(0, 28))}…</code>${doc.storage_path ? `<div class="muted" style="font-size:11px;">Archivado en Storage</div>` : ""}</div>` : ""}
          </div></div>
      </div>
      <div class="grid grid-2">
        <div class="card"><div class="section-title">Línea de tiempo (auditoría)</div>
          <table><thead><tr><th>Fecha</th><th>Acción</th></tr></thead><tbody>
          ${hist.map((h) => `<tr><td style="font-size:12px; white-space:nowrap;">${esc(String(h.created_at).slice(0, 19).replace("T", " "))}</td>
            <td><strong>${esc(h.action)}</strong>${h.from_estado ? ` <span class="muted">(${esc(h.from_estado)} → ${esc(h.to_estado || "")})</span>` : ""}</td></tr>`).join("") || '<tr><td colspan="2" class="muted">Sin eventos.</td></tr>'}
          </tbody></table></div>
        <div class="card"><div class="section-title">Notificaciones por correo</div>
          <table><thead><tr><th>Destinatario</th><th>Estado</th></tr></thead><tbody>
          ${notif.map((n) => `<tr><td style="font-size:12px;">${esc(n.destinatario || "-")}<div class="muted">${esc((n.asunto || "").slice(0, 55))}</div>
            ${n.error ? `<div style="color:#b91c1c; font-size:11px;">${esc(n.error.slice(0, 80))}</div>` : ""}</td>
            <td><span class="badge badge-${n.estado === "ENVIADO" ? "cerrada" : (n.estado === "PENDIENTE" ? "pendiente" : "rechazada")}">${esc(n.estado)}</span></td></tr>`).join("") || '<tr><td colspan="2" class="muted">Sin avisos.</td></tr>'}
          </tbody></table></div>
      </div>`;
  }

  // --------------------------- Vista: Rastreo GPS --------------------------
  async function renderRastreo(id) {
    const { data: a, error } = await sb.from("authorizations").select("*").eq("id", id).single();
    if (error) { $("#app").innerHTML = `<div class="flash flash-error">${esc(fmtError(error))}</div>`; return; }
    const puedeEnviar = isRol("CHOFER", "ADMIN") && a.estado === "EN_CURSO";
    $("#app").innerHTML = `
      <div class="hero-summary">
        <div><div class="big">Rastreo · Pase N° ${a.numero}/${a.anio}</div>
          <div class="sub">${badge(a.estado)} &nbsp; ${esc(a.lugar_destino || "")} · Amarok EGU-410</div></div>
        <div class="actions">${a.estado === "EN_CURSO" ? '<span class="pulse"></span>' : ""}
          <a class="btn" href="#/pase/${a.id}">← Volver al pase</a></div>
      </div>
      <div id="map" class="map-wrap"></div>
      <div class="card" style="margin-top:16px;">
        <div class="section-title">Estado de la señal</div>
        <div class="kv">
          <div class="k">Puntos registrados</div><div class="v" id="track-count">0</div>
          <div class="k">Distancia GPS estimada</div><div class="v" id="track-km">0.0 km</div>
          <div class="k">Última posición</div><div class="v" id="track-last">Sin registros</div>
        </div>
        <div id="gps-status" class="note" style="margin-top:14px;"></div>
        <div class="actions" style="margin-top:14px;">
          ${puedeEnviar ? `<button class="btn btn-green" data-act="start-gps" type="button" data-id="${a.id}">● Activar rastreo GPS</button>
            <button class="btn" data-act="stop-gps" type="button" id="btn-stop-gps" style="display:none;">■ Detener envío</button>` : ""}
          <button class="btn" data-act="refresh-track" type="button" data-id="${a.id}">↻ Actualizar mapa</button>
          <span class="muted" style="font-size:12px; align-self:center;">Actualización en vivo vía Supabase Realtime</span>
        </div>
      </div>
      <div class="card"><div class="section-title">Consentimiento y privacidad (Ley N° 29733)</div>
        <p style="font-size:13px; line-height:1.55;">
          El registro se activa solo durante la comisión autorizada y con consentimiento expreso del chofer.
          Acceso restringido a Control Patrimonial, retención limitada (${esc(state.settings.gps_retencion_dias || "90")} días)
          y protección por políticas RLS.
        </p>
        <div class="note" style="font-size:12px;">${a.gps_consent_at
          ? `<strong>Consentimiento registrado:</strong> ${esc(a.gps_consent_at)}`
          : "Sin consentimiento registrado en este pase."}</div>
        <div class="note" style="font-size:12px; margin-top:10px;">
          <strong>Importante:</strong> en celulares el navegador pausa el envío al apagar la pantalla o cambiar de app.
          Mantenga la pantalla activa durante el viaje; para registro continuo 24/7 se requiere dispositivo GPS dedicado.
        </div></div>`;

    if (typeof L === "undefined") { $("#gps-status").textContent = "No se pudo cargar el mapa (Leaflet)."; return; }
    state.map = L.map("map").setView([-12.3, -74.9], 11);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19, attribution: "© OpenStreetMap contributors"
    }).addTo(state.map);
    state.line = null; state.marker = null;

    await refreshTrack(id);
    state.trackChannel = sb.channel("track-" + id)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "track_points", filter: `auth_id=eq.${id}` },
        () => refreshTrack(id))
      .subscribe();
    state.estadoChannel = sb.channel("estado-" + id)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "authorizations", filter: `id=eq.${id}` },
        (p) => { if (p.new.estado !== "EN_CURSO") stopTracking(); })
      .subscribe();
  }

  async function refreshTrack(id) {
    const { data: rows, error } = await sb.from("track_points").select("lat,lon,captured_at,created_at")
      .eq("auth_id", id).order("id");
    if (error) return;
    const pts = rows || [];
    $("#track-count").textContent = pts.length + " puntos";
    $("#track-km").textContent = haversine(pts).toFixed(1) + " km";
    $("#track-last").textContent = pts.length
      ? `${Number(pts[pts.length - 1].lat).toFixed(5)}, ${Number(pts[pts.length - 1].lon).toFixed(5)} · ${String(pts[pts.length - 1].created_at).slice(11, 19)}`
      : "Sin registros";
    if (!state.map || !pts.length) return;
    if (state.line) state.map.removeLayer(state.line);
    if (state.marker) state.map.removeLayer(state.marker);
    const coords = pts.map((p) => [Number(p.lat), Number(p.lon)]);
    if (coords.length > 1) {
      state.line = L.polyline(coords, { color: "#34599f", weight: 4, opacity: 0.85 }).addTo(state.map);
      state.map.fitBounds(state.line.getBounds().pad(0.15));
    } else state.map.setView(coords[0], 15);
    state.marker = L.circleMarker(coords[coords.length - 1], {
      radius: 8, color: "#fff", weight: 2, fillColor: "#dc2626", fillOpacity: 1
    }).addTo(state.map);
  }
  function setGpsStatus(text, isError) {
    const el = $("#gps-status"); if (!el) return;
    el.textContent = text;
    el.style.background = isError ? "#fef2f2" : "#f0fdf4";
    el.style.color = isError ? "#991b1b" : "#065f46";
    el.style.borderColor = isError ? "#fecaca" : "#a7f3d0";
  }
  function startGps(id) {
    if (!navigator.geolocation) { setGpsStatus("Este navegador no soporta geolocalización.", true); return; }
    if (state.watchId !== null) return;
    setGpsStatus("Solicitando permiso de ubicación al celular...", false);
    state.watchId = navigator.geolocation.watchPosition(async (pos) => {
      const now = Date.now();
      if (now - state.lastSent < 8000) return;
      state.lastSent = now;
      const c = pos.coords;
      const { error } = await sb.from("track_points").insert({
        auth_id: Number(id), lat: c.latitude, lon: c.longitude,
        accuracy: c.accuracy, speed: c.speed, captured_at: new Date(pos.timestamp || now).toISOString(),
      });
      if (error) { setGpsStatus("No se registró la posición: " + fmtError(error), true); return; }
      setGpsStatus(`Enviando ubicación cada ~10 s · precisión ±${Math.round(c.accuracy || 0)} m. Mantenga la pantalla activa.`, false);
      refreshTrack(id);
    }, (err) => {
      const msgs = { 1: "Permiso denegado. Habilite la ubicación para este sitio.", 2: "Ubicación no disponible.", 3: "Tiempo de espera agotado." };
      setGpsStatus(msgs[err.code] || fmtError(err), true);
    }, { enableHighAccuracy: true, maximumAge: 3000, timeout: 15000 });
    const btn = $('[data-act="start-gps"]'); if (btn) btn.style.display = "none";
    const sbBtn = $("#btn-stop-gps"); if (sbBtn) sbBtn.style.display = "inline-block";
  }
  function stopGps() {
    if (state.watchId !== null) { navigator.geolocation.clearWatch(state.watchId); state.watchId = null; }
    const btn = $('[data-act="start-gps"]'); if (btn) btn.style.display = "inline-block";
    const sbBtn = $("#btn-stop-gps"); if (sbBtn) sbBtn.style.display = "none";
    setGpsStatus("Envío de ubicación detenido.", false);
  }

  // ---------------------------- Vista: Config ------------------------------
  async function renderConfig() {
    const [s, prof, n] = await Promise.all([
      sb.from("settings").select("*").order("key"),
      sb.from("profiles").select("*").order("rol"),
      sb.from("notifications").select("*").order("id", { ascending: false }).limit(20),
    ]);
    const setting = Object.fromEntries((s.data || []).map((x) => [x.key, x.value]));
    $("#app").innerHTML = `
      <div class="page-header"><div><h1>Configuración del sistema</h1>
        <p>Datos fijos de la UGEL, usuarios y notificaciones.</p></div><a class="btn" href="#/">← Volver</a></div>
      <div class="card"><div class="section-title">Datos institucionales (autollenado)</div>
        <form data-form="config">
          <div class="grid grid-2">
            ${["anio_texto","memo_texto","distrito","provincia","region","email_patrimonial","email_chofer"].map((k) => `
              <div class="field"><label>${esc(k.replace(/_/g, " "))}</label>
                <input type="text" name="${k}" value="${esc(setting[k] || "")}"></div>`).join("")}
          </div>
          <div class="form-actions"><button class="btn btn-brand" type="submit">Guardar configuración</button></div>
        </form></div>
      <div class="card"><div class="section-title">Usuarios (Supabase Auth + profiles)</div>
        <table><thead><tr><th>Usuario</th><th>Nombre</th><th>Rol</th><th>Correo</th></tr></thead><tbody>
        ${(prof.data || []).map((u) => `<tr><td><strong>${esc(u.username)}</strong></td><td>${esc(u.nombre)}</td>
          <td>${esc(u.rol)}</td><td>${esc(u.email || "-")}</td></tr>`).join("")}
        </tbody></table></div>
      <div class="card"><div class="section-title">Últimas notificaciones</div>
        <table><thead><tr><th>Fecha</th><th>Destinatario</th><th>Asunto</th><th>Estado</th></tr></thead><tbody>
        ${(n.data || []).map((x) => `<tr><td style="font-size:12px;">${esc(String(x.created_at).slice(0, 19).replace("T", " "))}</td>
          <td style="font-size:12px;">${esc(x.destinatario || "-")}</td><td style="font-size:12px;">${esc(x.asunto || "")}
          ${x.error ? `<div style="color:#b91c1c;">${esc(x.error.slice(0, 100))}</div>` : ""}</td>
          <td><span class="badge badge-${x.estado === "ENVIADO" ? "cerrada" : (x.estado === "PENDIENTE" ? "pendiente" : "rechazada")}">${esc(x.estado)}</span></td></tr>`).join("") || '<tr><td colspan="4" class="muted">Sin notificaciones.</td></tr>'}
        </tbody></table></div>`;
  }

  // ----------------------- Generador de pase oficial A4 --------------------
  function buildSheetHTML(a, opts = {}) {
    const per = state.people.find((p) => p.id === a.conductor_id) || {};
    const veh = state.vehicles.find((v) => v.id === a.vehicle_id) || {};
    const s = state.settings;
    const f = fPartes(a.fecha);
    const stamp = opts.snapshot || a.estado === "CERRADA"
      ? '<div class="center" style="margin-bottom:2mm;"><span class="state-stamp">CERRADA · DOCUMENTO CONGELADO</span></div>'
      : (a.estado === "AUTORIZADA" ? '<div class="center" style="margin-bottom:2mm;"><span class="state-stamp">AUTORIZADA POR CONTROL PATRIMONIAL</span></div>' : "");
    const hashNote = opts.doc_hash ? `<div class="hash-note">Cierre conformado · Huella SHA-256: ${esc(opts.doc_hash.slice(0, 36))}…</div>` : "";
    return `<!doctype html><html lang="es"><head><meta charset="utf-8">
      <title>Autorización N° ${a.numero}-${a.anio}</title>
      <style>
        @page { size: A4 portrait; margin: 8mm; }
        * { box-sizing: border-box; }
        body { font-family: Arial, Helvetica, sans-serif; color:#000; margin:0; font-size:11px; line-height:1.25; }
        .toolbar { padding:10px 14px; background:#f3f5f7; border-bottom:1px solid #ccc; display:flex; gap:10px; align-items:center; }
        .toolbar button { padding:8px 14px; font-size:13px; border:1px solid #999; background:#fff; border-radius:4px; cursor:pointer; }
        .toolbar button.primary { background:#34599f; color:#fff; border-color:#34599f; }
        .sheet { position:relative; width:194mm; min-height:281mm; margin:10px auto; padding:2mm 3mm; background:#fff; }
        .center { text-align:center; } .bold { font-weight:bold; }
        .mt4 { margin-top:4mm; }
        .title-top { font-size:11px; font-weight:bold; text-align:center; margin-bottom:2mm; }
        .title-org { font-size:12px; font-weight:bold; text-align:center; }
        .title-doc { font-size:13px; font-weight:bold; text-align:center; margin-top:2mm; text-decoration:underline; }
        table { width:100%; border-collapse:collapse; }
        td, th { border:1px solid #000; padding:1px 3px; vertical-align:middle; }
        .label { font-weight:bold; font-size:10px; }
        .value { font-size:11px; min-height:14px; }
        .value-lg { font-size:11.5px; font-weight:bold; }
        .section { font-weight:bold; font-size:10px; margin:2mm 0 1mm 0; }
        .check { display:inline-block; width:14px; height:14px; border:1px solid #000; text-align:center; line-height:14px; font-size:11px; font-weight:bold; vertical-align:middle; margin:0 4px; }
        .signatures { display:grid; grid-template-columns:1fr 1fr 1fr 1fr; gap:7mm; margin-top:2mm; text-align:center; font-size:10px; }
        .sig-space { height:25mm; }
        .sig-line { border-top:1px solid #000; padding-top:3px; font-weight:bold; font-size:9px; }
        .sig-sub { font-size:8px; color:#444; margin-top:4px; line-height:1.2; }
        .obs-box { border:1px solid #000; min-height:12mm; padding:3px; font-size:10px; text-align:justify; }
        .footer-note { margin-top:1mm; font-size:9px; }
        .state-stamp { display:inline-block; border:1px solid #000; padding:1px 6px; font-size:9px; font-weight:bold; letter-spacing:.4px; }
        .hash-note { font-size:7.5px; color:#333; margin-top:1mm; word-break:break-all; }
        .logo-mark { position:absolute; top:2mm; left:2mm; width:14mm; height:14mm; object-fit:contain; }
        @media print { .toolbar { display:none !important; } .sheet { margin:0; padding:0; width:auto; min-height:auto; } }
      </style></head><body>
      <div class="toolbar"><button class="primary" onclick="window.print()">Imprimir / Guardar como PDF</button>
        <span style="font-size:12px; color:#555;">Autorización N° ${a.numero}-${a.anio}</span></div>
      <div class="sheet">
        <img class="logo-mark" src="${APP_BASE.replace(/index\.html$/, "")}logo-ugel-sm.png" alt="Logo UGEL">
        ${stamp}
        <div class="title-top">${esc(a.anio_texto || s.anio_texto || '"AÑO DE LA RECUPERACIÓN Y CONSOLIDACIÓN DE LA ECONOMÍA PERUANA"')}</div>
        <div class="title-org">UNIDAD DE GESTIÓN EDUCATIVA LOCAL DE CHURCAMPA</div>
        <div class="title-doc">AUTORIZACIÓN DE SALIDA OFICIAL - CAMIONETA</div>
        <table class="mt4" style="border:none;"><tr>
          <td style="border:none; width:55%; vertical-align:top; padding:0;"><table>
            <tr><td class="label" style="width:22%;">FECHA</td><td class="label center">DÍA</td><td class="label center">MES</td><td class="label center">AÑO</td><td class="label center">N° AUTORIZACIÓN</td></tr>
            <tr><td style="height:20px;"></td><td class="center value">${esc(f.d)}</td><td class="center value">${esc(f.m)}</td>
              <td class="center value">${esc(f.a)}</td><td class="center value bold" style="font-size:14px;">${a.numero}</td></tr>
          </table></td>
          <td style="border:none; width:5%;"></td>
          <td style="border:none; width:40%; vertical-align:top; padding:0;"><table>
            <tr><td class="label center">REFERENCIA</td></tr>
            <tr><td class="label">MEMORÁNDUM N° <span style="font-weight:normal;">${esc(a.memo_nro || "")}</span></td></tr>
            <tr><td style="height:18px; font-size:10px;">${esc(a.memo_texto || s.memo_texto || "")}</td></tr>
          </table></td></tr></table>
        <div class="section">DATOS DEL USUARIO</div>
        <table>
          <tr><td class="label" style="width:25%;">APELLIDOS Y NOMBRES:</td><td class="value value-lg" colspan="5">${esc(per.nombres || "")}</td></tr>
          <tr><td class="label">CARGO:</td><td class="value" colspan="5">${esc(per.cargo || "")}</td></tr>
          <tr><td class="label">D.N.I. N°</td><td class="value" style="width:20%;">${esc(per.dni || "")}</td>
            <td class="label" style="width:18%;">CÓDIGO MODULAR</td><td class="value" colspan="3">${esc(per.codigo_modular || "")}</td></tr>
          <tr><td class="label">LICENCIA DE CONDUCIR N°:</td><td class="value">${esc(per.licencia_nro || "")}</td>
            <td class="label">CLASE</td><td class="value" colspan="3">${esc(per.licencia_clase || "")}</td></tr>
          <tr><td class="label">CELULAR DEL CHOFER:</td><td class="value" colspan="5">${esc(a.celular_chofer || per.celular || "")}</td></tr>
        </table>
        <div class="section">DETALLE DEL TRABAJO A REALIZAR</div>
        <div class="obs-box" style="min-height:16mm; font-size:11px;">${esc(a.motivo || "")}</div>
        <div class="section">DATOS DEL VIAJE / DESTINO</div>
        <table>
          <tr><td class="label" style="width:16%;">DISTRITO</td><td class="value" style="width:22%;">${esc(a.distrito || "")}</td>
            <td class="label" style="width:16%;">PROVINCIA</td><td class="value" style="width:22%;">${esc(a.provincia || "")}</td>
            <td class="label" style="width:10%;">REGIÓN</td><td class="value">${esc(a.region || "")}</td></tr>
          <tr><td class="label" colspan="2">LUGAR DE DESTINO</td><td class="value value-lg" colspan="4">${esc(a.lugar_destino || "")}</td></tr>
        </table>
        <div class="section" style="text-align:center; margin-top:3mm; text-decoration:underline;">PASE DE SALIDA DE VEHÍCULO OFICIAL DE LA UNIDAD DE GESTIÓN EDUCATIVA LOCAL DE CHURCAMPA</div>
        <div class="section">DATOS DEL VEHÍCULO</div>
        <table>
          <tr><td class="label" style="width:20%;">PLACA</td><td class="value" style="width:30%;">${esc(veh.placa || "EGU-410")}</td>
            <td class="label" style="width:25%;">CÓDIGO PATRIMONIAL</td><td class="value">${esc(veh.codigo_patrimonial || "")}</td></tr>
          <tr><td class="label">LUGAR DE UBICACIÓN FÍSICA</td><td class="value">${esc(veh.ubicacion_fisica || "")}</td>
            <td class="label">DETALLE DEL BIEN</td><td class="value">${esc(veh.detalle_bien || "")}</td></tr>
        </table>
        <div class="section">OBSERVACIONES:</div>
        <div class="obs-box">El trabajador es responsable directo del mantenimiento, conservación y preservación en buen estado cada uno de los bienes patrimoniales que ha recibido para uso de la oficina; por lo tanto, el deterioro o la pérdida de alguno de ellos por descuido o negligencia da lugar a su reparación o reposición con fondos de su propio peculio. El bien debe permanecer en el local asignado, estando prohibido retirar del recinto en calidad de préstamo u otra, los infractores serán denunciados y penados de acuerdo a Ley.</div>
        <div class="signatures">
          <div><div class="sig-space"></div><div class="sig-line">SOLICITANTE</div><div class="sig-sub">Firma / Sello<br>Nombre y cargo</div></div>
          <div><div class="sig-space"></div><div class="sig-line">CHOFER</div><div class="sig-sub">Firma / Sello<br>Nombre y cargo</div></div>
          <div><div class="sig-space"></div><div class="sig-line">V°B° DE ADMINISTRACIÓN</div><div class="sig-sub">Firma / Sello<br>Nombre y cargo</div></div>
          <div><div class="sig-space"></div><div class="sig-line">CONTROL PATRIMONIAL</div><div class="sig-sub">Firma / Sello<br>Nombre y cargo</div></div>
        </div>
        <table class="mt4" style="border:none;"><tr>
          <td style="border:none; width:60%; vertical-align:top; padding:0;"><table>
            <tr><td class="label" style="width:35%;">RECIBIDO POR:</td><td class="value">${esc(per.nombres || "")}</td></tr></table>
            <div class="section" style="margin-top:3mm;">DEVOLUCIÓN:</div>
            <table><tr><td class="label" style="width:25%;">FECHA:</td>
              <td class="value">${esc(a.fecha_devolucion ? fLarga(a.fecha_devolucion) : "")}</td></tr>
              <tr><td class="label" colspan="2">OBSERVACIONES:</td></tr>
              <tr><td class="value" colspan="2" style="height:16mm; vertical-align:top;">${esc(a.observaciones_devolucion || "")}</td></tr></table>
          </td>
          <td style="border:none; width:6%;"></td>
          <td style="border:none; width:34%; vertical-align:top; padding:0;"><table>
            <tr><td class="label">HORA DE SALIDA</td><td class="value center" style="width:40%;">${esc(a.hora_salida || "")}</td></tr>
            <tr><td class="label">HORA DE DEVOLUCIÓN</td><td class="value center">${esc(a.hora_devolucion || "")}</td></tr>
            <tr><td class="label">KM SALIDA (SEDE)</td><td class="value center">${esc(a.km_salida ?? "")}</td></tr>
            <tr><td class="label">KM LLEGADA (DESTINO)</td><td class="value center">${esc(a.km_llegada ?? "")}</td></tr>
          </table>
          <div style="margin-top:12mm; text-align:center;">
            <div class="sig-space" style="height:20mm;"></div>
            <div class="sig-line" style="width:90%; margin:0 auto;">FIRMA / CP - DEVOLUCIÓN</div>
            <div class="sig-sub">Firma / Sello<br>Nombre y cargo</div></div>
          </td></tr></table>
        <div class="section mt4">ACCESORIOS / VERIFICACIÓN</div>
        <table>
          <tr><td style="width:35%;">EXTINTOR</td><td style="width:15%; text-align:center;">( <span class="check">${chk(a.extintor_salida)}</span> )</td>
            <td style="width:30%;">TARJETA DE PROPIEDAD</td><td style="width:20%; text-align:center;">( <span class="check">${chk(a.tarjeta_propiedad_salida)}</span> )</td></tr>
          <tr><td>LLAVE DE RUEDAS Y GATO</td><td style="text-align:center;">( <span class="check">${chk(a.llave_ruedas_gato_salida)}</span> )</td>
            <td>LLAVE DE CONTACTO</td><td style="text-align:center;">( <span class="check">${chk(a.llave_contacto_salida)}</span> )</td></tr>
        </table>
        <div class="footer-note">Documento generado por el Sistema de Salida de Vehículos - UGEL Churcampa. N° ${a.numero}/${a.anio}.</div>
        ${hashNote}
      </div></body></html>`;
  }

  async function imprimirPase(id) {
    const { data: a, error } = await sb.from("authorizations").select("*").eq("id", id).single();
    if (error) { flash(fmtError(error), "error"); return; }
    if (a.estado === "CERRADA") {
      const { data: doc } = await sb.from("documentos").select("html").eq("auth_id", id).maybeSingle();
      if (doc) { openDocument(`Pase N° ${a.numero}/${a.anio} (congelado)`, doc.html); return; }
    }
    openDocument(`Pase N° ${a.numero}/${a.anio}`, buildSheetHTML(a));
  }
  async function notifyEvent(auth_id, evento) {
    const { error } = await sb.functions.invoke("notify", { body: { auth_id, evento } });
    if (error) console.warn("Aviso " + evento + ":", fmtError(error));
  }

  // ------------------------------ Eventos ----------------------------------
  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-act]");
    if (!el) return;
    const act = el.dataset.act;
    if (act === "logout") { sb.auth.signOut().then(() => router()); }
    else if (act === "now") { const t = document.querySelector(`[name="${el.dataset.target}"]`); if (t) t.value = nowTime(); }
    else if (act === "set-km") { const t = document.querySelector('[name="km_salida"]'); if (t) t.value = el.dataset.val; }
    else if (act === "print") imprimirPase(Number(el.dataset.id));
    else if (act === "start-gps") startGps(Number(el.dataset.id));
    else if (act === "stop-gps") stopGps();
    else if (act === "refresh-track") refreshTrack(Number(el.dataset.id));
  });

  document.addEventListener("submit", async (e) => {
    const form = e.target.closest("form[data-form]");
    if (!form) return;
    e.preventDefault();
    const tipo = form.dataset.form;
    const id = Number(form.dataset.id || 0);
    const f = Object.fromEntries(new FormData(form).entries());
    const cb = (v) => v === "on";

    try {
      if (tipo === "buscar") {
        const q = encodeURIComponent(f.q || "");
        location.hash = "#/";
        history.replaceState(null, "", location.pathname + (q ? `?q=${q}` : "") + "#/");
        renderDashboard();
        return;
      }
      if (tipo === "login") {
        let email = String(f.username || "").trim();
        if (!email.includes("@")) {
          const map = { manzoni: "80296294@huancavelica.edu.pe", patrimonial: "sasy_148@hotmail.com" };
          email = map[email.toLowerCase()] || `${email}@ugelchurcampa.gob.pe`;
        }
        const { error } = await sb.auth.signInWithPassword({ email, password: f.password });
        if (error) throw error;
        await router();
        return;
      }
      if (tipo === "solicitud") {
        const fecha = f.fecha || today();
        const anio = Number(String(fecha).slice(0, 4));
        const numero = Number(f.numero) || (await sb.rpc("siguiente_numero", { p_anio: anio })).data;
        const { data: ins, error } = await sb.from("authorizations").insert({
          numero, anio, fecha,
          anio_texto: state.settings.anio_texto || null,
          memo_nro: f.memo_nro || null,
          memo_texto: state.settings.memo_texto || null,
          vehicle_id: state.vehicles[0]?.id,
          conductor_id: state.profile.persona_id,
          solicitante_nombre: f.solicitante_nombre || state.profile.nombre,
          motivo: f.motivo,
          distrito: state.settings.distrito || null,
          provincia: state.settings.provincia || null,
          region: state.settings.region || null,
          lugar_destino: f.lugar_destino,
          celular_chofer: f.celular_chofer || null,
          km_salida: f.km_salida ? Number(f.km_salida) : null,
          hora_salida: f.hora_salida || null,
          estado: "SOLICITADA",
          solicitado_por: state.user.id,
        }).select("id").single();
        if (error) throw error;
        await notifyEvent(ins.id, "SOLICITADA");
        flash("Solicitud enviada a Control Patrimonial.");
        location.hash = `#/pase/${ins.id}`;
        return;
      }
      if (tipo === "autorizar") {
        const { error } = await sb.from("authorizations").update({
          estado: "AUTORIZADA", autorizado_por: state.user.id, autorizado_at: new Date().toISOString(),
          autorizacion_obs: f.autorizacion_obs || null,
        }).eq("id", id);
        if (error) throw error;
        await notifyEvent(id, "AUTORIZADA");
        flash("Salida AUTORIZADA. Se notificó al chofer.");
      } else if (tipo === "rechazar") {
        const { error } = await sb.from("authorizations").update({
          estado: "RECHAZADA", rechazado_motivo: f.rechazado_motivo,
        }).eq("id", id);
        if (error) throw error;
        await notifyEvent(id, "RECHAZADA");
        flash("Solicitud RECHAZADA.", "error");
      } else if (tipo === "iniciar") {
        const ts = new Date().toISOString();
        const { error } = await sb.from("authorizations").update({
          estado: "EN_CURSO", hora_salida: f.hora_salida, km_salida: Number(f.km_salida),
          iniciado_at: ts, gps_consent_at: ts,
          extintor_salida: cb(f.extintor_salida), tarjeta_propiedad_salida: cb(f.tarjeta_propiedad_salida),
          llave_ruedas_gato_salida: cb(f.llave_ruedas_gato_salida), llave_contacto_salida: cb(f.llave_contacto_salida),
        }).eq("id", id);
        if (error) throw error;
        await notifyEvent(id, "INICIADA");
        flash("Salida EN CURSO. Active el rastreo desde su celular.");
        location.hash = `#/rastreo/${id}`;
        return;
      } else if (tipo === "devolver") {
        const a = state.currentAuth;
        if (a && a.km_salida && Number(f.km_llegada) < Number(a.km_salida)) throw new Error("El km de llegada no puede ser menor al de salida");
        const { error } = await sb.from("authorizations").update({
          estado: "DEVUELTA", km_llegada: Number(f.km_llegada), hora_devolucion: f.hora_devolucion,
          fecha_devolucion: f.fecha_devolucion, observaciones_devolucion: f.observaciones_devolucion || null,
          extintor_devolucion: cb(f.extintor_devolucion), tarjeta_propiedad_devolucion: cb(f.tarjeta_propiedad_devolucion),
          llave_ruedas_gato_devolucion: cb(f.llave_ruedas_gato_devolucion), llave_contacto_devolucion: cb(f.llave_contacto_devolucion),
        }).eq("id", id);
        if (error) throw error;
        await notifyEvent(id, "DEVUELTA");
        flash("Retorno registrado. Patrimonial fue notificado.");
      } else if (tipo === "cerrar") {
        const { data: a, error: eA } = await sb.from("authorizations").select("*").eq("id", id).single();
        if (eA) throw eA;
        let obs = f.conformacion_obs || "";
        if (a.km_salida && a.km_llegada) {
          const rec = Number(a.km_llegada) - Number(a.km_salida);
          const { data: pts } = await sb.from("track_points").select("lat,lon").eq("auth_id", id).order("id");
          const gps = pts && pts.length > 1 ? haversine(pts) : 0;
          if (gps > 0 && Math.abs(rec - gps) / Math.max(rec, 1) > 0.25) {
            obs = (obs ? obs + "\n" : "") + `Alerta: odómetro ${rec} km vs rastreo GPS ${gps.toFixed(1)} km.`;
          }
        }
        const plantilla = buildSheetHTML(a, { snapshot: true, doc_hash: "__HASH__" });
        const h1 = await sha256(plantilla);
        const htmlFinal = plantilla.replace("__HASH__", h1);
        const hashFinal = await sha256(htmlFinal);
        const { error: eDoc } = await sb.from("documentos").insert({
          auth_id: id, html: htmlFinal, sha256: hashFinal, created_by: state.user.id,
        });
        if (eDoc) throw eDoc;
        const { error: eUpd } = await sb.from("authorizations").update({
          estado: "CERRADA", cerrado_por: state.user.id, cerrado_at: new Date().toISOString(),
          conformacion_obs: obs,
        }).eq("id", id);
        if (eUpd) throw eUpd;
        await notifyEvent(id, "CERRADA");
        flash("Ciclo CERRADO. Documento congelado con SHA-256 y archivado.");
      } else if (tipo === "anular") {
        const { error } = await sb.from("authorizations").update({
          estado: "ANULADA", rechazado_motivo: f.motivo,
        }).eq("id", id);
        if (error) throw error;
        flash("Autorización ANULADA.");
      } else if (tipo === "config") {
        const rows = Object.entries(f).map(([key, value]) => ({ key, value: String(value).trim() }));
        const { error } = await sb.from("settings").upsert(rows, { onConflict: "key" });
        if (error) throw error;
        await loadBase();
        flash("Configuración guardada.");
        return;
      }
      await renderPase(id);
    } catch (err) {
      flash(fmtError(err), "error");
    }
  });

  window.addEventListener("hashchange", router);
  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
  }
  router();
})();
