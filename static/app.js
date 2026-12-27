/* Utilidades compartidas del sistema de salida vehicular. */
function setNow(inputId) {
  const el = document.getElementById(inputId);
  if (!el) return;
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  el.value = pad(d.getHours()) + ':' + pad(d.getMinutes());
}

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}
