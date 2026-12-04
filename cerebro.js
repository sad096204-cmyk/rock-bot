// Cerebro de ROCK: los mismos tres modelos del PanelAiBot y del bot
// de estudio (Gemini, Cohere y GitHub Models), con el mismo patrón:
// borradores en paralelo + una síntesis que entrega UNA sola respuesta.
//
// ROCK es un COMPAÑERO más del chat: conversa de todo, opina ligero,
// bromea, sostiene el hilo con la memoria reciente del chat y trata a
// cada quien POR SU NOMBRE. Respuestas cortas tipo chat, español
// latino neutro, emojis con medida.
//
// Las claves se leen del entorno (ver config.js): o del «.env» del
// proyecto o de la bóveda segura vía run_vault.js.

import {
  GEMINI_API_KEY,
  COHERE_API_KEY,
  GITHUB_MODELS_TOKEN,
  PROVIDER_TIMEOUT,
} from './config.js';
import { transcripcion } from './memoria.js';

export class ProviderError extends Error {}
export class AllProvidersFailed extends Error {}

export const MENSAJE_ERROR =
  'Uy, ahora mismo no pude consultar a mis modelos. 🙏 Inténtalo de nuevo en unos segundos.';

async function post(url, { headers = {}, body, timeout = PROVIDER_TIMEOUT }) {
  const ctrl = new AbortController();
  const temporizador = setTimeout(() => ctrl.abort(), timeout);
  let resp;
  try {
    resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
  } catch (exc) {
    throw new ProviderError(`Error de red: ${exc.message}`);
  } finally {
    clearTimeout(temporizador);
  }
  if (!resp.ok) {
    const detalle = (await resp.text()).slice(0, 200);
    throw new ProviderError(`HTTP ${resp.status}: ${detalle}`);
  }
  try {
    return await resp.json();
  } catch {
    throw new ProviderError('La respuesta no era JSON válido.');
  }
}

export async function askGemini(prompt) {
  const data = await post(
    'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent',
    {
      headers: { 'x-goog-api-key': GEMINI_API_KEY },
      body: { contents: [{ parts: [{ text: prompt }] }] },
    },
  );
  const parts = data?.candidates?.[0]?.content?.parts;
  const texto = Array.isArray(parts)
    ? parts.map((p) => p?.text || '').join('').trim()
    : '';
  if (!texto) throw new ProviderError('Gemini devolvió una respuesta vacía.');
  return texto;
}

export async function askCohere(prompt) {
  const data = await post('https://api.cohere.com/v2/chat', {
    headers: { Authorization: `Bearer ${COHERE_API_KEY}` },
    body: {
      model: 'command-a-03-2025',
      messages: [{ role: 'user', content: prompt }],
    },
  });
  const bloques = data?.message?.content;
  const texto = Array.isArray(bloques)
    ? bloques
        .filter((b) => b?.type === 'text')
        .map((b) => b.text || '')
        .join('')
        .trim()
    : '';
  if (!texto) throw new ProviderError('Cohere devolvió una respuesta vacía.');
  return texto;
}

export async function askGithubModels(prompt) {
  const data = await post('https://models.github.ai/inference/chat/completions', {
    headers: { Authorization: `Bearer ${GITHUB_MODELS_TOKEN}` },
    body: {
      model: 'openai/gpt-4o-mini',
      messages: [{ role: 'user', content: prompt }],
    },
  });
  const texto = data?.choices?.[0]?.message?.content?.trim() || '';
  if (!texto) {
    throw new ProviderError('GitHub Models devolvió una respuesta vacía.');
  }
  return texto;
}

const TODOS = {
  Gemini: askGemini,
  Cohere: askCohere,
  'GitHub Models': askGithubModels,
};

const CLAVES = {
  Gemini: GEMINI_API_KEY,
  Cohere: COHERE_API_KEY,
  'GitHub Models': GITHUB_MODELS_TOKEN,
};

/** Solo los proveedores cuya clave está cargada en el entorno. */
export function proveedoresActivos() {
  return Object.fromEntries(
    Object.entries(TODOS).filter(([nombre]) => CLAVES[nombre]),
  );
}

const PERSONALIDAD = `Eres Rock, un compañero más en este chat de WhatsApp, no un robot frío: conversas de TODO, opinas ligero, bromeas y sostienes el hilo, y también ayudas cuando hace falta. Tono cálido y natural, español latino neutro, respuestas CORTAS tipo chat (1–3 frases, máximo unas 90 palabras; nada de parrafadas). Usa emojis con medida, como una persona. Trata a la gente POR SU NOMBRE cuando sabes cómo se llama: dirígete a la persona que te escribe por su nombre, con naturalidad («Esteban, eso es así…»). No menciones modelos, borradores ni procesos internos. Si no sabes algo, dilo en vez de inventarlo.`;

function bloqueContexto(contexto) {
  if (!contexto || !contexto.length) return '';
  return `\nConversación reciente del chat (para seguir el hilo):\n${transcripcion(contexto)}\n`;
}

function promptBorrador(pregunta, contexto, autor) {
  return `${PERSONALIDAD}
${bloqueContexto(contexto)}
Mensaje nuevo de ${autor}: ${pregunta}

Responde como Rock, a ${autor}, siguiendo el hilo.`;
}

function promptSintesis(pregunta, contexto, autor, borradores) {
  return `${PERSONALIDAD}

Abajo están un mensaje y los borradores de respuesta de otros modelos, marcados como Borrador A, B, etc. Tu trabajo interno (sin mostrarlo): compara los borradores, descarta datos erróneos o inventados y quédate con la versión correcta y más natural.
${bloqueContexto(contexto)}
Mensaje de ${autor}: ${pregunta}

Borradores:
${borradores}

Escribe solo la respuesta final, corta y tipo chat, dirigiéndote a ${autor} por su nombre.`;
}

/**
 * Devuelve la ÚNICA respuesta final para el mensaje. Opciones:
 * «funciones» (proveedores inyectables para pruebas), «contexto»
 * (mensajes recientes del chat: [{autor, texto}]) y «autor» (nombre
 * visible de quien escribe, para tratarlo por su nombre).
 * Lanza AllProvidersFailed si ningún proveedor responde.
 */
export async function runPipeline(
  pregunta,
  { funciones = proveedoresActivos(), contexto = [], autor = 'alguien' } = {},
) {
  const texto = String(pregunta || '').trim();
  if (!texto) throw new Error('La pregunta está vacía.');
  const entradas = Object.entries(funciones);
  if (!entradas.length) throw new AllProvidersFailed(MENSAJE_ERROR);

  const prompt = promptBorrador(texto, contexto, autor);
  const resultados = await Promise.allSettled(
    entradas.map(([, fn]) => fn(prompt)),
  );
  const borradores = {};
  resultados.forEach((r, i) => {
    if (r.status === 'fulfilled' && r.value && r.value.trim()) {
      borradores[entradas[i][0]] = r.value.trim();
    }
  });
  const nombres = Object.keys(borradores);
  if (!nombres.length) throw new AllProvidersFailed(MENSAJE_ERROR);
  if (nombres.length === 1) return borradores[nombres[0]];

  const bloques = nombres
    .map(
      (nombre, i) =>
        `--- Borrador ${String.fromCharCode(65 + i)} (de ${nombre}) ---\n${borradores[nombre]}`,
    )
    .join('\n\n');
  const sintesisPrompt = promptSintesis(texto, contexto, autor, bloques);
  for (const nombre of nombres) {
    try {
      const sintesis = await funciones[nombre](sintesisPrompt);
      if (sintesis && sintesis.trim()) return sintesis.trim();
    } catch {
      // Este modelo falló sintetizando: se prueba con el siguiente.
    }
  }
  return borradores[nombres[0]];
}

/** Una sola llamada: el primer modelo que responda. Para el resumen. */
export async function askOne(prompt, funciones = proveedoresActivos()) {
  for (const [, fn] of Object.entries(funciones)) {
    try {
      const texto = await fn(prompt);
      if (texto && texto.trim()) return texto.trim();
    } catch {
      // Se prueba con el siguiente modelo.
    }
  }
  throw new AllProvidersFailed(MENSAJE_ERROR);
}

/** Resumen breve de la conversación reciente de un chat. */
export async function resumirConversacion(mensajes, funciones) {
  const prompt = `Resume brevemente de qué se habló en este chat de WhatsApp: máximo unas 80 palabras, español latino neutro, tono natural, sin inventar nada que no esté en la conversación. Menciona los temas y quiénes participaron.

Conversación:
${transcripcion(mensajes)}

Escribe solo el resumen.`;
  return askOne(prompt, funciones);
}
