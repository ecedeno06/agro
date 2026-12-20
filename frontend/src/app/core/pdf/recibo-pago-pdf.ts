// -----------------------------------------------------------------------------
// Recibo de pago de cuota (PDF con pdfmake). Lo usan Tesoreria y Mis Cuotas.
// -----------------------------------------------------------------------------
import type { Content, TableCell, TDocumentDefinitions } from 'pdfmake/interfaces';
import { cargarPdfMake, encabezadoPdf, ESTILOS_PDF, lineasPdf, piePdf, MARGEN_PIE_PDF, PDF_GREY, PDF_LIGHT, PDF_PRIMARY, PDF_ROJO, tituloPdf } from './pdfmake.util';
import { montoEnLetras } from './numero-letras';

export interface DatosRecibo {
  id_pago: number;
  monto: number;
  fecha_pago: string;
  metodo: string;          // ya en texto ("Efectivo", "Transferencia bancaria"...)
  referencia: string | null;
  canal: string;           // ya en texto
  estado: string;          // codigo: aprobado | por_verificar | rechazado | anulado
  estadoTexto: string;
  observaciones: string | null;
  motivo: string | null;
  asociado: string;
  email: string | null;
  capitulo: string;
  revisor: string | null;
  aplicado: { periodo: string; monto: number }[];
  a_favor: number;
}

const dinero = (n: number) => 'B/. ' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fechaLarga = (iso: string) => {
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('es-PA', { day: '2-digit', month: 'long', year: 'numeric' });
};

export function numeroRecibo(id: number): string {
  return 'R-' + String(id).padStart(6, '0');
}

export async function descargarReciboPago(d: DatosRecibo): Promise<void> {
  const pdfMake = await cargarPdfMake();
  pdfMake.createPdf(documento(d)).download(`Recibo-${numeroRecibo(d.id_pago)}.pdf`);
}

/** PDF del recibo como data URL (data:application/pdf;base64,...) para guardarlo. */
export async function reciboBase64(d: DatosRecibo): Promise<string> {
  const pdfMake = await cargarPdfMake();
  return new Promise<string>(ok => pdfMake.createPdf(documento(d)).getBase64((b64: string) => ok('data:application/pdf;base64,' + b64)));
}

/** Descarga un recibo ya guardado (data URL). */
export function descargarDataUrl(dataUrl: string, nombre: string): void {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = nombre;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

function documento(d: DatosRecibo): TDocumentDefinitions {
  const valido = d.estado === 'aprobado';
  const pie = piePdf();
  const fila = (l: string, v: string, extra: Partial<TableCell> = {}): TableCell[] =>
    [{ text: l, style: 'label', fillColor: PDF_GREY }, { text: v || '—', style: 'valor', ...extra } as TableCell];
  const th = (t: string): TableCell => ({ text: t, style: 'th' });

  const contenido: Content[] = [
    encabezadoPdf({ nombre: 'AgroAzuero', subtitulo: d.capitulo }),
    tituloPdf('Recibo de pago de cuota'),
    pie.linea,
    {
      columns: [
        { text: [{ text: 'Recibo N.º ', color: 'grey' }, { text: numeroRecibo(d.id_pago), bold: true }], fontSize: 11 },
        { text: [{ text: 'Fecha del pago: ', color: 'grey' }, { text: fechaLarga(d.fecha_pago), bold: true }], fontSize: 11, alignment: 'right' },
      ],
      margin: [0, 10, 0, 10],
    },
    {
      table: {
        widths: ['*'],
        body: [[{
          stack: [
            { text: 'MONTO RECIBIDO', fontSize: 8, bold: true, color: PDF_PRIMARY },
            { text: dinero(d.monto), fontSize: 22, bold: true, color: PDF_PRIMARY, margin: [0, 2, 0, 2] },
            { text: montoEnLetras(d.monto), fontSize: 8.5, italics: true },
          ],
          fillColor: PDF_LIGHT, margin: [10, 8, 10, 8],
        }]],
      },
      layout: 'noBorders',
    },
    { text: 'Datos del pago', style: 'seccion' },
    {
      table: {
        widths: [110, '*'],
        body: [
          fila('Recibimos de', d.asociado, { bold: true }),
          fila('Correo', d.email || ''),
          fila('Capítulo', d.capitulo),
          fila('Concepto', 'Pago de cuotas de asociado'),
          fila('Método de pago', d.metodo),
          fila('Referencia', d.referencia || ''),
          fila('Canal', d.canal),
          fila('Estado', d.estadoTexto, valido ? { bold: true, color: PDF_PRIMARY } : { bold: true, color: PDF_ROJO }),
          ...(d.motivo ? [fila('Motivo', d.motivo, { color: PDF_ROJO })] : []),
          ...(d.observaciones ? [fila('Observaciones', d.observaciones)] : []),
        ],
      },
      layout: lineasPdf,
    },
  ];

  if (valido) {
    contenido.push(
      { text: 'Cuotas cubiertas con este pago', style: 'seccion' },
      d.aplicado.length || d.a_favor
        ? {
            table: {
              headerRows: 1,
              widths: ['*', 110],
              body: [
                [th('Cuota (mes)'), th('Monto aplicado')],
                ...d.aplicado.map((a): TableCell[] => [{ text: a.periodo, style: 'td' }, { text: dinero(a.monto), style: 'tdDerecha' }]),
                ...(d.a_favor ? [[{ text: 'Saldo a favor', style: 'td', italics: true }, { text: dinero(d.a_favor), style: 'tdDerecha' }] as TableCell[]] : []),
                [{ text: 'TOTAL', style: 'td', bold: true, fillColor: PDF_LIGHT }, { text: dinero(d.monto), style: 'tdDerecha', bold: true, fillColor: PDF_LIGHT }],
              ],
            },
            layout: lineasPdf,
          }
        : { text: 'El pago no se aplicó a ninguna cuota.', style: 'nota' },
      { text: 'El pago se aplica primero a la cuota más antigua pendiente; lo que sobra cubre los meses siguientes.', style: 'nota', margin: [0, 4, 0, 0] },
    );
  } else {
    contenido.push({ text: d.estado === 'por_verificar' ? 'Pago pendiente de verificación: este documento no es un recibo válido hasta que tesorería lo apruebe.' : 'Este pago fue ' + d.estadoTexto.toLowerCase() + ' y no cubre ninguna cuota.', color: PDF_ROJO, bold: true, fontSize: 9.5, margin: [0, 14, 0, 0] });
  }

  contenido.push({
    columns: [
      { width: '*', text: '' },
      { width: 220, stack: [
        { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 220, y2: 0, lineWidth: 0.7, lineColor: '#555' }], margin: [0, 50, 0, 4] },
        { text: d.revisor || 'Tesorería', alignment: 'center', fontSize: 9, bold: true },
        { text: 'Tesorería · ' + d.capitulo, alignment: 'center', fontSize: 8, color: 'grey' },
      ] },
      { width: '*', text: '' },
    ],
  });

  return {
    pageSize: 'LETTER',
    pageMargins: [40, 36, 40, MARGEN_PIE_PDF],
    info: { title: `Recibo ${numeroRecibo(d.id_pago)}`, author: 'AgroAzuero' },
    ...(valido ? {} : { watermark: { text: d.estadoTexto.toUpperCase(), color: PDF_ROJO, opacity: 0.12, bold: true } }),
    content: contenido,
    footer: pie.footer,
    styles: ESTILOS_PDF,
    defaultStyle: { fontSize: 9.5 },
  };
}

/** Abre un PDF guardado (data URL base64) en el visor de la app. */
export async function verDataUrlPdf(dataUrl: string, nombre: string): Promise<void> {
  const { abrirVisorPdf } = await import('./visor-pdf');
  const blob = await (await fetch(dataUrl)).blob();
  abrirVisorPdf({ titulo: nombre.replace(/\.pdf$/i, ''), nombreArchivo: nombre, blob: new Blob([blob], { type: 'application/pdf' }) });
}

/** Genera el recibo y lo abre en el visor (sin descargarlo). */
export async function verReciboPago(d: DatosRecibo): Promise<void> {
  await verDataUrlPdf(await reciboBase64(d), `Recibo-${numeroRecibo(d.id_pago)}.pdf`);
}
