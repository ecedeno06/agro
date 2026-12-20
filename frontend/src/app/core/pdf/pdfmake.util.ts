// -----------------------------------------------------------------------------
// Comun a los PDF (pdfmake, mismo patron que el proyecto ISE): carga diferida
// de pdfmake y sus fuentes, paleta de AgroAzuero, encabezado y estilos base.
// -----------------------------------------------------------------------------
import type { Content, Style } from 'pdfmake/interfaces';

// pdfmake y sus fuentes se cargan solo al generar el primer PDF (no pesan en la app).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let pdfMakeCache: any = null;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function cargarPdfMake(): Promise<any> {
  if (pdfMakeCache) return pdfMakeCache;
  const [pdfMakeModule, pdfFontsModule] = await Promise.all([
    import('pdfmake/build/pdfmake'),
    import('pdfmake/build/vfs_fonts'),
  ]);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pdfMake = (pdfMakeModule as any).default ?? pdfMakeModule;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pdfFonts = (pdfFontsModule as any).default ?? pdfFontsModule;
  pdfMake.vfs = pdfFonts.pdfMake?.vfs ?? pdfFonts;
  pdfMakeCache = pdfMake;
  return pdfMake;
}

// Paleta de AgroAzuero.
export const PDF_PRIMARY = '#0F766E';
export const PDF_LIGHT = '#CCFBF1';
export const PDF_GREY = '#F1F5F9';
export const PDF_ROJO = '#C00000';
export const PDF_LINEA = '#B7B7B7';

export interface EncabezadoPdf { nombre: string; subtitulo?: string; logo?: string | null }

// Logo (solo PNG/JPEG en base64: pdfmake 0.2 falla con SVG o URL), nombre y fecha.
export function encabezadoPdf(enc: EncabezadoPdf): Content {
  const ahora = new Date().toLocaleString('es-PA', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  return {
    columns: [
      enc.logo && /^data:image\/(png|jpe?g);base64,/.test(enc.logo) ? { image: enc.logo, fit: [55, 55], width: 55 } : { text: '', width: 0 },
      { stack: [{ text: enc.nombre, style: 'empresaNombre' }, ...(enc.subtitulo ? [{ text: enc.subtitulo, style: 'empresaSub' }] : [])] },
      { text: `Generado: ${ahora}`, style: 'generado', width: 'auto' },
    ],
    columnGap: 10,
    margin: [0, 0, 0, 10],
  };
}

// Franja del titulo en mayusculas, blanco sobre PRIMARY.
export function tituloPdf(texto: string): Content {
  return { table: { widths: ['*'], body: [[{ text: texto.toUpperCase(), style: 'titulo', fillColor: PDF_PRIMARY }]] }, layout: 'noBorders' };
}

export const lineasPdf = { hLineColor: () => PDF_LINEA, vLineColor: () => PDF_LINEA, hLineWidth: () => 0.5, vLineWidth: () => 0.5 };

/** Margen inferior que necesita el pie con código QR. */
export const MARGEN_PIE_PDF = 52;

/** Código al azar de una emisión (sin letras que se confunden: 0/O, 1/I/L). */
export function codigoEmisionPdf(): string {
  const letras = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const r = crypto.getRandomValues(new Uint8Array(8));
  const s = Array.from(r, n => letras[n % letras.length]).join('');
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

function usuarioSesionPdf(): string {
  try { return String(JSON.parse(localStorage.getItem('agro_session_user') || '{}')?.nombre || '').trim(); } catch { return ''; }
}

/**
 * Pie de página de una emisión: quién lo generó, código al azar (en negrilla y en QR),
 * fecha y hora, y «Página X de Y». Llamar una vez por documento: todas sus páginas
 * llevan el mismo código.
 */
export function piePdf(opts: { quien?: string; etiqueta?: string; margenX?: number } = {}): { codigo: string; linea: Content; footer: (pagina: number, total: number) => Content } {
  const codigo = codigoEmisionPdf();
  const generado = new Intl.DateTimeFormat('es-PA', { day: '2-digit', month: '2-digit', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date());
  const nombre = usuarioSesionPdf();
  const etiqueta = opts.etiqueta || 'Generado por';
  const quien = opts.quien ?? (nombre ? `${etiqueta}: ${nombre}` : 'AgroAzuero');
  const mx = opts.margenX ?? 40;
  const fecha = generado.split(',')[0];
  return {
    codigo,
    // Línea bajo el título: quién, fecha y código de la emisión.
    linea: {
      text: [
        ...(nombre ? [{ text: `${etiqueta}: `, bold: true, color: '#334155' }, { text: nombre, bold: true, color: '#0f172a' }, { text: '   ·   ', color: '#475569' }] : []),
        { text: `Generado el ${fecha}   ·   Código: `, color: '#475569' }, { text: codigo, bold: true, color: '#0f172a' }
      ],
      fontSize: 10, margin: [0, 6, 0, 0]
    },
    footer: (pagina: number, total: number): Content => ({
      columns: [
        { text: quien, width: '*', bold: true },
        { text: [{ text: 'Código ' }, { text: codigo, bold: true, color: '#0f172a' }, { text: `  ·  Generado el ${generado}` }], width: 'auto', alignment: 'center' },
        { qr: codigo, fit: 34, width: 34, eccLevel: 'M', foreground: '#0f172a', margin: [0, -10, 0, 0] } as any,
        { text: `Página ${pagina} de ${total}`, width: 'auto', alignment: 'right' }
      ],
      columnGap: 10, fontSize: 7, color: '#64748b', margin: [mx, 16, mx, 0]
    })
  };
}

export const ESTILOS_PDF: Record<string, Style> = {
  empresaNombre: { fontSize: 14, bold: true, color: PDF_PRIMARY, margin: [0, 6, 0, 0] },
  empresaSub: { fontSize: 9, color: 'grey' },
  generado: { fontSize: 8, color: 'grey', margin: [0, 10, 0, 0] },
  titulo: { fontSize: 15, bold: true, color: 'white', alignment: 'center', margin: [0, 8, 0, 8] },
  seccion: { fontSize: 11, bold: true, color: PDF_PRIMARY, margin: [0, 14, 0, 4] },
  label: { fontSize: 8.5, bold: true, color: '#334155', margin: [4, 4, 4, 4] },
  valor: { fontSize: 9.5, margin: [4, 4, 4, 4] },
  th: { fontSize: 8, bold: true, color: 'white', alignment: 'center', fillColor: PDF_PRIMARY, margin: [2, 4, 2, 4] },
  td: { fontSize: 9, alignment: 'left', margin: [4, 3, 4, 3] },
  tdDerecha: { fontSize: 9, alignment: 'right', margin: [4, 3, 4, 3] },
  nota: { fontSize: 7.5, italics: true, color: 'grey' },
};

/** Descarga el PDF; en navegadores que no permiten descargar, lo abre. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function descargarPdf(pdf: any, nombre: string): void {
  pdf.download(nombre);
}
