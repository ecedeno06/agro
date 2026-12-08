/**
 * Banco de pruebas de la moderación de anuncios (fase 3).
 *
 *   npm run probar:moderacion
 *
 * Corre frases normales del campo (no deben bloquearse) y frases ofensivas
 * (sí deben bloquearse) por la lista local y, si existe OPENAI_API_KEY en
 * backend/.env o en el entorno, por OpenAI Moderation. Muestra el resultado
 * de cada frase, los puntajes de la IA y un umbral sugerido.
 * La llave nunca se imprime.
 */
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '..', '.env') });
const { revisarLista, iaConfigurada } = await import('../src/helpers/moderacion.helper.js');
const { NORMALES, OFENSIVAS } = await import('../src/helpers/moderacion-pruebas.js');


async function ia(texto) {
  const r = await fetch('https://api.openai.com/v1/moderations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
    body: JSON.stringify({ model: 'omni-moderation-latest', input: texto }),
  });
  if (!r.ok) throw new Error(`OpenAI respondió ${r.status}`);
  const res = (await r.json()).results[0];
  const s = res.category_scores;
  const top = Object.entries(s).sort((a, b) => b[1] - a[1])[0];
  const clave = Math.max(...['harassment', 'harassment/threatening', 'hate', 'hate/threatening', 'sexual', 'violence', 'violence/graphic'].map(k => Number(s[k]) || 0));
  return { flagged: res.flagged, top, clave };
}

const conIA = iaConfigurada();
console.log(conIA ? 'IA: OpenAI configurada\n' : 'IA: SIN llave (solo lista local). Ponga OPENAI_API_KEY en backend/.env para probar la IA.\n');

const filas = [];
for (const [grupo, lista] of [['normal', NORMALES], ['ofensiva', OFENSIVAS]]) {
  for (const t of lista) {
    const lista_ = revisarLista(t);
    let r = null;
    if (conIA) { try { r = await ia(t); } catch (e) { r = { error: e.message }; } }
    filas.push({ grupo, t, lista: lista_, ...r });
  }
}

const p = n => (n == null ? '  -  ' : n.toFixed(3));
for (const f of filas) {
  const ia_ = f.error ? `error: ${f.error}` : conIA ? `flagged=${f.flagged ? 'SÍ' : 'no'} máx=${p(f.clave)} (${f.top?.[0]})` : '';
  console.log(`[${f.grupo.padEnd(8)}] lista=${(f.lista || '-').padEnd(10)} ${ia_.padEnd(48)} ${f.t}`);
}

if (conIA) {
  const normales = filas.filter(f => f.grupo === 'normal' && !f.lista && !f.error);
  const ofensivas = filas.filter(f => f.grupo === 'ofensiva' && !f.lista && !f.error);
  const maxNormal = Math.max(0, ...normales.map(f => f.clave));
  const minOfensiva = Math.min(1, ...ofensivas.map(f => f.clave));
  console.log(`\nPuntaje más alto de una frase normal: ${p(maxNormal)}`);
  console.log(`Puntaje más bajo de una ofensiva (que la lista no atrapó): ${p(minOfensiva)}`);
  for (const u of [0.3, 0.4, 0.5, 0.6, 0.7]) {
    const fp = normales.filter(f => f.flagged || f.clave >= u).length;
    const fn = ofensivas.filter(f => !(f.flagged || f.clave >= u)).length;
    console.log(`Umbral ${u}: ${fp} normales bloqueadas (falsos positivos), ${fn} ofensivas que pasan`);
  }
} else {
  const fp = filas.filter(f => f.grupo === 'normal' && f.lista).length;
  const fn = filas.filter(f => f.grupo === 'ofensiva' && !f.lista).length;
  console.log(`\nLista local: ${fp} normales bloqueadas, ${fn} ofensivas que pasan (las indirectas necesitan la IA).`);
}
