// ROCK — auto-bot de WhatsApp de Daniel.
//
// Se vincula a la PROPIA cuenta de Daniel como dispositivo vinculado
// (librería Baileys, vía NO oficial) y responde desde su número SOLO
// donde Daniel lo activa con «Rock, actívate». Toda la decisión vive
// en logica.js; este archivo solo conecta WhatsApp con esa lógica.
//
// Vinculación: por código de emparejamiento de 8 dígitos (sin QR).
// La sesión se guarda en la carpeta «auth» de este proyecto.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import pino from 'pino';
import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  downloadMediaMessage,
  Browsers,
} from '@whiskeysockets/baileys';
import { HttpsProxyAgent } from 'https-proxy-agent';

import {
  BASE_DIR,
  WA_NUMBER,
  GITHUB_TOKEN,
  GITHUB_REPO,
  ROCK_BACKUP_KEY,
} from './config.js';
import { GestorRespaldo } from './respaldo.js';
import {
  sesionRegistrada,
  limpiarSesionInvalida,
  manejarSesionCerrada,
  GestorCodigoEmparejamiento,
  GestorEnfriamiento,
  decidirTrasCierre,
} from './sesion.js';
import { iniciarServidorWeb } from './servidor-web.js';
import { LogicaRock } from './logica.js';
import { guardarRelevo } from './relevo.js';
import { runPipeline, resumirConversacion, MENSAJE_ERROR } from './cerebro.js';
import { consultarClima } from './clima.js';
import {
  GestorRecordatorios,
  horaLegible,
} from './recordatorios.js';
import { animoDelTexto, tocaSticker, rutaSticker } from './stickers.js';
import { normalizarJid, normalizarTexto, jidUsuario } from './util.js';

const AUTH_DIR = path.join(BASE_DIR, 'auth');
const ENFRIAMIENTO_PATH = path.join(BASE_DIR, 'enfriamiento.json');
const LOG_PATH = path.join(BASE_DIR, 'bot.log');
const DIR_DIRECTORIO = path.join(BASE_DIR, 'directorio.json');
const ARRANQUE = Date.now();

function log(linea) {
  const s = `[${new Date().toISOString()}] ${linea}`;
  console.log(s);
  try {
    fs.appendFileSync(LOG_PATH, `${s}\n`);
  } catch {
    // Si el registro falla, la consola sigue siendo el registro.
  }
}

// ---------- Directorio de chats y contactos (para «dile a…») ----------
class Directorio {
  constructor(ruta = DIR_DIRECTORIO) {
    this.ruta = ruta;
    this.entradas = new Map();
    try {
      const datos = JSON.parse(fs.readFileSync(ruta, 'utf8'));
      for (const [jid, nombre] of Object.entries(datos)) {
        if (nombre) this.entradas.set(jid, nombre);
      }
    } catch {
      // Sin directorio todavía.
    }
  }

  registrar(jid, nombre) {
    if (!jid || !nombre) return;
    const limpio = String(nombre).trim();
    if (!limpio || this.entradas.get(jid) === limpio) return;
    this.entradas.set(jid, limpio);
    try {
      const tmp = `${this.ruta}.tmp`;
      fs.writeFileSync(
        tmp,
        JSON.stringify(Object.fromEntries(this.entradas), null, 2),
        'utf8',
      );
      fs.renameSync(tmp, this.ruta);
    } catch {
      // El directorio sigue en memoria.
    }
  }

  nombreDe(jid) {
    return this.entradas.get(normalizarJid(jid)) || '';
  }

  lista() {
    return [...this.entradas.entries()].map(([jid, nombre]) => ({
      jid,
      nombre,
    }));
  }
}

const directorio = new Directorio();
// Respaldo cifrado de la sesión en GitHub (en Render la carpeta
// «auth» es efímera). Sin sus variables, avisa y funciona sin él.
const respaldo = new GestorRespaldo({
  repo: GITHUB_REPO,
  token: GITHUB_TOKEN,
  clave: ROCK_BACKUP_KEY,
  log,
});
const logica = new LogicaRock({ directorio: () => directorio.lista() });
const recordatorios = new GestorRecordatorios();
const ultimosStickers = new Map();

let sock = null;
let intentosReconexion = 0;
// Estado para la página web (servidor-web.js) y para el respaldo.
let vinculado = false;
// El código de emparejamiento (turno, vigente, caducidad) vive en su
// gestor: ver sesion.js. Tras un cierre sin vinculación, el código
// muerto se descarta y el siguiente intento genera uno nuevo.
const gestorCodigo = new GestorCodigoEmparejamiento();
// Enfriamiento entre intentos de vinculación (ver sesion.js): tras un
// intento fallido se espera EN PROCESO — 15 min, y el doble tras cada
// fallo seguido — antes de pedir otro código. La marca persiste en
// «enfriamiento.json»: un rearranque del proceso no la borra.
const enfriamiento = new GestorEnfriamiento({
  rutaArchivo: ENFRIAMIENTO_PATH,
  log,
});
let temporizadorEnfriamiento = null;
// Sockets cuya conexión ya se cerró: pedirCodigo deja de reintentar
// sobre un socket muerto en vez de quemar intentos contra nada.
// WeakSet: los sockets muertos los recoge el GC solos.
const socketsCerrados = new WeakSet();
let habiaSesionAlArrancar = false;
const propiosJids = new Set();
const idsVistos = new Set();

function yaRegistrado() {
  return sesionRegistrada(AUTH_DIR);
}

function registrarPropios() {
  propiosJids.clear();
  if (sock?.user?.id) propiosJids.add(normalizarJid(sock.user.id));
  if (sock?.user?.lid) propiosJids.add(normalizarJid(sock.user.lid));
  if (WA_NUMBER) propiosJids.add(`${WA_NUMBER}@s.whatsapp.net`);
}

function chatPropioJid() {
  if (sock?.user?.id) return normalizarJid(sock.user.id);
  return WA_NUMBER ? `${WA_NUMBER}@s.whatsapp.net` : '';
}

function recordarId(id) {
  if (!id) return true;
  if (idsVistos.has(id)) return false;
  idsVistos.add(id);
  if (idsVistos.size > 2000) {
    const it = idsVistos.values();
    for (let i = 0; i < 500; i++) idsVistos.delete(it.next().value);
  }
  return true;
}

// ---------- Extracción de texto y contexto ----------
function desenvolver(m) {
  let actual = m;
  for (let i = 0; i < 5 && actual && typeof actual === 'object'; i++) {
    const interno =
      actual.ephemeralMessage?.message ||
      actual.viewOnceMessage?.message ||
      actual.viewOnceMessageV2?.message ||
      actual.documentWithCaptionMessage?.message;
    if (!interno) break;
    actual = interno;
  }
  return actual;
}

function extraerTexto(msg) {
  const m = desenvolver(msg.message);
  if (!m) return '';
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    m.documentMessage?.caption ||
    ''
  );
}

function extraerContexto(msg) {
  const m = desenvolver(msg.message);
  const parte =
    m?.extendedTextMessage ||
    m?.imageMessage ||
    m?.videoMessage ||
    m?.documentMessage ||
    m?.audioMessage ||
    null;
  return parte?.contextInfo || {};
}

function extraerAdjuntos(msg) {
  const m = desenvolver(msg.message);
  const tipos = [
    ['imageMessage', 'imagen'],
    ['videoMessage', 'video'],
    ['audioMessage', 'audio'],
    ['documentMessage', 'documento'],
    ['stickerMessage', 'sticker'],
  ];
  const out = [];
  for (const [clave, nombre] of tipos) {
    if (m?.[clave]) {
      out.push({ tipo: nombre, nombre: m[clave].fileName || nombre, url: '' });
    }
  }
  return out;
}

function construirEvento(msg) {
  const jid = msg.key.remoteJid;
  const ctx = extraerContexto(msg);
  const mencionados = (ctx.mentionedJid || []).map(normalizarJid);
  const citadoJid = ctx.participant ? normalizarJid(ctx.participant) : '';
  const texto = extraerTexto(msg);
  const autorJid = msg.key.fromMe
    ? chatPropioJid()
    : normalizarJid(msg.key.participant || jid);
  return {
    id: msg.key.id,
    jid,
    esGrupo: jid.endsWith('@g.us'),
    esChatPropio: propiosJids.has(normalizarJid(jid)),
    fromMe: !!msg.key.fromMe,
    autor: msg.key.fromMe ? 'Daniel' : msg.pushName || autorJid,
    autorNombre: msg.pushName || '',
    autorJid,
    texto,
    ts: Number(msg.messageTimestamp) || Math.floor(Date.now() / 1000),
    mencionadoBot: mencionados.some((j) => propiosJids.has(j)),
    respondeABot: !!citadoJid && propiosJids.has(citadoJid),
    dirigidoARock: /^\s*rock\b/i.test(texto),
    citadoAutorJid: citadoJid || '',
    citadoAutorNombre: citadoJid ? directorio.nombreDe(citadoJid) : '',
    adjuntos: extraerAdjuntos(msg),
  };
}

// ---------- Envíos (siempre tras «escribiendo…» y una espera breve) ----------
async function enviar(jid, texto) {
  const { espera_min_ms, espera_max_ms } = logica.estado;
  const espera =
    espera_min_ms +
    Math.random() * Math.max(0, espera_max_ms - espera_min_ms);
  try {
    await sock.sendPresenceUpdate('composing', jid);
  } catch {
    // La presencia es un adorno: si falla, se envía igual.
  }
  await new Promise((r) => setTimeout(r, espera));
  try {
    await sock.sendPresenceUpdate('paused', jid);
  } catch {
    // Igual que arriba.
  }
  await sock.sendMessage(jid, { text: texto });
  logica.registrarPropio(jid, texto);
  log(`✉️ Enviado a ${jid}: «${texto.slice(0, 120)}»`);
}

async function enviarSticker(jid, animo) {
  const ruta = rutaSticker(animo);
  if (!ruta) return;
  await sock.sendMessage(jid, { sticker: fs.readFileSync(ruta) });
  ultimosStickers.set(jid, Date.now());
  logica.registrarPropio(jid, `[sticker ${animo}]`);
  log(`🎟️ Sticker «${animo}» enviado a ${jid}`);
}

async function quizaSticker(jid, textoEntrante, textoRespuesta) {
  const animo = animoDelTexto(textoEntrante) || animoDelTexto(textoRespuesta);
  const elegido = tocaSticker({
    animo,
    jid,
    ultimos: ultimosStickers,
    ahoraMs: Date.now(),
  });
  if (elegido) {
    try {
      await enviarSticker(jid, elegido);
    } catch (e) {
      log(`⚠️ No se pudo enviar el sticker: ${e.message}`);
    }
  }
}

// ---------- «Haz sticker»: descargar la foto y convertirla ----------
function mensajeCitadoComoDescargable(msg) {
  const ctx = extraerContexto(msg);
  if (ctx.quotedMessage?.imageMessage) {
    return {
      key: {
        remoteJid: msg.key.remoteJid,
        id: ctx.stanzaId,
        participant: ctx.participant,
      },
      message: ctx.quotedMessage,
    };
  }
  const propio = desenvolver(msg.message);
  if (propio?.imageMessage) return msg;
  return null;
}

function convertirASticker(entrada, salida) {
  return new Promise((resolve, reject) => {
    execFile(
      'ffmpeg',
      [
        '-y',
        '-i',
        entrada,
        '-vf',
        'scale=512:512:force_original_aspect_ratio=decrease,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000',
        '-c:v',
        'libwebp',
        '-q:v',
        '80',
        '-frames:v',
        '1',
        salida,
      ],
      { timeout: 30000 },
      (err) => (err ? reject(err) : resolve()),
    );
  });
}

async function ejecutarHazSticker(msg, jid) {
  const descargable = mensajeCitadoComoDescargable(msg);
  if (!descargable) {
    await enviar(
      jid,
      'Respóndeme a una foto con «Rock, haz sticker» y te la convierto 📸',
    );
    return;
  }
  const buffer = await downloadMediaMessage(descargable, 'buffer', {}, {
    logger: pino({ level: 'silent' }),
    reuploadRequest: sock.updateMediaMessage,
  });
  const sello = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const entrada = path.join(os.tmpdir(), `rock-sticker-${sello}.bin`);
  const salida = path.join(os.tmpdir(), `rock-sticker-${sello}.webp`);
  try {
    fs.writeFileSync(entrada, buffer);
    await convertirASticker(entrada, salida);
    await sock.sendMessage(jid, { sticker: fs.readFileSync(salida) });
    logica.registrarPropio(jid, '[sticker creado desde una foto]');
    log(`🎟️ Sticker creado desde foto y enviado a ${jid}`);
  } finally {
    fs.rmSync(entrada, { force: true });
    fs.rmSync(salida, { force: true });
  }
}

// ---------- «Investiga este grupo» ----------
async function ejecutarInvestigacion(jid) {
  const meta = await sock.groupMetadata(jid);
  const encontradas = [];
  for (const p of meta.participants || []) {
    const nombreDir = directorio.nombreDe(p.id);
    if (logica.esIA(p.id)) {
      encontradas.push({
        jid: p.id,
        nombre: logica.nombreIA(p.id) || nombreDir || jidUsuario(p.id),
      });
    } else if (nombreDir && normalizarTexto(nombreDir) === 'meta ai') {
      logica.registrarIA(p.id, nombreDir);
      encontradas.push({ jid: p.id, nombre: nombreDir });
    }
  }
  const activo = logica.chatActivo(jid);
  const destino = activo ? jid : chatPropioJid() || jid;
  const reporte = encontradas.length
    ? `🔎 Revisé el grupo «${meta.subject}»: encontré ${encontradas.length} IA: ${encontradas.map((e) => e.nombre).join(', ')}.`
    : `🔎 Revisé el grupo «${meta.subject}»: no veo ningún bot conocido.`;
  await enviar(destino, reporte);
  log(
    `🔎 Investigación en ${jid}: ${encontradas.length} IA encontrada(s); reporte a ${destino}.`,
  );
  if (activo) {
    for (const e of encontradas) {
      if (logica._saludoIAPermitido(jid, e.jid)) {
        logica._marcarSaludoIA(jid, e.jid);
        await enviar(jid, `¡Hola, ${e.nombre}! 🤖✌️`);
      }
    }
  }
}

// ---------- Manejo de mensajes ----------
const TIPOS_CON_RESPUESTA = new Set([
  'responder',
  'contenido',
  'clima',
  'resumen',
  'recordatorio',
  'saludar-ia',
]);

async function manejarMensaje(msg) {
  const jid = msg.key.remoteJid;
  if (
    !jid ||
    jid === 'status@broadcast' ||
    jid.endsWith('@newsletter') ||
    jid.endsWith('@broadcast')
  ) {
    return;
  }
  if (!recordarId(msg.key.id)) return;
  const tsMs = Number(msg.messageTimestamp) * 1000;
  if (tsMs && tsMs < ARRANQUE - 120_000) return; // Historial de la sync.

  const ev = construirEvento(msg);
  if (!ev.texto && ev.adjuntos.length === 0) return;

  // El directorio aprende nombres de quien escribe.
  if (!ev.fromMe && ev.autorNombre) {
    directorio.registrar(ev.autorJid || jid, ev.autorNombre);
  }

  const accion = logica.decidir(ev);
  log(
    `📩 ${jid} · ${ev.fromMe ? 'dueño' : ev.autor} · «${(ev.texto || '').slice(0, 80)}» → ${accion.tipo}${accion.motivo ? ` (${accion.motivo})` : ''}`,
  );

  try {
    switch (accion.tipo) {
      case 'saludar':
      case 'dormir':
      case 'confirmar':
      case 'estado':
      case 'preguntar':
      case 'saludar-ia':
        await enviar(jid, accion.texto);
        break;
      case 'relevo': {
        const mensajes = logica.memoria.obtener(jid);
        const ruta = guardarRelevo(jid, mensajes);
        log(`📤 Relevo guardado: ${ruta} (${mensajes.length} mensajes)`);
        await enviar(jid, 'Información pasada ✔');
        break;
      }
      case 'dile-a': {
        try {
          await enviar(accion.destinoJid, accion.textoAEnviar);
          log(
            `📨 DILE-A ejecutado → ${accion.destinoNombre} (${accion.destinoJid}): «${accion.textoAEnviar}»`,
          );
          await enviar(jid, accion.textoConfirmacion);
        } catch (e) {
          log(`⚠️ DILE-A falló hacia ${accion.destinoJid}: ${e.message}`);
          await enviar(
            jid,
            `No pude enviarle el mensaje a ${accion.destinoNombre} ⚠️`,
          );
        }
        break;
      }
      case 'investigar':
        await ejecutarInvestigacion(jid);
        break;
      case 'recordatorio': {
        const rec = recordatorios.agregar({
          jid,
          cuandoMs: accion.cuandoMs,
          texto: accion.textoRecordatorio,
          creadoPor: ev.autor,
        });
        log(`⏰ Recordatorio creado para ${jid}: ${rec.cuando} · «${rec.texto}»`);
        await enviar(
          jid,
          `Hecho ✔ A las ${horaLegible(accion.cuandoMs)} te recuerdo: ${accion.textoRecordatorio}`,
        );
        break;
      }
      case 'clima': {
        let texto;
        try {
          texto = await consultarClima(accion.lugar);
        } catch {
          texto = 'No pude consultar el clima ahora mismo 🌦️ Intenta en un ratito.';
        }
        await enviar(jid, texto);
        break;
      }
      case 'resumen': {
        const mensajes = logica.memoria.obtener(jid);
        if (mensajes.length < 3) {
          await enviar(
            jid,
            'Todavía no tengo casi nada guardado de este chat para resumir 🤔',
          );
        } else {
          let texto;
          try {
            texto = await resumirConversacion(mensajes.slice(-40));
          } catch {
            texto = MENSAJE_ERROR;
          }
          await enviar(jid, texto);
        }
        break;
      }
      case 'haz-sticker':
        await ejecutarHazSticker(msg, jid);
        break;
      case 'contenido':
        await enviar(jid, accion.texto);
        await quizaSticker(jid, ev.texto, accion.texto);
        break;
      case 'responder': {
        const contexto = logica.memoria
          .recientes(jid, (logica.estado.contexto_mensajes || 12) + 1)
          .slice(0, -1); // Sin el mensaje actual: va aparte como «nuevo».
        let respuesta;
        try {
          respuesta = await runPipeline(ev.texto, {
            contexto,
            autor: ev.autor,
          });
        } catch {
          respuesta = MENSAJE_ERROR;
        }
        await enviar(jid, respuesta);
        await quizaSticker(jid, ev.texto, respuesta);
        break;
      }
      default:
        break; // silencio
    }
    if (!ev.fromMe && TIPOS_CON_RESPUESTA.has(accion.tipo)) {
      logica.marcarRespuesta();
    }
  } catch (e) {
    log(`⚠️ Error manejando un mensaje de ${jid}: ${e.message}`);
  }
}

// ---------- Recordatorios que vencen ----------
function revisarRecordatorios() {
  const vencidos = recordatorios.vencer();
  for (const rec of vencidos) {
    const destinoOk =
      logica.chatActivo(rec.jid) ||
      propiosJids.has(normalizarJid(rec.jid));
    if (!destinoOk) {
      log(`⏰ Recordatorio descartado (chat ya no activo): ${rec.jid} · «${rec.texto}»`);
      continue;
    }
    enviar(rec.jid, `⏰ ¡Recordatorio! ${rec.texto}`)
      .then(() => log(`⏰ Recordatorio disparado en ${rec.jid}: «${rec.texto}»`))
      .catch((e) => log(`⚠️ No se pudo disparar el recordatorio: ${e.message}`));
  }
}

// ---------- Salida a internet ----------
// Esta máquina sale a internet SOLO a través de un proxy HTTP (variables
// https_proxy / http_proxy del entorno). El WebSocket de Baileys (la
// librería «ws») NO usa esas variables por su cuenta: sin agente, la
// conexión sale «directa» hacia la IP que resuelve el DNS del entorno y
// muere en el TLS, y WhatsApp corta en bucle con 408 mientras el
// requestPairingCode cae con «Connection Closed». Por eso se construye
// un agente CONNECT desde el entorno y se le pasa a Baileys, que lo
// aplica al WebSocket (y a sus descargas con fetchAgent).
const PROXY_URL =
  process.env.https_proxy ||
  process.env.HTTPS_PROXY ||
  process.env.http_proxy ||
  process.env.HTTP_PROXY ||
  '';
const proxyAgent = PROXY_URL ? new HttpsProxyAgent(PROXY_URL) : undefined;

// ---------- Enfriamiento entre intentos de vinculación ----------
// Cuando un intento de vinculación muere sin llegar a «open», NO se
// reintenta enseguida ni se sale del proceso: se programa el próximo
// intento para cuando se cumpla el enfriamiento del gestor (15 min
// tras el primer fallo, y creciendo). El servidor web sigue vivo
// durante la espera y su página muestra el estado de enfriamiento.
function programarReintentoTrasEnfriamiento() {
  if (temporizadorEnfriamiento) return; // Ya hay un reintento en hora.
  const restante = enfriamiento.restanteMs();
  const cuando = enfriamiento.proximoIntentoEn();
  log(
    `⏳ En enfriamiento: próximo intento de vinculación en ~${Math.max(1, Math.ceil(restante / 60_000))} min` +
      `${cuando ? ` (sobre las ${cuando.toLocaleString('es', { hour12: false })})` : ''}. ` +
      'La página web muestra este estado; no se pedirá ningún código hasta entonces.',
  );
  temporizadorEnfriamiento = setTimeout(() => {
    temporizadorEnfriamiento = null;
    if (vinculado || yaRegistrado()) return;
    // El estado a medio vincular que dejó el intento fallido se
    // limpia antes de crear el socket nuevo (ver sesion.js).
    limpiarSesionInvalida(AUTH_DIR, log);
    log('🧊 Enfriamiento cumplido: nuevo intento de vinculación.');
    iniciar().catch((e) =>
      log(`Error al reintentar tras el enfriamiento: ${e.message}`),
    );
  }, Math.max(restante, 0));
}

// ---------- Código de emparejamiento ----------
// Se pide cuando el socket ya está en estado «connecting» (pedirlo antes
// de tiempo es la causa clásica del «Connection Closed»). Si falla, se
// reintenta con esperas mientras ESE socket siga vivo; si la conexión
// cae y se reconecta, el nuevo socket vuelve a pedirlo. Cuando WhatsApp
// acepta, el código se muestra y caduca a los pocos minutos; si la
// conexión muere antes de usarlo, el gestor lo descarta (ver sesion.js)
// y el siguiente intento genera uno NUEVO — la página web nunca enseña
// un código muerto. Y si estamos en enfriamiento, ni se intenta: pedir
// códigos sin parar es lo que mantiene caliente el freno de WhatsApp.
async function pedirCodigo(miSock) {
  if (enfriamiento.enEnfriamiento()) return;
  if (!gestorCodigo.puedePedir(miSock, yaRegistrado())) return;
  gestorCodigo.tomarTurno(miSock);
  try {
    for (let intento = 1; intento <= 8; intento++) {
      if (sock !== miSock || yaRegistrado() || socketsCerrados.has(miSock)) {
        return;
      }
      try {
        const code = await miSock.requestPairingCode(WA_NUMBER);
        const bonito = code.match(/.{1,4}/g)?.join('-') || code;
        // La página web del servicio (Render) muestra este código:
        // es el canal acordado para entregarlo.
        gestorCodigo.registrarCodigo(bonito);
        console.log('\n==================================================');
        console.log(`🔑 CÓDIGO DE EMPAREJAMIENTO DE ROCK: ${bonito}`);
        console.log('En el teléfono de Daniel: WhatsApp → Ajustes →');
        console.log('Dispositivos vinculados → Vincular un dispositivo →');
        console.log('«Vincular con número de teléfono» y escribe el código.');
        console.log('==================================================\n');
        log('🔑 Código de emparejamiento mostrado por consola.');
        return;
      } catch (e) {
        log(
          `⚠️ Intento ${intento} de pedir el código falló: ${e.message}`,
        );
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
    // El socket siguió vivo pero WhatsApp no entregó ningún código:
    // el intento cuenta como fallido y se entra en enfriamiento (el
    // cierre del socket lo confirmará, pero ya no se re-registra).
    log('⚠️ No se pudo obtener el código tras varios intentos.');
    if (!yaRegistrado() && !enfriamiento.enEnfriamiento()) {
      enfriamiento.registrarFallo('sin código tras varios intentos');
    }
    try {
      miSock.end(new Error('Sin código: a enfriar.'));
    } catch {
      // Si ni cerrar se puede, el temporizador manda igual.
    }
    programarReintentoTrasEnfriamiento();
  } finally {
    gestorCodigo.liberarTurno(miSock);
  }
}

// ---------- Conexión ----------
async function iniciar() {
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
  let version;
  try {
    ({ version } = await fetchLatestBaileysVersion());
  } catch {
    // Sin versión remota, Baileys usa la suya por defecto.
  }
  sock = makeWASocket({
    version,
    auth: state,
    logger: pino({ level: 'silent' }),
    printQRInTerminal: false,
    // Browser estándar de la propia librería: con la vinculación por
    // código, WhatsApp rechaza/corta sesiones con descripciones de
    // navegador inventadas; Ubuntu+Chrome es la combinación probada.
    browser: Browsers.ubuntu('Chrome'),
    agent: proxyAgent,
    fetchAgent: proxyAgent,
    syncFullHistory: false,
  });
  // Los eventos de ESTE socket se refieren a él, no al global: si una
  // reconexión ya creó otro, los cierres tardíos del viejo no deben
  // contar como fallos del intento nuevo.
  const miSock = sock;
  sock.ev.on('creds.update', async () => {
    try {
      await saveCreds();
    } catch {
      // Si guardar las credenciales falla, el respaldo no tiene
      // sentido todavía; Baileys lo reintentará en el próximo evento.
      return;
    }
    // Respaldo con freno interno (máx. 1 subida cada 2 min).
    respaldo.guardar(AUTH_DIR).catch(() => {});
  });

  sock.ev.on('connection.update', (u) => {
    const { connection, lastDisconnect } = u;
    if (connection === 'connecting' && !yaRegistrado()) {
      // En enfriamiento no se pide nada: el temporizador ya traerá el
      // próximo intento cuando toque.
      if (!enfriamiento.enEnfriamiento()) {
        pedirCodigo(miSock).catch((e) =>
          log(`Error pidiendo el código: ${e.message}`),
        );
      }
    }
    if (connection === 'open') {
      intentosReconexion = 0;
      vinculado = true;
      gestorCodigo.alVincular();
      // Vinculación lograda: la racha de fallos se olvida.
      enfriamiento.limpiar();
      registrarPropios();
      log(`✅ Rock conectado como ${sock.user?.id || ''}`);
      if (!habiaSesionAlArrancar) {
        // Primera vinculación: el respaldo se guarda SIN freno.
        habiaSesionAlArrancar = true;
        respaldo.guardarForzado(AUTH_DIR).catch(() => {});
      }
      sock
        .groupFetchAllParticipating()
        .then((grupos) => {
          for (const g of Object.values(grupos)) {
            if (g.subject) directorio.registrar(g.id, g.subject);
          }
        })
        .catch(() => {});
    }
    if (connection === 'close') {
      // Cierre tardío de un socket ya reemplazado por otro que además
      // ya conectó: se ignora, no debe tocar la sesión sana.
      if (miSock !== sock && vinculado) return;
      socketsCerrados.add(miSock);
      if (sock === miSock) {
        vinculado = false;
        // Si había un código esperando y no hubo vinculación, ese
        // código murió con la conexión: se descarta para que el
        // próximo intento genere uno nuevo y la web no enseñe uno
        // caducado. (Solo el socket vigente descarta: un cierre tardío
        // de un socket viejo no toca el código del nuevo.)
        gestorCodigo.alCerrarConexion();
      }
      const code = lastDisconnect?.error?.output?.statusCode;
      const cerrado = code === DisconnectReason.loggedOut;
      log(
        `🔌 Conexión cerrada (código ${code})${cerrado ? ' — sesión cerrada por WhatsApp' : ''}`,
      );
      // El plan lo decide sesion.js (función pura, probada): ante
      // loggedOut o un intento de vinculación fallido se limpia la
      // sesión y se entra en ENFRIAMIENTO en proceso. Salir del
      // proceso (lo de antes) hacía que Render rearrancara al
      // instante y la racha de intentos mantuviera caliente el freno
      // anti-abuso de WhatsApp.
      const plan = decidirTrasCierre({ registrado: yaRegistrado(), cerrado });
      if (plan.limpiarSesion) {
        if (cerrado) {
          manejarSesionCerrada(AUTH_DIR, log);
        } else {
          limpiarSesionInvalida(AUTH_DIR, log);
        }
      }
      if (plan.enfriar) {
        // Un mismo intento solo cuenta un fallo: si el enfriamiento
        // ya está corriendo (lo abrió pedirCodigo al agotar sus
        // reintentos, o un cierre gemelo de este mismo socket), no se
        // vuelve a registrar.
        if (!enfriamiento.enEnfriamiento()) {
          enfriamiento.registrarFallo(
            cerrado ? 'loggedOut' : `cierre ${code} sin vincular`,
          );
        }
        programarReintentoTrasEnfriamiento();
        return;
      }
      // Sesión registrada y cierre transitorio: reconexión normal con
      // backoff exponencial (3s → 6s → 12s… tope 30s). El contador se
      // reinicia al conectar.
      const espera =
        code === DisconnectReason.restartRequired
          ? 500
          : Math.min(30_000, 3000 * 2 ** intentosReconexion);
      intentosReconexion++;
      setTimeout(
        () => iniciar().catch((e) => log(`Error al reconectar: ${e.message}`)),
        espera,
      );
    }
  });

  sock.ev.on('messages.upsert', async ({ messages }) => {
    for (const m of messages) {
      manejarMensaje(m).catch((e) => log(`Error: ${e.message}`));
    }
  });
  sock.ev.on('chats.upsert', (chats) => {
    for (const c of chats) if (c.id && c.name) directorio.registrar(c.id, c.name);
  });
  sock.ev.on('chats.update', (chats) => {
    for (const c of chats) if (c.id && c.name) directorio.registrar(c.id, c.name);
  });
  sock.ev.on('contacts.upsert', (contactos) => {
    for (const c of contactos) {
      const nombre = c.name || c.notify || c.verifiedName;
      if (c.id && nombre) directorio.registrar(c.id, nombre);
    }
  });
  sock.ev.on('contacts.update', (contactos) => {
    for (const c of contactos) {
      const nombre = c.name || c.notify || c.verifiedName;
      if (c.id && nombre) directorio.registrar(c.id, nombre);
    }
  });
}

// ---------- Arranque ----------
async function principal() {
  // 0) Si la carpeta «auth» trae un estado a medio vincular de un
  //    intento anterior (hay archivos pero la sesión no está
  //    registrada), se elimina: ese estado jamás se vuelve sesión
  //    sana y WhatsApp lo cerraría con 401 en bucle. Esto va ANTES
  //    del respaldo: si hay respaldo válido en GitHub, se restaura
  //    sobre la carpeta ya limpia.
  limpiarSesionInvalida(AUTH_DIR, log);

  // 1) Si hay respaldo en GitHub y no hay sesión local, se restaura
  //    ANTES de que Baileys lea la carpeta «auth».
  await respaldo.restaurar(AUTH_DIR);
  habiaSesionAlArrancar = yaRegistrado();

  // 2) Sin sesión y sin número no hay forma de pedir el código.
  if (!yaRegistrado() && !WA_NUMBER) {
    console.error(
      [
        '',
        '❌ FALTA EL NÚMERO (WA_NUMBER)',
        'Rock aún no está vinculado a ninguna cuenta y no sé a qué número',
        'pedir el código de emparejamiento.',
        '',
        'Define WA_NUMBER con el número de Daniel (solo dígitos, con código',
        'de país, ej. 53XXXXXXXX) en el archivo .env de este proyecto o en',
        'el entorno, y vuelve a arrancar.',
        '',
        'Con el lanzador de la bóveda:  node run_vault.js',
        '(las claves de los modelos salen de la bóveda; WA_NUMBER va en el .env).',
        'En Render se arranca con «node bot.js» y todo va en el entorno.',
        '',
      ].join('\n'),
    );
    process.exit(1);
  }

  // 3) Servidor web (Render lo exige en PORT; también entrega el
  //    código de emparejamiento en su página). En local, sin PORT,
  //    no se levanta y nada cambia.
  const puerto = parseInt(process.env.PORT || '', 10);
  if (puerto) {
    iniciarServidorWeb({
      puerto,
      log,
      obtenerEstado: () => ({
        ...gestorCodigo.estadoWeb(vinculado),
        enfriamientoHasta: enfriamiento.proximoIntentoEn(),
      }),
    });
    // El plan gratis de Render duerme el servicio si no recibe
    // visitas; Rock se visita a sí mismo por su URL pública (Render
    // la deja en RENDER_EXTERNAL_URL) para seguir despierto.
    const urlPublica = process.env.RENDER_EXTERNAL_URL;
    if (urlPublica) {
      setInterval(
        () => fetch(urlPublica).catch(() => {}),
        10 * 60 * 1000,
      );
      log('🌐 Auto-visita activada: Rock se mantiene despierto en Render.');
    }
  }

  setInterval(revisarRecordatorios, 20_000);

  // 4) Si el proceso rearrancó en mitad de un enfriamiento (la marca
  //    quedó persistida en «enfriamiento.json»), la espera se respeta:
  //    no se crea ningún socket hasta que se cumpla; el temporizador
  //    trae el intento cuando toca. Con sesión registrada, el
  //    enfriamiento no aplica y se conecta como siempre.
  if (!yaRegistrado() && enfriamiento.enEnfriamiento()) {
    log(
      '🧊 Arranque dentro de un enfriamiento anterior: se respeta la espera antes de pedir otro código.',
    );
    programarReintentoTrasEnfriamiento();
    return;
  }
  await iniciar();
}

// Apagado limpio (Render manda SIGTERM al reiniciar/redesplegar):
// último respaldo, sin freno, y a salir.
let apagando = false;
async function apagar(senal) {
  if (apagando) return;
  apagando = true;
  log(`🛑 Señal ${senal}: guardando el respaldo antes de salir…`);
  try {
    await Promise.race([
      respaldo.guardarForzado(AUTH_DIR),
      new Promise((r) => setTimeout(r, 8000)),
    ]);
  } catch {
    // Se sale igual: el respaldo es una red, no un candado.
  }
  process.exit(0);
}
process.on('SIGTERM', () => apagar('SIGTERM'));
process.on('SIGINT', () => apagar('SIGINT'));

principal().catch((e) => {
  log(`Error fatal al iniciar: ${e.message}`);
  process.exit(1);
});
