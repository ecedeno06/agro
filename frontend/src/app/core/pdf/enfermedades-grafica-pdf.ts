// -----------------------------------------------------------------------------
// Gráficas diarias de enfermedades para los PDF (informe de la pantalla e informe
// para la entidad) y la pantalla. Tres gráficas una al lado de la otra, cada una
// con su escala: casos anotados, animales enfermos y animales muertos. Todos los
// días del período (también los que no tienen registros), cada barra con su cifra.
// -----------------------------------------------------------------------------
import type { Content } from 'pdfmake/interfaces';

export interface DiaPdf { dia: string; casos: number; enfermos: number; muertes: number }

const TINTA = '#0f172a', GRIS = '#64748b', GUIA = '#e2e8f0';
const n = (v: number) => new Intl.NumberFormat('es-PA').format(v || 0);
const ddmm = (s: string) => s.slice(8, 10) + '/' + s.slice(5, 7);
const ddmmaa = (s: string) => s.slice(0, 10).split('-').reverse().join('/');

export interface SerieDiaria { clave: 'casos' | 'enfermos' | 'muertes'; titulo: string; unidad: [string, string]; color: string; tinta: string; tono: string }
export const SERIES_DIARIAS: SerieDiaria[] = [
  { clave: 'casos', titulo: 'Casos anotados', unidad: ['caso', 'casos'], color: '#0284c7', tinta: '#0369a1', tono: 'sky' },
  { clave: 'enfermos', titulo: 'Animales enfermos', unidad: ['animal', 'animales'], color: '#f59e0b', tinta: '#b45309', tono: 'amber' },
  { clave: 'muertes', titulo: 'Animales muertos', unidad: ['animal', 'animales'], color: '#e11d48', tinta: '#be123c', tono: 'rose' },
];

/** Todos los días del período, con cero donde no hubo registros (máximo 400 días). */
export function diasCompletos(dias: DiaPdf[], desde: string, hasta: string): DiaPdf[] {
  const por = new Map(dias.map(d => [d.dia.slice(0, 10), d]));
  const ini = (desde || dias[0]?.dia || hasta || '').slice(0, 10), fin = (hasta || dias[dias.length - 1]?.dia || ini).slice(0, 10);
  if (!ini) return [];
  const out: DiaPdf[] = [];
  const d = new Date(ini + 'T00:00:00Z');
  for (let i = 0; i < 400 && d.toISOString().slice(0, 10) <= fin; i++) {
    const k = d.toISOString().slice(0, 10);
    out.push(por.get(k) || { dia: k, casos: 0, enfermos: 0, muertes: 0 });
    d.setUTCDate(d.getUTCDate() + 1);
  }
  for (const x of dias) if (!out.some(o => o.dia === x.dia.slice(0, 10))) out.push(x);
  return out.sort((a, b) => a.dia.localeCompare(b.dia));
}

/** Datos diarios de la respuesta; si el servidor aún no manda «dias», usa las semanas. */
export function diasDe(d: { dias?: DiaPdf[]; semanas?: { semana: string; casos: number; enfermos: number; muertes: number }[] }): DiaPdf[] {
  return d.dias || (d.semanas || []).map(s => ({ dia: s.semana, casos: s.casos, enfermos: s.enfermos, muertes: s.muertes }));
}

/** Escala «bonita» para el eje: 1, 2, 5, 10, 20, 50… */
function paso(max: number): number {
  const bruto = max / 4;
  const p = Math.pow(10, Math.floor(Math.log10(Math.max(bruto, 1))));
  return [1, 2, 5, 10].map(m => m * p).find(v => v >= bruto) || p * 10;
}

/** Frase con la lectura principal. */
function lectura(dias: DiaPdf[]): string {
  const afect = (s: DiaPdf) => s.enfermos + s.muertes;
  const con = dias.filter(s => s.casos || afect(s));
  if (!con.length) return '';
  const pico = con.reduce((a, b) => (afect(b) > afect(a) ? b : a));
  const partes = [`El día más afectado fue el ${ddmmaa(pico.dia)}: ${n(pico.enfermos)} ${pico.enfermos === 1 ? 'animal enfermo' : 'animales enfermos'} y ${n(pico.muertes)} ${pico.muertes === 1 ? 'muerte' : 'muertes'}.`];
  partes.push(`Hubo registros en ${n(con.length)} de ${n(dias.length)} ${dias.length === 1 ? 'día' : 'días'}.`);
  const ultimo = con[con.length - 1];
  const sin = dias.length - 1 - dias.indexOf(ultimo);
  partes.push(sin > 0 ? `El último registro fue el ${ddmmaa(ultimo.dia)} (${n(sin)} ${sin === 1 ? 'día' : 'días'} sin registros nuevos).` : 'El último día del período todavía tiene registros.');
  return partes.join(' ');
}

/** Una gráfica (SVG) de una serie: cada barra con su tamaño y su cifra encima. */
function graficaSerie(dias: DiaPdf[], serie: SerieDiaria, ancho: number): Content {
  const H = 120, izq = 20, der = 4, arriba = 12, abajo = 14;
  const altoUtil = H - arriba - abajo, anchoUtil = ancho - izq - der;
  const valores = dias.map(s => Number(s[serie.clave]) || 0);
  const total = valores.reduce((a, b) => a + b, 0);
  const maxDato = Math.max(1, ...valores);
  const p = paso(maxDato), tope = Math.ceil(maxDato / p) * p;
  const y = (v: number) => arriba + altoUtil - (v / tope) * altoUtil;
  const banda = anchoUtil / dias.length;
  const barra = Math.max(1.6, Math.min(14, banda * 0.75));
  const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const txt = (x: number, yy: number, t: string, color: string, anchor = 'middle', size = 6, peso = 'normal') =>
    `<text x="${x.toFixed(1)}" y="${yy.toFixed(1)}" font-size="${size}" fill="${color}" text-anchor="${anchor}" font-weight="${peso}">${esc(t)}</text>`;

  const p2: string[] = [];
  for (let v = 0; v <= tope; v += p) {
    p2.push(`<line x1="${izq}" y1="${y(v).toFixed(1)}" x2="${ancho - der}" y2="${y(v).toFixed(1)}" stroke="${v === 0 ? '#94a3b8' : GUIA}" stroke-width="${v === 0 ? 0.7 : 0.4}"/>`);
    p2.push(txt(izq - 3, y(v) + 2, n(v), GRIS, 'end', 5.5));
  }
  // Barras y cifras (si dos cifras se pisan, queda la más alta)
  let finUltima = -Infinity;
  const cifras: { x: number; y: number; t: string; v: number; fin: number }[] = [];
  dias.forEach((s, i) => {
    const v = valores[i];
    if (!v) return;
    const cx = izq + banda * i + banda / 2, yy = y(v);
    p2.push(`<rect x="${(cx - barra / 2).toFixed(2)}" y="${yy.toFixed(1)}" width="${barra.toFixed(2)}" height="${(y(0) - yy).toFixed(1)}" fill="${serie.color}"/>`);
    const t = n(v), w = t.length * 3.8 + 2, cifra = { x: cx, y: yy - 2.5, t, v, fin: cx + w / 2 };
    if (cx - w / 2 >= finUltima) { cifras.push(cifra); finUltima = cifra.fin; }
    else if (v > cifras[cifras.length - 1].v) { cifras[cifras.length - 1] = cifra; finUltima = cifra.fin; }
  });
  for (const c of cifras) p2.push(txt(c.x, c.y, c.t, serie.tinta, 'middle', 6.5, 'bold'));
  // Fechas: unas 4 en el eje
  const marcas = Math.min(dias.length, 4);
  for (let k = 0; k < marcas; k++) {
    const i = marcas === 1 ? 0 : Math.round((k * (dias.length - 1)) / (marcas - 1));
    const cx = izq + banda * i + banda / 2;
    p2.push(txt(Math.min(Math.max(cx, izq + 10), ancho - der - 10), y(0) + 9, ddmm(dias[i].dia), GRIS, 'middle', 5.5));
  }

  return {
    stack: [
      { text: [{ text: '■ ', color: serie.color }, { text: serie.titulo, bold: true }], fontSize: 8.5, color: TINTA },
      { text: [{ text: `${n(total)} ${total === 1 ? serie.unidad[0] : serie.unidad[1]}`, bold: true, color: serie.tinta }, ' en el período'], fontSize: 7.5, color: GRIS, margin: [0, 1, 0, 2] },
      { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${ancho}" height="${H}" viewBox="0 0 ${ancho} ${H}">${p2.join('')}</svg>`, width: ancho }
    ]
  } as Content;
}

/**
 * Tres gráficas diarias una al lado de la otra (casos, enfermos y muertos), con la
 * lectura debajo. `ancho` es el ancho total disponible. Vacío si no hay datos.
 */
export function graficasDiariasPdf(dias: DiaPdf[], desde: string, hasta: string, ancho: number): Content[] {
  const todos = diasCompletos(dias, desde, hasta);
  if (!todos.some(s => s.casos || s.enfermos || s.muertes)) return [];
  const gap = 12, w = Math.floor((ancho - gap * 2) / 3);
  return [
    { text: 'Por día. Cada gráfica tiene su propia escala.', fontSize: 8, color: GRIS, margin: [0, 0, 0, 4] } as Content,
    { columns: SERIES_DIARIAS.map(se => ({ width: w, stack: [graficaSerie(todos, se, w)] })), columnGap: gap } as Content,
    ...(lectura(todos) ? [{ text: lectura(todos), fontSize: 8.5, color: TINTA, margin: [0, 6, 0, 0] } as Content] : [])
  ];
}
