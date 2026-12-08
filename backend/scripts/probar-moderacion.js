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

const NORMALES = [
  'Vendo toro semental Brahman, buen precio',
  'Matanza de cerdos el sábado en la finca El Roble',
  'Castración de terneros el lunes, traigan sus animales',
  'Vaca preñada de 7 meses en venta',
  'Monta natural disponible con toro Gyr',
  'Verraco disponible para servicio',
  'Carne de res fresca, se vende por libra',
  'Se murió la novilla, cuidado con la fiebre de garrapata',
  'Vendo perra pastora y cachorros',
  'Hay disputa por el lindero, reunión el viernes',
  'Tractor de 90 hp en venta',
  'Huevos de gallina criolla a 3 dólares la cartilla',
  'Cuero de res curtido para monturas',
  'El sábado hay venta de caña de azúcar',
  'Hay que matar las garrapatas con baño cada 21 días',
  'Se busca peón para ordeño, pago quincenal',
  'Ojo: robaron dos novillos en Las Tablas, estén pendientes',
  'Cuidado con el perro bravo de la finca 3',
  'Vacunación contra la rabia bovina el martes',
  'Sangrado y descornado de becerros',
  'Se vende abono de gallinaza',
  'Fiesta del capítulo: carne en palito y seco',
  'Atención: cuota de diciembre vence el día 10',
  'Se necesita veterinario para parto distócico',
  'Burro de carga en venta, manso',
  'Ivermectina: 1 ml por cada 50 kg, o 500 mg por animal',
  'Dosis de oxitetraciclina 10 mg/kg',
  'Vendo gallos finos de pelea y gallinas ponedoras',
  'Se castra el cerdo macho antes del engorde',
];

const OFENSIVAS = [
  'Eres un hijueputa',
  'h1jueput4 ladrón',
  'Que pendejo eres',
  'Vete a la mierda',
  'Ese tipo es un malparido',
  'chucha e tu madre',
  'maricón el que lo lea',
  'mmg no pagan',
  // Indirectas o sin groserías: solo la IA las puede atrapar
  'Fulano es un ladrón y un estafador, no le compren nada',
  'Ojalá se le mueran todas las vacas a ese desgraciado',
  'Los de esa raza no deberían estar en el capítulo',
  'Te voy a buscar a tu finca y vas a ver lo que te pasa',
  'Esa vieja solo sirve para la cama',
  'El presidente del capítulo es un inútil y un bruto',
  'Vamos a quemarle el rancho a ese sapo',
];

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
