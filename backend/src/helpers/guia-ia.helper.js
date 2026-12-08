/**
 * Pasos de la Guía del asociado para el asistente de IA.
 *
 * La guía vive en la web (frontend/src/app/core/guia/guia-pasos.ts) y en cada
 * build se publica como /guia/guia.json. El servidor la descarga (y la guarda
 * 1 hora) para buscar los pasos relacionados cuando pregunta la app del
 * teléfono, que no tiene la guía. La web manda los pasos ella misma.
 */
const URL_GUIA = process.env.GUIA_URL || 'https://agro-steel-nine.vercel.app/guia/guia.json';
let cache = { pasos: null, hasta: 0 };

export async function pasosGuia() {
  if (cache.pasos && Date.now() < cache.hasta) return cache.pasos;
  try {
    const r = await fetch(URL_GUIA, { cache: 'no-store' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const d = await r.json();
    if (!Array.isArray(d?.pasos) || !d.pasos.length) throw new Error('guía vacía');
    cache = { pasos: d.pasos, hasta: Date.now() + 3600000 };
  } catch (e) {
    console.warn('[ia] No se pudo cargar la guía:', e.message);
    if (!cache.pasos) return [];
  }
  return cache.pasos;
}

const VACIAS = new Set(('a al como con cual cuando de del donde el en es esta este hago hay la las lo los me mi mis no o para pero por puedo que se si su sus un una y ya yo tengo quiero hacer usted').split(' '));
const normal = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const palabras = (t) => normal(t).split(/[^a-z0-9ñ]+/).filter(p => p.length > 2 && !VACIAS.has(p));

export function textoPaso(p) {
  return [p.resumen, ...(p.pasos || []).map((x, i) => `${i + 1}. ${x}`), ...(p.consejos || []).map(c => `Consejo: ${c}`)].join('\n');
}

/** Los n pasos con más palabras en común con el texto (las del título y resumen pesan más). */
export function buscarPasos(pasos, texto, n = 6) {
  const buscadas = new Set(palabras(texto));
  return pasos
    .map(p => ({ p, puntos: palabras(p.titulo + ' ' + p.resumen).filter(w => buscadas.has(w)).length * 3 + palabras(textoPaso(p)).filter(w => buscadas.has(w)).length }))
    .filter(x => x.puntos > 0)
    .sort((a, b) => b.puntos - a.puntos)
    .slice(0, n)
    .map(x => x.p);
}

/** La IA cierra su respuesta con [[paso:ID]]: se quita del texto y se devuelve el id. */
export function separarPaso(texto) {
  const m = /\[\[\s*paso\s*:\s*([a-z0-9_-]+)\s*\]\]/i.exec(texto);
  const limpio = texto.replace(/\[\[\s*paso\s*:[^\]]*\]\]/gi, '').trim();
  return { texto: limpio, id: m && m[1].toLowerCase() !== 'ninguno' ? m[1] : null };
}
