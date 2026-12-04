// Recordatorios de Rock: «Rock, recuérdame a las 6 que…» o «…en 1
// hora…». Se guardan en «recordatorios.json» (sobreviven reinicios) y
// el bot los dispara escribiendo en el mismo chat a la hora pedida —
// solo si ese chat sigue activo o es el chat propio de Daniel.
//
// Las horas «a las 6» se interpretan en la zona de Daniel
// (America/Havana por defecto; variable ROCK_TZ si un día cambia).

import fs from 'node:fs';
import path from 'node:path';
import { BASE_DIR } from './config.js';

export const RUTA_RECORDATORIOS = path.join(BASE_DIR, 'recordatorios.json');
export const ZONA = process.env.ROCK_TZ || 'America/Havana';

const RE_EN_TIEMPO =
  /^\s*rock[\s,;:!¡-]*recu[eé]rdame\s+en\s+(\d+)\s*(minutos?|mins?|horas?|h)\b\s*(?:que\s+)?([\s\S]+)$/i;
const RE_A_LAS =
  /^\s*rock[\s,;:!¡-]*recu[eé]rdame\s+a\s+las\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?\s*(?:que\s+)?([\s\S]+)$/i;

/** Fecha/hora actuales en la zona indicada, como piezas. */
function ahoraEnZona(instante, zona = ZONA) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: zona,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
    hour12: false,
  });
  const piezas = {};
  for (const p of fmt.formatToParts(new Date(instante))) {
    if (p.type !== 'literal') piezas[p.type] = parseInt(p.value, 10);
  }
  return piezas;
}

/** Desfase (ms) de la zona respecto a UTC en ese instante. */
function desfaseZona(instante, zona = ZONA) {
  const p = ahoraEnZona(instante, zona);
  const comoUTC = Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second);
  return comoUTC - Math.floor(instante / 1000) * 1000;
}

/**
 * Próximo instante (ms epoch) en que el reloj de la zona marque
 * hora:minuto; si hoy ya pasó, mañana a esa hora.
 */
export function proximaHora(hora, minuto = 0, ahoraMs = Date.now(), zona = ZONA) {
  const p = ahoraEnZona(ahoraMs, zona);
  const construir = (diaExtra) => {
    const base = Date.UTC(p.year, p.month - 1, p.day + diaExtra, hora, minuto, 0);
    return base - desfaseZona(ahoraMs, zona);
  };
  let candidato = construir(0);
  if (candidato <= ahoraMs) candidato = construir(1);
  return candidato;
}

/**
 * Si el texto es una orden de recordatorio, devuelve
 * { cuandoMs, texto } con el texto EXACTO a recordar. Si no, null.
 */
export function extraerRecordatorio(texto, ahoraMs = Date.now()) {
  const crudo = String(texto || '');
  let m = crudo.match(RE_EN_TIEMPO);
  if (m) {
    const cantidad = parseInt(m[1], 10);
    const esHoras = /^h/i.test(m[2]);
    const cuandoMs = ahoraMs + cantidad * (esHoras ? 3600_000 : 60_000);
    const resto = m[3].trim();
    if (resto) return { cuandoMs, texto: resto };
    return null;
  }
  m = crudo.match(RE_A_LAS);
  if (m) {
    let hora = parseInt(m[1], 10);
    const minuto = m[2] ? parseInt(m[2], 10) : 0;
    const sufijo = (m[3] || '').toLowerCase();
    if (sufijo.startsWith('p') && hora < 12) hora += 12;
    if (sufijo.startsWith('a') && hora === 12) hora = 0;
    const resto = m[4].trim();
    if (resto && hora <= 23 && minuto <= 59) {
      return { cuandoMs: proximaHora(hora, minuto, ahoraMs), texto: resto };
    }
    return null;
  }
  return null;
}

export class GestorRecordatorios {
  constructor(opciones = {}) {
    // Acepta una ruta (string) o { ruta, ahora } para las pruebas.
    const { ruta = RUTA_RECORDATORIOS, ahora } =
      typeof opciones === 'string' ? { ruta: opciones } : opciones;
    this.ruta = ruta;
    this.ahora = ahora || (() => Date.now());
    this.lista = [];
    try {
      const datos = JSON.parse(fs.readFileSync(ruta, 'utf8'));
      if (Array.isArray(datos)) this.lista = datos;
    } catch {
      this.lista = [];
    }
  }

  _guardar() {
    const tmp = `${this.ruta}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(this.lista, null, 2)}\n`, 'utf8');
    fs.renameSync(tmp, this.ruta);
  }

  agregar({ jid, cuandoMs, texto, creadoPor = '' }) {
    const rec = {
      id: `${cuandoMs}-${Math.random().toString(36).slice(2, 8)}`,
      jid,
      cuando: new Date(cuandoMs).toISOString(),
      texto,
      creadoPor,
    };
    this.lista.push(rec);
    this._guardar();
    return rec;
  }

  pendientes() {
    return [...this.lista];
  }

  /** Devuelve los que ya vencieron y los quita de la lista. */
  vencer(ahoraMs = this.ahora()) {
    const vencidos = [];
    this.lista = this.lista.filter((r) => {
      if (Date.parse(r.cuando) <= ahoraMs) {
        vencidos.push(r);
        return false;
      }
      return true;
    });
    if (vencidos.length) this._guardar();
    return vencidos;
  }
}

/** Hora legible del recordatorio en la zona de Daniel («18:00»). */
export function horaLegible(cuandoMs, zona = ZONA) {
  return new Intl.DateTimeFormat('es', {
    timeZone: zona,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(cuandoMs));
}
