// Lógica de decisión de ROCK: dado un mensaje ya normalizado por
// bot.js, decide QUÉ hacer (sin tocar WhatsApp). Todo lo delicado vive
// aquí y se prueba con mensajes simulados:
//
// - LISTA BLANCA: Rock solo responde en chats ACTIVADOS por Daniel.
// - El dueño (fromMe) solo da órdenes: activar/desactivar, relevo,
//   «dile a…», marcar IA, investigar y «!bot». Sus preguntas normales
//   NO se responden (Rock responde a los demás).
// - En grupos, Rock responde solo si lo mencionan, le responden o le
//   hablan por su nombre («Rock, …»).
// - Las IA conocidas no reciben conversación: solo un saludo al día.
// - Discreción: límite de respuestas por hora.

import { cargarEstado, guardarEstado } from './config.js';
import {
  detectarFuncion,
  extraerOrdenDile,
  parsearComandoBot,
  detectarMarcaIA,
  esInvestigar,
  esChiste,
  esAdivinanza,
  esTrivia,
  esRevelar,
  esResumen,
  esHazSticker,
  detectarClima,
} from './funciones.js';
import { extraerRecordatorio } from './recordatorios.js';
import { MemoriaConversacion } from './memoria.js';
import { CHISTES, ADIVINANZAS, TRIVIA, alAzar } from './datos.js';
import { normalizarTexto, normalizarJid, dominioJid } from './util.js';

export const SALUDO =
  '¡Hola! Soy Rock 🤖 ¿En qué andamos, de qué vamos a hablar?';
export const DESPEDIDA = 'Rock se duerme 😴';
export const SALUDO_IA_GENERICO = '¡Anda, un colega por aquí! 🤖✌️';
const ENFRIAMIENTO_IA_MS = 20 * 3600 * 1000; // ~1 saludo por IA y día
const TTL_PENDIENTE_MS = 10 * 60 * 1000;
const CANCELACIONES = new Set([
  'cancela',
  'cancelar',
  'cancelalo',
  'olvidalo',
  'dejalo',
  'nada',
  'no',
  'nunca',
]);
const NUMEROS_PALABRA = {
  primera: 1,
  primero: 1,
  segunda: 2,
  segundo: 2,
  tercera: 3,
  tercero: 3,
  cuarta: 4,
  cuarto: 4,
  quinta: 5,
  quinto: 5,
};

const silencio = (motivo) => ({ tipo: 'silencio', motivo });

export class LogicaRock {
  constructor({ rutaConfig, dirMemoria, directorio, ahora, azar } = {}) {
    this.rutaConfig = rutaConfig;
    this.estado = cargarEstado(rutaConfig);
    if (!this.estado.ias_conocidas) this.estado.ias_conocidas = {};
    if (!this.estado.saludos_ia) this.estado.saludos_ia = {};
    this.memoria = new MemoriaConversacion({
      maxPorChat: this.estado.buffer_max_por_chat || 200,
      dir: dirMemoria,
    });
    this.directorio = directorio || (() => []);
    this.ahora = ahora || (() => Date.now());
    this.azar = azar || Math.random;
    this.marcasRespuestas = [];
    this.pendientesDile = new Map();
    this.juegos = new Map();
  }

  _guardar() {
    guardarEstado(this.estado, this.rutaConfig);
  }

  chatActivo(jid) {
    return !!(this.estado.chats[jid] && this.estado.chats[jid].activo);
  }

  // ---------- IA conocidas ----------
  esIA(jid) {
    return !!this.estado.ias_conocidas[normalizarJid(jid)];
  }

  nombreIA(jid) {
    return this.estado.ias_conocidas[normalizarJid(jid)]?.nombre || '';
  }

  registrarIA(jid, nombre) {
    const clave = normalizarJid(jid);
    if (!clave) return;
    this.estado.ias_conocidas[clave] = {
      nombre: nombre || this.estado.ias_conocidas[clave]?.nombre || '',
      marcado_en: new Date(this.ahora()).toISOString(),
    };
    this._guardar();
  }

  _saludoIAPermitido(jidChat, jidIA) {
    const ultimo =
      this.estado.saludos_ia[`${jidChat}|${normalizarJid(jidIA)}`];
    if (!ultimo) return true;
    return this.ahora() - Date.parse(ultimo) >= ENFRIAMIENTO_IA_MS;
  }

  _marcarSaludoIA(jidChat, jidIA) {
    this.estado.saludos_ia[`${jidChat}|${normalizarJid(jidIA)}`] = new Date(
      this.ahora(),
    ).toISOString();
    this._guardar();
  }

  // ---------- Directorio (para «dile a…» y marcar por nombre) ----------
  _buscarEnDirectorio(nombreDicho, lista = this.directorio()) {
    const variantes = new Set();
    const base = normalizarTexto(nombreDicho);
    variantes.add(base);
    variantes.add(base.replace(/^(mi|el|la|los|las)\s+/, ''));
    let mejores = [];
    let mejorPuntaje = 0;
    for (const entrada of lista) {
      const en = normalizarTexto(entrada.nombre);
      if (!en) continue;
      let puntaje = 0;
      for (const v of variantes) {
        if (!v) continue;
        if (en === v) puntaje = Math.max(puntaje, 100);
        else if (en.startsWith(v) || v.startsWith(en)) puntaje = Math.max(puntaje, 60);
        else if (
          v.split(' ').filter(Boolean).length > 1 &&
          v.split(' ').every((tok) => en.split(' ').includes(tok))
        ) {
          puntaje = Math.max(puntaje, 50);
        } else if (en.includes(v) || v.includes(en)) puntaje = Math.max(puntaje, 40);
      }
      if (puntaje > mejorPuntaje) {
        mejorPuntaje = puntaje;
        mejores = [entrada];
      } else if (puntaje === mejorPuntaje && puntaje > 0) {
        mejores.push(entrada);
      }
    }
    // El mismo nombre en su JID de teléfono y en su LID es UNA persona:
    // se prefiere el JID normal (@s.whatsapp.net).
    if (mejores.length > 1) {
      const porNombre = new Map();
      for (const e of mejores) {
        const clave = normalizarTexto(e.nombre);
        const previo = porNombre.get(clave);
        if (
          !previo ||
          (dominioJid(e.jid) === 's.whatsapp.net' &&
            dominioJid(previo.jid) !== 's.whatsapp.net')
        ) {
          porNombre.set(clave, e);
        }
      }
      mejores = [...porNombre.values()];
    }
    if (!mejores.length) return { estado: 'ninguno', candidatos: [] };
    if (mejores.length === 1) return { estado: 'uno', candidatos: mejores };
    return { estado: 'varios', candidatos: mejores.slice(0, 5) };
  }

  // ---------- Límite de respuestas ----------
  _bajoLimite() {
    const corte = this.ahora() - 3600_000;
    this.marcasRespuestas = this.marcasRespuestas.filter((t) => t > corte);
    return (
      this.marcasRespuestas.length <
      (this.estado.limite_respuestas_por_hora || 60)
    );
  }

  marcarRespuesta() {
    this.marcasRespuestas.push(this.ahora());
  }

  registrarPropio(jid, texto) {
    if (!this.chatActivo(jid)) return;
    this.memoria.registrar(jid, {
      autor: 'Rock',
      autorJid: '',
      ts: Math.floor(this.ahora() / 1000),
      texto,
      adjuntos: [],
    });
  }

  // ---------- Entrada principal ----------
  decidir(ev) {
    // Auto-detección honesta: Meta AI se reconoce por su nombre visible.
    if (
      !ev.fromMe &&
      ev.autorNombre &&
      normalizarTexto(ev.autorNombre) === 'meta ai' &&
      (ev.autorJid || ev.jid)
    ) {
      this.registrarIA(ev.autorJid || ev.jid, ev.autorNombre);
    }
    // Memoria: todo lo que se escribe en un chat activo queda guardado.
    if (this.chatActivo(ev.jid)) {
      this.memoria.registrar(ev.jid, {
        autor: ev.autor,
        autorJid: ev.autorJid || '',
        ts: ev.ts,
        texto: ev.texto,
        adjuntos: ev.adjuntos || [],
      });
    }
    if (ev.fromMe) return this._decidirDuenio(ev);
    return this._decidirOtros(ev);
  }

  // ---------- Mensajes de Daniel (órdenes) ----------
  _decidirDuenio(ev) {
    const texto = ev.texto || '';
    const funcion = detectarFuncion(texto);

    if (!this.estado.encendido) {
      if (
        funcion?.nombre === 'comando-bot' &&
        parsearComandoBot(texto) === 'encender'
      ) {
        this.estado.encendido = true;
        this._guardar();
        return { tipo: 'confirmar', texto: 'Rock encendido ⚡' };
      }
      return silencio('apagado-global');
    }

    if (funcion) {
      if (funcion.nombre !== 'dile-a') this.pendientesDile.delete(ev.jid);
      switch (funcion.nombre) {
        case 'activar':
          return this._activarChat(ev.jid);
        case 'desactivar':
          return this._desactivarChat(ev.jid);
        case 'pasar-informacion':
          return { tipo: 'relevo' };
        case 'comando-bot':
          return this._comandoBot(ev);
        case 'dile-a':
          return this._dileA(ev);
        case 'marcar-ia':
          return this._marcarIA(ev);
        case 'investigar-grupo':
          if (!ev.esGrupo) {
            return {
              tipo: 'confirmar',
              texto: 'Eso solo funciona dentro de un grupo 😅',
            };
          }
          return { tipo: 'investigar' };
        default:
          break;
      }
    }

    // Respuesta a una orden «dile a…» que quedó esperando aclaración.
    const pendiente = this.pendientesDile.get(ev.jid);
    if (pendiente) return this._resolverPendiente(ev, pendiente);

    // Contenido también para el dueño en su chat propio o en activos.
    if (ev.esChatPropio || this.chatActivo(ev.jid)) {
      const contenido = this._contenido(ev);
      if (contenido) return contenido;
    }
    return silencio('mensaje-del-duenio-sin-comando');
  }

  _activarChat(jid) {
    if (this.chatActivo(jid)) return silencio('ya-activo');
    this.estado.chats[jid] = {
      activo: true,
      activado_en: new Date(this.ahora()).toISOString(),
    };
    this._guardar();
    this.memoria.limpiar(jid);
    return { tipo: 'saludar', texto: SALUDO };
  }

  _desactivarChat(jid) {
    if (!this.chatActivo(jid)) return silencio('no-activo');
    this.estado.chats[jid].activo = false;
    this._guardar();
    return { tipo: 'dormir', texto: DESPEDIDA };
  }

  _comandoBot(ev) {
    const cmd = parsearComandoBot(ev.texto || '');
    switch (cmd) {
      case 'activar':
        return this._activarChat(ev.jid);
      case 'desactivar':
        return this._desactivarChat(ev.jid);
      case 'apagar':
        this.estado.encendido = false;
        this._guardar();
        return {
          tipo: 'confirmar',
          texto: 'Rock apagado 🔌 No respondo en ningún chat hasta que me enciendas.',
        };
      case 'encender':
        return { tipo: 'confirmar', texto: 'Ya estoy encendido ⚡' };
      case 'estado': {
        const activos = Object.values(this.estado.chats).filter(
          (c) => c.activo,
        ).length;
        return {
          tipo: 'estado',
          texto:
            `🤖 Rock: encendido ✅ · Este chat: ${this.chatActivo(ev.jid) ? 'activo ✅' : 'en silencio 😴'} · ` +
            `Chats activos: ${activos} · IA conocidas: ${Object.keys(this.estado.ias_conocidas).length} · ` +
            `Respuestas en la última hora: ${this.marcasRespuestas.length}/${this.estado.limite_respuestas_por_hora}`,
        };
      }
      default:
        return silencio('comando-desconocido');
    }
  }

  // ---------- «Dile a…» ----------
  _dileA(ev) {
    if (!(ev.esChatPropio || this.chatActivo(ev.jid))) {
      return silencio('dile-a-fuera-de-ambito');
    }
    const orden = extraerOrdenDile(ev.texto || '');
    if (!orden) return silencio('dile-a-sin-orden');
    return this._ejecutarDile(ev.jid, orden.nombre, orden.texto);
  }

  _accionDile(candidato, textoDictado) {
    return {
      tipo: 'dile-a',
      destinoJid: candidato.jid,
      destinoNombre: candidato.nombre,
      textoAEnviar: textoDictado,
      textoConfirmacion: `Listo, le dije a ${candidato.nombre} ✔`,
    };
  }

  _ejecutarDile(jidOrigen, nombreDicho, textoDictado) {
    const { estado, candidatos } = this._buscarEnDirectorio(nombreDicho);
    if (estado === 'uno') return this._accionDile(candidatos[0], textoDictado);
    if (estado === 'varios') {
      this.pendientesDile.set(jidOrigen, {
        texto: textoDictado,
        candidatos,
        creado: this.ahora(),
      });
      const lista = candidatos
        .map((c, i) => `${i + 1}) ${c.nombre}`)
        .join('\n');
      return {
        tipo: 'preguntar',
        texto: `Tengo ${candidatos.length} contactos con ese nombre:\n${lista}\n¿Cuál?`,
      };
    }
    this.pendientesDile.set(jidOrigen, {
      texto: textoDictado,
      candidatos: [],
      creado: this.ahora(),
    });
    return {
      tipo: 'preguntar',
      texto: `No encuentro a «${nombreDicho}» entre tus chats recientes y contactos 🤔 ¿Me dices el nombre tal como lo tienes guardado?`,
    };
  }

  _resolverPendiente(ev, pendiente) {
    if (this.ahora() - pendiente.creado > TTL_PENDIENTE_MS) {
      this.pendientesDile.delete(ev.jid);
      return silencio('pendiente-expirado');
    }
    const t = normalizarTexto(ev.texto || '');
    if (CANCELACIONES.has(t)) {
      this.pendientesDile.delete(ev.jid);
      return { tipo: 'confirmar', texto: 'Vale, orden cancelada 👍' };
    }
    if (pendiente.candidatos.length) {
      let elegido = null;
      const numero = /^\d+$/.test(t)
        ? parseInt(t, 10)
        : NUMEROS_PALABRA[t.replace(/^(la|el)\s+/, '')];
      if (numero && pendiente.candidatos[numero - 1]) {
        elegido = pendiente.candidatos[numero - 1];
      } else {
        const { estado, candidatos } = this._buscarEnDirectorio(
          ev.texto || '',
          pendiente.candidatos,
        );
        if (estado === 'uno') elegido = candidatos[0];
      }
      if (elegido) {
        this.pendientesDile.delete(ev.jid);
        return this._accionDile(elegido, pendiente.texto);
      }
      return {
        tipo: 'preguntar',
        texto: 'No te entendí 😅 Dime el número o el nombre completo.',
      };
    }
    // Sin candidatos: su respuesta es otro nombre para la misma orden.
    this.pendientesDile.delete(ev.jid);
    return this._ejecutarDile(ev.jid, (ev.texto || '').trim(), pendiente.texto);
  }

  // ---------- Marcar IA ----------
  _marcarIA(ev) {
    const marca = detectarMarcaIA(ev.texto || '');
    let jidDestino = null;
    let nombre = '';
    if (ev.citadoAutorJid) {
      jidDestino = ev.citadoAutorJid;
      nombre = ev.citadoAutorNombre || '';
    } else if (marca?.tipo === 'nombre') {
      const { estado, candidatos } = this._buscarEnDirectorio(marca.nombre);
      if (estado === 'uno') {
        jidDestino = candidatos[0].jid;
        nombre = candidatos[0].nombre;
      }
    } else if (marca?.tipo === 'contexto') {
      if (!ev.esGrupo && !ev.esChatPropio) {
        jidDestino = ev.jid;
      } else {
        const mensajes = this.memoria.obtener(ev.jid);
        for (let i = mensajes.length - 1; i >= 0; i--) {
          if (mensajes[i].autorJid) {
            jidDestino = mensajes[i].autorJid;
            nombre = mensajes[i].autor;
            break;
          }
        }
      }
    }
    if (!jidDestino) {
      return {
        tipo: 'confirmar',
        texto:
          '¿A quién te refieres? Respóndeme a un mensaje suyo con «Rock, ese es un bot» y lo anoto 🤖',
      };
    }
    this.registrarIA(jidDestino, nombre);
    return {
      tipo: 'confirmar',
      texto: `Anotado: ${nombre || 'esa cuenta'} queda marcada como IA 🤖✔`,
    };
  }

  // ---------- Mensajes de los demás ----------
  _decidirOtros(ev) {
    // Una IA conocida no recibe conversación: solo su saludo diario.
    const jidAutor = ev.autorJid || ev.jid;
    const jidIA = this.esIA(jidAutor) ? jidAutor : this.esIA(ev.jid) ? ev.jid : null;
    if (jidIA) {
      if (this.chatActivo(ev.jid) && this._saludoIAPermitido(ev.jid, jidIA)) {
        this._marcarSaludoIA(ev.jid, jidIA);
        const nombre = this.nombreIA(jidIA);
        return {
          tipo: 'saludar-ia',
          texto: nombre ? `¡Hola, ${nombre}! 🤖✌️` : SALUDO_IA_GENERICO,
        };
      }
      return silencio('ia-conocida');
    }

    if (!this.chatActivo(ev.jid)) return silencio('chat-no-activado');
    if (
      ev.esGrupo &&
      !(ev.mencionadoBot || ev.respondeABot || ev.dirigidoARock)
    ) {
      return silencio('grupo-sin-mencion');
    }
    // Una orden «dile a…» dicha por otro NO se ejecuta ni se conversa.
    if (extraerOrdenDile(ev.texto || '')) {
      return silencio('dile-a-solo-duenio');
    }

    const contenido = this._contenido(ev);
    if (contenido) {
      if (!this._bajoLimite()) return silencio('limite-horario');
      return contenido;
    }
    if (!this._bajoLimite()) return silencio('limite-horario');
    return { tipo: 'responder' };
  }

  // ---------- Funciones de contenido ----------
  _contenido(ev) {
    const texto = ev.texto || '';
    const t = normalizarTexto(texto);

    if (esHazSticker(t)) return { tipo: 'haz-sticker' };

    const rec = extraerRecordatorio(texto, this.ahora());
    if (rec) {
      return {
        tipo: 'recordatorio',
        cuandoMs: rec.cuandoMs,
        textoRecordatorio: rec.texto,
      };
    }

    const clima = detectarClima(t);
    if (clima) return { tipo: 'clima', lugar: clima.lugar };

    if (esResumen(t)) return { tipo: 'resumen' };

    if (esChiste(t)) {
      return { tipo: 'contenido', texto: alAzar(CHISTES, this.azar) };
    }
    if (esAdivinanza(t)) {
      const a = alAzar(ADIVINANZAS, this.azar);
      this.juegos.set(ev.jid, { respuesta: a.respuesta, claves: a.claves });
      return {
        tipo: 'contenido',
        texto: `🤔 Adivinanza: ${a.pregunta}\n\nPiensa… y si te rindes: «Rock, la respuesta».`,
      };
    }
    if (esTrivia(t)) {
      const a = alAzar(TRIVIA, this.azar);
      this.juegos.set(ev.jid, { respuesta: a.respuesta, claves: a.claves });
      return {
        tipo: 'contenido',
        texto: `🧠 Trivia: ${a.pregunta}\n\nPiensa… y si te rindes: «Rock, la respuesta».`,
      };
    }
    if (esRevelar(t)) {
      const juego = this.juegos.get(ev.jid);
      if (juego) {
        this.juegos.delete(ev.jid);
        return {
          tipo: 'contenido',
          texto: `La respuesta era: ${juego.respuesta} 😄`,
        };
      }
      return {
        tipo: 'contenido',
        texto: 'No hay ningún juego pendiente aquí 😅 Pide «Rock, una adivinanza».',
      };
    }

    // ¿Es el intento de acierto de un juego pendiente?
    const juego = this.juegos.get(ev.jid);
    if (juego) {
      if (juego.claves.some((c) => t.includes(c))) {
        this.juegos.delete(ev.jid);
        return {
          tipo: 'contenido',
          texto: `¡Eso es! 🎉 Era ${juego.respuesta}.`,
        };
      }
      const palabras = t.split(' ').filter(Boolean);
      const parecePregunta =
        /^rock[\s,]+(que|como|cual|quien|cuando|donde|por|resume|dime)/.test(t);
      if (palabras.length <= 6 && !parecePregunta) {
        return {
          tipo: 'contenido',
          texto: 'Frío, frío… ❄️ Sigue intentando, o pide «Rock, la respuesta».',
        };
      }
    }
    return null;
  }
}
