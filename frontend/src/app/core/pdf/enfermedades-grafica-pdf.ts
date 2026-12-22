// -----------------------------------------------------------------------------
// Gráfica semanal apilada de enfermedades para los PDF (informe de la pantalla e
// informe para la entidad) y la pantalla. Una barra por semana: animales enfermos
// (ámbar) y, encima, animales muertos (rojo); el alto total son los animales
// afectados. Todas las semanas del período, total encima de cada barra, cifra
// dentro de cada parte cuando cabe y la leyenda abajo con color y valores.
// -----------------------------------------------------------------------------
import type { Content } from 'pdfmake/interfaces';

export interface SemanaPdf { semana: string; casos: number; enfermos: number; muertes: number }

const TINTA = '#0f172a', GRIS = '#64748b', GUIA = '#e2e8f0';
export const COLOR_ENFERMOS = '#f59e0b', COLOR_MUERTOS = '#e11d48';
const n = (v: number) => new Intl.NumberFormat('es-PA').format(v || 0);
const ddmm = (s: string) => s.slice(8, 10) + '/' + s.slice(5, 7);
const ddmmaa = (s: string) => s.slice(0, 10).split('-').reverse().join('/');

/** Lunes de la semana de una fecha AAAA-MM-DD (en UTC). */
function lunes(s: string): string {
  const d = new Date(s.slice(0, 10) + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/** Todas las semanas del período, con cero donde no hubo registros (máximo 60). */
export function semanasCompletas(semanas: SemanaPdf[], desde: string, hasta: string): SemanaPdf[] {
  const por = new Map(semanas.map(s => [s.semana.slice(0, 10), s]));
  const base = desde || semanas[0]?.semana || hasta;
  if (!base) return [];
  const ini = lunes(base), fin = lunes(hasta || semanas[semanas.length - 1]?.semana || base);
  const out: SemanaPdf[] = [];
  const d = new Date(ini + 'T00:00:00Z');
  for (let i = 0; i < 60 && d.toISOString().slice(0, 10) <= fin; i++) {
    const k = d.toISOString().slice(0, 10);
    out.push(por.get(k) || { semana: k, casos: 0, enfermos: 0, muertes: 0 });
    d.setUTCDate(d.getUTCDate() + 7);
  }
  for (const s of semanas) if (!out.some(o => o.semana === s.semana.slice(0, 10))) out.push(s);
  return out.sort((a, b) => a.semana.localeCompare(b.semana));
}

/** Escala «bonita» para el eje: 1, 2, 5, 10, 20, 50… */
function paso(max: number): number {
  const bruto = max / 5;
  const p = Math.pow(10, Math.floor(Math.log10(Math.max(bruto, 1))));
  return [1, 2, 5, 10].map(m => m * p).find(v => v >= bruto) || p * 10;
}

/** Frase con la lectura principal. */
function lectura(sem: SemanaPdf[]): string {
  const afect = (s: SemanaPdf) => s.enfermos + s.muertes;
  const con = sem.filter(s => afect(s) > 0);
  if (!con.length) return '';
  const pico = con.reduce((a, b) => (afect(b) > afect(a) ? b : a));
  const partes = [`La semana más afectada fue la del ${ddmmaa(pico.semana)}: ${n(afect(pico))} ${afect(pico) === 1 ? 'animal afectado' : 'animales afectados'} (${n(pico.enfermos)} ${pico.enfermos === 1 ? 'enfermo' : 'enfermos'} y ${n(pico.muertes)} ${pico.muertes === 1 ? 'muerto' : 'muertos'}).`];
  partes.push(`Hubo registros en ${n(con.length)} de ${n(sem.length)} ${sem.length === 1 ? 'semana' : 'semanas'}.`);
  const ultima = con[con.length - 1], sin = sem.length - 1 - sem.indexOf(ultima);
  partes.push(sin > 0 ? `Sin registros nuevos en ${sin === 1 ? 'la última semana' : `las últimas ${n(sin)} semanas`}.` : 'La última semana del período todavía tiene registros.');
  return partes.join(' ');
}

/** La gráfica apilada (SVG). */
function graficaApilada(sem: SemanaPdf[], ancho: number): Content {
  const H = 175, izq = 22, der = 6, arriba = 14, abajo = 16;
  const altoUtil = H - arriba - abajo, anchoUtil = ancho - izq - der;
  const maxDato = Math.max(1, ...sem.map(s => s.enfermos + s.muertes));
  const p = paso(maxDato), tope = Math.ceil(maxDato / p) * p;
  const y = (v: number) => arriba + altoUtil - (v / tope) * altoUtil;
  const banda = anchoUtil / sem.length;
  const barra = Math.max(3, Math.min(26, banda * 0.62));
  const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const txt = (x: number, yy: number, t: string, color: string, anchor = 'middle', size = 6.5, peso = 'normal') =>
    `<text x="${x.toFixed(1)}" y="${yy.toFixed(1)}" font-size="${size}" fill="${color}" text-anchor="${anchor}" font-weight="${peso}">${esc(t)}</text>`;

  const p2: string[] = [];
  for (let v = 0; v <= tope; v += p) {
    p2.push(`<line x1="${izq}" y1="${y(v).toFixed(1)}" x2="${ancho - der}" y2="${y(v).toFixed(1)}" stroke="${v === 0 ? '#94a3b8' : GUIA}" stroke-width="${v === 0 ? 0.7 : 0.4}"/>`);
    p2.push(txt(izq - 4, y(v) + 2.2, n(v), GRIS, 'end', 6));
  }
  sem.forEach((s, i) => {
    const total = s.enfermos + s.muertes;
    if (!total) return;
    const cx = izq + banda * i + banda / 2, x = cx - barra / 2;
    const yE = y(s.enfermos), yT = y(total);
    if (s.enfermos) {
      p2.push(`<rect x="${x.toFixed(1)}" y="${yE.toFixed(1)}" width="${barra.toFixed(1)}" height="${(y(0) - yE).toFixed(1)}" fill="${COLOR_ENFERMOS}"/>`);
      if (y(0) - yE >= 10 && barra >= 9 && s.muertes) p2.push(txt(cx, (yE + y(0)) / 2 + 2.3, n(s.enfermos), '#ffffff', 'middle', 6.5, 'bold'));
    }
    if (s.muertes) {
      p2.push(`<rect x="${x.toFixed(1)}" y="${yT.toFixed(1)}" width="${barra.toFixed(1)}" height="${(yE - yT).toFixed(1)}" fill="${COLOR_MUERTOS}"/>`);
      if (yE - yT >= 10 && barra >= 9 && s.enfermos) p2.push(txt(cx, (yT + yE) / 2 + 2.3, n(s.muertes), '#ffffff', 'middle', 6.5, 'bold'));
    }
    p2.push(txt(cx, yT - 3, n(total), TINTA, 'middle', 7, 'bold'));
  });
  // Fechas: unas 8 en el eje
  const cada = Math.max(1, Math.ceil(sem.length / 8));
  sem.forEach((s, i) => {
    if (i % cada) return;
    p2.push(txt(izq + banda * i + banda / 2, y(0) + 10, ddmm(s.semana), GRIS, 'middle', 6));
  });
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${ancho}" height="${H}" viewBox="0 0 ${ancho} ${H}">${p2.join('')}</svg>`, width: ancho } as Content;
}

/**
 * Gráfica semanal apilada (enfermos + muertos), la leyenda abajo con color y valores
 * y la lectura. `ancho` es el ancho disponible. Vacío si no hay datos.
 */
export function graficaSemanalPdf(semanas: SemanaPdf[], desde: string, hasta: string, ancho: number): Content[] {
  const sem = semanasCompletas(semanas, desde, hasta);
  if (!sem.some(s => s.enfermos || s.muertes)) return [];
  const tE = sem.reduce((a, s) => a + s.enfermos, 0), tM = sem.reduce((a, s) => a + s.muertes, 0);
  return [
    { text: 'Una barra por semana (inicia el lunes). Enfermos y muertos apilados: el alto total son los animales afectados; la cifra de arriba es el total.', fontSize: 8, color: GRIS, margin: [0, 0, 0, 2] } as Content,
    graficaApilada(sem, ancho),
    { text: [
        { text: '■ ', color: COLOR_ENFERMOS }, 'Animales enfermos: ', { text: n(tE), bold: true, color: '#b45309' }, '        ',
        { text: '■ ', color: COLOR_MUERTOS }, 'Animales muertos: ', { text: n(tM), bold: true, color: '#be123c' }, '        ',
        'Afectados: ', { text: n(tE + tM), bold: true }
      ], fontSize: 8.5, color: TINTA, alignment: 'center', margin: [0, 2, 0, 0] } as Content,
    ...(lectura(sem) ? [{ text: lectura(sem), fontSize: 8.5, color: TINTA, margin: [0, 6, 0, 0] } as Content] : [])
  ];
}
