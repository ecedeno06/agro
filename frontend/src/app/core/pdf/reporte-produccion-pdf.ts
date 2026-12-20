// -----------------------------------------------------------------------------
// Informe ejecutivo del Reporte de producción (pdfmake): resumen, pastillas,
// gráfico mensual con proyección, gráficos por tipo/producto/sector y detalle.
// Los gráficos se dibujan con el canvas de pdfmake (sin imágenes). Roboto no
// trae flechas (▲▼→): se usan textos y formas.
// -----------------------------------------------------------------------------
import type { Content, TableCell, TDocumentDefinitions } from 'pdfmake/interfaces';
import { cargarPdfMake, encabezadoPdf, tituloPdf, piePdf, MARGEN_PIE_PDF, ESTILOS_PDF, lineasPdf, PDF_PRIMARY, PDF_GREY } from './pdfmake.util';

export interface DatosInformeProduccion {
  /** Título del informe (por defecto "Informe de producción"). */
  titulo?: string;
  /** Nota bajo el gráfico mensual (por defecto explica la proyección de producción). */
  notaSerie?: string;
  alcance: string;
  filtros: { etiqueta: string; valor: string }[];
  resumen: string[];
  kpis: { etiqueta: string; valor: string; sub: string; color?: string }[];
  medida: string;
  serie: { etiqueta: string; valor: number; proyectado: boolean; enCurso: boolean }[];
  ticks: { valor: number; texto: string }[];
  horizonte: number;
  graficos: { titulo: string; sub: string; barras: { etiqueta: string; pct: number; texto: string }[] }[];
  columnas: { texto: string; num?: boolean }[];
  filas: string[][];
  demo: number;
  /** Título de la tabla de detalle. */
  tituloDetalle?: string;
  /** Mapa de calor (imagen PNG) y ranking por finca. */
  mapa?: { imagen: string | null; titulo: string; ranking: { finca: string; sector: string; texto: string }[]; sinUbicacion: number };
}

const AZUL = '#257de0';
const AZUL_CLARO = '#bcd8f7';
const GRIS_GRID = '#e2e8f0';
const TINTA_2 = '#64748b';

/** Abre el informe en el visor de PDF de la app (descargar, imprimir, compartir). */
export async function verInformeProduccion(d: DatosInformeProduccion): Promise<void> {
  const pdfMake = await cargarPdfMake();
  const blob = await new Promise<Blob>(ok => pdfMake.createPdf(documento(d)).getBlob((b: Blob) => ok(b)));
  const { abrirVisorPdf } = await import('./visor-pdf');
  const hoy = new Date().toISOString().slice(0, 10);
  const titulo = d.titulo || 'Informe de producción';
  abrirVisorPdf({ titulo, nombreArchivo: `${titulo.replace(/s+/g, '-')}-${hoy}.pdf`, blob });
}

export function documento(d: DatosInformeProduccion): TDocumentDefinitions {
  const ANCHO = 515; // A4 vertical con márgenes de 40
  const pie = piePdf({ etiqueta: /^mis\b/i.test(d.alcance) ? 'Asociado' : 'Preparado por' });
  const contenido: Content[] = [
    encabezadoPdf({ nombre: 'AgroAzuero', subtitulo: `Informe ejecutivo · ${d.alcance}` }),
    tituloPdf(d.titulo || 'Informe de producción'),
    pie.linea,
  ];

  if (d.demo) {
    contenido.push({
      table: { widths: ['*'], body: [[{ text: `Atención: incluye ${d.demo} registros de PRUEBA generados al azar; no representan producción real.`, fontSize: 8.5, bold: true, color: '#92400e', fillColor: '#fef3c7', margin: [6, 5, 6, 5] }]] },
      layout: 'noBorders', margin: [0, 8, 0, 0]
    });
  }

  // Filtros aplicados
  contenido.push({ text: 'Filtros aplicados', style: 'seccion' });
  contenido.push({
    text: d.filtros.map((f, i) => [{ text: `${f.etiqueta}: `, bold: true, color: '#334155' }, { text: f.valor + (i < d.filtros.length - 1 ? '   ·   ' : '') }]).flat(),
    fontSize: 8.5, color: '#475569'
  });

  // Resumen ejecutivo
  contenido.push({ text: 'Resumen ejecutivo', style: 'seccion' });
  contenido.push({ ul: d.resumen.map(t => ({ text: t, margin: [0, 1, 0, 1] })), fontSize: 9.5, color: '#1e293b' });

  // Pastillas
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

  // Gráfico mensual
  contenido.push({ text: `Producción mensual y proyección (${d.medida})`, style: 'seccion' });
  contenido.push(graficoMensual(d, ANCHO));
  contenido.push({
    columns: [
      { canvas: [{ type: 'rect', x: 0, y: 2, w: 9, h: 7, color: AZUL }], width: 12 },
      { text: 'Registrado', fontSize: 7.5, width: 'auto', margin: [0, 0, 12, 0] },
      { canvas: [{ type: 'rect', x: 0, y: 2, w: 9, h: 7, color: AZUL_CLARO, lineColor: AZUL, dash: { length: 2 } }], width: 12 },
      { text: `Proyectado (${d.horizonte} meses, tendencia lineal)`, fontSize: 7.5, width: 'auto' }
    ],
    margin: [40, 4, 0, 0]
  });
  contenido.push({ text: d.notaSerie || 'La proyección sigue la tendencia lineal de los meses completos desde el primer mes con producción; el mes en curso no se usa porque está incompleto.', style: 'nota', margin: [0, 4, 0, 0] });

  // Gráficos de barras horizontales
  for (const g of d.graficos) {
    contenido.push({ text: g.titulo, style: 'seccion', margin: [0, 14, 0, 2] });
    contenido.push({ text: g.sub, fontSize: 7.5, color: TINTA_2, margin: [0, 0, 0, 4] });
    contenido.push(barrasHorizontales(g.barras.slice(0, 15)));
    if (g.barras.length > 15) contenido.push({ text: `… y ${g.barras.length - 15} más (ver detalle).`, style: 'nota' });
  }

  // Mapa de calor
  if (d.mapa) {
    contenido.push({ text: d.mapa.titulo, style: 'seccion', pageBreak: 'before' });
    contenido.push({ text: 'Según los filtros aplicados. Cada foco es una finca (o varias cercanas); el color y el tamaño crecen con la cantidad.', fontSize: 7.5, color: TINTA_2, margin: [0, 0, 0, 6] });
    if (d.mapa.imagen) contenido.push({ image: d.mapa.imagen, width: ANCHO });
    else contenido.push({ text: 'No se pudo dibujar el mapa (sin fincas ubicadas o sin conexión al mapa base).', style: 'nota' });
    if (d.mapa.sinUbicacion) contenido.push({ text: `${d.mapa.sinUbicacion} finca(s) con datos no tienen ubicación en el mapa y no aparecen.`, style: 'nota', margin: [0, 4, 0, 0] });
    if (d.mapa.ranking.length) {
      contenido.push({ text: 'Ranking por finca', style: 'seccion', margin: [0, 12, 0, 4] });
      contenido.push({
        table: {
          headerRows: 1,
          widths: [18, '*', '*', 'auto'],
          body: [
            ['#', 'Finca', 'Sector', 'Total'].map(t => ({ text: t, style: 'th', fontSize: 7 } as TableCell)),
            ...d.mapa.ranking.slice(0, 25).map((r, i) => [
              { text: String(i + 1), fontSize: 7.5, alignment: 'center', margin: [2, 2, 2, 2] },
              { text: r.finca, fontSize: 7.5, bold: true, margin: [3, 2, 3, 2] },
              { text: r.sector, fontSize: 7.5, margin: [3, 2, 3, 2] },
              { text: r.texto, fontSize: 7.5, alignment: 'right', margin: [3, 2, 3, 2] }
            ] as TableCell[])
          ]
        },
        layout: lineasPdf
      });
      if (d.mapa.ranking.length > 25) contenido.push({ text: `… y ${d.mapa.ranking.length - 25} finca(s) más.`, style: 'nota' });
    }
  }

  // Detalle
  contenido.push({ text: d.tituloDetalle || 'Detalle por producto y sector', style: 'seccion', pageBreak: 'before' });
  contenido.push({
    table: {
      headerRows: 1,
      widths: d.columnas.map((c, i) => (i === 0 || (i === 2 && d.columnas.length <= 10) ? '*' : 'auto')),
      body: [
        d.columnas.map(c => ({ text: c.texto, style: 'th', fontSize: 7 } as TableCell)),
        ...d.filas.map((f, i) => f.map((v, j) => ({
          text: v, fontSize: 7.5, alignment: d.columnas[j].num ? 'right' : 'left', margin: [3, 2, 3, 2],
          fillColor: i % 2 ? '#f8fafc' : null, bold: j === 0
        } as TableCell)))
      ]
    },
    layout: lineasPdf
  });
  if (!d.filas.length) contenido.push({ text: 'Sin datos con estos filtros.', style: 'nota' });

  return {
    pageSize: 'A4',
    pageMargins: [40, 40, 40, MARGEN_PIE_PDF],
    info: { title: d.titulo || 'Informe de producción', author: 'AgroAzuero' },
    content: contenido,
    footer: pie.footer,
    styles: ESTILOS_PDF,
    defaultStyle: { fontSize: 9 }
  };
}

/** Columnas verticales: registradas (azul), mes en curso (azul claro), proyectadas (claro con borde punteado). */
function graficoMensual(d: DatosInformeProduccion, ancho: number): Content {
  const EJE = 46, ALTO = 170;
  const anchoArea = ancho - EJE;
  const max = d.ticks[d.ticks.length - 1]?.valor || 1;
  const n = Math.max(1, d.serie.length);
  const paso = anchoArea / n;
  const w = Math.max(2, Math.min(22, paso * 0.62));
  const canvas: any[] = [];
  d.ticks.forEach(t => {
    const y = ALTO - (t.valor / max) * ALTO;
    canvas.push({ type: 'line', x1: 0, y1: y, x2: anchoArea, y2: y, lineWidth: 0.5, lineColor: t.valor === 0 ? '#94a3b8' : GRIS_GRID });
  });
  const iCorte = d.serie.findIndex(s => s.proyectado);
  if (iCorte >= 0) {
    canvas.push({ type: 'line', x1: iCorte * paso, y1: 0, x2: iCorte * paso, y2: ALTO, lineWidth: 0.8, lineColor: TINTA_2, dash: { length: 3, space: 2 } });
  }
  d.serie.forEach((s, i) => {
    const h = (s.valor / max) * ALTO;
    if (h <= 0) return;
    const x = i * paso + (paso - w) / 2;
    if (s.proyectado) canvas.push({ type: 'rect', x, y: ALTO - h, w, h, color: AZUL_CLARO, lineColor: AZUL, lineWidth: 0.8, dash: { length: 2 } });
    else canvas.push({ type: 'rect', x, y: ALTO - h, w, h, r: Math.min(2, w / 2), color: s.enCurso ? '#7fb2ee' : AZUL });
  });

  // Etiquetas del eje Y (de arriba hacia abajo), espaciadas a mano
  const ticksDesc = [...d.ticks].reverse();
  const salto = ALTO / Math.max(1, ticksDesc.length - 1);
  const ejeY: any = {
    width: EJE,
    stack: ticksDesc.map((t, i) => ({ text: t.texto, fontSize: 6.5, color: TINTA_2, alignment: 'right', margin: [0, i === 0 ? -3 : salto - 7.8, 6, 0] }))
  };
  // Etiquetas del eje X: una cada k meses, en una sola línea (cada celda ocupa k columnas)
  const k = Math.max(1, Math.ceil(28 / paso));
  const celdas: any[] = [];
  for (let i = 0; i < d.serie.length; i += k) {
    celdas.push({ text: d.serie[i].etiqueta, fontSize: 6, color: TINTA_2, noWrap: true, width: Math.min(k, d.serie.length - i) * paso, margin: [Math.max(0, (paso - w) / 2 - 2), 0, 0, 0] });
  }
  const ejeX: any = { columns: celdas, columnGap: 0, margin: [EJE, 3, 0, 0] };
  return { stack: [{ columns: [ejeY, { canvas, width: anchoArea }], columnGap: 0 }, ejeX], unbreakable: true };
}

function barrasHorizontales(barras: { etiqueta: string; pct: number; texto: string }[]): Content {
  const ANCHO_BARRA = 230;
  if (!barras.length) return { text: 'Sin datos.', style: 'nota' };
  return {
    table: {
      widths: [150, ANCHO_BARRA, '*'],
      body: barras.map(b => [
        { text: b.etiqueta, fontSize: 8, margin: [0, 2, 4, 2] },
        { canvas: [
          { type: 'rect', x: 0, y: 3, w: ANCHO_BARRA, h: 8, color: '#f1f5f9' },
          { type: 'rect', x: 0, y: 3, w: Math.max(1.5, (b.pct / 100) * ANCHO_BARRA), h: 8, r: 2, color: AZUL }
        ] },
        { text: b.texto, fontSize: 8, alignment: 'right', bold: true, margin: [4, 2, 0, 2] }
      ] as TableCell[])
    },
    layout: 'noBorders'
  };
}

export { PDF_PRIMARY };
