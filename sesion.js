// Higiene de la sesión de ROCK y estado del código de emparejamiento.
//
// El problema que resuelve este módulo (visto en el registro real de
// Render): cuando un intento de vinculación muere a mitad (la conexión
// cae antes de teclear el código), la carpeta «auth» queda con un
// estado A MEDIO VINCULAR: hay creds.json pero «registered» es falso y
// no hay identidad («me»). Ese estado no sirve para nada — WhatsApp lo
// rechaza en el siguiente arranque con 401 (loggedOut) — y como en
// Render el disco SOBREVIVE a los reinicios del proceso, el bot entra
// en un bucle eterno: arranca con la sesión inválida, WhatsApp la
// cierra, el proceso sale, Render lo rearranca con la MISMA carpeta.
//
// Reglas de este módulo:
//  - Una sesión solo es válida si creds.json dice «registered: true».
//  - Al arrancar, un estado a medio vincular se ELIMINA y se pide un
//    código nuevo (un estado así jamás se convierte en sesión sana).
//  - Si WhatsApp cierra la sesión (loggedOut), la carpeta se elimina
//    ANTES de salir: el próximo arranque parte de cero.
//  - Tras un cierre sin vinculación, el código mostrado muere con la
//    conexión: el siguiente intento genera uno NUEVO y la página web
//    deja de enseñar el código muerto.

import fs from 'node:fs';
import path from 'node:path';

/** Lee creds.json de la carpeta de sesión; null si no hay o no vale. */
export function leerCreds(authDir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(authDir, 'creds.json'), 'utf8'));
  } catch {
    return null;
  }
}

/** ¿Hay una sesión vinculada de verdad en esta carpeta? */
export function sesionRegistrada(authDir) {
  const creds = leerCreds(authDir);
  return Boolean(creds && creds.registered);
}

/** Borra la carpeta de sesión entera (si no existe, no pasa nada). */
export function borrarSesion(authDir) {
  fs.rmSync(authDir, { recursive: true, force: true });
}

/**
 * Al arrancar: si la carpeta trae un estado a medio vincular (hay
 * archivos pero la sesión no está registrada), se elimina y se anota
 * en el registro. Devuelve true si limpió algo. Una sesión registrada
 * o una carpeta vacía/ausente se dejan como están.
 */
export function limpiarSesionInvalida(authDir, log = () => {}) {
  let entradas = [];
  try {
    entradas = fs.readdirSync(authDir);
  } catch {
    return false; // Sin carpeta no hay nada que limpiar.
  }
  if (entradas.length === 0) return false;
  if (sesionRegistrada(authDir)) return false;
  borrarSesion(authDir);
  log('🧹 Sesión anterior inválida eliminada; se pedirá un código nuevo.');
  return true;
}

/**
 * Cuando WhatsApp cierra la sesión (loggedOut): la carpeta queda
 * eliminada ANTES de que el proceso salga, para que el rearranque no
 * vuelva a tropezar con el mismo estado muerto.
 */
export function manejarSesionCerrada(authDir, log = () => {}) {
  log(
    '🔒 La sesión se cerró (loggedOut): WhatsApp la dio por terminada y no se puede reutilizar.',
  );
  borrarSesion(authDir);
  log('🧹 Carpeta de sesión eliminada: al rearrancar se pedirá un código nuevo.');
}

/**
 * Estado del código de emparejamiento: quién lo está pidiendo, cuál es
 * el vigente y cuándo se generó. La página web (servidor-web.js) solo
 * debe enseñar el código VIGENTE: cuando la conexión cae sin que haya
 * vinculación, «alCerrarConexion» lo borra y el próximo socket puede
 * pedir uno nuevo (antes, una guarda «ya entregado» lo impedía para
 * siempre y la web enseñaba un código muerto).
 */
export class GestorCodigoEmparejamiento {
  constructor() {
    this.enCursoPara = null; // Socket que está pidiendo el código.
    this.entregado = false; // Ya hay un código vivo en manos de Daniel.
    this.vigente = null; // Código bonito («XXXX-XXXX») o null.
    this.generadoEn = null; // Date de generación del vigente.
  }

  /**
   * ¿Puede este socket pedir un código? No si la sesión ya está
   * registrada, no si ya hay un código vivo, y no si ESTE MISMO socket
   * ya lo está pidiendo. Si el turno lo tiene un socket viejo (que ya
   * cayó), el nuevo puede tomarlo: el bucle viejo se retira solo al
   * ver que el socket activo ya no es el suyo.
   */
  puedePedir(sock, registrado) {
    if (registrado || this.entregado) return false;
    return this.enCursoPara !== sock;
  }

  tomarTurno(sock) {
    this.enCursoPara = sock;
  }

  liberarTurno(sock) {
    if (this.enCursoPara === sock) this.enCursoPara = null;
  }

  /** WhatsApp aceptó la petición: este es el código vigente. */
  registrarCodigo(bonito) {
    this.entregado = true;
    this.vigente = bonito;
    this.generadoEn = new Date();
  }

  /** Conexión abierta (vinculación hecha): ya no hay código que ver. */
  alVincular() {
    this.entregado = true;
    this.vigente = null;
    this.generadoEn = null;
  }

  /**
   * La conexión se cerró SIN vinculación: el código que hubiera muere
   * con ella. Se libera el estado para que el siguiente intento genere
   * uno nuevo y la web deje de mostrar el muerto.
   */
  alCerrarConexion() {
    this.entregado = false;
    this.vigente = null;
    this.generadoEn = null;
  }

  /** Lo que la página web enseña: { vinculado, codigo, codigoEn }. */
  estadoWeb(vinculado) {
    return {
      vinculado: Boolean(vinculado),
      codigo: vinculado ? null : this.vigente,
      codigoEn: vinculado ? null : this.generadoEn,
    };
  }
}
