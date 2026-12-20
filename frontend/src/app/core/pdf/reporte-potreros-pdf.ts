// -----------------------------------------------------------------------------
// Informe ejecutivo de potreros (pdfmake): resumen, pastillas, hectáreas por
// estado, uso mensual, gráficos de barras, mapa de potreros y detalle (en una
// página horizontal). Gráficos dibujados con el canvas de pdfmake.
// -----------------------------------------------------------------------------
import type { Content, TableCell, TDocumentDefinitions } from 'pdfmake/interfaces';
import { cargarPdfMake, encabezadoPdf, tituloPdf, piePdf, MARGEN_PIE_PDF, ESTILOS_PDF, lineasPdf, PDF_GREY } from './pdfmake.util';

export interface DatosInformePotreros {
  alcance: string;
  filtros: { etiqueta: string; valor: string }[];
  resumen: string[];
  kpis: { etiqueta: string; valor: string; sub: string; color?: string }[];
  estados: { texto: string; color: string; ha: number; pct: number; n: number }[];
  uso: { etiqueta: string; valor: number; enCurso: boolean }[];
  graficos: { titulo: string; sub: string; barras: { etiqueta: string; pct: number; texto: string; color?: string; sub?: string }[] }[];
  mapa: { imagen: string | null; sinUbicacion: number; titulo?: string; nota?: string };
  columnas: { texto: string; num?: boolean }[];
  filas: string[][];
  demo: number;
}

const AZUL = '#257de0';
const GRIS_GRID = '#e2e8f0';
const TINTA_2 = '#64748b';
const fmt = (v: number) => new Intl.NumberFormat('es-PA', { maximumFractionDigits: 1 }).format(v || 0);

export async function verInformePotreros(d: DatosInformePotreros): Promise<void> {
  const pdfMake = await cargarPdfMake();
  const blob = await new Promise<Blob>(ok => pdfMake.createPdf(documentoPotreros(d)).getBlob((b: Blob) => ok(b)));
  const { abrirVisorPdf } = await import('./visor-pdf');
  const hoy = new Date().toISOString().slice(0, 10);
  abrirVisorPdf({ titulo: 'Informe de potreros', nombreArchivo: `Informe-de-potreros-${hoy}.pdf`, blob });
}

export function documentoPotreros(d: DatosInformePotreros): TDocumentDefinitions {
  const ANCHO = 515;
  const pie = piePdf({ etiqueta: /^mis\b/i.test(d.alcance) ? 'Asociado' : 'Preparado por' });
  const c: Content[] = [
    encabezadoPdf({ nombre: 'AgroAzuero', subtitulo: `Informe ejecutivo · ${d.alcance}` }),
    tituloPdf('Informe de potreros'),
    pie.linea
  ];
  if (d.demo) {
    c.push({
      table: { widths: ['*'], body: [[{ text: `Atención: incluye ${d.demo} registros de PRUEBA generados al azar.`, fontSize: 8.5, bold: true, color: '#92400e', fillColor: '#fef3c7', margin: [6, 5, 6, 5] }]] },
      layout: 'noBorders', margin: [0, 8, 0, 0]
    });
  }
  c.push({ text: 'Filtros aplicados', style: 'seccion' });
  c.push({
    text: d.filtros.map((f, i) => [{ text: `${f.etiqueta}: `, bold: true, color: '#334155' }, { text: f.valor + (i < d.filtros.length - 1 ? '   ·   ' : '') }]).flat(),
    fontSize: 8.5, color: '#475569'
  });
  c.push({ text: 'Resumen ejecutivo', style: 'seccion' });
  c.push({ ul: d.resumen.map(t => ({ text: t, margin: [0, 1, 0, 1] })), fontSize: 9.5, color: '#1e293b' });

  c.push({
    table: {
      widths: d.kpis.map(() => '*'),
      body: [d.kpis.map(k => ({
        stack: [
          { text: k.etiqueta.toUpperCase(), fontSize: 6.5, bold: true, color: TINTA_2 },
          { text: k.valor, fontSize: 12, bold: true, color: k.color || '#0f172a', margin: [0, 3, 0, 1] },
          { text: k.sub, fontSize: 7, color: TINTA_2 }
        ],
        fillColor: PDF_GREY, margin: [5, 6, 5, 6]
      } as TableCell))]
    },
    layout: { hLineColor: () => '#ffffff', vLineColor: () => '#ffffff', hLineWidth: () => 3, vLineWidth: () => 3 },
    margin: [0, 12, 0, 0]
  });

  // Hectáreas por estado (barra apilada + leyenda)
  c.push({ text: 'Estado de los potreros (hectáreas)', style: 'seccion' });
  const total = d.estados.reduce((s, e) => s + e.pct, 0) || 1;
  let x = 0;
  const segmentos: any[] = [];
  for (const e of d.estados) {
    const w = (e.pct / total) * ANCHO;
    if (w > 0) segmentos.push({ type: 'rect', x, y: 0, w: Math.max(1, w - 1.5), h: 14, color: e.color });
    x += w;
  }
  c.push({ canvas: segmentos.length ? segmentos : [{ type: 'rect', x: 0, y: 0, w: ANCHO, h: 14, color: '#f1f5f9' }] });
  c.push({
    columns: d.estados.map(e => ({
      width: 'auto',
      columns: [
        { canvas: [{ type: 'rect', x: 0, y: 2, w: 8, h: 8, color: e.color }], width: 11 },
        { text: `${e.texto}: ${e.n} · ${fmt(e.ha)} ha (${fmt(e.pct)} %)`, fontSize: 7.5, width: 'auto' }
      ],
      columnGap: 0
    } as any)),
    columnGap: 12, margin: [0, 5, 0, 0]
  });

  // Uso mensual
  c.push({ text: 'Uso mensual (% de hectáreas ocupadas)', style: 'seccion' });
  c.push(graficoUso(d.uso, ANCHO));
  c.push({ text: 'Calculado con las entradas y salidas de ganado registradas en cada potrero. El mes en curso va en tono claro.', style: 'nota', margin: [0, 4, 0, 0] });

  for (const g of d.graficos) {
    if (!g.barras.length) continue;
    c.push({ text: g.titulo, style: 'seccion', margin: [0, 14, 0, 2] });
    c.push({ text: g.sub, fontSize: 7.5, color: TINTA_2, margin: [0, 0, 0, 4] });
    c.push(barras(g.barras.slice(0, 15)));
    if (g.barras.length > 15) c.push({ text: `… y ${g.barras.length - 15} más (ver detalle).`, style: 'nota' });
  }

  // Mapa
  c.push({ text: d.mapa.titulo || 'Distribución geográfica de los potreros', style: 'seccion', pageBreak: 'before' });
  c.push({ text: d.mapa.nota || 'Polígonos: potreros dibujados, del color de su estado. Círculos: fincas con potreros sin dibujo. Gotas: fuentes de agua.', fontSize: 7.5, color: TINTA_2, margin: [0, 0, 0, 6] });
  if (d.mapa.imagen) c.push({ image: d.mapa.imagen, width: ANCHO });
  else c.push({ text: 'No se pudo dibujar el mapa (sin potreros ubicados o sin conexión al mapa base).', style: 'nota' });
  if (d.mapa.sinUbicacion) c.push({ text: `${d.mapa.sinUbicacion} potrero(s) sin ubicación no aparecen en el mapa.`, style: 'nota', margin: [0, 4, 0, 0] });

  // Detalle en página horizontal
  c.push({ text: 'Detalle por potrero', style: 'seccion', pageBreak: 'before', pageOrientation: 'landscape' } as any);
  c.push({
    table: {
      headerRows: 1,
      widths: d.columnas.map((_, i) => (i === 5 ? '*' : 'auto')),
      body: [
        d.columnas.map(col => ({ text: col.texto, style: 'th', fontSize: 6.5 } as TableCell)),
        ...d.filas.map((f, i) => f.map((v, j) => ({
          text: v, fontSize: 6.5, alignment: d.columnas[j].num ? 'right' : 'left', margin: [2, 1.5, 2, 1.5],
          fillColor: i % 2 ? '#f8fafc' : null, bold: j === 1
        } as TableCell)))
      ]
    },
    layout: lineasPdf
  });
  if (!d.filas.length) c.push({ text: 'Sin potreros con estos filtros.', style: 'nota' });

  return {
    pageSize: 'A4',
    pageMargins: [40, 40, 40, MARGEN_PIE_PDF],
    info: { title: 'Informe de potreros', author: 'AgroAzuero' },
    content: c,
    footer: pie.footer,
    styles: ESTILOS_PDF,
    defaultStyle: { fontSize: 9 }
  };
}

function graficoUso(serie: { etiqueta: string; valor: number; enCurso: boolean }[], ancho: number): Content {
  const EJE = 34, ALTO = 130;
  const area = ancho - EJE;
  const paso = area / Math.max(1, serie.length);
  const w = Math.max(2, Math.min(22, paso * 0.62));
  const canvas: any[] = [];
  for (const t of [0, 25, 50, 75, 100]) {
    const y = ALTO - (t / 100) * ALTO;
    canvas.push({ type: 'line', x1: 0, y1: y, x2: area, y2: y, lineWidth: 0.5, lineColor: t === 0 ? '#94a3b8' : GRIS_GRID });
  }
  serie.forEach((s, i) => {
    const h = (s.valor / 100) * ALTO;
    if (h > 0) canvas.push({ type: 'rect', x: i * paso + (paso - w) / 2, y: ALTO - h, w, h, r: Math.min(2, w / 2), color: s.enCurso ? '#7fb2ee' : AZUL });
  });
  const salto = ALTO / 4;
  const ejeY: any = { width: EJE, stack: [100, 75, 50, 25, 0].map((t, i) => ({ text: `${t} %`, fontSize: 6.5, color: TINTA_2, alignment: 'right', margin: [0, i === 0 ? -3 : salto - 7.8, 5, 0] })) };
  const k = Math.max(1, Math.ceil(28 / paso));
  const celdas: any[] = [];
  for (let i = 0; i < serie.length; i += k) {
    celdas.push({ text: serie[i].etiqueta, fontSize: 6, color: TINTA_2, noWrap: true, width: Math.min(k, serie.length - i) * paso, margin: [Math.max(0, (paso - w) / 2 - 2), 0, 0, 0] });
  }
  return { stack: [{ columns: [ejeY, { canvas, width: area }], columnGap: 0 }, { columns: celdas, columnGap: 0, margin: [EJE, 3, 0, 0] } as any], unbreakable: true };
}

function barras(l: { etiqueta: string; pct: number; texto: string; color?: string; sub?: string }[]): Content {
  const AB = 200;
  return {
    table: {
      widths: [160, AB, '*'],
      body: l.map(b => [
        { text: b.etiqueta, fontSize: 8, margin: [0, 2, 4, 2] },
        { canvas: [
          { type: 'rect', x: 0, y: 3, w: AB, h: 8, color: '#f1f5f9' },
          { type: 'rect', x: 0, y: 3, w: Math.max(1.5, (Math.min(100, b.pct) / 100) * AB), h: 8, r: 2, color: b.color || AZUL }
        ] },
        { stack: [{ text: b.texto, fontSize: 8, bold: true }, ...(b.sub ? [{ text: b.sub, fontSize: 6.5, color: TINTA_2 }] : [])], alignment: 'right', margin: [4, 1, 0, 1] }
      ] as TableCell[])
    },
    layout: 'noBorders'
  };
}
