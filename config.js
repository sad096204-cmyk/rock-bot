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

// --- Secretos y ajustes de conexión (variables de entorno) ---
// Todo secreto pasa por «.trim()»: en los formularios web (Render) un
// valor pegado puede traer espacios o saltos de línea invisibles, y un
// token con un espacio al final es un token que no funciona.
export const WA_NUMBER = (process.env.WA_NUMBER || '').replace(/\D/g, '');
export const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || '').trim();
export const COHERE_API_KEY = (process.env.COHERE_API_KEY || '').trim();
// Token de la API de GitHub: SOLO para el respaldo de la sesión.
export const GITHUB_TOKEN = (process.env.GITHUB_TOKEN || '').trim();
// Clave de GitHub Models (el cerebro). En Render va en su propia
// variable; en local, la bóveda la entrega como «GITHUB_TOKEN» y se
// usa como reserva.
export const GITHUB_MODELS_TOKEN =
  (process.env.GITHUB_MODELS_TOKEN || '').trim() || GITHUB_TOKEN || '';
// Respaldo cifrado de la sesión en GitHub (ver respaldo.js).
export const GITHUB_REPO = (process.env.GITHUB_REPO || '').trim();
export const ROCK_BACKUP_KEY = (process.env.ROCK_BACKUP_KEY || '').trim();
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
