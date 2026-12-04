// Clima rápido con Open-Meteo (sin clave, gratis): geocodifica el
// lugar y trae el pronóstico de hoy. La zona por defecto es Holguín,
// donde vive Daniel. El programa corre en un servidor con internet,
// así que la consulta sale desde aquí, no desde el teléfono.

const GEO_URL = 'https://geocoding-api.open-meteo.com/v1/search';
const PRONOSTICO_URL = 'https://api.open-meteo.com/v1/forecast';
export const LUGAR_POR_DEFECTO = 'Holguín';

async function getJson(url, fetchFn) {
  const resp = await fetchFn(url);
  if (!resp || !resp.ok) {
    throw new Error(`HTTP ${resp ? resp.status : 'sin respuesta'}`);
  }
  return resp.json();
}

/**
 * Resumen breve del clima de hoy en «lugar», listo para enviar por
 * WhatsApp. «fetchFn» es inyectable para las pruebas.
 */
export async function consultarClima(lugar = LUGAR_POR_DEFECTO, fetchFn = fetch) {
  const geo = await getJson(
    `${GEO_URL}?name=${encodeURIComponent(lugar)}&count=1&language=es&format=json`,
    fetchFn,
  );
  const sitio = geo?.results?.[0];
  if (!sitio) throw new Error(`No encontré el lugar «${lugar}».`);
  const params = new URLSearchParams({
    latitude: String(sitio.latitude),
    longitude: String(sitio.longitude),
    daily:
      'temperature_2m_max,temperature_2m_min,precipitation_probability_max',
    hourly: 'precipitation_probability',
    timezone: 'America/Havana',
    forecast_days: '1',
  });
  const datos = await getJson(`${PRONOSTICO_URL}?${params}`, fetchFn);
  const max = Math.round(datos.daily.temperature_2m_max[0]);
  const min = Math.round(datos.daily.temperature_2m_min[0]);
  const probDia = datos.daily.precipitation_probability_max?.[0];
  // Hora de mayor probabilidad de lluvia, si viene el detalle horario.
  let horaPico = null;
  let probPico = -1;
  const horas = datos.hourly?.time || [];
  const probs = datos.hourly?.precipitation_probability || [];
  probs.forEach((p, i) => {
    if (typeof p === 'number' && p > probPico) {
      probPico = p;
      horaPico = horas[i];
    }
  });
  const nombre = sitio.name || lugar;
  let texto = `En ${nombre} hoy: entre ${min}° y ${max}°.`;
  const prob = typeof probDia === 'number' ? probDia : probPico;
  if (typeof prob === 'number' && prob >= 0) {
    texto += ` Probabilidad de lluvia: ${Math.round(prob)}%`;
    if (horaPico && probPico >= 50) {
      texto += ` (lo más probable sobre las ${horaPico.slice(11, 16)})`;
    }
    texto += prob >= 50 ? ' 🌧️ Mejor lleva paraguas.' : ' 🌤️';
  }
  return texto;
}
