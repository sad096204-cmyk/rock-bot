// Stickers de Rock: paquete inicial en la carpeta «stickers/»
// (risa.webp, eso.webp, rock.webp — generados con generar-stickers.py).
// Para añadir más, deja cualquier .webp de 512×512 en esa carpeta.
//
// Rock manda un sticker SOLO de vez en cuando, cuando encaja con el
// ánimo (risa, saludo, celebración), nunca en cada mensaje: hay un
// enfriamiento por chat y una probabilidad modesta.

import fs from 'node:fs';
import path from 'node:path';
import { BASE_DIR } from './config.js';

export const DIR_STICKERS = path.join(BASE_DIR, 'stickers');
export const ENFRIAMIENTO_STICKER_MS = 10 * 60 * 1000;

export function rutaSticker(animo, dir = DIR_STICKERS) {
  const ruta = path.join(dir, `${animo}.webp`);
  return fs.existsSync(ruta) ? ruta : null;
}

/** Ánimo que encaja con un texto entrante/saliente, o null. */
export function animoDelTexto(texto) {
  const t = String(texto || '').toLowerCase();
  if (/(jaja|jeje|😂|🤣|\blol\b)/.test(t)) return 'risa';
  if (
    /(felicidades|felicitaciones|🎉|🎂|cumpleaños|enhorabuena|gracias|perfecto|genial|excelente|bravo)/.test(
      t,
    )
  ) {
    return 'eso';
  }
  if (/^(hola|buenas|hey|qué tal|que tal)\b/.test(t.trim())) return 'rock';
  return null;
}

/**
 * Decide si toca sticker en este chat: ánimo válido, archivo presente,
 * fuera del enfriamiento y suerte. Devuelve el ánimo o null.
 */
export function tocaSticker({
  animo,
  jid,
  ultimos = new Map(),
  ahoraMs = Date.now(),
  azar = Math.random,
  probabilidad = 0.4,
  dir = DIR_STICKERS,
}) {
  if (!animo) return null;
  if (!rutaSticker(animo, dir)) return null;
  const ultimo = ultimos.get(jid) || 0;
  if (ahoraMs - ultimo < ENFRIAMIENTO_STICKER_MS) return null;
  if (azar() > probabilidad) return null;
  return animo;
}
