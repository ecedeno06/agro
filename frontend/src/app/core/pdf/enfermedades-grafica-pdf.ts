// -----------------------------------------------------------------------------
// Gráfica semanal de enfermedades para los PDF (informe de la pantalla e informe
// para la entidad). Columnas agrupadas por semana: animales enfermos (ámbar) y
// animales muertos (rojo), en la misma unidad (animales). Incluye las semanas sin
// registros para que el eje de tiempo sea real, cifras sobre cada columna, líneas
// guía, leyenda y una frase con la lectura principal.
// -----------------------------------------------------------------------------
import type { Content } from 'pdfmake/interfaces';

export interface SemanaPdf { semana: string; casos: number; enfermos: number; muertes: number }

const AMBAR = '#f59e0b', ROJO = '#e11d48', TINTA = '#0f172a', GRIS = '#64748b', GUIA = '#e2e8f0';
const n = (v: number) => new Intl.NumberFormat('es-PA').format(v || 0);
const ddmm = (s: string) => s.slice(8, 10) + '/' + s.slice(5, 7);
const ddmmaa = (s: string) => s.slice(0, 10).split('-').reverse().join('/');

/** Lunes de la semana de una fecha AAAA-MM-DD (en UTC, sin husos). */
function lunes(s: string): string {
  const d = new Date(s.slice(0, 10) + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/** Todas las semanas del período, con cero donde no hubo registros. */
export function semanasCompletas(semanas: SemanaPdf[], desde: string, hasta: string): SemanaPdf[] {
  const por = new Map(semanas.map(s => [s.semana.slice(0, 10), s]));
  const ini = lunes(desde || semanas[0]?.semana || hasta), fin = lunes(hasta || semanas[semanas.length - 1]?.semana);
  const out: SemanaPdf[] = [];
  const d = new Date(ini + 'T00:00:00Z');
  for (let i = 0; i < 60 && d.toISOString().slice(0, 10) <= fin; i++) {
    const k = d.toISOString().slice(0, 10);
    out.push(por.get(k) || { semana: k, casos: 0, enfermos: 0, muertes: 0 });
    d.setUTCDate(d.getUTCDate() + 7);
  }
  // Semanas con datos fuera del rango (no debería pasar): se agregan igual.
  for (const s of semanas) if (!out.some(o => o.semana === s.semana.slice(0, 10))) out.push(s);
  return out.sort((a, b) => a.semana.localeCompare(b.semana));
}

/** Escala «bonita» para el eje: 1, 2, 5, 10, 20, 50… */
function paso(max: number): number {
  const bruto = max / 4;
  const p = Math.pow(10, Math.floor(Math.log10(Math.max(bruto, 1))));
  return [1, 2, 5, 10].map(m => m * p).find(v => v >= bruto) || p * 10;
}

/** Frase con la lectura principal de la gráfica. */
function lectura(sem: SemanaPdf[]): string {
  const afect = (s: SemanaPdf) => s.enfermos + s.muertes;
  const conDatos = sem.filter(s => afect(s) > 0);
  if (!conDatos.length) return '';
  const pico = conDatos.reduce((a, b) => (afect(b) > afect(a) ? b : a));
  const partes = [`La semana más afectada fue la del ${ddmmaa(pico.semana)}: ${n(pico.enfermos)} ${pico.enfermos === 1 ? 'animal enfermo' : 'animales enfermos'} y ${n(pico.muertes)} ${pico.muertes === 1 ? 'muerte' : 'muertes'}.`];
  partes.push(`Hubo registros en ${n(conDatos.length)} de ${n(sem.length)} ${sem.length === 1 ? 'semana' : 'semanas'}.`);
  const ult = sem[sem.length - 1];
  if (sem.length > 1 && afect(ult) === 0) {
    const ultima = conDatos[conDatos.length - 1];
    const semanasSin = sem.length - 1 - sem.indexOf(ultima);
    partes.push(`Sin registros nuevos en ${semanasSin === 1 ? 'la última semana' : `las últimas ${n(semanasSin)} semanas`}.`);
  } else if (sem.length > 1 && afect(ult) > 0) {
    partes.push('La última semana del período todavía tiene registros.');
  }
  return partes.join(' ');
}

interface Serie { clave: 'casos' | 'enfermos' | 'muertes'; titulo: string; unidad: [string, string]; color: string; tinta: string }
const SERIES: Serie[] = [
  { clave: 'casos', titulo: 'Casos anotados', unidad: ['caso', 'casos'], color: '#0284c7', tinta: '#0369a1' },
  { clave: 'enfermos', titulo: 'Animales enfermos', unidad: ['animal', 'animales'], color: AMBAR, tinta: '#b45309' },
  { clave: 'muertes', titulo: 'Animales muertos', unidad: ['animal', 'animales'], color: ROJO, tinta: '#be123c' },
];

/** Una gráfica de columnas (SVG) para una sola serie: cada barra con su tamaño y su valor encima. */
function graficaSerie(sem: SemanaPdf[], serie: Serie, ancho: number): Content {
  const H = 112, izq = 28, der = 6, arriba = 14, abajo = 16;
  const altoUtil = H - arriba - abajo, anchoUtil = ancho - izq - der;
  const valores = sem.map(s => Number(s[serie.clave]) || 0);
  const total = valores.reduce((a, b) => a + b, 0);
  const maxDato = Math.max(1, ...valores);
  const p = paso(maxDato), tope = Math.ceil(maxDato / p) * p;
  const y = (v: number) => arriba + altoUtil - (v / tope) * altoUtil;
  const banda = anchoUtil / sem.length;
  const barra = Math.min(26, Math.max(3, banda * 0.62));
  const fuente = sem.length > 20 ? 6 : 7;
  const cadaCuanto = Math.ceil(sem.length / Math.max(1, Math.floor(anchoUtil / 34)));
  const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const txt = (x: number, yy: number, t: string, color: string, anchor = 'middle', size = fuente, peso = 'normal') =>
    `<text x="${x.toFixed(1)}" y="${yy.toFixed(1)}" font-size="${size}" fill="${color}" text-anchor="${anchor}" font-weight="${peso}">${esc(t)}</text>`;

  const p2: string[] = [];
  for (let v = 0; v <= tope; v += p) {
    p2.push(`<line x1="${izq}" y1="${y(v).toFixed(1)}" x2="${ancho - der}" y2="${y(v).toFixed(1)}" stroke="${v === 0 ? '#94a3b8' : GUIA}" stroke-width="${v === 0 ? 0.8 : 0.5}"/>`);
    p2.push(txt(izq - 4, y(v) + 2.5, n(v), GRIS, 'end'));
  }
  sem.forEach((s, i) => {
    const cx = izq + banda * i + banda / 2, v = valores[i];
    if (v) {
      const yy = y(v);
      p2.push(`<rect x="${(cx - barra / 2).toFixed(1)}" y="${yy.toFixed(1)}" width="${barra.toFixed(1)}" height="${(y(0) - yy).toFixed(1)}" fill="${serie.color}" rx="1.5"/>`);
      p2.push(txt(cx, yy - 3, n(v), serie.tinta, 'middle', fuente + 0.5, 'bold'));
    }
    if (i % cadaCuanto === 0 || i === sem.length - 1) p2.push(txt(cx, y(0) + 11, ddmm(s.semana), GRIS));
  });

  return {
    stack: [
      { columns: [
          { text: [{ text: '■ ', color: serie.color }, { text: serie.titulo, bold: true }], fontSize: 9, color: TINTA },
          { text: ['Total del período: ', { text: `${n(total)} ${total === 1 ? serie.unidad[0] : serie.unidad[1]}`, bold: true, color: serie.tinta }], fontSize: 8.5, color: GRIS, alignment: 'right' }
        ], margin: [0, 0, 0, 2] },
      { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${ancho}" height="${H}" viewBox="0 0 ${ancho} ${H}">${p2.join('')}</svg>`, width: ancho }
    ],
    unbreakable: true, margin: [0, 6, 0, 0]
  } as Content;
}

/**
 * Tres gráficas de columnas, una debajo de otra y con su propia escala: casos anotados,
 * animales enfermos y animales muertos. Cada barra lleva su valor. Al final, la lectura.
 * Vacío si no hay datos.
 */
export function graficaSemanalPdf(semanas: SemanaPdf[], desde: string, hasta: string, ancho: number): Content[] {
  const sem = semanasCompletas(semanas, desde, hasta);
  if (!sem.some(s => s.casos || s.enfermos || s.muertes)) return [];
  return [
    { text: 'Por semana (inicia el lunes). Cada gráfica tiene su propia escala.', fontSize: 8, color: GRIS, margin: [0, 0, 0, 2] } as Content,
    ...SERIES.map(serie => graficaSerie(sem, serie, ancho)),
    ...(lectura(sem) ? [{ text: lectura(sem), fontSize: 8.5, color: TINTA, margin: [0, 8, 0, 0] } as Content] : [])
  ];
}
