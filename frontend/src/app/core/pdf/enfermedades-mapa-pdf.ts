// -----------------------------------------------------------------------------
// Mapa de calor de enfermedades para los PDF (informe de la pantalla e informe
// para el MIDA): imagen con los focos de animales enfermos y muertos, y la tabla
// de fincas o zonas de mayor a menor, con la fecha del primer registro y el
// posible origen (el registro más antiguo, si no todos empezaron el mismo día).
// La imagen se prepara antes (es asíncrona); la sección se arma después.
// -----------------------------------------------------------------------------
import type { Content, TableCell } from 'pdfmake/interfaces';
import { lineasPdf, PDF_GREY } from './pdfmake.util';

/** Un punto como lo da el servidor: una finca (con nombre) o una zona de unos 5 km (sin nombre). */
export interface FocoEnfermedad {
  lat: number; lng: number; finca?: string; provincia: string | null; distrito: string | null;
  fincas: number; enfermos: number; muertes: number; primero: string; ultimo: string;
  enfermedades: { nombre: string; notificable: boolean; enfermos: number; muertes: number }[];
}

export interface MapaEnfermedadesPdf {
  imagen: string | null;
  porZona: boolean;
  sinUbicacion: number;
  filas: { nombre: string; zona: string; fincas: number; primero: string; ultimo: string; enfermos: number; muertes: number; enfermedades: string; origen: boolean }[];
}

const ROJO = '#be123c';
const n = (v: number) => new Intl.NumberFormat('es-PA').format(v || 0);
const fecha = (s: string) => (s || '').slice(0, 10).split('-').reverse().join('/');

/** Prepara la imagen y las filas. null si no hay focos ni fincas sin ubicación. */
export async function prepararMapaEnfermedades(focos: FocoEnfermedad[] | undefined, sinUbicacion = 0): Promise<MapaEnfermedadesPdf | null> {
  const pts = (focos || []).filter(f => f.enfermos + f.muertes > 0);
  if (!pts.length && !sinUbicacion) return null;
  const porZona = pts.some(f => !f.finca);
  const zonaDe = (f: FocoEnfermedad) => [f.distrito, f.provincia].filter(Boolean).join(', ');
  const nombreDe = (f: FocoEnfermedad) => f.finca || (zonaDe(f) ? 'Zona de ' + zonaDe(f) : 'Zona sin nombre');
  const fechas = new Set(pts.map(f => f.primero));
  let origen: FocoEnfermedad | null = null;
  if (fechas.size > 1) {
    const primera = [...fechas].sort()[0];
    origen = pts.filter(f => f.primero === primera).sort((a, b) => (b.enfermos + b.muertes) - (a.enfermos + a.muertes))[0] || null;
  }
  let imagen: string | null = null;
  if (pts.length) {
    const { mapaCalorPng } = await import('../geo/mapa-estatico.util');
    imagen = await mapaCalorPng(pts.map(f => ({
      lat: f.lat, lng: f.lng, valor: f.enfermos + f.muertes,
      nombre: (f === origen ? 'Posible origen · ' : '') + nombreDe(f),
      texto: `${n(f.enfermos)} enf. · ${n(f.muertes)} muertos`,
    })), 1100, 640, porZona ? 'zonas' : 'fincas').catch(() => null);
  }
  const filas = [...pts]
    .sort((a, b) => (b.enfermos + b.muertes) - (a.enfermos + a.muertes) || a.primero.localeCompare(b.primero))
    .map(f => ({
      nombre: nombreDe(f), zona: zonaDe(f), fincas: f.fincas, primero: f.primero, ultimo: f.ultimo,
      enfermos: f.enfermos, muertes: f.muertes, origen: f === origen,
      enfermedades: f.enfermedades.map(e => e.nombre + (e.notificable ? ' (notif.)' : '')).join(', '),
    }));
  return { imagen, porZona, sinUbicacion, filas };
}

/** Sección del PDF: título, imagen, notas y tabla. */
export function seccionMapaEnfermedades(m: MapaEnfermedadesPdf, ancho: number, saltoAntes = true): Content[] {
  const c: Content[] = [];
  const cabeza: Content[] = [
    { text: 'Mapa de calor: animales enfermos y muertos', style: 'seccion' },
    { text: m.porZona
        ? 'Cada círculo es una zona de unos 5 km (sin nombres de fincas). Más grande y más rojo = más animales afectados.'
        : 'Cada círculo es una finca. Más grande y más rojo = más animales afectados.', style: 'nota', margin: [0, 0, 0, 4] },
  ];
  if (m.imagen) cabeza.push({ image: m.imagen, fit: [ancho, Math.round(ancho * 640 / 1100)], alignment: 'center' });
  else if (m.filas.length) cabeza.push({ text: 'No se pudo dibujar el mapa (sin conexión al mapa base).', style: 'nota' });
  c.push({ stack: cabeza, unbreakable: true, ...(saltoAntes ? { pageBreak: 'before' } : {}) } as any);
  if (m.sinUbicacion) c.push({ text: `${n(m.sinUbicacion)} finca(s) con registros no tienen su ubicación marcada y no aparecen en el mapa.`, style: 'nota', margin: [0, 4, 0, 0] });
  const origen = m.filas.find(f => f.origen);
  if (origen) c.push({ text: [{ text: 'Posible origen: ', bold: true, color: ROJO }, `${origen.nombre}${!m.porZona && origen.zona ? ' (' + origen.zona + ')' : ''}, con el registro más antiguo del período (${fecha(origen.primero)}).`], fontSize: 9, margin: [0, 6, 0, 0] });
  if (m.filas.length) {
    const cols: { t: string; num?: boolean; w?: string | number }[] = [
      { t: m.porZona ? 'Zona' : 'Finca' }, ...(m.porZona ? [{ t: 'Fincas', num: true }] : [{ t: 'Distrito, provincia' }]),
      { t: 'Desde', w: 'auto' }, { t: 'Hasta', w: 'auto' }, { t: 'Enfermos', num: true }, { t: 'Muertos', num: true }, { t: 'Enfermedades' },
    ];
    const cab: TableCell[] = cols.map(x => ({ text: x.t, style: 'th' }));
    const cuerpo: TableCell[][] = m.filas.slice(0, 30).map((f, i) => {
      const fill = f.origen ? '#fff1f2' : i % 2 ? PDF_GREY : undefined;
      const celda = (v: string, num = false, extra: any = {}): TableCell => ({ text: v, style: num ? 'tdDerecha' : 'td', fontSize: 8.5, fillColor: fill, ...extra });
      return [
        celda((f.origen ? 'Posible origen · ' : '') + f.nombre, false, f.origen ? { bold: true, color: ROJO } : {}),
        m.porZona ? celda(n(f.fincas), true) : celda(f.zona || '—'),
        celda(fecha(f.primero)), celda(fecha(f.ultimo)),
        celda(n(f.enfermos), true), celda(n(f.muertes), true, f.muertes ? { color: ROJO, bold: true } : {}),
        celda(f.enfermedades),
      ];
    });
    c.push({ table: { headerRows: 1, keepWithHeaderRows: 1, dontBreakRows: true, widths: cols.map(x => x.w ?? (x.num ? 'auto' : '*')), body: [cab, ...cuerpo] }, layout: lineasPdf, margin: [0, 6, 0, 0] });
    if (m.filas.length > 30) c.push({ text: `… y ${m.filas.length - 30} ${m.porZona ? 'zona(s)' : 'finca(s)'} más.`, style: 'nota' });
  }
  return c;
}
