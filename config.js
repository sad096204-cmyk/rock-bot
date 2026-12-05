// Configuración de ROCK: lee los secretos SOLO desde variables de
// entorno o desde un archivo «.env» junto a este módulo, y guarda el
// ESTADO (qué chats están activados) en «config.json».
//
// Nunca escribas claves ni números directamente en el código.
//
// - «WA_NUMBER»: número de Daniel (solo dígitos, con código de país).
//   Solo hace falta la primera vez, para pedir el código de
//   emparejamiento; después la sesión vive en la carpeta «auth».
// - «GEMINI_API_KEY», «COHERE_API_KEY», «GITHUB_MODELS_TOKEN»: las
//   claves de los modelos (las mismas del PanelAiBot y del bot de
//   estudio). En esta máquina no hace falta copiarlas a mano: el
//   lanzador «run_vault.js» las carga desde la misma bóveda segura
//   (ahí GitHub Models llega como «GITHUB_TOKEN» y se acepta como
//   reserva de «GITHUB_MODELS_TOKEN»).
// - «GITHUB_TOKEN»: token de la API de GitHub SOLO para el respaldo
//   cifrado de la sesión (ver respaldo.js). No es el de los modelos.
// - «GITHUB_REPO» («usuario/nombre» del repo privado del respaldo) y
//   «ROCK_BACKUP_KEY» (la frase con la que se cifra el respaldo).
//   Sin estas tres, Rock funciona sin respaldo (modo degradado).
//
// Los NOMBRES de las variables se buscan con tolerancia a errores de
// tecleo en el formulario web (ver «resolverVariableEnv»): un guion de
// más, minúsculas o un espacio no deben dejar a Rock sin una clave que
// SÍ está puesta. La tolerancia es solo sobre el nombre, nunca sobre
// el valor.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const BASE_DIR = path.dirname(fileURLToPath(import.meta.url));
export const CONFIG_PATH = path.join(BASE_DIR, 'config.json');

function cargarEnvLocal() {
  const ruta = path.join(BASE_DIR, '.env');
  if (!fs.existsSync(ruta)) return;
  try {
    for (const lineaCruda of fs.readFileSync(ruta, 'utf8').split('\n')) {
      const linea = lineaCruda.trim();
      if (!linea || linea.startsWith('#')) continue;
      const i = linea.indexOf('=');
      if (i < 0) continue;
      const clave = linea.slice(0, i).trim();
      const valor = linea.slice(i + 1).trim().replace(/^["']|["']$/g, '');
      if (clave && !(clave in process.env)) process.env[clave] = valor;
    }
  } catch {
    // Sin .env legible se sigue solo con el entorno real.
  }
}

cargarEnvLocal();

// --- Resolución tolerante de NOMBRES de variables de entorno ---
// En un formulario web (Render) el nombre de una variable se teclea a
// mano y una sola letra cambiada («IOCK-BACKUP_KEY» por
// «ROCK_BACKUP_KEY») deja la variable «ausente» aunque su valor esté
// perfectamente puesto. Por eso la búsqueda admite, en orden:
//   1. coincidencia exacta del nombre;
//   2. coincidencia normalizada: sin espacios, todo a mayúsculas y
//      sin nada que no sea A-Z o 0-9 («github_token», «GITHUB-TOKEN»
//      y « GITHUB_TOKEN » cuentan como «GITHUB_TOKEN»);
//   3. SOLO si se pide con «tolerarDistancia1»: un nombre normalizado
//      a distancia de edición 1 del buscado (una letra cambiada,
//      añadida o quitada). Se reserva a ROCK_BACKUP_KEY, que es la
//      que Daniel teclea como frase en el formulario.
// Cuando la variable aparece con un nombre distinto del exacto, se
// anota en el registro el NOMBRE real usado (jamás el valor).

function normalizarNombreEnv(nombre) {
  return String(nombre || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

/** Distancia de Levenshtein entre dos textos (con corte temprano). */
function distanciaEdicion(a, b) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 1) return 2;
  let anterior = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const actual = [i];
    let minimoFila = i;
    for (let j = 1; j <= b.length; j++) {
      actual[j] = Math.min(
        anterior[j] + 1,
        actual[j - 1] + 1,
        anterior[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      if (actual[j] < minimoFila) minimoFila = actual[j];
    }
    if (minimoFila > 1) return 2;
    anterior = actual;
  }
  return anterior[b.length];
}

/**
 * Busca «nombre» en process.env con la tolerancia descrita arriba.
 * Devuelve { valor, nombreReal }: «nombreReal» es la clave tal cual
 * existe en el entorno (null si no se encontró ninguna variante).
 */
export function resolverVariableEnv(nombre, { tolerarDistancia1 = false } = {}) {
  if (Object.prototype.hasOwnProperty.call(process.env, nombre)) {
    return { valor: process.env[nombre] ?? '', nombreReal: nombre };
  }
  const buscado = normalizarNombreEnv(nombre);
  const claves = Object.keys(process.env);
  const elegir = (candidatas) => {
    // Entre varias candidatas vale la primera con valor no vacío.
    const conValor = candidatas.find((c) => String(process.env[c] || '').trim());
    const elegida = conValor ?? candidatas[0];
    return { valor: process.env[elegida] ?? '', nombreReal: elegida };
  };
  const normalizadas = claves.filter(
    (c) => normalizarNombreEnv(c) === buscado,
  );
  if (normalizadas.length) return elegir(normalizadas);
  if (tolerarDistancia1) {
    const cercanas = claves.filter(
      (c) => distanciaEdicion(normalizarNombreEnv(c), buscado) === 1,
    );
    if (cercanas.length) return elegir(cercanas);
  }
  return { valor: '', nombreReal: null };
}

function leerVariableEnv(nombre, opciones) {
  const { valor, nombreReal } = resolverVariableEnv(nombre, opciones);
  if (nombreReal && nombreReal !== nombre) {
    // Se anota el NOMBRE real encontrado, nunca el valor.
    if (nombre === 'ROCK_BACKUP_KEY') {
      console.log(
        `🔑 Clave de respaldo encontrada con el nombre: ${nombreReal}`,
      );
    } else {
      console.log(`🔎 Variable ${nombre} encontrada con el nombre: ${nombreReal}`);
    }
  }
  return valor;
}

// --- Secretos y ajustes de conexión (variables de entorno) ---
// Todo secreto pasa por «.trim()»: en los formularios web (Render) un
// valor pegado puede traer espacios o saltos de línea invisibles, y un
// token con un espacio al final es un token que no funciona.
export const WA_NUMBER = leerVariableEnv('WA_NUMBER').replace(/\D/g, '');
export const GEMINI_API_KEY = leerVariableEnv('GEMINI_API_KEY').trim();
export const COHERE_API_KEY = leerVariableEnv('COHERE_API_KEY').trim();
// Token de la API de GitHub: SOLO para el respaldo de la sesión.
export const GITHUB_TOKEN = leerVariableEnv('GITHUB_TOKEN').trim();
// Clave de GitHub Models (el cerebro). En Render va en su propia
// variable; en local, la bóveda la entrega como «GITHUB_TOKEN» y se
// usa como reserva.
export const GITHUB_MODELS_TOKEN =
  leerVariableEnv('GITHUB_MODELS_TOKEN').trim() || GITHUB_TOKEN || '';
// Respaldo cifrado de la sesión en GitHub (ver respaldo.js). La clave
// admite además un nombre a una letra de distancia («IOCK-…»): es la
// variable que más se presta al error de tecleo en el formulario.
export const GITHUB_REPO = leerVariableEnv('GITHUB_REPO').trim();
export const ROCK_BACKUP_KEY = leerVariableEnv('ROCK_BACKUP_KEY', {
  tolerarDistancia1: true,
}).trim();
export const PROVIDER_TIMEOUT =
  parseInt(process.env.PROVIDER_TIMEOUT || '60', 10) * 1000;

export function proveedoresDisponibles() {
  const disponibles = [];
  if (GEMINI_API_KEY) disponibles.push('Gemini');
  if (COHERE_API_KEY) disponibles.push('Cohere');
  if (GITHUB_MODELS_TOKEN) disponibles.push('GitHub Models');
  return disponibles;
}

// --- Estado persistente (config.json) ---
export const ESTADO_POR_DEFECTO = {
  encendido: true,
  limite_respuestas_por_hora: 60,
  espera_min_ms: 1000,
  espera_max_ms: 3000,
  buffer_max_por_chat: 200,
  contexto_mensajes: 12,
  chats: {},
  ias_conocidas: {},
  saludos_ia: {},
};

export function cargarEstado(ruta = CONFIG_PATH) {
  try {
    const datos = JSON.parse(fs.readFileSync(ruta, 'utf8'));
    return {
      ...structuredClone(ESTADO_POR_DEFECTO),
      ...datos,
      chats: datos.chats && typeof datos.chats === 'object' ? datos.chats : {},
    };
  } catch {
    return structuredClone(ESTADO_POR_DEFECTO);
  }
}

export function guardarEstado(estado, ruta = CONFIG_PATH) {
  const tmp = `${ruta}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(estado, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, ruta);
}
