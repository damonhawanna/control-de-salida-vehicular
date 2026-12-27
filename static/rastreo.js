/* Rastreo GPS en vivo (Chofer) y monitoreo (Control Patrimonial). */
(function () {
  const cfg = window.TRACK_CONFIG || {};
  const authId = cfg.authId;
  const statusEl = document.getElementById('gps-status');
  const countEl = document.getElementById('track-count');
  const kmEl = document.getElementById('track-km');
  const lastEl = document.getElementById('track-last');
  const btnStart = document.getElementById('btn-gps');
  const btnStop = document.getElementById('btn-gps-stop');
  const btnRefresh = document.getElementById('btn-refresh');

  if (typeof L === 'undefined') {
    statusEl.textContent = 'No se pudo cargar el mapa (Leaflet). Revise la conexión a internet.';
  }
  const map = typeof L !== 'undefined'
    ? L.map('map').setView([-12.3, -74.9], 11)
    : null;
  if (map) {
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© OpenStreetMap contributors'
    }).addTo(map);
  }
  let line = null;
  let marker = null;
  let watchId = null;
  let lastSent = 0;

  function setStatus(text, isError) {
    statusEl.textContent = text;
    statusEl.style.background = isError ? '#fef2f2' : '#f0fdf4';
    statusEl.style.color = isError ? '#991b1b' : '#065f46';
    statusEl.style.borderColor = isError ? '#fecaca' : '#a7f3d0';
  }

  function render(data) {
    countEl.textContent = data.count + ' puntos';
    kmEl.textContent = Number(data.km_gps || 0).toFixed(1) + ' km';
    lastEl.textContent = data.last
      ? (Number(data.last.lat).toFixed(5) + ', ' + Number(data.last.lon).toFixed(5) +
         ' · ' + data.last.captured_at)
      : 'Sin registros';
    const pts = (data.points || []).map(p => [Number(p.lat), Number(p.lon)]);
    if (!map || !pts.length) return;
    if (line) map.removeLayer(line);
    if (marker) map.removeLayer(marker);
    if (pts.length > 1) {
      line = L.polyline(pts, { color: '#1a5fb4', weight: 4, opacity: 0.85 }).addTo(map);
      map.fitBounds(line.getBounds().pad(0.15));
    } else {
      map.setView(pts[0], 15);
    }
    marker = L.circleMarker(pts[pts.length - 1], {
      radius: 8, color: '#fff', weight: 2, fillColor: '#dc2626', fillOpacity: 1
    }).addTo(map).bindPopup('Última ubicación registrada · ' + lastEl.textContent);
  }

  async function refresh() {
    try {
      const resp = await fetch('/api/track/' + authId, { credentials: 'same-origin' });
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      render(await resp.json());
    } catch (e) {
      setStatus('No se pudo consultar el rastreo: ' + e.message, true);
    }
  }

  async function sendPosition(pos) {
    const now = Date.now();
    if (now - lastSent < 8000) return;
    lastSent = now;
    const c = pos.coords;
    try {
      const resp = await fetch('/api/track', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': cfg.csrf },
        body: JSON.stringify({
          auth_id: authId,
          lat: c.latitude,
          lon: c.longitude,
          accuracy: c.accuracy,
          speed: c.speed,
          captured_at: new Date(pos.timestamp || now).toISOString()
        })
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        setStatus('No se registró la posición: ' + (err.error || resp.status), true);
        if (resp.status === 409 && watchId !== null) stopGps();
        return;
      }
      setStatus('Enviando ubicación cada ~10 s · precisión ±' + Math.round(c.accuracy || 0) + ' m. Mantenga la pantalla activa.', false);
      refresh();
    } catch (e) {
      setStatus('Error de red al enviar ubicación: ' + e.message, true);
    }
  }

  function startGps() {
    if (!navigator.geolocation) {
      setStatus('Este navegador no soporta geolocalización.', true);
      return;
    }
    if (watchId !== null) return;
    setStatus('Solicitando permiso de ubicación al celular...', false);
    watchId = navigator.geolocation.watchPosition(sendPosition, (err) => {
      const msgs = {
        1: 'Permiso denegado. Habilite ubicación para este sitio en el navegador.',
        2: 'Ubicación no disponible. Verifique GPS / señal.',
        3: 'Tiempo de espera agotado. Reintente.'
      };
      setStatus(msgs[err.code] || ('Error GPS: ' + err.message), true);
    }, {
      enableHighAccuracy: true,
      maximumAge: 3000,
      timeout: 15000
    });
    btnStart.style.display = 'none';
    btnStop.style.display = 'inline-block';
  }

  function stopGps() {
    if (watchId !== null) {
      navigator.geolocation.clearWatch(watchId);
      watchId = null;
    }
    btnStart.style.display = 'inline-block';
    btnStop.style.display = 'none';
    setStatus('Envío de ubicación detenido.', false);
  }

  if (btnStart) btnStart.addEventListener('click', startGps);
  if (btnStop) btnStop.addEventListener('click', stopGps);
  if (btnRefresh) btnRefresh.addEventListener('click', refresh);

  refresh();
  setInterval(() => {
    refresh();
    if (cfg.estado !== 'EN_CURSO' && watchId !== null) stopGps();
  }, 15000);
})();
