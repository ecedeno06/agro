// -----------------------------------------------------------------------------
// Términos y condiciones de uso en PDF (pdfmake): cualquier versión (vigente,
// borrador o archivada), con su estado, fechas y espacio para firmas.
// -----------------------------------------------------------------------------
import type { Content, TDocumentDefinitions } from 'pdfmake/interfaces';
import { cargarPdfMake, encabezadoPdf, ESTILOS_PDF, piePdf, MARGEN_PIE_PDF, tituloPdf, descargarPdf } from './pdfmake.util';

export interface TerminosPdf {
  version: string;
  estado: 'borrador' | 'publicada' | 'archivada';
  titulo: string;
  introduccion: string;
  secciones: { titulo: string; parrafos?: string[]; lista?: string[] }[];
  publicado_en?: string | null;
  publicado_por?: string | null;
  aceptaciones?: number;
}

const ESTADO = { publicada: 'Vigente', borrador: 'Borrador (no publicado)', archivada: 'Archivada (ya no vigente)' };

export async function descargarTerminosPdf(t: TerminosPdf): Promise<void> {
  const pdfMake = await cargarPdfMake();
  const pie = piePdf();
  const meta = [
    `Versión ${t.version} · ${ESTADO[t.estado]}`,
    t.publicado_en ? `Publicada el ${t.publicado_en}${t.publicado_por ? ' por ' + t.publicado_por : ''}` : null,
    t.estado !== 'borrador' && t.aceptaciones != null ? `Aceptada por ${t.aceptaciones} usuario(s)` : null,
  ].filter(Boolean).join(' · ');

  const contenido: Content[] = [
    encabezadoPdf({ nombre: 'AgroAzuero', subtitulo: 'Asociación de productores' }),
    tituloPdf(t.titulo),
    pie.linea,
    { text: meta, style: 'nota', alignment: 'center', margin: [0, 6, 0, 10] },
    { text: t.introduccion, fontSize: 10.5, margin: [0, 0, 0, 6], lineHeight: 1.25 },
  ];
  for (const s of t.secciones) {
    contenido.push({ text: s.titulo, style: 'seccion' });
    for (const p of s.parrafos || []) contenido.push({ text: p, fontSize: 10, margin: [0, 0, 0, 4], lineHeight: 1.25 });
    if (s.lista?.length) contenido.push({ ul: s.lista.map(l => ({ text: l, margin: [0, 0, 0, 3] })), fontSize: 10, lineHeight: 1.2, margin: [0, 0, 0, 4] });
  }
  // Constancia impresa: espacio para firmas (en la plataforma se firma escribiendo el nombre)
  contenido.push({
    margin: [0, 36, 0, 0],
    columns: [
      { stack: [{ canvas: [{ type: 'line', x1: 0, y1: 0, x2: 220, y2: 0, lineWidth: 0.6 }] }, { text: 'Nombre y firma del asociado', style: 'nota', margin: [0, 4, 0, 0] }] },
      { stack: [{ canvas: [{ type: 'line', x1: 0, y1: 0, x2: 220, y2: 0, lineWidth: 0.6 }] }, { text: 'Cédula y fecha', style: 'nota', margin: [0, 4, 0, 0] }] },
    ],
    columnGap: 30,
    unbreakable: true,
  } as Content);

  const doc: TDocumentDefinitions = {
    pageSize: 'LETTER',
    pageMargins: [40, 40, 40, MARGEN_PIE_PDF],
    info: { title: `${t.titulo} ${t.version}`, author: 'AgroAzuero' },
    ...(t.estado === 'publicada' ? {} : { watermark: { text: t.estado === 'borrador' ? 'BORRADOR' : 'ARCHIVADA', color: '#dc2626', opacity: 0.08, bold: true } }),
    content: contenido,
    footer: pie.footer,
    styles: ESTILOS_PDF,
    defaultStyle: { fontSize: 10 },
  };
  descargarPdf(pdfMake.createPdf(doc), `Terminos-y-condiciones-${t.version}${t.estado === 'borrador' ? '-BORRADOR' : ''}.pdf`);
}
