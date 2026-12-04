// Respaldo cifrado de la sesión de WhatsApp (la carpeta «auth») en un
// repositorio PRIVADO de GitHub de Daniel.
//
// Por qué: en Render la carpeta «auth» vive en un disco efímero — si
// el servicio se reinicia o se redespliega, la sesión se pierde y
// habría que vincular de nuevo. Con este respaldo, al arrancar Rock
// descarga la última sesión guardada y sigue como si nada.
//
// Cómo: la carpeta «auth» se empaqueta (JSON + gzip, sin dependencias
// nuevas), se cifra con AES-256-GCM (clave derivada de la variable
// ROCK_BACKUP_KEY con scrypt y sal aleatoria) y el resultado, en
// base64, se sube como archivo «sesion.enc» al repo indicado en
// GITHUB_REPO («usuario/nombre») usando el token de GITHUB_TOKEN.
// Sin la frase ROCK_BACKUP_KEY, el archivo subido no sirve de nada.
//
// Si falta alguna de las tres variables, Rock funciona SIN respaldo
// (modo degradado): lo dice en el registro y no es un error.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';

export const ARCHIVO_SESION = 'sesion.enc';
const SAL_LEN = 16;
const IV_LEN = 12;
const TAG_LEN = 16;

// ---------- Empaquetar / desempaquetar la carpeta «auth» ----------

function listarArchivos(dir, base = dir, salida = []) {
  for (const entrada of fs.readdirSync(dir, { withFileTypes: true })) {
    const ruta = path.join(dir, entrada.name);
    if (entrada.isDirectory()) {
      listarArchivos(ruta, base, salida);
    } else if (entrada.isFile()) {
      salida.push(path.relative(base, ruta).split(path.sep).join('/'));
    }
  }
  return salida;
}

/** Carpeta → Buffer (JSON con los archivos en base64, comprimido). */
export function empaquetarDirectorio(dir) {
  const archivos = {};
  for (const rel of listarArchivos(dir)) {
    archivos[rel] = fs.readFileSync(path.join(dir, rel)).toString('base64');
  }
  const json = JSON.stringify({ formato: 'rock-auth-v1', archivos });
  return zlib.gzipSync(Buffer.from(json, 'utf8'));
}

/** Buffer empaquetado → escribe los archivos en la carpeta. Devuelve cuántos. */
export function desempaquetarDirectorio(buffer, dir) {
  const datos = JSON.parse(zlib.gunzipSync(buffer).toString('utf8'));
  if (!datos || typeof datos.archivos !== 'object' || !datos.archivos) {
    throw new Error('El respaldo no tiene el formato esperado.');
  }
  let escritos = 0;
  for (const [relCrudo, b64] of Object.entries(datos.archivos)) {
    const rel = String(relCrudo).replace(/\\/g, '/');
    // Nada de rutas que escapen de la carpeta destino.
    if (!rel || rel.includes('..') || path.isAbsolute(rel)) continue;
    const destino = path.join(dir, rel);
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    fs.writeFileSync(destino, Buffer.from(String(b64), 'base64'));
    escritos++;
  }
  return escritos;
}

// ---------- Cifrado AES-256-GCM ----------

function derivarClave(claveTexto, sal) {
  return crypto.scryptSync(String(claveTexto), sal, 32);
}

/** Buffer → texto base64: [sal 16][iv 12][tag 16][cifrado]. */
export function cifrar(buffer, claveTexto) {
  const sal = crypto.randomBytes(SAL_LEN);
  const iv = crypto.randomBytes(IV_LEN);
  const clave = derivarClave(claveTexto, sal);
  const cifrador = crypto.createCipheriv('aes-256-gcm', clave, iv);
  const datos = Buffer.concat([cifrador.update(buffer), cifrador.final()]);
  const tag = cifrador.getAuthTag();
  return Buffer.concat([sal, iv, tag, datos]).toString('base64');
}

/** Texto base64 → Buffer. Lanza si la clave no es la correcta. */
export function descifrar(textoB64, claveTexto) {
  const blob = Buffer.from(String(textoB64 || '').replace(/\s+/g, ''), 'base64');
  if (blob.length < SAL_LEN + IV_LEN + TAG_LEN) {
    throw new Error('El respaldo cifrado está incompleto.');
  }
  const sal = blob.subarray(0, SAL_LEN);
  const iv = blob.subarray(SAL_LEN, SAL_LEN + IV_LEN);
  const tag = blob.subarray(SAL_LEN + IV_LEN, SAL_LEN + IV_LEN + TAG_LEN);
  const datos = blob.subarray(SAL_LEN + IV_LEN + TAG_LEN);
  const clave = derivarClave(claveTexto, sal);
  const descifrador = crypto.createDecipheriv('aes-256-gcm', clave, iv);
  descifrador.setAuthTag(tag);
  return Buffer.concat([descifrador.update(datos), descifrador.final()]);
}

// ---------- Cliente de la API de GitHub (contents) ----------

/**
 * Sube y baja «sesion.enc» del repo. «fetchImpl» es inyectable para
 * las pruebas (por defecto, el fetch global de Node).
 */
export function crearClienteGitHub({ repo, token, fetchImpl = (...a) => fetch(...a) }) {
  const url = `https://api.github.com/repos/${repo}/contents/${ARCHIVO_SESION}`;
  const cabeceras = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'rock-bot',
  };

  async function shaActual() {
    const r = await fetchImpl(url, { headers: cabeceras });
    if (r.status === 404) return null;
    if (!r.ok) {
      throw new Error(`GitHub respondió ${r.status} al consultar el respaldo.`);
    }
    const j = await r.json();
    return j.sha || null;
  }

  /** Devuelve el texto del archivo, o null si aún no existe. */
  async function descargar() {
    const r = await fetchImpl(url, { headers: cabeceras });
    if (r.status === 404) return null;
    if (!r.ok) {
      throw new Error(`GitHub respondió ${r.status} al bajar el respaldo.`);
    }
    const j = await r.json();
    return Buffer.from(String(j.content || '').replace(/\s+/g, ''), 'base64')
      .toString('utf8')
      .trim();
  }

  /** Crea o actualiza el archivo con el texto dado. */
  async function subir(texto) {
    const contenido = Buffer.from(String(texto), 'utf8').toString('base64');
    for (let intento = 0; intento < 2; intento++) {
      const sha = await shaActual();
      const cuerpo = {
        message: `Respaldo de sesión de Rock — ${new Date().toISOString()}`,
        content: contenido,
      };
      if (sha) cuerpo.sha = sha;
      const r = await fetchImpl(url, {
        method: 'PUT',
        headers: { ...cabeceras, 'Content-Type': 'application/json' },
        body: JSON.stringify(cuerpo),
      });
      if (r.ok) return true;
      // Si el sha quedó viejo entre la consulta y la subida, se
      // reintenta una vez con el sha fresco.
      if ((r.status === 409 || r.status === 422) && intento === 0) continue;
      throw new Error(`GitHub respondió ${r.status} al subir el respaldo.`);
    }
    return false;
  }

  return { descargar, subir, shaActual };
}

// ---------- Gestor del respaldo (con freno de subidas) ----------

export class GestorRespaldo {
  constructor({
    repo = '',
    token = '',
    clave = '',
    log = () => {},
    fetchImpl,
    cliente = null,
    ahora = () => Date.now(),
    minIntervaloMs = 2 * 60 * 1000,
  } = {}) {
    this.log = log;
    this.ahora = ahora;
    this.minIntervaloMs = minIntervaloMs;
    // Recorte defensivo: un valor pegado en un formulario web puede
    // traer espacios invisibles y eso lo vuelve «ausente» en la
    // práctica (un token con espacios no autentica en GitHub).
    const repoLimpio = String(repo || '').trim();
    const tokenLimpio = String(token || '').trim();
    this.clave = String(clave || '').trim();
    this.cliente =
      cliente ||
      (repoLimpio && tokenLimpio
        ? crearClienteGitHub({ repo: repoLimpio, token: tokenLimpio, fetchImpl })
        : null);
    this.habilitado = Boolean(this.cliente && this.clave);
    this.ultimaSubida = 0;
    this.pendiente = false;
    this.subiendo = false;
    if (!this.habilitado) {
      // El aviso nombra la variable EXACTA que falta (nunca su valor):
      // con «falta alguna de las tres» no hay forma de saber cuál
      // casilla del formulario quedó vacía o mal pegada.
      const faltan = [];
      if (!cliente) {
        if (!repoLimpio) faltan.push('GITHUB_REPO');
        if (!tokenLimpio) faltan.push('GITHUB_TOKEN');
      }
      if (!this.clave) faltan.push('ROCK_BACKUP_KEY');
      this.log(
        `💾 Respaldo de sesión NO configurado (falta: ${faltan.join(', ')}): Rock funciona sin respaldo; si el disco se borra habrá que vincular de nuevo.`,
      );
    }
  }

  /**
   * Al arrancar: si no hay sesión local pero sí respaldo en GitHub,
   * lo descarga, lo descifra y lo restaura en «authDir». Nunca lanza:
   * cualquier problema se anota y se sigue sin respaldo.
   */
  async restaurar(authDir) {
    if (!this.habilitado) return false;
    try {
      if (fs.existsSync(path.join(authDir, 'creds.json'))) return false;
      const texto = await this.cliente.descargar();
      if (!texto) {
        this.log('💾 Todavía no hay respaldo en GitHub: se vinculará desde cero.');
        return false;
      }
      const plano = descifrar(texto, this.clave);
      const n = desempaquetarDirectorio(plano, authDir);
      this.log(`💾 Sesión restaurada desde el respaldo de GitHub (${n} archivos).`);
      return true;
    } catch (e) {
      this.log(`⚠️ No se pudo restaurar el respaldo (${e.message}). Se sigue sin él.`);
      return false;
    }
  }

  /**
   * Guarda el respaldo. Con el freno puesto, como mucho sube una vez
   * cada «minIntervaloMs» (los eventos creds.update llegan en ráfaga);
   * con { forzado: true } sube siempre. Nunca lanza.
   */
  async guardar(authDir, { forzado = false } = {}) {
    if (!this.habilitado) return false;
    if (this.subiendo) {
      this.pendiente = true;
      return false;
    }
    if (!forzado && this.ahora() - this.ultimaSubida < this.minIntervaloMs) {
      this.pendiente = true;
      return false;
    }
    this.subiendo = true;
    try {
      const plano = empaquetarDirectorio(authDir);
      const texto = cifrar(plano, this.clave);
      await this.cliente.subir(texto);
      this.ultimaSubida = this.ahora();
      this.pendiente = false;
      this.log('💾 Respaldo de sesión guardado en GitHub.');
      return true;
    } catch (e) {
      this.log(`⚠️ No se pudo guardar el respaldo: ${e.message}`);
      return false;
    } finally {
      this.subiendo = false;
    }
  }

  guardarForzado(authDir) {
    return this.guardar(authDir, { forzado: true });
  }
}
