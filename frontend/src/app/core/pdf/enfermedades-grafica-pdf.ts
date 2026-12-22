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

/**
 * Una sola gráfica diaria (SVG) con las tres series en la misma escala: en cada día,
 * tres barras juntas (casos, enfermos y muertos) y encima sus cifras en el color de
 * cada serie. Si las cifras de dos días se pisan, quedan las del día más afectado.
 */
function graficaUnica(dias: DiaPdf[], ancho: number): Content {
  const H = 190, izq = 24, der = 6, arriba = 30, abajo = 16;
  const altoUtil = H - arriba - abajo, anchoUtil = ancho - izq - der;
  const maxDato = Math.max(1, ...dias.map(s => Math.max(s.casos, s.enfermos, s.muertes)));
  const p = paso(maxDato), tope = Math.ceil(maxDato / p) * p;
  const y = (v: number) => arriba + altoUtil - (v / tope) * altoUtil;
  const banda = anchoUtil / dias.length;
  // Mínimo legible aunque el período sea largo (los días con registros suelen estar separados).
  const barra = Math.max(3.2, Math.min(9, (banda * 0.86) / 3));
  const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const txt = (x: number, yy: number, t: string, color: string, anchor = 'middle', size = 6, peso = 'normal') =>
    `<text x="${x.toFixed(1)}" y="${yy.toFixed(1)}" font-size="${size}" fill="${color}" text-anchor="${anchor}" font-weight="${peso}">${esc(t)}</text>`;

  const p2: string[] = [];
  for (let v = 0; v <= tope; v += p) {
    p2.push(`<line x1="${izq}" y1="${y(v).toFixed(1)}" x2="${ancho - der}" y2="${y(v).toFixed(1)}" stroke="${v === 0 ? '#94a3b8' : GUIA}" stroke-width="${v === 0 ? 0.7 : 0.4}"/>`);
    p2.push(txt(izq - 4, y(v) + 2, n(v), GRIS, 'end', 6));
  }
  // Barras
  const etiquetas: { i: number; cx: number; peso: number }[] = [];
  dias.forEach((s, i) => {
    if (!s.casos && !s.enfermos && !s.muertes) return;
    const cx = izq + banda * i + banda / 2;
    SERIES_DIARIAS.forEach((se, k) => {
      const v = Number(s[se.clave]) || 0;
      if (!v) return;
      const x = cx - (barra * 3) / 2 + barra * k, yy = y(v);
      p2.push(`<rect x="${x.toFixed(2)}" y="${yy.toFixed(1)}" width="${(barra - 0.3).toFixed(2)}" height="${(y(0) - yy).toFixed(1)}" fill="${se.color}"/>`);
    });
    etiquetas.push({ i, cx, peso: s.casos + s.enfermos + s.muertes });
  });
  // Cifras: columnita de tres números (casos, enfermos, muertos) sobre las barras del día
  const anchoEt = Math.max(12, barra * 3 + 2), elegidas: typeof etiquetas = [];
  for (const e of etiquetas) {
    const ult = elegidas[elegidas.length - 1];
    if (!ult || e.cx - ult.cx >= anchoEt) elegidas.push(e);
    else if (e.peso > ult.peso) elegidas[elegidas.length - 1] = e;
  }
  for (const e of elegidas) {
    const s = dias[e.i];
    const tope3 = y(Math.max(s.casos, s.enfermos, s.muertes));
    const vals = SERIES_DIARIAS.map(se => ({ v: Number(s[se.clave]) || 0, se })).filter(x => x.v);
    vals.forEach((x, k) => p2.push(txt(e.cx, tope3 - 3 - (vals.length - 1 - k) * 7, n(x.v), x.se.tinta, 'middle', 6.5, 'bold')));
  }
  // Fechas
  const marcas = Math.min(dias.length, 7);
  for (let k = 0; k < marcas; k++) {
    const i = marcas === 1 ? 0 : Math.round((k * (dias.length - 1)) / (marcas - 1));
    const cx = izq + banda * i + banda / 2;
    p2.push(txt(Math.min(Math.max(cx, izq + 10), ancho - der - 10), y(0) + 10, ddmm(dias[i].dia), GRIS, 'middle', 6));
  }
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${ancho}" height="${H}" viewBox="0 0 ${ancho} ${H}">${p2.join('')}</svg>`, width: ancho } as Content;
}

/**
 * Una sola gráfica diaria con casos, enfermos y muertos (misma escala), la leyenda
 * con el total de cada uno y la lectura debajo. Vacío si no hay datos.
 */
export function graficasDiariasPdf(dias: DiaPdf[], desde: string, hasta: string, ancho: number): Content[] {
  const todos = diasCompletos(dias, desde, hasta);
  if (!todos.some(s => s.casos || s.enfermos || s.muertes)) return [];
  const leyenda: any[] = [];
  SERIES_DIARIAS.forEach((se, k) => {
    const total = todos.reduce((a, s) => a + (Number(s[se.clave]) || 0), 0);
    leyenda.push({ text: '■ ', color: se.color }, `${se.titulo}: `, { text: `${n(total)}`, bold: true, color: se.tinta }, k < 2 ? '      ' : '');
  });
  return [
    { columns: [
        { text: leyenda, fontSize: 8.5, color: TINTA },
        { text: 'Por día · totales del período', fontSize: 7.5, color: GRIS, alignment: 'right', width: 'auto' }
      ], margin: [0, 0, 0, 4] } as Content,
    graficaUnica(todos, ancho),
    ...(lectura(todos) ? [{ text: lectura(todos), fontSize: 8.5, color: TINTA, margin: [0, 6, 0, 0] } as Content] : [])
  ];
}
