// -----------------------------------------------------------------------------
// PDF descargable de la Guía del asociado (pdfmake): portada con índice y un
// paso por página con sus instrucciones y capturas.
// -----------------------------------------------------------------------------
import type { Content, TDocumentDefinitions } from 'pdfmake/interfaces';
import { cargarPdfMake, descargarPdf, ESTILOS_PDF, PDF_LIGHT, PDF_PRIMARY, piePdf, MARGEN_PIE_PDF } from './pdfmake.util';
import { GUIA, PasoGuia } from '../guia/guia-pasos';

/** Las fuentes del PDF no traen emojis ni algunos símbolos: se quitan o se cambian. */
export function textoPdf(t: string): string {
  return t
    .replace(/＋/g, '+')
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{2190}-\u{21FF}\u{FE0F}\u{200D}\u{20E3}]/gu, '')
    .replace(/«\s+/g, '«').replace(/\s+»/g, '»')
    .replace(/\(\s+\)/g, '').replace(/ {2,}/g, ' ').trim();
}

async function aBase64(src: string): Promise<string | null> {
  try {
    const r = await fetch(src);
    if (!r.ok) return null;
    const b = await r.blob();
    return await new Promise<string>((ok, mal) => { const f = new FileReader(); f.onload = () => ok(String(f.result)); f.onerror = mal; f.readAsDataURL(b); });
  } catch { return null; }
}

export async function descargarGuiaPdf(hechos: Partial<Record<string, boolean | null>> = {}): Promise<void> {
  const pdfMake = await cargarPdfMake();
  const fuentes = [...new Set(GUIA.flatMap(s => s.pasos.flatMap(p => p.imagenes.map(i => i.src))))];
  const imagenes = new Map<string, string>();
  await Promise.all(fuentes.map(async s => { const d = await aBase64(s); if (d) imagenes.set(s, d); }));
  descargarPdf(pdfMake.createPdf(documentoGuia(imagenes, hechos)), 'Guia-del-asociado-AgroAzuero.pdf');
}

export function documentoGuia(imagenes: Map<string, string>, hechos: Partial<Record<string, boolean | null>>): TDocumentDefinitions {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const c: any[] = [];
  let n = 0;

  // ---------- Portada ----------
  c.push({ text: 'AgroAzuero', fontSize: 13, bold: true, color: PDF_PRIMARY, margin: [0, 40, 0, 0] });
  c.push({ text: 'Guía del asociado', fontSize: 30, bold: true, color: '#0f172a', margin: [0, 6, 0, 4] });
  c.push({ text: 'Qué hacer al entrar por primera vez, paso a paso y en orden.', fontSize: 13, color: '#475569', margin: [0, 0, 0, 18] });
  c.push({
    table: { widths: ['*'], body: [[{
      stack: [
        { text: 'Cómo usar esta guía', bold: true, color: PDF_PRIMARY, margin: [0, 0, 0, 4] },
        { text: 'Siga los pasos en orden: primero su perfil, después sus fincas (con potreros y agua), luego sus reses y, por último, ventas, cuotas y anuncios. Cada paso indica en qué menú está, qué datos son obligatorios y trae una imagen de la pantalla. Los pasos marcados como «opcional» puede hacerlos cuando los necesite.', fontSize: 10, color: '#1e293b', lineHeight: 1.25 },
      ],
      fillColor: PDF_LIGHT, margin: [10, 10, 10, 10],
    }]] },
    layout: 'noBorders', margin: [0, 0, 0, 18],
  });
  c.push({ text: 'Contenido', fontSize: 14, bold: true, color: PDF_PRIMARY, margin: [0, 0, 0, 6] });
  for (const s of GUIA) {
    c.push({ text: textoPdf(s.titulo), bold: true, fontSize: 11, color: '#0f172a', margin: [0, 8, 0, 2] });
    for (const p of s.pasos) {
      n++;
      const hecho = p.hecho ? hechos[p.hecho] : null;
      c.push({
        columns: [
          { text: `${n}. ${textoPdf(p.titulo)}${p.opcional ? '  (opcional)' : ''}`, fontSize: 10, color: '#334155', linkToDestination: 'paso-' + p.id },
          { text: hecho ? 'Hecho' : '', width: 50, fontSize: 9, bold: true, color: '#15803d', alignment: 'right' },
        ],
        margin: [12, 1, 0, 1],
      });
    }
  }

  // ---------- Pasos ----------
  n = 0;
  for (const s of GUIA) {
    s.pasos.forEach((p, i) => {
      n++;
      c.push(...paginaPaso(p, n, i === 0 ? s.titulo : null, i === 0 ? s.descripcion : null, imagenes, p.hecho ? hechos[p.hecho] : null));
    });
  }

  return {
    pageSize: 'LETTER',
    pageMargins: [48, 42, 48, MARGEN_PIE_PDF],
    info: { title: 'Guía del asociado · AgroAzuero', author: 'AgroAzuero' },
    content: c,
    footer: ((pie) => (pagina: number, total: number) => (pagina === 1 ? { text: '' } : pie.footer(pagina, total)))(piePdf({ margenX: 48 })),
    header: (pagina: number) => (pagina === 1 ? { text: '' } : { text: 'AgroAzuero · Guía del asociado', fontSize: 7.5, color: 'grey', alignment: 'right', margin: [0, 18, 48, 0] }),
    styles: ESTILOS_PDF,
    defaultStyle: { fontSize: 10, color: '#1e293b' },
  };
}

function paginaPaso(p: PasoGuia, n: number, seccion: string | null, descSeccion: string | null, imagenes: Map<string, string>, hecho: boolean | null | undefined): Content[] {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const out: any[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const cab: any[] = [];
  if (seccion) {
    cab.push({ text: textoPdf(seccion).toUpperCase(), fontSize: 9, bold: true, color: PDF_PRIMARY, characterSpacing: 1 });
    if (descSeccion) cab.push({ text: textoPdf(descSeccion), fontSize: 9, color: '#64748b', margin: [0, 1, 0, 8] });
  }
  cab.push({
    table: { widths: [30, '*', 'auto'], body: [[
      { text: String(n), fontSize: 16, bold: true, color: 'white', fillColor: PDF_PRIMARY, alignment: 'center', margin: [0, 5, 0, 5] },
      { text: textoPdf(p.titulo), fontSize: 16, bold: true, color: '#0f172a', margin: [8, 5, 0, 5] },
      { text: hecho ? 'Hecho' : p.opcional ? 'Opcional' : '', fontSize: 8.5, bold: true, color: hecho ? '#15803d' : '#64748b', margin: [0, 10, 0, 0] },
    ]] },
    layout: 'noBorders',
  });
  out.push({ stack: cab, pageBreak: 'before', id: 'paso-' + p.id } as Content);
  out.push({ text: textoPdf(p.resumen), fontSize: 11, color: '#334155', margin: [0, 8, 0, 8], lineHeight: 1.2 });
  out.push({ text: 'Qué hacer', fontSize: 10.5, bold: true, color: PDF_PRIMARY, margin: [0, 0, 0, 3] });
  out.push({ ol: p.pasos.map(t => ({ text: textoPdf(t), margin: [0, 1.5, 0, 1.5] })), fontSize: 10, lineHeight: 1.15 });
  if (p.consejos?.length) {
    out.push({
      table: { widths: ['*'], body: [[{
        stack: [{ text: 'Consejo', bold: true, fontSize: 9, color: '#92400e' }, ...p.consejos.map(t => ({ text: textoPdf(t), fontSize: 9, color: '#78350f', margin: [0, 1, 0, 0] }))],
        fillColor: '#fef3c7', margin: [8, 6, 8, 6],
      }]] },
      layout: 'noBorders', margin: [0, 8, 0, 0],
    });
  }
  if (p.ruta) out.push({ text: `En el sistema: ${menuDe(p.ruta)}`, fontSize: 8.5, color: '#64748b', margin: [0, 6, 0, 0] });
  for (const im of p.imagenes) {
    const data = imagenes.get(im.src);
    if (!data) continue;
    out.push({
      unbreakable: true,
      stack: [
        { image: data, width: p.imagenes.length > 1 ? 350 : 516, alignment: 'center', margin: [0, 10, 0, 0] },
        { text: textoPdf(im.pie), fontSize: 8.5, italics: true, color: '#64748b', alignment: 'center', margin: [0, 3, 0, 0] },
      ],
    } as Content);
  }
  return out;
}

function menuDe(ruta: string): string {
  const m: Record<string, string> = {
    '/dashboard/monitoreo': 'menú Monitoreo', '/dashboard/perfil': 'menú Mi Perfil', '/dashboard/seguridad': 'Seguridad y cuenta (desde la guía)',
    '/dashboard/mis-fincas': 'menú Mis Fincas', '/dashboard/mis-reses': 'menú Mis Reses', '/dashboard/mis-cerdos': 'menú Mis Cerdos', '/dashboard/mis-aves': 'menú Mis Aves', '/dashboard/mi-lecheria': 'menú Mi Lechería', '/dashboard/mis-ventas': 'menú Mis Ventas',
    '/dashboard/mis-compras': 'menú Mis Compras', '/dashboard/mis-cuotas': 'menú Mis Cuotas', '/dashboard/anuncios': 'menú Anuncios',
    '/dashboard/mapafincas': 'menú Mapa', '/dashboard/reporte-potreros': 'menú Reportes › Mis Potreros', '/dashboard/reporte-produccion': 'menú Reportes › Producción', '/dashboard/alquiler-pasto': 'menú Alquiler de pasto', '/dashboard/reporte-lecheria': 'menú Reportes › Lechería', '/dashboard/reporte-balance': 'menú Reportes › Producción vs gastos', '/dashboard/enfermedades-estadisticas': 'menú Reportes › Enfermedades',
  };
  return m[ruta] || ruta;
}
