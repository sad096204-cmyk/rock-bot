// Higiene de la sesión de ROCK, estado del código de emparejamiento
// y ENFRIAMIENTO entre intentos de vinculación.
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
// Y hay un segundo problema, visto después: aunque la sesión quede
// LIMPIA, si cada rearranque pide otro código al instante, WhatsApp
// activa su freno anti-abuso para el número (los dos primeros códigos
// salieron; los siguientes morían con «Connection Closed» y 401 a los
// dos segundos). Por eso entre intentos fallidos hay un ENFRIAMIENTO
// largo y creciente (15 → 30 → 60… minutos) que se cumple EN PROCESO:
// nada de salir para que Render rearranque en bucle.
//
// Reglas de este módulo:
//  - Una sesión solo es válida si creds.json dice «registered: true».
//  - Al arrancar, un estado a medio vincular se ELIMINA y se pide un
//    código nuevo (un estado así jamás se convierte en sesión sana).
//  - Si WhatsApp cierra la sesión (loggedOut), la carpeta se elimina
//    y el proceso NO sale: entra en enfriamiento y reintenta dentro
//    del mismo proceso cuando la espera se cumple.
//  - Tras un cierre sin vinculación, el código mostrado muere con la
//    conexión: el siguiente intento genera uno NUEVO y la página web
//    deja de enseñar el código muerto.
//  - La marca del último fallo se persiste en un archivo local: en
//    Render el disco sobrevive a los reinicios del proceso, así que
//    un rearranque externo no regala un intento inmediato (solo un
//    redespliegue, que crea un disco nuevo, reinicia la espera).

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

/**
 * Qué hacer cuando la conexión se cierra. Función pura (sin efectos)
 * para poder probarla: devuelve el plan y bot.js lo ejecuta.
 *
 *  - limpiarSesion: borrar el estado «auth» (sesión revocada o intento
 *    fallido: ese estado jamás se convierte en sesión sana).
 *  - enfriar: registrar el fallo en el GestorEnfriamiento y esperar
 *    EN PROCESO antes de otro intento de vinculación.
 *  - reconectar: reconexión normal con el backoff corto de siempre
 *    (solo sesiones registradas con un cierre transitorio).
 *  - salir: NUNCA en ningún plan. Salir era lo que hacía que Render
 *    rearrancara al instante y el bucle de intentos mantuviera
 *    caliente el freno anti-abuso de WhatsApp.
 */
export function decidirTrasCierre({ registrado = false, cerrado = false } = {}) {
  if (cerrado || !registrado) {
    // loggedOut (con o sin sesión previa) o un intento de vinculación
    // que murió sin llegar a «open»: se limpia y se enfría.
    return { limpiarSesion: true, enfriar: true, reconectar: false, salir: false };
  }
  return { limpiarSesion: false, enfriar: false, reconectar: true, salir: false };
}

/**
 * Enfriamiento entre intentos de vinculación: tras un intento fallido
 * (sin llegar a vincular), Rock espera un tiempo largo antes de pedir
 * otro código, y la espera CRECE con cada fallo consecutivo:
 * 15 min → 30 → 60 → 120 → 240 (tope de 4 h). Pedir códigos sin parar
 * es lo que mantiene activo el freno anti-abuso de WhatsApp.
 *
 * El estado (cuántos fallos van y hasta cuándo dura la espera) se
 * persiste en «rutaArchivo» (JSON) si se le da una: en Render el disco
 * sobrevive a los reinicios del proceso, así que un rearranque externo
 * no pierde el enfriamiento. Un REDESPLIEGUE sí crea un disco nuevo y
 * la espera se pierde — queda documentado en el LEEME.
 *
 * «ahora» es inyectable para probar con un reloj simulado.
 */
export class GestorEnfriamiento {
  constructor({
    rutaArchivo = null,
    ahora = () => Date.now(),
    log = () => {},
    baseMs = 15 * 60_000,
    topeMs = 4 * 60 * 60_000,
  } = {}) {
    this.rutaArchivo = rutaArchivo;
    this.ahora = ahora;
    this.log = log;
    this.baseMs = baseMs;
    this.topeMs = topeMs;
    this.fallos = 0;
    this.proximoIntentoEnMs = 0;
    this._cargar();
  }

  /** Duración de la espera tras el fallo número «fallos» (1, 2, 3…). */
  duracionPara(fallos) {
    return Math.min(this.baseMs * 2 ** (Math.max(1, fallos) - 1), this.topeMs);
  }

  /**
   * Anota un intento fallido y abre la espera correspondiente.
   * Devuelve el instante (ms) del próximo intento permitido.
   */
  registrarFallo(motivo = '') {
    this.fallos += 1;
    const duracion = this.duracionPara(this.fallos);
    this.proximoIntentoEnMs = this.ahora() + duracion;
    this._guardar();
    this.log(
      `🧊 Intento de vinculación fallido${motivo ? ` (${motivo})` : ''}: ` +
        `enfriamiento de ${Math.round(duracion / 60_000)} min antes del próximo intento ` +
        `(fallo nº ${this.fallos}).`,
    );
    return this.proximoIntentoEnMs;
  }

  /** ¿Estamos dentro de la espera tras un fallo? */
  enEnfriamiento() {
    return this.fallos > 0 && this.ahora() < this.proximoIntentoEnMs;
  }

  /** Milisegundos que quedan de espera (0 si no hay enfriamiento). */
  restanteMs() {
    return this.enEnfriamiento()
      ? Math.max(0, this.proximoIntentoEnMs - this.ahora())
      : 0;
  }

  /** Date del próximo intento permitido, o null si no hay espera. */
  proximoIntentoEn() {
    return this.fallos > 0 && this.proximoIntentoEnMs > 0
      ? new Date(this.proximoIntentoEnMs)
      : null;
  }

  /** Vinculación lograda (o arranque limpio): se olvida la racha. */
  limpiar() {
    this.fallos = 0;
    this.proximoIntentoEnMs = 0;
    this._guardar();
  }

  _cargar() {
    if (!this.rutaArchivo) return;
    try {
      const datos = JSON.parse(fs.readFileSync(this.rutaArchivo, 'utf8'));
      if (Number.isFinite(datos?.fallos) && datos.fallos > 0) {
        this.fallos = Math.floor(datos.fallos);
      }
      if (Number.isFinite(datos?.proximoIntentoEnMs) && datos.proximoIntentoEnMs > 0) {
        this.proximoIntentoEnMs = datos.proximoIntentoEnMs;
      }
    } catch {
      // Sin archivo (o ilegible): se parte de cero.
    }
  }

  _guardar() {
    if (!this.rutaArchivo) return;
    try {
      const tmp = `${this.rutaArchivo}.tmp`;
      fs.writeFileSync(
        tmp,
        JSON.stringify({
          fallos: this.fallos,
          proximoIntentoEnMs: this.proximoIntentoEnMs,
        }),
        'utf8',
      );
      fs.renameSync(tmp, this.rutaArchivo);
    } catch {
      // Si no se puede persistir, el enfriamiento en memoria sigue
      // valiendo para este proceso.
    }
  }
}
