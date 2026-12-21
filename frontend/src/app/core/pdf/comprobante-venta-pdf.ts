// -----------------------------------------------------------------------------
// Comprobante de venta de reses (PDF con pdfmake), mismo estilo que el recibo de cuotas.
// -----------------------------------------------------------------------------
import type { Content, TableCell, TDocumentDefinitions } from 'pdfmake/interfaces';
import { cargarPdfMake, encabezadoPdf, ESTILOS_PDF, lineasPdf, piePdf, MARGEN_PIE_PDF, PDF_GREY, PDF_LIGHT, PDF_PRIMARY, PDF_ROJO, tituloPdf } from './pdfmake.util';
import { montoEnLetras } from './numero-letras';

export interface DatosVenta {
  id_venta: number;
  fecha: string;
  nombre_vendedor: string | null;
  comprador_tipo: 'externo' | 'asociado';
  comprador_nombre: string;
  comprador_documento: string | null;
  comprador_telefono: string | null;
  modalidad: 'kg' | 'cabeza';
  precio_kg: number | null;
  total_reses: number;
  total_kg: number | null;
  total_bruto: number;
  gastos: { concepto: string; monto: number }[];
  total_gastos: number;
  total_neto: number;
  forma_pago: 'contado' | 'credito';
  fecha_vencimiento: string | null;
  saldo: number;
  guia_movilizacion: string | null;
  notas: string | null;
  estado: 'activa' | 'anulada';
  tipo?: 'reses' | 'productos' | 'cerdos' | 'aves';
  nombre_finca_venta?: string | null;
  /** Venta de cerdos: modalidad en libras (en pie o en canal), pesos y merma. */
  cerdos_venta?: { modalidad: string; precio_lb: number | null; peso_pie_kg: number | null; peso_canal_kg: number | null; peso_salida_kg: number | null } | null;
  productos?: { producto: string; unidad: string | null; cantidad: number; precio_unitario: number; total: number; gasto: number; neto: number }[];
  reses: { id_res: number; arete: string | null; nombre: string | null; sexo?: string | null; categoria?: string | null; peso: number | null; precio: number; gasto: number; neto: number }[];
}

export const numeroVenta = (id: number): string => `V-${String(id).padStart(6, '0')}`;

const dinero = (n: number): string => 'B/. ' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fechaLarga = (iso: string | null): string => {
  if (!iso) return '';
  const [a, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(a, m - 1, d).toLocaleDateString('es-PA', { day: 'numeric', month: 'long', year: 'numeric' });
};

export async function descargarComprobanteVenta(d: DatosVenta): Promise<void> {
  const pdfMake = await cargarPdfMake();
  pdfMake.createPdf(documento(d)).download(`Venta-${numeroVenta(d.id_venta)}.pdf`);
}

/** Comprobante en memoria (para verlo en el visor sin descargarlo). */
export async function blobComprobanteVenta(d: DatosVenta): Promise<Blob> {
  const pdfMake = await cargarPdfMake();
  return new Promise<Blob>(resolver => pdfMake.createPdf(documento(d)).getBlob((b: Blob) => resolver(b)));
}

/** Abre el comprobante en el visor de PDF de la app. */
export async function verComprobanteVenta(d: DatosVenta): Promise<void> {
  const { abrirVisorPdf } = await import('./visor-pdf');
  abrirVisorPdf({
    titulo: `Comprobante de venta ${numeroVenta(d.id_venta)}`,
    nombreArchivo: `Venta-${numeroVenta(d.id_venta)}.pdf`,
    blob: await blobComprobanteVenta(d)
  });
}

const LB = 2.20462;
const libras = (kg: number) => `${Math.round(kg * LB).toLocaleString('en-US')} lb`;

/** Modalidad y pesos de una venta de cerdos (en libras; las ventas viejas, en kg). */
function filasCerdos(d: DatosVenta, fila: (l: string, v: string, extra?: Partial<TableCell>) => TableCell[]): TableCell[][] {
  const c = d.cerdos_venta;
  const m = c?.modalidad;
  if (m === 'lb_pie' || m === 'lb_canal') {
    const filas = [
      fila('Modalidad', `${m === 'lb_pie' ? 'En pie' : 'En canal'} por libra (${dinero(c!.precio_lb || 0)}/lb)`),
      fila('Cerdos', `${d.total_reses}${c!.peso_pie_kg ? ' · ' + libras(c!.peso_pie_kg) + ' en pie' : ''}`)
    ];
    if (c!.peso_canal_kg) {
      const rend = c!.peso_pie_kg ? ` · rendimiento ${((c!.peso_canal_kg / c!.peso_pie_kg) * 100).toFixed(1)} %` : '';
      filas.push(fila('Peso en canal', libras(c!.peso_canal_kg) + rend));
    }
    if (c!.peso_salida_kg && c!.peso_pie_kg) {
      const merma = c!.peso_salida_kg - c!.peso_pie_kg;
      filas.push(fila('Peso al salir de la finca', `${libras(c!.peso_salida_kg)} · merma ${libras(merma)} (${((merma / c!.peso_salida_kg) * 100).toFixed(1)} %)`));
    }
    return filas;
  }
  const porKg = d.modalidad === 'kg';
  return [
    fila('Modalidad', porKg ? `En pie por kg (${dinero(d.precio_kg || 0)}/kg)` : 'Por cabeza'),
    fila('Cerdos', `${d.total_reses}${d.total_kg ? ' · ' + (m === 'cabeza' ? libras(Number(d.total_kg)) : Number(d.total_kg).toLocaleString('en-US') + ' kg') : ''}`)
  ];
}

function documento(d: DatosVenta): TDocumentDefinitions {
  const valida = d.estado === 'activa';
  const pie = piePdf();
  const fila = (l: string, v: string, extra: Partial<TableCell> = {}): TableCell[] =>
    [{ text: l, style: 'label', fillColor: PDF_GREY }, { text: v || '—', style: 'valor', ...extra } as TableCell];
  const th = (t: string): TableCell => ({ text: t, style: 'th' });
  const porKg = d.modalidad === 'kg';
  const esProductos = d.tipo === 'productos';
  const esCerdos = d.tipo === 'cerdos';
  const esAves = d.tipo === 'aves';

  const contenido: Content[] = [
    encabezadoPdf({ nombre: 'AgroAzuero', subtitulo: esProductos ? 'Comprobante de venta de productos' : esAves ? 'Comprobante de venta de aves' : esCerdos ? 'Comprobante de venta de cerdos' : 'Comprobante de venta de ganado' }),
    tituloPdf('Comprobante de venta'),
    pie.linea,
    {
      columns: [
        { text: [{ text: 'Venta N.º ', color: 'grey' }, { text: numeroVenta(d.id_venta), bold: true }], fontSize: 11 },
        { text: [{ text: 'Fecha: ', color: 'grey' }, { text: fechaLarga(d.fecha), bold: true }], fontSize: 11, alignment: 'right' },
      ],
      margin: [0, 10, 0, 10],
    },
    {
      table: {
        widths: ['*'],
        body: [[{
          stack: [
            { text: 'TOTAL NETO DE LA VENTA', fontSize: 8, bold: true, color: PDF_PRIMARY },
            { text: dinero(d.total_neto), fontSize: 22, bold: true, color: PDF_PRIMARY, margin: [0, 2, 0, 2] },
            { text: montoEnLetras(d.total_neto), fontSize: 8.5, italics: true },
          ],
          fillColor: PDF_LIGHT, margin: [10, 8, 10, 8],
        }]],
      },
      layout: 'noBorders',
    },
    { text: 'Datos de la venta', style: 'seccion' },
    {
      table: {
        widths: [120, '*'],
        body: [
          fila('Vendedor', d.nombre_vendedor || ''),
          fila('Comprador', d.comprador_nombre + (d.comprador_tipo === 'asociado' ? ' (asociado)' : ''), { bold: true }),
          ...(d.comprador_documento ? [fila('Cédula / RUC', d.comprador_documento)] : []),
          ...(d.comprador_telefono ? [fila('Teléfono', d.comprador_telefono)] : []),
          ...(esCerdos
            ? [...filasCerdos(d, fila),
               ...(d.nombre_finca_venta ? [fila('Finca', d.nombre_finca_venta)] : [])]
            : esProductos || esAves
            ? [fila('Finca', d.nombre_finca_venta || '')]
            : [fila('Modalidad', porKg ? `En pie por kg (${dinero(d.precio_kg || 0)}/kg)` : 'Por cabeza'),
               fila('Reses', `${d.total_reses}${d.total_kg ? ' · ' + Number(d.total_kg).toLocaleString('en-US') + ' kg' : ''}`)]),
          fila('Forma de pago', d.forma_pago === 'credito' ? `Crédito · vence ${fechaLarga(d.fecha_vencimiento)}` : 'Contado'),
          ...(d.forma_pago === 'credito' && valida ? [fila('Saldo pendiente', dinero(d.saldo), { bold: true, color: PDF_ROJO })] : []),
          ...(d.guia_movilizacion ? [fila('Guía de movilización', d.guia_movilizacion)] : []),
          ...(d.notas ? [fila('Notas', d.notas)] : []),
        ],
      },
      layout: lineasPdf,
    },
    { text: esProductos ? 'Detalle de productos' : esAves ? 'Detalle de aves' : esCerdos ? 'Detalle de cerdos' : 'Detalle de reses', style: 'seccion' },
    esProductos || esCerdos || esAves ? tablaProductos(d) : {
      table: {
        headerRows: 1,
        widths: ['*', 55, 70, 60, 70],
        body: [
          [th('Res'), th('Peso (kg)'), th('Precio'), th('Gastos'), th('Neto')],
          ...d.reses.map((r): TableCell[] => [
            { text: (r.arete || r.nombre || '#' + r.id_res) + (r.arete && r.nombre ? ' · ' + r.nombre : ''), style: 'td' },
            { text: r.peso != null ? Number(r.peso).toLocaleString('en-US') : '—', style: 'tdDerecha' },
            { text: dinero(r.precio), style: 'tdDerecha' },
            { text: dinero(r.gasto), style: 'tdDerecha' },
            { text: dinero(r.neto), style: 'tdDerecha' },
          ]),
          [
            { text: 'TOTAL', style: 'td', bold: true, fillColor: PDF_LIGHT },
            { text: d.total_kg ? Number(d.total_kg).toLocaleString('en-US') : '', style: 'tdDerecha', bold: true, fillColor: PDF_LIGHT },
            { text: dinero(d.total_bruto), style: 'tdDerecha', bold: true, fillColor: PDF_LIGHT },
            { text: dinero(d.total_gastos), style: 'tdDerecha', bold: true, fillColor: PDF_LIGHT },
            { text: dinero(d.total_neto), style: 'tdDerecha', bold: true, fillColor: PDF_LIGHT },
          ],
        ],
      },
      layout: lineasPdf,
    },
  ];

  if (d.gastos?.length) {
    contenido.push(
      { text: 'Gastos de la venta', style: 'seccion' },
      {
        table: {
          headerRows: 1,
          widths: ['*', 110],
          body: [
            [th('Concepto'), th('Monto')],
            ...d.gastos.map((g): TableCell[] => [{ text: g.concepto, style: 'td' }, { text: dinero(g.monto), style: 'tdDerecha' }]),
          ],
        },
        layout: lineasPdf,
      },
      { text: esCerdos ? 'Los gastos de la venta se descuentan del total.' : esProductos || esAves ? 'Los gastos se reparten entre los productos según el total de cada uno.' : 'Los gastos se reparten entre las reses según el precio de cada una.', style: 'nota', margin: [0, 4, 0, 0] },
    );
  }

  if (!valida) {
    contenido.push({ text: 'Esta venta fue ANULADA: el documento no es válido.', color: PDF_ROJO, bold: true, fontSize: 10, margin: [0, 14, 0, 0] });
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const firma = (titulo: string, nombre: string): any => ({
    width: 200, stack: [
      { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 200, y2: 0, lineWidth: 0.7, lineColor: '#555' }], margin: [0, 50, 0, 4] },
      { text: nombre, alignment: 'center', fontSize: 9, bold: true },
      { text: titulo, alignment: 'center', fontSize: 8, color: 'grey' },
    ],
  });
  contenido.push({ columns: [firma('Vendedor', d.nombre_vendedor || ''), { width: '*', text: '' }, firma('Comprador', d.comprador_nombre)] });

  return {
    pageSize: 'LETTER',
    pageMargins: [40, 36, 40, MARGEN_PIE_PDF],
    info: { title: `Venta ${numeroVenta(d.id_venta)}`, author: 'AgroAzuero' },
    ...(valida ? {} : { watermark: { text: 'ANULADA', color: PDF_ROJO, opacity: 0.12, bold: true } }),
    content: contenido,
    footer: pie.footer,
    styles: ESTILOS_PDF,
    defaultStyle: { fontSize: 9.5 },
  };
}

function tablaProductos(d: DatosVenta): Content {
  const th = (t: string): TableCell => ({ text: t, style: 'th' });
  const ps = d.productos || [];
  return {
    table: {
      headerRows: 1,
      widths: ['*', 60, 65, 70, 60, 70],
      body: [
        [th('Producto'), th('Cantidad'), th('Precio unit.'), th('Total'), th('Gastos'), th('Neto')],
        ...ps.map((p): TableCell[] => [
          { text: p.producto, style: 'td' },
          { text: Number(p.cantidad).toLocaleString('en-US') + (p.unidad ? ' ' + p.unidad : ''), style: 'tdDerecha' },
          { text: dinero(p.precio_unitario), style: 'tdDerecha' },
          { text: dinero(p.total), style: 'tdDerecha' },
          { text: dinero(p.gasto), style: 'tdDerecha' },
          { text: dinero(p.neto), style: 'tdDerecha' },
        ]),
        [
          { text: 'TOTAL', style: 'td', bold: true, fillColor: PDF_LIGHT }, { text: '', fillColor: PDF_LIGHT }, { text: '', fillColor: PDF_LIGHT },
          { text: dinero(d.total_bruto), style: 'tdDerecha', bold: true, fillColor: PDF_LIGHT },
          { text: dinero(d.total_gastos), style: 'tdDerecha', bold: true, fillColor: PDF_LIGHT },
          { text: dinero(d.total_neto), style: 'tdDerecha', bold: true, fillColor: PDF_LIGHT },
        ],
      ],
    },
    layout: lineasPdf,
  };
}

// -----------------------------------------------------------------------------
// Comprobante ADJUNTO a la venta (se guarda en el servidor al registrarla y el
// comprador lo ve en "Mis Compras").
// -----------------------------------------------------------------------------

function cabeceras(): Record<string, string> {
  const token = localStorage.getItem('agro_session_token');
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

function blobADataUrl(b: Blob): Promise<string> {
  return new Promise((resolver, rechazar) => {
    const lector = new FileReader();
    lector.onload = () => resolver(String(lector.result));
    lector.onerror = () => rechazar(lector.error);
    lector.readAsDataURL(b);
  });
}

/** Genera el comprobante de la venta y lo adjunta en el servidor. Devuelve true si quedó adjunto. */
export async function adjuntarComprobanteVenta(apiUrl: string, idVenta: number): Promise<boolean> {
  try {
    const res = await fetch(`${apiUrl}/ventas/${idVenta}`, { headers: cabeceras(), cache: 'no-store' });
    const datos = await res.json().catch(() => null);
    if (!res.ok || !datos) return false;
    const dataUrl = (await blobADataUrl(await blobComprobanteVenta(datos as DatosVenta))).replace(/^data:[^;]*;/, 'data:application/pdf;');
    const put = await fetch(`${apiUrl}/ventas/${idVenta}/comprobante`, { method: 'PUT', headers: cabeceras(), body: JSON.stringify({ comprobante: dataUrl }) });
    return put.ok;
  } catch {
    return false;
  }
}

/** Abre el comprobante adjunto; si la venta no lo tiene, lo genera en el momento. */
export async function verComprobanteAdjunto(apiUrl: string, idVenta: number): Promise<void> {
  const { abrirVisorPdf } = await import('./visor-pdf');
  const res = await fetch(`${apiUrl}/ventas/${idVenta}/comprobante`, { headers: cabeceras(), cache: 'no-store' });
  if (res.ok) {
    const { comprobante } = await res.json();
    const blob = await (await fetch(comprobante)).blob();
    abrirVisorPdf({ titulo: `Comprobante adjunto ${numeroVenta(idVenta)}`, nombreArchivo: `Venta-${numeroVenta(idVenta)}.pdf`, blob });
    return;
  }
  const r = await fetch(`${apiUrl}/ventas/${idVenta}`, { headers: cabeceras(), cache: 'no-store' });
  const datos = await r.json().catch(() => null);
  if (!r.ok) throw new Error(datos?.message || 'No se pudo cargar el comprobante.');
  await verComprobanteVenta(datos as DatosVenta);
}
