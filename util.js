// Utilidades de texto y de JID compartidas por la lógica y el bot.

/**
 * Normaliza un texto para COMPARAR (no para mostrar): minúsculas, sin
 * acentos, espacios colapsados. Así «Actívate», «activate» y «ACTÍVATE»
 * se detectan igual.
 */
export function normalizarTexto(texto) {
  return String(texto || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Parte de usuario de un JID, sin el sufijo de dispositivo («:12»). */
export function jidUsuario(jid) {
  return String(jid || '').split('@')[0].split(':')[0];
}

/** Dominio de un JID («s.whatsapp.net», «g.us», «lid»…). */
export function dominioJid(jid) {
  const partes = String(jid || '').split('@');
  return partes.length > 1 ? partes[1] : '';
}

/** JID comparable: usuario sin dispositivo + dominio. */
export function normalizarJid(jid) {
  const usuario = jidUsuario(jid);
  const dominio = dominioJid(jid);
  return dominio ? `${usuario}@${dominio}` : usuario;
}
