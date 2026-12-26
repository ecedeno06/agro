// -----------------------------------------------------------------------------
// Informe de lechería (pdfmake): resumen ejecutivo, indicadores, ordeño por día,
// a dónde fue la leche, gastos por tipo y resultados por finca (página horizontal).
// Gráficos dibujados con el canvas de pdfmake.
// -----------------------------------------------------------------------------
import type { Content, TableCell, TDocumentDefinitions } from 'pdfmake/interfaces';
import { cargarPdfMake, encabezadoPdf, tituloPdf, piePdf, MARGEN_PIE_PDF, ESTILOS_PDF, lineasPdf, PDF_GREY } from './pdfmake.util';

export interface DatosInformeLecheria {
  alcance: string;
  propio: boolean;
  periodo: string;
  nombreArchivo: string;
  filtros: { etiqueta: string; valor: string }[];
  resumen: string[];
  kpis: { etiqueta: string; valor: string; sub: string; color?: string }[];
  dias: { etiqueta: string; litros: number }[];
  maxDia: number;
  destinos: { texto: string; color: string; litros: string; pct: number }[];
  existencia: string;
  gastos: { etiqueta: string; pct: number; texto: string }[];
  totalGastos: string;
  columnas: { texto: string; num?: boolean }[];
  filas: { celdas: string[]; colores?: (string | null)[] }[];
  totales: string[];
  /** Calidad de la leche por pago (L5); null si no hay. */
  calidad?: { columnas: string[]; filas: { celdas: string[]; colores?: (string | null)[] }[]; promedio: string[] } | null;
  /** Producción por vaca (L8): resumen y, solo para el dueño, la tabla de cada vaca. */
  vacas?: { resumen: string[]; columnas: string[]; filas: { celdas: string[]; colores?: (string | null)[] }[] } | null;
  notas: string[];
}

const AZUL = '#257de0';
const GRIS_GRID = '#e2e8f0';
const TINTA_2 = '#64748b';

/** Genera el informe y lo abre en el visor (Descargar, Imprimir, Cerrar). */
export async function verInformeLecheria(d: DatosInformeLecheria): Promise<void> {
  const pdfMake = await cargarPdfMake();
  const blob = await new Promise<Blob>(ok => pdfMake.createPdf(documentoLecheria(d)).getBlob((b: Blob) => ok(b)));
  const { abrirVisorPdf } = await import('./visor-pdf');
  abrirVisorPdf({ titulo: 'Informe de lechería', nombreArchivo: d.nombreArchivo, blob });
}

export function documentoLecheria(d: DatosInformeLecheria): TDocumentDefinitions {
  const ANCHO = 515;
  const pie = piePdf({ etiqueta: d.propio ? 'Asociado' : 'Preparado por' });
  const c: Content[] = [
    encabezadoPdf({ nombre: 'AgroAzuero', subtitulo: `Informe ejecutivo · ${d.alcance}` }),
    tituloPdf('Informe de lechería'),
    { text: `Producción, ventas, gastos y merma de la leche · ${d.periodo}`, fontSize: 10, bold: true, color: '#0f172a', margin: [0, 6, 0, 0] },
    pie.linea
  ];

  c.push({ text: 'Filtros aplicados', style: 'seccion' });
  c.push({
    text: d.filtros.map((f, i) => [{ text: `${f.etiqueta}: `, bold: true, color: '#334155' }, { text: f.valor + (i < d.filtros.length - 1 ? '   ·   ' : '') }]).flat(),
    fontSize: 8.5, color: '#475569'
  });

  c.push({ text: 'Resumen ejecutivo', style: 'seccion' });
  c.push({ ul: d.resumen.map(t => ({ text: t, margin: [0, 1, 0, 1] })), fontSize: 9.5, color: '#1e293b' });

  // Indicadores: dos filas de tres
  for (let i = 0; i < d.kpis.length; i += 3) {
    const fila = d.kpis.slice(i, i + 3);
    c.push({
      table: {
        widths: ['*', '*', '*'],
        body: [fila.map(k => ({
          stack: [
            { text: k.etiqueta.toUpperCase(), fontSize: 6.5, bold: true, color: TINTA_2 },
            { text: k.valor, fontSize: 13, bold: true, color: k.color || '#0f172a', margin: [0, 3, 0, 1] },
            { text: k.sub, fontSize: 7, color: TINTA_2 }
          ],
          fillColor: PDF_GREY, margin: [6, 6, 6, 6]
        } as TableCell))]
      },
      layout: { hLineColor: () => '#ffffff', vLineColor: () => '#ffffff', hLineWidth: () => 3, vLineWidth: () => 3 },
      margin: [0, i === 0 ? 12 : 0, 0, 0]
    });
  }

  // Ordeño por día
  c.push({ text: 'Ordeño por día (litros)', style: 'seccion' });
  if (d.maxDia > 0) c.push(graficoDias(d.dias, d.maxDia, ANCHO));
  else c.push({ text: 'No hay ordeño anotado en este período.', style: 'nota' });

  // A dónde fue la leche
  c.push({ text: '¿A dónde fue la leche?', style: 'seccion' });
  const total = d.destinos.reduce((s, e) => s + e.pct, 0);
  if (total > 0) {
    let x = 0;
    const seg: any[] = [];
    for (const e of d.destinos) {
      const w = (e.pct / total) * ANCHO;
      if (w > 0) seg.push({ type: 'rect', x, y: 0, w: Math.max(1, w - 1.5), h: 14, color: e.color });
      x += w;
    }
    c.push({ canvas: seg });
  }
  c.push({
    table: {
      widths: [10, '*', 'auto', 'auto'],
      body: d.destinos.map(e => [
        { canvas: [{ type: 'rect', x: 0, y: 2, w: 8, h: 8, color: e.color }] },
        { text: e.texto, fontSize: 8.5 },
        { text: e.litros, fontSize: 8.5, bold: true, alignment: 'right' },
        { text: `${e.pct.toLocaleString('es-PA', { maximumFractionDigits: 1 })} %`, fontSize: 8, color: TINTA_2, alignment: 'right' }
      ] as TableCell[])
    },
    layout: 'noBorders', margin: [0, 6, 0, 0], unbreakable: true
  } as any);
  c.push({ text: `Existencia hoy: ${d.existencia}.`, style: 'nota', margin: [0, 3, 0, 0] });

  // Gastos por tipo
  c.push({ text: `Gastos por tipo · ${d.totalGastos}`, style: 'seccion' });
  if (d.gastos.length) c.push(barras(d.gastos));
  else c.push({ text: 'No hay gastos de la leche en este período.', style: 'nota' });

  // Resultados por finca, en página horizontal
  c.push({ text: 'Resultados por finca', style: 'seccion', pageBreak: 'before', pageOrientation: 'landscape' } as any);
  const nombreCol = d.columnas.findIndex(x => x.texto === 'Producto');
  c.push({
    table: {
      headerRows: 1,
      widths: d.columnas.map((_, i) => (i === nombreCol ? '*' : 'auto')),
      body: [
        d.columnas.map(col => ({ text: col.texto, style: 'th', fontSize: 7 } as TableCell)),
        ...d.filas.map((f, i) => f.celdas.map((v, j) => ({
          text: v, fontSize: 7, alignment: d.columnas[j].num ? 'right' : 'left', margin: [2, 2, 2, 2],
          fillColor: i % 2 ? '#f8fafc' : null, bold: j === 0, color: f.colores?.[j] || undefined
        } as TableCell))),
        d.totales.map((v, j) => ({ text: v, fontSize: 7, bold: true, alignment: d.columnas[j].num ? 'right' : 'left', margin: [2, 3, 2, 3], fillColor: '#e2e8f0' } as TableCell))
      ]
    },
    layout: lineasPdf
  });
  if (d.calidad?.filas.length) {
    const q = d.calidad;
    c.push({ text: 'Calidad de la leche', style: 'seccion', margin: [0, 12, 0, 4] } as any);
    c.push({
      table: {
        headerRows: 1,
        widths: q.columnas.map((_, i) => (i === 1 ? '*' : 'auto')),
        body: [
          q.columnas.map(col => ({ text: col, style: 'th', fontSize: 7 } as TableCell)),
          ...q.filas.map((f, i) => f.celdas.map((v, j) => ({
            text: v, fontSize: 7, alignment: j >= 2 ? 'right' : 'left', margin: [2, 2, 2, 2], fillColor: i % 2 ? '#f8fafc' : null, color: f.colores?.[j] || undefined
          } as TableCell))),
          q.promedio.map((v, j) => ({ text: v, fontSize: 7, bold: true, alignment: j >= 2 ? 'right' : 'left', margin: [2, 3, 2, 3], fillColor: '#e2e8f0' } as TableCell))
        ]
      },
      layout: lineasPdf
    });
  }
  if (d.vacas && (d.vacas.resumen.length || d.vacas.filas.length)) {
    const v = d.vacas;
    c.push({ text: 'Producción por vaca', style: 'seccion', margin: [0, 12, 0, 4] } as any);
    if (v.resumen.length) c.push({ ul: v.resumen.map(t => ({ text: t })), fontSize: 8, margin: [0, 0, 0, 4] } as any);
    if (v.filas.length) {
      c.push({
        table: {
          headerRows: 1,
          widths: v.columnas.map((_, i) => (i === 0 ? '*' : 'auto')),
          body: [
            v.columnas.map(col => ({ text: col, style: 'th', fontSize: 7 } as TableCell)),
            ...v.filas.map((f, i) => f.celdas.map((x, j) => ({
              text: x, fontSize: 7, alignment: j >= 2 ? 'right' : 'left', margin: [2, 2, 2, 2], fillColor: i % 2 ? '#f8fafc' : null, color: f.colores?.[j] || undefined
            } as TableCell)))
          ]
        },
        layout: lineasPdf
      });
    }
  }
  c.push({ ul: d.notas.map(t => ({ text: t })), style: 'nota', margin: [0, 8, 0, 0] });

  return {
    pageSize: 'A4',
    pageMargins: [40, 40, 40, MARGEN_PIE_PDF],
    info: { title: 'Informe de lechería', author: 'AgroAzuero' },
    content: c,
    footer: pie.footer,
    styles: ESTILOS_PDF,
    defaultStyle: { fontSize: 9 }
  };
}

/** Una barra por día, con eje de litros y fechas espaciadas. */
function graficoDias(serie: { etiqueta: string; litros: number }[], max: number, ancho: number): Content {
  const EJE = 40, ALTO = 120;
  const area = ancho - EJE;
  const paso = area / Math.max(1, serie.length);
  const w = Math.max(1, Math.min(16, paso * 0.7));
  const tope = escala(max);
  const canvas: any[] = [];
  for (let t = 0; t <= 4; t++) {
    const y = ALTO - (t / 4) * ALTO;
    canvas.push({ type: 'line', x1: 0, y1: y, x2: area, y2: y, lineWidth: 0.5, lineColor: t === 0 ? '#94a3b8' : GRIS_GRID });
  }
  serie.forEach((s, i) => {
    const h = (s.litros / tope) * ALTO;
    if (h > 0) canvas.push({ type: 'rect', x: i * paso + (paso - w) / 2, y: ALTO - h, w, h, r: Math.min(1.5, w / 2), color: AZUL });
  });
  const salto = ALTO / 4;
  const ejeY: any = {
    width: EJE,
    stack: [4, 3, 2, 1, 0].map((t, i) => ({ text: `${Math.round((tope * t) / 4).toLocaleString('es-PA')} l`, fontSize: 6.5, color: TINTA_2, alignment: 'right', margin: [0, i === 0 ? -3 : salto - 7.8, 5, 0] }))
  };
  const k = Math.max(1, Math.ceil(34 / paso));
  const celdas: any[] = [];
  for (let i = 0; i < serie.length; i += k) {
    celdas.push({ text: serie[i].etiqueta, fontSize: 6, color: TINTA_2, noWrap: true, width: Math.min(k, serie.length - i) * paso });
  }
  return { stack: [{ columns: [ejeY, { canvas, width: area }], columnGap: 0 }, { columns: celdas, columnGap: 0, margin: [EJE, 3, 0, 0] } as any], unbreakable: true };
}

/** Tope redondo del eje (1, 2 o 5 × 10^n) por encima del máximo. */
function escala(max: number): number {
  const p = Math.pow(10, Math.floor(Math.log10(Math.max(1, max))));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= max) return m * p;
  return 10 * p;
}

function barras(l: { etiqueta: string; pct: number; texto: string }[]): Content {
  const AB = 220;
  return {
    table: {
      widths: [170, AB, '*'],
      body: l.map(b => [
        { text: b.etiqueta, fontSize: 8, margin: [0, 2, 4, 2] },
        { canvas: [
          { type: 'rect', x: 0, y: 3, w: AB, h: 8, color: '#f1f5f9' },
          { type: 'rect', x: 0, y: 3, w: Math.max(1.5, (Math.min(100, b.pct) / 100) * AB), h: 8, r: 2, color: AZUL }
        ] },
        { text: b.texto, fontSize: 8, bold: true, alignment: 'right', margin: [4, 2, 0, 2] }
      ] as TableCell[])
    },
    layout: 'noBorders'
  };
}
