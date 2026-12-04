// Registro de funciones de ROCK (v1).
//
// Arquitectura extensible: cada función tiene nombre, descripción y un
// detector. Para añadir una función nueva basta con crear su detector
// y registrarla en FUNCIONES; el núcleo (logica.js) apenas se toca.
//
// Hay dos familias:
// - De CONTROL (solo Daniel, fromMe): activar, desactivar, relevo,
//   dile-a, marcar-ia, investigar y los comandos «!bot». Son las que
//   consulta detectarFuncion().
// - De CONTENIDO (para quien Rock responda en un chat activo): chiste,
//   adivinanza, trivia, recordatorio, clima, resumen y haz-sticker.
//   Sus detectores se exportan como es* / detectar* y los aplica
//   logica.js tras comprobar que el chat está activo.

import { normalizarTexto } from './util.js';
import { extraerRecordatorio } from './recordatorios.js';

export { extraerRecordatorio };

// ============ Funciones de control (solo el dueño) ============

const RE_ACTIVAR =
  /^rock[\s,;:!¡¿?-]*\b(activate|enciendete|prendete|despierta|activame)\b/;
const RE_DESACTIVAR =
  /^rock[\s,;:!¡¿?-]*\b(desactivate|apagate|duermete|desactivame)\b/;
const RE_RELEVO =
  /^rock[\s,;:!¡¿?-]*\b(pasale|pasa|reenviale|reenvia)\b[^.]*\b(informacion|info|esto)\b/;
const RE_INVESTIGAR =
  /^rock[\s,;:!¡¿?-]*\b(investiga|busca\s+bots|hay\s+algun\s+bot|hay\s+bots|detecta\s+bots)\b/;
const RE_MARCA_CONTEXTO =
  /^rock[\s,;:!¡¿?-]*\b(ese|esa|este|esta)\s+es\s+(un\s+bot|una\s+ia|un\s+robot|una\s+inteligencia)\b/;
const RE_MARCA_NOMBRE =
  /^rock[\s,;:!¡¿?-]+(.+?)\s+es\s+(un\s+bot|una\s+ia|un\s+robot)\s*[.!]*$/;

// «Dile a…»: se extrae del texto ORIGINAL para enviar el dictado
// EXACTO de Daniel, sin tocar ni una letra.
const PATRONES_DILE = [
  /^\s*rock[\s,;:!¡-]*dile\s+a\s+(.+?)\s+que\s+([\s\S]+)$/i,
  /^\s*rock[\s,;:!¡-]*dile\s+a\s+(.+?)\s*:\s*([\s\S]+)$/i,
  /^\s*rock[\s,;:!¡-]*escr[ií]bele\s+a\s+(.+?)\s+que\s+([\s\S]+)$/i,
  /^\s*rock[\s,;:!¡-]*escr[ií]bele\s+a\s+(.+?)\s*:\s*([\s\S]+)$/i,
  /^\s*rock[\s,;:!¡-]*resp[oó]ndele\s+a\s+(.+?)\s+que\s+([\s\S]+)$/i,
  /^\s*rock[\s,;:!¡-]*resp[oó]ndele\s+a\s+(.+?)\s*:\s*([\s\S]+)$/i,
];

/**
 * Si el texto es una orden «dile a…», devuelve { nombre, texto } con el
 * nombre tal como lo dijo Daniel y el texto EXACTO a enviar. Si no, null.
 */
export function extraerOrdenDile(texto) {
  for (const re of PATRONES_DILE) {
    const m = String(texto || '').match(re);
    if (m) {
      const nombre = m[1].trim();
      const dictado = m[2].trim();
      if (nombre && dictado) return { nombre, texto: dictado };
    }
  }
  return null;
}

/**
 * Marca de IA: «Rock, ese es un bot» (por contexto: mensaje citado o
 * último que habló) o «Rock, <nombre> es una IA» (por nombre).
 * Devuelve { tipo: 'contexto' } | { tipo: 'nombre', nombre } | null.
 */
export function detectarMarcaIA(texto) {
  const t = normalizarTexto(texto);
  if (RE_MARCA_CONTEXTO.test(t)) return { tipo: 'contexto' };
  const m = t.match(RE_MARCA_NOMBRE);
  if (m && !/^(ese|esa|este|esta)$/.test(m[1].trim())) {
    return { tipo: 'nombre', nombre: m[1].trim() };
  }
  return null;
}

export function esInvestigar(texto) {
  return RE_INVESTIGAR.test(normalizarTexto(texto));
}

/** Comandos técnicos «!bot …» (respaldo de las frases con nombre). */
export function parsearComandoBot(texto) {
  const t = normalizarTexto(texto);
  if (!t.startsWith('!bot')) return undefined; // No es un comando «!bot».
  const resto = t.slice(4).trim();
  if (resto.startsWith('activar')) return 'activar';
  if (resto.startsWith('desactivar')) return 'desactivar';
  if (resto.startsWith('apagar')) return 'apagar';
  if (resto.startsWith('encender')) return 'encender';
  if (resto.startsWith('estado')) return 'estado';
  return null; // Comando «!bot» no reconocido.
}

// ============ Funciones de contenido (chat activo) ============
// Todos reciben el texto NORMALIZADO y exigen que empiece por «rock».

const empiezaConRock = (t) => /^rock\b/.test(t);

export const esChiste = (t) =>
  empiezaConRock(t) && /\b(chiste|chistes|cuento gracioso)\b/.test(t);
export const esAdivinanza = (t) =>
  empiezaConRock(t) && /\badivinanza\b/.test(t);
export const esTrivia = (t) =>
  empiezaConRock(t) && /\b(trivia|pregunta de cultura)\b/.test(t);
export const esRevelar = (t) =>
  empiezaConRock(t) && /\b(la respuesta|me rindo|dime la respuesta)\b/.test(t);
export const esResumen = (t) =>
  empiezaConRock(t) && /\b(resume|resumen|resumeme|resumir)\b/.test(t);
export const esHazSticker = (t) =>
  empiezaConRock(t) && /\bsticker\b/.test(t);

/** Pregunta de clima: devuelve { lugar } (Holguín por defecto) o null. */
export function detectarClima(t) {
  if (!empiezaConRock(t)) return null;
  if (!/\b(llover|lluvia|llueva|clima|pronostico)\b/.test(t)) return null;
  let lugar = 'Holguín';
  const m = t.match(/\ben\s+([a-záéíóúñ ]{3,30}?)(?:\s+hoy|\s+manana|\?|$)/);
  if (m) {
    lugar = m[1].trim();
    lugar = lugar.charAt(0).toUpperCase() + lugar.slice(1);
  }
  return { lugar };
}

// ============ Registro ============

export const FUNCIONES = [
  {
    nombre: 'activar',
    deControl: true,
    descripcion:
      '«Rock, actívate» (solo Daniel): Rock empieza a responder en ese chat y saluda preguntando el tema.',
    detectar: (texto) => RE_ACTIVAR.test(normalizarTexto(texto)),
  },
  {
    nombre: 'desactivar',
    deControl: true,
    descripcion:
      '«Rock, desactívate» / «Rock, apágate» (solo Daniel): Rock deja de responder en ese chat.',
    detectar: (texto) => RE_DESACTIVAR.test(normalizarTexto(texto)),
  },
  {
    nombre: 'pasar-informacion',
    deControl: true,
    descripcion:
      '«Rock, pásale la información» (solo Daniel): vuelca la conversación del chat a un archivo para el asistente.',
    detectar: (texto) => RE_RELEVO.test(normalizarTexto(texto)),
  },
  {
    nombre: 'dile-a',
    deControl: true,
    descripcion:
      '«Rock, dile a <nombre> que <texto>» (solo Daniel, en su chat propio o en chats activos): envía el texto exacto a esa persona y confirma.',
    detectar: (texto) => extraerOrdenDile(texto) !== null,
  },
  {
    nombre: 'marcar-ia',
    deControl: true,
    descripcion:
      '«Rock, ese es un bot» / «Rock, <nombre> es una IA» (solo Daniel): guarda a esa cuenta en la lista de IA conocidas.',
    detectar: (texto) => detectarMarcaIA(texto) !== null,
  },
  {
    nombre: 'investigar-grupo',
    deControl: true,
    descripcion:
      '«Rock, investiga este grupo» (solo Daniel): contrasta los participantes con la lista de IA conocidas y reporta con discreción.',
    detectar: (texto) => esInvestigar(texto),
  },
  {
    nombre: 'comando-bot',
    deControl: true,
    descripcion:
      'Comandos técnicos «!bot activar aquí / desactivar aquí / estado / apagar / encender» (solo Daniel).',
    detectar: (texto) => parsearComandoBot(texto) !== undefined,
  },
  {
    nombre: 'recordatorio',
    deControl: false,
    descripcion:
      '«Rock, recuérdame a las 6 que…» / «…en 1 hora…»: Rock escribe en ese chat a la hora pedida.',
    detectar: (texto) => extraerRecordatorio(texto) !== null,
  },
  {
    nombre: 'clima',
    deControl: false,
    descripcion:
      '«Rock, ¿va a llover hoy?»: clima breve de Holguín (o del lugar que se pida), consultado desde el servidor.',
    detectar: (texto) => detectarClima(normalizarTexto(texto)) !== null,
  },
  {
    nombre: 'resumen',
    deControl: false,
    descripcion:
      '«Rock, resume lo que se habló»: resumen breve de la conversación reciente del chat.',
    detectar: (texto) => esResumen(normalizarTexto(texto)),
  },
  {
    nombre: 'animador',
    deControl: false,
    descripcion:
      '«Rock, un chiste» / «una adivinanza» / «una trivia»: juegos del chat con respuesta pendiente y aciertos.',
    detectar: (texto) => {
      const t = normalizarTexto(texto);
      return esChiste(t) || esAdivinanza(t) || esTrivia(t) || esRevelar(t);
    },
  },
  {
    nombre: 'haz-sticker',
    deControl: false,
    descripcion:
      '«Rock, haz sticker» respondiendo a una foto: la convierte a sticker WebP 512×512 y la devuelve al chat.',
    detectar: (texto) => esHazSticker(normalizarTexto(texto)),
  },
  {
    nombre: 'responder',
    deControl: false,
    descripcion:
      'Conversación generalista con los modelos y memoria del chat: Rock habla de todo como un compañero más y trata a cada quien por su nombre.',
    detectar: () => false,
  },
];

/** Primera función de CONTROL que coincide con el texto, o null. */
export function detectarFuncion(texto) {
  for (const f of FUNCIONES) {
    if (!f.deControl) continue;
    if (f.detectar(texto)) return f;
  }
  return null;
}
