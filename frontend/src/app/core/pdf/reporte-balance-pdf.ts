// -----------------------------------------------------------------------------
// Informe ejecutivo de Producción vs gastos (pdfmake): resumen, pastillas,
// gráfico mensual (producción verde, gastos rojo, resultado azul) con proyección,
// gastos por tipo y detalle. Los gráficos se dibujan con el canvas de pdfmake.
// Roboto no trae flechas (▲▼→): se usan textos y formas.
// -----------------------------------------------------------------------------
import type { Content, TableCell, TDocumentDefinitions } from 'pdfmake/interfaces';
import { cargarPdfMake, encabezadoPdf, tituloPdf, ESTILOS_PDF, lineasPdf, PDF_GREY } from './pdfmake.util';

export interface DatosInformeBalance {
  alcance: string;
  /** Asociado dueño de los datos (o quien prepara el informe, si son totales del capítulo). */
  persona?: { etiqueta: string; nombre: string; detalle?: string };
  filtros: { etiqueta: string; valor: string }[];
  resumen: string[];
  kpis: { etiqueta: string; valor: string; sub: string; color?: string }[];
  serie: { etiqueta: string; ingreso: number; gasto: number; proyectado: boolean }[];
  horizonte: number;
  gastosTipo: { etiqueta: string; pct: number; texto: string }[];
  /** Insumos y trabajo, compra de animales y gastos de venta (pct sobre el total de gastos). */
  gastosResumen?: { etiqueta: string; pct: number; texto: string; color?: string }[];
  /** Resultado de cada grupo (lo que más deja arriba), con el nombre de la agrupación. */
  resultados: { etiqueta: string; valor: number; texto: string }[];
  agrupadoPor: string;
  columnas: { texto: string; num?: boolean }[];
  filas: string[][];
  demo: number;
}

const VERDE = '#10b981';
const ROJO = '#f43f5e';
const AZUL = '#2563eb';
const GRIS_GRID = '#e2e8f0';
const TINTA_2 = '#64748b';
const TITULO = 'Informe de producción vs gastos';

/** Abre el informe en el visor de PDF de la app (descargar, imprimir, compartir). */
export async function verInformeBalance(d: DatosInformeBalance): Promise<void> {
  const pdfMake = await cargarPdfMake();
  const blob = await new Promise<Blob>(ok => pdfMake.createPdf(documento(d)).getBlob((b: Blob) => ok(b)));
  const { abrirVisorPdf } = await import('./visor-pdf');
  const hoy = new Date().toISOString().slice(0, 10);
  abrirVisorPdf({ titulo: TITULO, nombreArchivo: `produccion-vs-gastos-${hoy}.pdf`, blob });
}

function corto(v: number): string {
  const a = Math.abs(v);
  const f = (x: number) => new Intl.NumberFormat('es-PA', { maximumFractionDigits: 1 }).format(x);
  return a >= 1e6 ? `${f(v / 1e6)} M` : a >= 1e3 ? `${f(v / 1e3)} k` : f(v);
}

export function documento(d: DatosInformeBalance): TDocumentDefinitions {
  const ANCHO = 515; // A4 vertical con márgenes de 40
  const codigo = codigoEmision();
  const generado = new Intl.DateTimeFormat('es-PA', { day: '2-digit', month: '2-digit', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date());
  const contenido: Content[] = [
    encabezadoPdf({ nombre: 'AgroAzuero', subtitulo: `Informe ejecutivo · ${d.alcance}` }),
    tituloPdf(TITULO),
  ];
  if (d.persona?.nombre) {
    contenido.push({
      text: [
        { text: `${d.persona.etiqueta}: `, bold: true, color: '#334155' },
        { text: d.persona.nombre, bold: true, color: '#0f172a' },
        ...(d.persona.detalle ? [{ text: `   ·   ${d.persona.detalle}`, color: '#475569' }] : []),
        { text: '   ·   Código: ', color: '#475569' }, { text: codigo, bold: true, color: '#0f172a' }
      ],
      fontSize: 10.5, margin: [0, 6, 0, 0]
    });
  }

  if (d.demo) {
    contenido.push({
      table: { widths: ['*'], body: [[{ text: 'Atención: incluye datos de PRUEBA generados al azar; no representan producción real.', fontSize: 8.5, bold: true, color: '#92400e', fillColor: '#fef3c7', margin: [6, 5, 6, 5] }]] },
      layout: 'noBorders', margin: [0, 8, 0, 0]
    });
  }

  contenido.push({ text: 'Filtros aplicados', style: 'seccion' });
  contenido.push({
    text: d.filtros.map((f, i) => [{ text: `${f.etiqueta}: `, bold: true, color: '#334155' }, { text: f.valor + (i < d.filtros.length - 1 ? '   ·   ' : '') }]).flat(),
    fontSize: 8.5, color: '#475569'
  });

  contenido.push({ text: 'Resumen ejecutivo', style: 'seccion' });
  contenido.push({ ul: d.resumen.map(t => ({ text: t, margin: [0, 1, 0, 1] })), fontSize: 9.5, color: '#1e293b' });

  contenido.push({
    table: {
      widths: d.kpis.map(() => '*'),
      body: [d.kpis.map(k => ({
        stack: [
          { text: k.etiqueta.toUpperCase(), fontSize: 6.5, bold: true, color: TINTA_2 },
          { text: k.valor, fontSize: 12, bold: true, color: k.color || '#0f172a', margin: [0, 3, 0, 1] },
          { text: k.sub, fontSize: 7, color: TINTA_2 }
        ],
        fillColor: PDF_GREY, margin: [6, 6, 6, 6]
      } as TableCell))]
    },
    layout: { hLineColor: () => '#ffffff', vLineColor: () => '#ffffff', hLineWidth: () => 3, vLineWidth: () => 3 },
    margin: [0, 12, 0, 0]
  });

  contenido.push({ text: 'Mes a mes y proyección (B/.)', style: 'seccion' });
  contenido.push(graficoMensual(d, ANCHO));
  const muestra = (color: string, texto: string, linea = false): any[] => [
    { canvas: [linea ? { type: 'line', x1: 0, y1: 5.5, x2: 10, y2: 5.5, lineWidth: 2, lineColor: color } : { type: 'rect', x: 0, y: 2, w: 9, h: 7, color }], width: 14 },
    { text: texto, fontSize: 7.5, width: 'auto', margin: [0, 0, 12, 0] }
  ];
  contenido.push({
    columns: [...muestra(VERDE, 'Producción'), ...muestra(ROJO, 'Gastos'), ...muestra(AZUL, 'Resultado', true),
      { text: `Tono claro: proyectado (${d.horizonte} meses, tendencia lineal)`, fontSize: 7.5, width: 'auto', color: TINTA_2 }],
    margin: [40, 4, 0, 0]
  });
  contenido.push({ text: 'Producción = ventas reales + lo cosechado aún sin vender al precio de la finca. La proyección sigue la tendencia de los meses completos; el mes en curso no se usa.', style: 'nota', margin: [0, 4, 0, 0] });

  // «¿En qué se gasta?» y «Lo que más deja», lado a lado como en la pantalla.
  const muchos = d.resultados.length > 15;
  const lista = muchos ? [...d.resultados.slice(0, 10), ...d.resultados.slice(-5)] : d.resultados;
  const cuerpoGastos: Content[] = d.gastosTipo.length
    ? d.gastosTipo.slice(0, 15).map(g => itemBarra(g.etiqueta, g.texto, '#e11d48', barraSimple(g.pct, ROJO)))
    : [{ text: 'Sin gastos en el período.', style: 'nota' }];
  if (d.gastosTipo.length > 15) cuerpoGastos.push({ text: `… y ${d.gastosTipo.length - 15} tipo(s) más.`, style: 'nota' });
  if (d.gastosResumen?.length) {
    cuerpoGastos.push({ text: 'Resumen', bold: true, fontSize: 8, color: TINTA_2, margin: [0, 4, 0, 3] });
    d.gastosResumen.forEach(g => cuerpoGastos.push(itemBarra(g.etiqueta, g.texto, '#0f172a', barraSimple(g.pct, g.color || ROJO))));
  }
  const cuerpoDeja: Content[] = barrasResultado(lista);
  if (muchos) cuerpoDeja.push({ text: `Se muestran los 10 que más dejan y los 5 últimos; hay ${d.resultados.length} en total (ver detalle).`, style: 'nota' });
  contenido.push({
    columns: [
      tarjeta('¿En qué se gasta?', 'Del período y los filtros elegidos.', cuerpoGastos),
      tarjeta('Lo que más deja', `Por ${d.agrupadoPor.toLowerCase()}. Verde: ganancia; rojo: pérdida; la raya marca el cero.`, cuerpoDeja)
    ],
    columnGap: 10, margin: [0, 14, 0, 0]
  });

  contenido.push({ text: 'Detalle con proyección', style: 'seccion', pageBreak: 'before' });
  contenido.push({
    table: {
      headerRows: 1,
      widths: d.columnas.map((_, i) => (i === 0 ? '*' : 'auto')),
      body: [
        d.columnas.map(c => ({ text: c.texto, style: 'th', fontSize: 6.5, alignment: c.num ? 'right' : 'left' } as TableCell)),
        ...d.filas.map((f, i) => f.map((v, j) => ({
          text: v, fontSize: 7, alignment: d.columnas[j].num ? 'right' : 'left', margin: [2, 2, 2, 2],
          fillColor: i % 2 ? '#f8fafc' : null, bold: j === 0,
          color: v.includes('-') && d.columnas[j].num ? '#e11d48' : undefined
        } as TableCell)))
      ]
    },
    layout: lineasPdf
  });
  if (!d.filas.length) contenido.push({ text: 'Sin datos con estos filtros.', style: 'nota' });

  return {
    pageSize: 'A4',
    pageMargins: [40, 40, 40, 52],
    info: { title: TITULO, author: 'AgroAzuero' },
    content: contenido,
    footer: (p: number, t: number) => pie(d, generado, codigo, p, t),
    styles: ESTILOS_PDF,
    defaultStyle: { fontSize: 9 }
  };
}

/** Pie de cada página: asociado (o quien lo prepara), fecha y hora de generación y número de página. */
/** Código al azar de esta emisión (sin letras que se confunden: 0/O, 1/I/L). */
function codigoEmision(): string {
  const letras = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const r = crypto.getRandomValues(new Uint8Array(8));
  const s = Array.from(r, n => letras[n % letras.length]).join('');
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

function pie(d: DatosInformeBalance, generado: string, codigo: string, pagina: number, total: number): Content {
  const quien = d.persona?.nombre ? `${d.persona.etiqueta}: ${d.persona.nombre}` : 'AgroAzuero';
  return {
    columns: [
      { text: quien, width: '*', bold: true },
      { text: [{ text: 'Código ' }, { text: codigo, bold: true, color: '#0f172a' }, { text: `  ·  Generado el ${generado}` }], width: 'auto', alignment: 'center' },
      { qr: codigo, fit: 34, width: 34, eccLevel: 'M', foreground: '#0f172a', margin: [0, -10, 0, 0] },
      { text: `Página ${pagina} de ${total}`, width: 'auto', alignment: 'right' }
    ],
    columnGap: 10, fontSize: 7, color: TINTA_2, margin: [40, 16, 40, 0]
  };
}

/** Barras pareadas (producción y gastos), línea del resultado y valores encima, como SVG. */
function graficoMensual(d: DatosInformeBalance, ancho: number): Content {
  const W = ancho, H = 210, IZQ = 44, DER = 26, ARR = 14, ABJ = 18;
  const area = W - IZQ - DER;
  const max = Math.max(1, ...d.serie.map(s => Math.max(s.ingreso, s.gasto, s.ingreso - s.gasto)));
  const min = Math.min(0, ...d.serie.map(s => Math.min(s.ingreso, s.ingreso - s.gasto)));
  const y = (v: number) => ARR + ((max - v) / (max - min)) * (H - ARR - ABJ);
  const n = Math.max(1, d.serie.length);
  const paso = area / n;
  const w = Math.max(1.5, Math.min(10, paso * 0.34));
  const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const txt = (x: number, yy: number, t: string, color: string, anchor = 'middle', op = 1, size = 6) =>
    `<text x="${x.toFixed(1)}" y="${yy.toFixed(1)}" font-family="Roboto" font-size="${size}" font-weight="bold" fill="${color}" fill-opacity="${op}" text-anchor="${anchor}">${esc(t)}</text>`;
  const p: string[] = [];
  [0, 0.25, 0.5, 0.75, 1].map(t => min + (max - min) * t).forEach(v => {
    p.push(`<line x1="${IZQ}" x2="${W - DER}" y1="${y(v)}" y2="${y(v)}" stroke="${GRIS_GRID}" stroke-width="0.5"/>`);
    p.push(`<text x="${IZQ - 4}" y="${y(v) + 2}" font-family="Roboto" font-size="6.5" fill="${TINTA_2}" text-anchor="end">${esc(corto(v))}</text>`);
  });
  p.push(`<line x1="${IZQ}" x2="${W - DER}" y1="${y(0)}" y2="${y(0)}" stroke="#94a3b8" stroke-width="0.7"/>`);
  const iCorte = d.serie.findIndex(s => s.proyectado);
  if (iCorte > 0) {
    const xc = IZQ + iCorte * paso;
    p.push(`<line x1="${xc}" x2="${xc}" y1="${ARR}" y2="${H - ABJ}" stroke="${TINTA_2}" stroke-width="0.8" stroke-dasharray="3,2"/>`);
    p.push(`<text x="${xc + 3}" y="${ARR - 4}" font-family="Roboto" font-size="6" fill="${TINTA_2}">proyección</text>`);
  }
  const salto = Math.max(1, Math.ceil(28 / paso));
  const pts: string[] = [];
  d.serie.forEach((s, i) => {
    const cx = IZQ + i * paso + paso / 2;
    const op = s.proyectado ? 0.4 : 1;
    const yi = y(Math.max(0, s.ingreso)), yg = y(s.gasto), y0 = y(0);
    if (y0 - yi > 0) p.push(`<rect x="${cx - w - 0.5}" y="${yi}" width="${w}" height="${y0 - yi}" fill="${VERDE}" fill-opacity="${op}"/>`);
    if (y0 - yg > 0) p.push(`<rect x="${cx + 0.5}" y="${yg}" width="${w}" height="${y0 - yg}" fill="${ROJO}" fill-opacity="${op}"/>`);
    pts.push(`${cx.toFixed(1)},${y(s.ingreso - s.gasto).toFixed(1)}`);
    if (i % salto === 0) p.push(`<text x="${cx}" y="${H - 5}" font-family="Roboto" font-size="6" fill="${TINTA_2}" text-anchor="middle">${esc(s.etiqueta)}</text>`);
  });
  if (pts.length > 1) p.push(`<polyline points="${pts.join(' ')}" fill="none" stroke="${AZUL}" stroke-width="1.4"/>`);
  d.serie.forEach((s, i) => {
    const cx = IZQ + i * paso + paso / 2;
    const yr = y(s.ingreso - s.gasto);
    p.push(`<circle cx="${cx}" cy="${yr}" r="1.6" fill="${AZUL}" fill-opacity="${s.proyectado ? 0.5 : 1}"/>`);
    if (!s.ingreso && !s.gasto) return;
    const o = s.proyectado ? 0.6 : 1;
    if (s.ingreso) p.push(txt(cx - w / 2 - 0.5, y(Math.max(0, s.ingreso)) - 2.5, corto(s.ingreso), '#059669', 'middle', o));
    if (s.gasto) p.push(txt(cx + w / 2 + 0.5, y(s.gasto) - 2.5, corto(s.gasto), '#e11d48', 'middle', o));
    p.push(txt(cx + 3.5, yr + 2, corto(s.ingreso - s.gasto), AZUL, 'start', o));
  });
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${p.join('')}</svg>`, width: W } as Content;
}

const BW = 220; // ancho de las barras dentro de cada tarjeta

/** Tarjeta con título, subtítulo y contenido, con fondo suave y borde fino. */
function tarjeta(titulo: string, sub: string, cuerpo: Content[]): any {
  return {
    width: '*',
    table: { widths: ['*'], body: [[{
      stack: [
        { text: titulo, bold: true, fontSize: 11, color: '#0f172a' },
        { text: sub, fontSize: 7.5, color: TINTA_2, margin: [0, 1, 0, 8] },
        ...cuerpo
      ],
      fillColor: '#f8fafc', margin: [10, 9, 10, 8]
    } as TableCell]] },
    layout: { hLineColor: () => GRIS_GRID, vLineColor: () => GRIS_GRID, hLineWidth: () => 0.8, vLineWidth: () => 0.8 }
  };
}

/** Nombre y monto en una línea; debajo, la barra. */
function itemBarra(etiqueta: string, texto: string, color: string, barra: Content): Content {
  return {
    stack: [
      { columns: [{ text: etiqueta, fontSize: 8, width: '*', color: '#1e293b' }, { text: texto, fontSize: 8, bold: true, width: 'auto', color }] },
      barra
    ],
    margin: [0, 0, 0, 5], unbreakable: true
  } as Content;
}

function barraSimple(pct: number, color: string): Content {
  return { canvas: [
    { type: 'rect', x: 0, y: 0, w: BW, h: 5, r: 2.5, color: '#e2e8f0' },
    { type: 'rect', x: 0, y: 0, w: Math.max(2, (Math.min(100, pct) / 100) * BW), h: 5, r: 2.5, color }
  ], margin: [0, 2, 0, 0] };
}

/** Barras divergentes desde el cero: ganancia a la derecha (verde), pérdida a la izquierda (rojo). */
function barrasResultado(barras: { etiqueta: string; valor: number; texto: string }[]): Content[] {
  if (!barras.length) return [{ text: 'Sin datos.', style: 'nota' }];
  const maxPos = Math.max(0, ...barras.map(b => b.valor));
  const maxNeg = Math.max(0, ...barras.map(b => -b.valor));
  const total = maxPos + maxNeg || 1;
  const cero = (maxNeg / total) * BW;
  const ganan = barras.filter(b => b.valor >= 0), pierden = barras.filter(b => b.valor < 0);
  const item = (b: { etiqueta: string; valor: number; texto: string }) => {
    const w = Math.max(2, (Math.abs(b.valor) / total) * BW);
    const x = b.valor >= 0 ? cero : cero - w;
    return itemBarra(b.etiqueta, b.texto, b.valor < 0 ? '#e11d48' : '#059669', { canvas: [
      { type: 'rect', x: 0, y: 0, w: BW, h: 5, r: 2.5, color: '#e2e8f0' },
      { type: 'rect', x, y: 0, w, h: 5, r: 2.5, color: b.valor >= 0 ? VERDE : ROJO },
      ...(cero > 0 ? [{ type: 'line', x1: cero, y1: -2, x2: cero, y2: 7, lineWidth: 1, lineColor: TINTA_2 }] : [])
    ], margin: [0, 2, 0, 0] } as Content);
  };
  const out: Content[] = ganan.map(item);
  if (pierden.length) {
    out.push({ text: 'Con pérdida', bold: true, fontSize: 8, color: TINTA_2, margin: [0, ganan.length ? 4 : 0, 0, 3] });
    out.push(...pierden.map(item));
  }
  return out;
}
