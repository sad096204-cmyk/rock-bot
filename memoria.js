// Memoria de conversación POR CHAT, persistente: Rock recuerda los
// últimos mensajes de cada chat activo (quién dijo qué) para sostener
// el hilo, tratar a cada quien por su nombre y poder volcar el relevo
// o resumir el chat. Se guarda en «memoria/<chat>.json» y sobrevive
// reinicios. Tope por chat: los últimos N mensajes (200 por defecto).

import fs from 'node:fs';
import path from 'node:path';
import { BASE_DIR } from './config.js';
import { slugChat } from './relevo.js';

export const DIR_MEMORIA = path.join(BASE_DIR, 'memoria');

export class MemoriaConversacion {
  constructor({ maxPorChat = 200, dir = DIR_MEMORIA } = {}) {
    this.max = Math.max(1, maxPorChat);
    this.dir = dir;
    this.chats = new Map();
    this._cargar();
  }

  _ruta(jid) {
    return path.join(this.dir, `${slugChat(jid)}.json`);
  }

  _cargar() {
    let archivos = [];
    try {
      archivos = fs.readdirSync(this.dir).filter((f) => f.endsWith('.json'));
    } catch {
      return; // Sin carpeta todavía: memoria vacía.
    }
    for (const archivo of archivos) {
      try {
        const datos = JSON.parse(
          fs.readFileSync(path.join(this.dir, archivo), 'utf8'),
        );
        if (datos.jid && Array.isArray(datos.mensajes)) {
          this.chats.set(datos.jid, datos.mensajes.slice(-this.max));
        }
      } catch {
        // Archivo ilegible: se ignora ese chat.
      }
    }
  }

  _persistir(jid) {
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      const tmp = `${this._ruta(jid)}.tmp`;
      fs.writeFileSync(
        tmp,
        JSON.stringify({ jid, mensajes: this.chats.get(jid) || [] }),
        'utf8',
      );
      fs.renameSync(tmp, this._ruta(jid));
    } catch {
      // Si el disco falla, la memoria sigue en RAM durante la sesión.
    }
  }

  registrar(jid, mensaje) {
    let arr = this.chats.get(jid);
    if (!arr) {
      arr = [];
      this.chats.set(jid, arr);
    }
    arr.push(mensaje);
    while (arr.length > this.max) arr.shift();
    this._persistir(jid);
  }

  obtener(jid) {
    return [...(this.chats.get(jid) || [])];
  }

  /** Últimos «n» mensajes, para la ventana de contexto del cerebro. */
  recientes(jid, n = 12) {
    const arr = this.chats.get(jid) || [];
    return arr.slice(-Math.max(0, n));
  }

  contar(jid) {
    return (this.chats.get(jid) || []).length;
  }

  limpiar(jid) {
    this.chats.delete(jid);
    try {
      fs.rmSync(this._ruta(jid), { force: true });
    } catch {
      // Nada que borrar.
    }
  }
}

/** Formatea mensajes como transcripción «Nombre: texto» para prompts. */
export function transcripcion(mensajes) {
  return mensajes
    .map((m) => `${m.autor}: ${m.texto ?? ''}`.trim())
    .join('\n');
}
