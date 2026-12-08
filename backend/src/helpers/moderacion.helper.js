/**
 * Moderación de texto antes de guardar (por ahora: el texto de los anuncios).
 *
 *  1. Lista local de groserías e insultos comunes en Panamá, sobre el texto
 *     normalizado (sin tildes, sin números "disfrazados", sin letras repetidas).
 *     Atrapa lo obvio sin consultar a nadie y sigue funcionando sin internet.
 *  2. OpenAI Moderation (omni-moderation-latest), si está la variable de entorno
 *     OPENAI_API_KEY. No cobra por consulta. Si no responde a tiempo o falla,
 *     el texto se deja pasar (decisión del 2026-12-07: publicar igual) y se
 *     devuelve iaRevisada = false para dejar constancia.
 *
 * La llave nunca va en el código ni en el repositorio (es público): solo en las
 * variables de entorno del servidor (Render).
 */

const URL_OPENAI = 'https://api.openai.com/v1/moderations';
const MODELO = 'omni-moderation-latest';
const ESPERA_MS = 4000;
/** Puntaje (0 a 1) desde el que se rechaza aunque OpenAI no lo marque como "flagged". */
const UMBRAL = Math.min(Math.max(Number(process.env.MODERACION_UMBRAL) || 0.5, 0.05), 0.99);
/** Categorías que se revisan con el umbral (las demás cuentan solo si vienen "flagged"). */
const CATEGORIAS_UMBRAL = ['harassment', 'harassment/threatening', 'hate', 'hate/threatening', 'sexual', 'violence/graphic'];

/**
 * Llave de OpenAI limpia: sin espacios ni saltos de línea (al pegarla en Render a
 * veces se cuela uno y la cabecera HTTP queda inválida).
 */
const llaveOpenAI = () => String(process.env.OPENAI_API_KEY || '').replace(/\s+/g, '').replace(/^["'`]+|["'`]+$/g, '');
/** Si está configurada la llave de OpenAI (sin ella solo trabaja la lista local). */
export const iaConfigurada = () => !!llaveOpenAI();

/** Mensaje de error sin la llave: nunca se muestra ni se escribe en los registros. */
function errorSeguro(e) {
  if (e?.name === 'AbortError') return 'tiempo agotado';
  return String(e?.message || 'error desconocido').replace(/sk-[A-Za-z0-9_-]+/g, 'sk-***').replace(/Bearer\s+\S+/g, 'Bearer ***').slice(0, 200);
}

export const MENSAJE_RECHAZO = 'El anuncio contiene lenguaje ofensivo o inadecuado y no se publicó. Corríjalo e intente de nuevo.';

/** Números y símbolos usados para disfrazar letras: h1jueput4, m!erda, @… */
const DISFRAZ = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '@': 'a', '$': 's', '!': 'i', '|': 'i' };

/** Minúsculas, sin tildes, sin disfraces y con cada letra repetida reducida a una ("puuuta" → "puta"). */
export function normalizar(texto) {
  return String(texto || '')
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[0134578@$!|]/g, c => DISFRAZ[c])
    // Letras que se cambian al escribir (o para burlar el filtro): b/v, s/z, ce/ci con s y la h muda
    // al inicio de palabra («berga» = «verga», «imbesil» = «imbécil», «ijueputa» = «hijueputa»).
    // La «ch» no se toca (si no, «chucha» sería «cuca», que es un nombre).
    .replace(/v/g, 'b').replace(/z/g, 's').replace(/c(?=[ei])/g, 's').replace(/(^|[^a-z])h/g, '$1')
    .replace(/([a-z])\1+/g, '$1');
}

// Palabras que se buscan como palabra completa (así "computadora" o "disputa" no chocan con "puta").
// Se escriben normales: se normalizan igual que el texto.
// Se dejaron fuera a propósito palabras del campo con doble sentido: perra, zorra, cuero, cono, huevo, macho, monta, verraco, hp (caballos de fuerza).
const PALABRAS = [
  'puta', 'putas', 'puto', 'putos', 'putita', 'putico', 'putamadre',
  'pendejo', 'pendeja', 'pendejos', 'pendejas', 'pendejada',
  'verga', 'vergas', 'vergon', 'mierda', 'mierdas', 'culo', 'culos', 'culero', 'culera',
  'chucha', 'chuchas', 'chuchinga', 'cabron', 'cabrona', 'cabrones',
  'maricon', 'maricones', 'marica', 'maricas', 'mariconazo',
  'idiota', 'idiotas', 'imbecil', 'imbeciles', 'estupido', 'estupida', 'estupidos', 'estupidas', 'tarado', 'tarada',
  'huevon', 'huevona', 'guevon', 'guevona', 'webon', 'webona',
  'pinga', 'pingas', 'malparido', 'malparida', 'malparidos', 'jueputa', 'hijueputa', 'hijoeputa',
  'hijueputas', 'ql', 'mamaguevo', 'mamahuevo', 'mamaguevos', 'careverga', 'comemierda',
  'chuchaetumadre', 'chuchetumadre', 'chuchatumadre', 'conchatumadre', 'conchetumadre', 'malnacido', 'malnacida',
].map(normalizar);

// Expresiones largas y sin doble sentido: se buscan también con el texto "pegado"
// (sin espacios, puntos ni guiones), para atrapar "h i j u e p u t a" o "hijo.de.puta".
const PEGADAS = [
  'hijueputa', 'hijodeputa', 'hijadeputa', 'hijoeputa', 'hijaeputa', 'jueputa', 'putamadre',
  'malparido', 'malparida', 'chuchaetumadre', 'chuchadetumadre', 'chuchetumadre', 'chuchatumadre',
  'conchatumadre', 'conchetumadre', 'mamaguevo', 'mamahuevo', 'careverga', 'comemierda', 'maricon',
].map(normalizar);

// Abreviaturas: se buscan SIN reducir letras repetidas ("mmg" reducido sería "mg", como en "500 mg").
const RE_ABREVIATURAS = /(^|[^a-z])(mmg|hpta|hdp|ctm|ptm|cdtm|ptmr)(?=$|[^a-z])/;

const RE_PALABRAS = new RegExp(`(^|[^a-z])(${PALABRAS.join('|')})(?=$|[^a-z])`);

/** Revisión local. Devuelve la palabra encontrada o null. */
export function revisarLista(texto) {
  const sinReducir = String(texto || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const abreviatura = RE_ABREVIATURAS.exec(sinReducir);
  if (abreviatura) return abreviatura[2];
  const n = normalizar(texto);
  const m = RE_PALABRAS.exec(n);
  if (m) return m[2];
  const pegado = n.replace(/[^a-z]/g, '');
  return PEGADAS.find(p => pegado.includes(p)) || null;
}

/** Consulta a OpenAI. Devuelve { rechazar, categorias } o null si no se pudo revisar. */
async function revisarIA(texto) {
  const llave = llaveOpenAI();
  if (!llave) return null;
  const control = new AbortController();
  const espera = setTimeout(() => control.abort(), ESPERA_MS);
  try {
    const r = await fetch(URL_OPENAI, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${llave}` },
      body: JSON.stringify({ model: MODELO, input: texto }),
      signal: control.signal,
    });
    if (!r.ok) {
      console.warn(`[moderacion] OpenAI respondió ${r.status}; el texto pasa sin revisión de IA.`);
      return null;
    }
    const d = await r.json();
    const res = d?.results?.[0];
    if (!res) return null;
    const puntajes = res.category_scores || {};
    const marcadas = Object.entries(res.categories || {}).filter(([, v]) => v).map(([k]) => k);
    const sobreUmbral = CATEGORIAS_UMBRAL.filter(k => Number(puntajes[k]) >= UMBRAL);
    const categorias = [...new Set([...marcadas, ...sobreUmbral])];
    return { rechazar: !!res.flagged || sobreUmbral.length > 0, categorias, puntajes };
  } catch (e) {
    console.warn(`[moderacion] OpenAI no respondió (${errorSeguro(e)}); el texto pasa sin revisión de IA.`);
    return null;
  } finally {
    clearTimeout(espera);
  }
}

/**
 * Revisa un texto antes de guardarlo.
 * @returns {Promise<{ permitido: boolean, fuente: 'lista'|'ia'|null, motivo: string|null, categorias: string[], iaRevisada: boolean }>}
 */
export async function moderarTexto(texto) {
  const palabra = revisarLista(texto);
  if (palabra) return { permitido: false, fuente: 'lista', motivo: palabra, categorias: [], iaRevisada: false };
  const ia = await revisarIA(texto);
  if (!ia) return { permitido: true, fuente: null, motivo: null, categorias: [], iaRevisada: false };
  if (ia.rechazar) return { permitido: false, fuente: 'ia', motivo: ia.categorias.join(', ') || 'contenido inadecuado', categorias: ia.categorias, iaRevisada: true };
  return { permitido: true, fuente: null, motivo: null, categorias: [], iaRevisada: true };
}

export const UMBRAL_ACTUAL = UMBRAL;

/**
 * Puntajes de la IA para varios textos en UNA sola consulta (banco de pruebas).
 * Lanza un error con un mensaje claro si la llave falta, es inválida o no hay cuota.
 */
/** Error con mensaje propio (sin datos de la llave): se puede mostrar tal cual. */
const errorPropio = (m) => Object.assign(new Error(m), { seguro: true });

export async function puntajesIA(textos) {
  const llave = llaveOpenAI();
  if (!llave) throw new Error('Falta la llave de OpenAI (OPENAI_API_KEY) en el servidor.');
  const control = new AbortController();
  const espera = setTimeout(() => control.abort(), 20000);
  try {
    const r = await fetch(URL_OPENAI, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${llave}` },
      body: JSON.stringify({ model: MODELO, input: textos }),
      signal: control.signal,
    });
    if (r.status === 401) {
      // Diagnóstico solo para el superadmin (este banco de pruebas es suyo): cómo termina la llave
      // que tiene el servidor, igual que la muestra OpenAI en su lista («sk-…_ucA»), nunca completa.
      const d = await r.json().catch(() => ({}));
      const dice = errorSeguro({ message: d?.error?.message || d?.error?.code || 'sin detalle' });
      throw errorPropio(`OpenAI rechazó la llave (401). La llave en el servidor termina en «…${llave.slice(-4)}» y tiene ${llave.length} caracteres. OpenAI dice: ${dice}`);
    }
    if (r.status === 429) throw errorPropio('OpenAI respondió 429 (sin cuota o demasiadas consultas): puede que haga falta cargar crédito en la cuenta.');
    if (!r.ok) throw errorPropio(`OpenAI respondió ${r.status}.`);
    const d = await r.json();
    return (d.results || []).map(res => {
      const s = res.category_scores || {};
      const [categoria, maximo] = CATEGORIAS_UMBRAL.map(k => [k, Number(s[k]) || 0]).sort((a, b) => b[1] - a[1])[0];
      return { flagged: !!res.flagged, marcadas: Object.entries(res.categories || {}).filter(([, v]) => v).map(([k]) => k), categoria, maximo };
    });
  } catch (e) {
    if (e?.name === 'AbortError') throw new Error('OpenAI no respondió a tiempo.');
    if (e?.seguro) throw e;
    console.warn(`[moderacion] Prueba de la IA falló: ${errorSeguro(e)}`);
    throw new Error('No se pudo consultar a OpenAI. Revise que OPENAI_API_KEY esté bien copiada en Render (sin espacios) y vuelva a intentar.');
  } finally {
    clearTimeout(espera);
  }
}
