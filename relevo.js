// Función «pasar información al asistente»: vuelca la conversación
// reciente de un chat (guardada en la memoria por chat, ver
// memoria.js) a un archivo de relevo en «para-el-asistente/», el
// mismo papel que el bot-oído de Discord pero por WhatsApp. El agente
// principal lee esos archivos cuando Daniel lo pide en su chat con él.

import fs from 'node:fs';
import path from 'node:path';
import { BASE_DIR } from './config.js';

export const DIR_RELEVOS = path.join(BASE_DIR, 'para-el-asistente');

export function slugChat(jid) {
  return String(jid).replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

export function formatearRelevo(jid, mensajes, fecha = new Date()) {
  const lineas = [
    `# Relevo de conversación — ${jid}`,
    '',
    `Volcado por Rock el ${fecha.toISOString()} · Mensajes: ${mensajes.length}`,
    '',
  ];
  for (const m of mensajes) {
    const hora = new Date(m.ts * 1000).toISOString();
    lineas.push(`- **[${hora}] ${m.autor}:** ${m.texto ?? ''}`);
    for (const a of m.adjuntos || []) {
      lineas.push(
        `  - 📎 ${a.nombre || a.tipo || 'adjunto'}${a.url ? ` (${a.url})` : ''}`,
      );
    }
  }
  return `${lineas.join('\n')}\n`;
}

export function guardarRelevo(jid, mensajes, fecha = new Date(), dir = DIR_RELEVOS) {
  fs.mkdirSync(dir, { recursive: true });
  const sello = fecha.toISOString().replace(/[:.]/g, '-');
  const ruta = path.join(dir, `relevo-${slugChat(jid)}-${sello}.md`);
  fs.writeFileSync(ruta, formatearRelevo(jid, mensajes, fecha), 'utf8');
  return ruta;
}
