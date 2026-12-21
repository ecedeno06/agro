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

/**
 * Gráfica de columnas en SVG del ancho indicado (puntos). Devuelve la gráfica,
 * la leyenda y la frase de lectura. Vacío si no hay datos.
 */
export function graficaSemanalPdf(semanas: SemanaPdf[], desde: string, hasta: string, ancho: number): Content[] {
  const sem = semanasCompletas(semanas, desde, hasta);
  if (!sem.some(s => s.enfermos || s.muertes)) return [];

  const H = 170, izq = 28, der = 6, arriba = 14, abajo = 26;
  const altoUtil = H - arriba - abajo, anchoUtil = ancho - izq - der;
  const maxDato = Math.max(1, ...sem.map(s => Math.max(s.enfermos, s.muertes)));
  const p = paso(maxDato), tope = Math.ceil(maxDato / p) * p;
  const y = (v: number) => arriba + altoUtil - (v / tope) * altoUtil;
  const banda = anchoUtil / sem.length;
  const barra = Math.min(18, Math.max(3, (banda - 4) / 2));
  const fuente = sem.length > 20 ? 6 : 7;
  const cadaCuanto = Math.ceil(sem.length / Math.max(1, Math.floor(anchoUtil / 34)));
  const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const txt = (x: number, yy: number, t: string, color: string, anchor = 'middle', size = fuente, peso = 'normal') =>
    `<text x="${x.toFixed(1)}" y="${yy.toFixed(1)}" font-size="${size}" fill="${color}" text-anchor="${anchor}" font-weight="${peso}">${esc(t)}</text>`;

  const p2: string[] = [];
  // Líneas guía y eje Y
  for (let v = 0; v <= tope; v += p) {
    p2.push(`<line x1="${izq}" y1="${y(v).toFixed(1)}" x2="${ancho - der}" y2="${y(v).toFixed(1)}" stroke="${v === 0 ? '#94a3b8' : GUIA}" stroke-width="${v === 0 ? 0.8 : 0.5}"/>`);
    p2.push(txt(izq - 4, y(v) + 2.5, n(v), GRIS, 'end'));
  }
  // Columnas
  sem.forEach((s, i) => {
    const cx = izq + banda * i + banda / 2;
    // Con una sola barra en la semana, va centrada.
    const sola = !s.enfermos || !s.muertes;
    const pares: [number, string, number][] = [[s.enfermos, AMBAR, sola ? cx - barra / 2 : cx - barra - 0.5], [s.muertes, ROJO, sola ? cx - barra / 2 : cx + 0.5]];
    for (const [v, color, x] of pares) {
      if (!v) continue;
      const yy = y(v);
      p2.push(`<rect x="${x.toFixed(1)}" y="${yy.toFixed(1)}" width="${barra.toFixed(1)}" height="${(y(0) - yy).toFixed(1)}" fill="${color}" rx="1.2"/>`);
      if (barra >= 5) p2.push(txt(x + barra / 2, yy - 2.5, n(v), color === ROJO ? '#be123c' : '#b45309', 'middle', fuente, 'bold'));
    }
    if (i % cadaCuanto === 0 || i === sem.length - 1) p2.push(txt(cx, y(0) + 11, ddmm(s.semana), GRIS));
  });
  p2.push(txt(izq + anchoUtil / 2, H - 3, 'Semana (inicia el lunes)', GRIS, 'middle', 6.5));

  return [
    { columns: [
        { text: [{ text: '■ ', color: AMBAR }, 'Animales enfermos     ', { text: '■ ', color: ROJO }, 'Animales muertos'], fontSize: 8, color: TINTA },
        { text: 'Cantidad de animales por semana', fontSize: 8, color: GRIS, alignment: 'right' }
      ], margin: [0, 2, 0, 4] } as Content,
    { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${ancho}" height="${H}" viewBox="0 0 ${ancho} ${H}">${p2.join('')}</svg>`, width: ancho } as Content,
    ...(lectura(sem) ? [{ text: lectura(sem), fontSize: 8.5, color: TINTA, margin: [0, 6, 0, 0] } as Content] : [])
  ];
}
