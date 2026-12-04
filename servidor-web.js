// Servidor HTTP mínimo de ROCK, pensado para Render: Render exige
// que el servicio escuche en el puerto de la variable PORT, y de paso
// esta página es el canal para entregar el código de emparejamiento
// (el código solo sirve tecleándolo en el WhatsApp del número dueño,
// así que mostrarlo aquí es seguro y es lo acordado con Daniel).
//
// Una sola ruta pública: GET /
//   - Rock vinculado → «Rock en línea 🤖»
//   - Pendiente con código → el código de emparejamiento vigente, en
//     grande, con su hora de generación y los pasos para teclearlo.
//   - Pendiente en enfriamiento → aviso de la espera entre intentos
//     (sin código: los códigos de intentos fallidos están muertos).
// Cualquier otra ruta: 404, sin datos.

import http from 'node:http';

function escaparHtml(s) {
  return String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
}

const ESTILO = `
  body { font-family: system-ui, sans-serif; background: #0b141a; color: #e9edef;
         margin: 0; display: flex; min-height: 100vh; align-items: center;
         justify-content: center; }
  main { text-align: center; padding: 2rem 1rem; max-width: 34rem; }
  .codigo { font-size: 3rem; font-weight: 700; letter-spacing: .35rem;
            background: #1f2c34; border-radius: 1rem; padding: 1rem .5rem;
            margin: 1rem 0; }
  .tenue { color: #8696a0; }
`;

export function paginaRock({
  vinculado = false,
  codigo = null,
  codigoEn = null,
  enfriamientoHasta = null,
} = {}) {
  let cuerpo;
  if (vinculado) {
    cuerpo = `
      <h1>Rock en línea 🤖</h1>
      <p>Rock está vinculado y funcionando.</p>
      <p class="tenue">Para usarlo, escribe «Rock, actívate» en el chat de WhatsApp que quieras.</p>`;
  } else if (codigo) {
    const hora = codigoEn
      ? new Date(codigoEn).toLocaleString('es', { hour12: false })
      : '';
    cuerpo = `
      <h1>Rock está pendiente de vinculación</h1>
      <p>Código de emparejamiento:</p>
      <p class="codigo">${escaparHtml(codigo)}</p>
      ${hora ? `<p class="tenue">Generado: ${escaparHtml(hora)} — caduca en pocos minutos.</p>` : ''}
      <p>En el teléfono: WhatsApp → Ajustes → Dispositivos vinculados →
         Vincular un dispositivo → «Vincular con número de teléfono» y
         escribe este código.</p>
      <p class="tenue">Si el código caducó, recarga la página: Rock pedirá uno nuevo al reconectar.</p>`;
  } else if (enfriamientoHasta && new Date(enfriamientoHasta).getTime() > Date.now()) {
    const hora = new Date(enfriamientoHasta).toLocaleString('es', { hour12: false });
    cuerpo = `
      <h1>Rock está en enfriamiento ⏳</h1>
      <p>El último intento de vinculación no salió y WhatsApp frena los
         intentos cuando se piden muchos códigos seguidos, así que Rock
         está esperando antes de pedir otro.</p>
      <p>Próximo intento: alrededor de las <strong>${escaparHtml(hora)}</strong>.</p>
      <p class="tenue">No hay código válido ahora mismo (los de los intentos
         fallidos ya no sirven). Cuando el código nuevo salga, aparecerá en
         esta misma página: ten WhatsApp listo en «Vincular con número de
         teléfono» y escríbelo enseguida.</p>`;
  } else {
    cuerpo = `
      <h1>Rock está pendiente de vinculación</h1>
      <p>Generando el código de emparejamiento… recarga la página en unos segundos.</p>`;
  }
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Rock 🤖</title>
<style>${ESTILO}</style>
</head>
<body><main>${cuerpo}</main></body>
</html>`;
}

/**
 * Crea (sin escuchar todavía) el servidor. «obtenerEstado» devuelve
 * { vinculado, codigo, codigoEn, enfriamientoHasta } en cada petición.
 */
export function crearServidorWeb(obtenerEstado) {
  return http.createServer((req, res) => {
    const ruta = String(req.url || '/').split('?')[0];
    if (req.method === 'GET' && ruta === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(paginaRock(obtenerEstado()));
    } else {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('No encontrado.');
    }
  });
}

export function iniciarServidorWeb({ puerto, obtenerEstado, log = () => {} }) {
  const servidor = crearServidorWeb(obtenerEstado);
  servidor.listen(puerto, () => {
    log(`🌐 Servidor web de Rock escuchando en el puerto ${puerto}.`);
  });
  return servidor;
}
