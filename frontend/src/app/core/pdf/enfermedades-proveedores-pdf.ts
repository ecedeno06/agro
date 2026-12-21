// -----------------------------------------------------------------------------
// Informe sanitario para proveedores de medicamentos (pdfmake). Solo totales por
// enfermedad, provincia y mes, y los productos más usados: sin asociados ni fincas.
// Lo prepara el superadmin desde Reportes › Enfermedades.
// -----------------------------------------------------------------------------
import type { Content, TableCell, TDocumentDefinitions } from 'pdfmake/interfaces';
import { cargarPdfMake, encabezadoPdf, tituloPdf, piePdf, MARGEN_PIE_PDF, ESTILOS_PDF, lineasPdf, PDF_GREY } from './pdfmake.util';

export interface DatosInformeProveedores {
  filtros: { etiqueta: string; valor: string }[];
  totales: { casos: number; enfermos: number; muertes: number; tratamientos: number; tratados?: number };
  enfermedades: { nombre: string; notificable: boolean; especies: string[]; casos: number; enfermos: number; muertes: number; tratamientos: number; tratados: number }[];
  regionMes: { mes: string; provincia: string; enfermedad: string; casos: number; enfermos: number; muertes: number; tratamientos: number; tratados: number }[];
  productos: { enfermedad: string; producto: string; veces: number; animales: number }[];
}

const TITULO = 'Informe sanitario para proveedores';
const ESPECIE: Record<string, string> = { ave: 'Aves', cerdo: 'Cerdos', res: 'Reses' };
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const n = (v: number) => new Intl.NumberFormat('es-PA').format(v || 0);
const mesTxt = (m: string) => `${MESES[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;

export async function verInformeProveedores(d: DatosInformeProveedores): Promise<void> {
  const pdfMake = await cargarPdfMake();
  const blob = await new Promise<Blob>(ok => pdfMake.createPdf(documento(d)).getBlob((b: Blob) => ok(b)));
  const { abrirVisorPdf } = await import('./visor-pdf');
  const hoy = new Date().toISOString().slice(0, 10);
  abrirVisorPdf({ titulo: TITULO, nombreArchivo: `informe-sanitario-proveedores-${hoy}.pdf`, blob });
}

function tabla(columnas: { t: string; num?: boolean; w?: string | number }[], filas: (string | number)[][]): Content {
  const cab: TableCell[] = columnas.map(c => ({ text: c.t, style: 'th' }));
  const cuerpo: TableCell[][] = filas.map((f, i) => f.map((v, j) => ({
    text: String(v), style: columnas[j].num ? 'tdDerecha' : 'td', fillColor: i % 2 ? PDF_GREY : undefined
  })));
  return {
    table: { headerRows: 1, widths: columnas.map(c => c.w ?? (c.num ? 'auto' : '*')), body: [cab, ...cuerpo] },
    layout: lineasPdf
  };
}

export function documento(d: DatosInformeProveedores): TDocumentDefinitions {
  const pie = piePdf();
  const c: Content[] = [
    encabezadoPdf({ nombre: 'AgroAzuero', subtitulo: 'Informe sanitario · datos anónimos' }),
    tituloPdf(TITULO),
    pie.linea,
    { text: 'Filtros aplicados', style: 'seccion' },
    {
      text: d.filtros.map((f, i) => [{ text: `${f.etiqueta}: `, bold: true, color: '#334155' }, { text: f.valor + (i < d.filtros.length - 1 ? '   ·   ' : '') }]).flat(),
      fontSize: 8.5, color: '#475569'
    },
    {
      table: { widths: ['*'], body: [[{
        text: 'Este informe no identifica a ningún asociado ni finca. Reúne lo que los productores anotaron en AgroAzuero (casos de enfermos, muertes y tratamientos), agrupado por enfermedad, provincia y mes.',
        fontSize: 8.5, color: '#0f766e', fillColor: '#f0fdfa', margin: [6, 5, 6, 5]
      }]] },
      layout: 'noBorders', margin: [0, 8, 0, 0]
    },
    { text: 'Resumen', style: 'seccion' },
    tabla(
      [{ t: 'Casos de enfermos', num: true, w: '*' }, { t: 'Animales enfermos', num: true, w: '*' }, { t: 'Muertes', num: true, w: '*' }, { t: 'Tratamientos', num: true, w: '*' }],
      [[n(d.totales.casos), n(d.totales.enfermos), n(d.totales.muertes), n(d.totales.tratamientos)]]
    ),
  ];

  c.push({ text: 'Por enfermedad', style: 'seccion' });
  if (d.enfermedades.length) {
    c.push(tabla(
      [{ t: 'Enfermedad' }, { t: 'Especies', w: 'auto' }, { t: 'Casos', num: true }, { t: 'Enfermos', num: true }, { t: 'Muertes', num: true }, { t: 'Tratamientos', num: true }, { t: 'Tratados', num: true }],
      d.enfermedades.map(e => [e.nombre + (e.notificable ? ' (notificación obligatoria)' : ''), e.especies.map(s => ESPECIE[s] || s).join(', '),
        n(e.casos), n(e.enfermos), n(e.muertes), n(e.tratamientos), n(e.tratados)])
    ));
  } else c.push({ text: 'Sin registros en el período.', style: 'nota' });

  c.push({ text: 'Por provincia y mes', style: 'seccion' });
  if (d.regionMes.length) {
    c.push(tabla(
      [{ t: 'Mes', w: 'auto' }, { t: 'Provincia', w: 'auto' }, { t: 'Enfermedad' }, { t: 'Casos', num: true }, { t: 'Enfermos', num: true }, { t: 'Muertes', num: true }, { t: 'Tratamientos', num: true }],
      d.regionMes.map(r => [mesTxt(r.mes), r.provincia, r.enfermedad, n(r.casos), n(r.enfermos), n(r.muertes), n(r.tratamientos)])
    ));
  } else c.push({ text: 'Sin registros en el período.', style: 'nota' });

  c.push({ text: 'Productos más usados', style: 'seccion' });
  if (d.productos.length) {
    c.push(tabla(
      [{ t: 'Enfermedad' }, { t: 'Producto' }, { t: 'Veces', num: true }, { t: 'Animales tratados', num: true }],
      d.productos.map(p => [p.enfermedad, p.producto, n(p.veces), n(p.animales)])
    ));
    c.push({ text: 'El producto es el nombre que escribió el productor; puede variar la forma de escribirlo.', style: 'nota', margin: [0, 4, 0, 0] });
  } else c.push({ text: 'Sin tratamientos anotados en el período.', style: 'nota' });

  return {
    pageSize: 'A4',
    pageMargins: [40, 40, 40, MARGEN_PIE_PDF],
    info: { title: TITULO, author: 'AgroAzuero' },
    content: c,
    footer: pie.footer,
    styles: ESTILOS_PDF,
    defaultStyle: { fontSize: 9 }
  };
}
