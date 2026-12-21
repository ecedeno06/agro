// -----------------------------------------------------------------------------
// Informe de enfermedades (pdfmake): lo mismo que muestra Reportes › Enfermedades
// con los filtros elegidos. Cifras, posibles brotes, por enfermedad, por semana,
// por zona, productos más usados y, si la pantalla los muestra, los registros
// con su finca, galera, corral o potrero. Respeta el alcance de cada perfil.
// -----------------------------------------------------------------------------
import type { Content, TableCell, TDocumentDefinitions } from 'pdfmake/interfaces';
import { cargarPdfMake, encabezadoPdf, tituloPdf, piePdf, MARGEN_PIE_PDF, ESTILOS_PDF, lineasPdf, PDF_GREY } from './pdfmake.util';

export interface DatosInformeEnfermedades {
  alcance: string;
  filtros: { etiqueta: string; valor: string }[];
  totales: { casos: number; sospechas: number; confirmados: number; enfermos: number; muertes: number; tratamientos: number; fincas: number; notificables: number };
  brotes: { enfermedad: string; notificable: boolean; fincas: number; distrito: string; provincia: string }[];
  brote: { dias: number; fincas: number };
  enfermedades: { nombre: string; notificable: boolean; especies: string[]; casos: number; enfermos: number; muertes: number; tratamientos: number; fincas: number }[];
  semanas: { semana: string; casos: number; enfermos: number; muertes: number }[];
  zonas: { provincia: string; distrito: string; enfermedad: string; notificable: boolean; fincas: number; casos: number; enfermos: number; muertes: number }[];
  productos: { enfermedad: string; producto: string; veces: number; animales: number }[];
  detalle?: {
    fecha: string; especie: string; tipo: 'caso' | 'muerte'; estado: string | null; animales: number; enfermedad: string; notificable: boolean;
    finca: string | null; lugar_tipo?: string; lugar?: string | null; grupo?: string | null; provincia: string | null; distrito: string | null; asociado?: string | null;
  }[];
}

const TITULO = 'Informe de enfermedades';
const ESPECIE: Record<string, string> = { ave: 'Aves', cerdo: 'Cerdos', res: 'Reses' };
const ESPECIE1: Record<string, string> = { ave: 'Ave', cerdo: 'Cerdo', res: 'Res' };
const SIN_LUGAR: Record<string, string> = { galera: 'Sin galera', corral: 'Sin corral', potrero: 'Sin potrero' };
const LUGAR: Record<string, string> = { galera: 'Galera', corral: 'Corral', potrero: 'Potrero' };
const ROJO = '#be123c';
const n = (v: number) => new Intl.NumberFormat('es-PA').format(v || 0);
/** Antepone la palabra solo si el nombre no empieza ya con ella («Lote» + «Lote Maria» = «Lote Maria»). */
const con = (palabra: string, nombre: string) => (nombre.toLowerCase().startsWith(palabra.toLowerCase()) ? nombre : `${palabra} ${nombre}`);
const fecha = (s: string) => (s || '').slice(0, 10).split('-').reverse().join('/');

export async function verInformeEnfermedades(d: DatosInformeEnfermedades): Promise<void> {
  const pdfMake = await cargarPdfMake();
  const blob = await new Promise<Blob>(ok => pdfMake.createPdf(documento(d)).getBlob((b: Blob) => ok(b)));
  const { abrirVisorPdf } = await import('./visor-pdf');
  const hoy = new Date().toISOString().slice(0, 10);
  abrirVisorPdf({ titulo: TITULO, nombreArchivo: `informe-enfermedades-${hoy}.pdf`, blob });
}

function tabla(columnas: { t: string; num?: boolean; w?: string | number }[], filas: (string | number | TableCell)[][]): Content {
  const cab: TableCell[] = columnas.map(c => ({ text: c.t, style: 'th' }));
  const cuerpo: TableCell[][] = filas.map((f, i) => f.map((v, j) => {
    const base = typeof v === 'object' && v !== null ? v as any : { text: String(v) };
    return { style: columnas[j].num ? 'tdDerecha' : 'td', fillColor: i % 2 ? PDF_GREY : undefined, ...base };
  }));
  return {
    table: { headerRows: 1, dontBreakRows: true, widths: columnas.map(c => c.w ?? (c.num ? 'auto' : '*')), body: [cab, ...cuerpo] },
    layout: lineasPdf
  };
}

/** Tarjeta de cifra: rótulo, número grande y detalle. */
function cifra(rotulo: string, valor: number, detalle: string, color = '#0f172a'): TableCell {
  return {
    stack: [
      { text: rotulo, fontSize: 7.5, color: '#64748b', bold: true },
      { text: n(valor), fontSize: 16, bold: true, color, margin: [0, 2, 0, 1] },
      { text: detalle, fontSize: 7, color: '#64748b' }
    ],
    fillColor: '#f8fafc', margin: [6, 5, 6, 5]
  };
}

export function documento(d: DatosInformeEnfermedades): TDocumentDefinitions {
  const pie = piePdf();
  const t = d.totales;
  const c: Content[] = [
    encabezadoPdf({ nombre: 'AgroAzuero', subtitulo: 'Reportes › Enfermedades' }),
    tituloPdf(TITULO),
    pie.linea,
    {
      text: d.filtros.map((f, i) => [{ text: `${f.etiqueta}: `, bold: true, color: '#334155' }, { text: f.valor + (i < d.filtros.length - 1 ? '   ·   ' : '') }]).flat(),
      fontSize: 8.5, color: '#475569'
    },
    { text: d.alcance, fontSize: 8, color: '#64748b', italics: true, margin: [0, 3, 0, 0] },
    { text: 'Resumen', style: 'seccion' },
    {
      table: {
        widths: ['*', '*', '*', '*', '*', '*'],
        body: [[
          cifra('Casos de enfermos', t.casos, `${n(t.sospechas)} sospecha · ${n(t.confirmados)} confirmados`, '#b45309'),
          cifra('Animales enfermos', t.enfermos, 'en los casos anotados', '#0369a1'),
          cifra('Muertes por enfermedad', t.muertes, 'animales', ROJO),
          cifra('Tratamientos', t.tratamientos, 'medicinas con enfermedad', '#6d28d9'),
          cifra('Fincas con registros', t.fincas, 'en el período', '#0f766e'),
          cifra('Notificación obligatoria', t.notificables, t.notificables ? 'registros: avisar al MIDA' : 'registros', t.notificables ? ROJO : '#0f172a')
        ]]
      },
      layout: { hLineWidth: () => 3, vLineWidth: () => 3, hLineColor: () => '#ffffff', vLineColor: () => '#ffffff' }
    },
  ];

  if (d.brotes.length) {
    c.push({ text: 'Posibles brotes', style: 'seccion', color: ROJO });
    c.push({
      table: { widths: ['*'], body: [[{
        stack: [
          { text: `La misma enfermedad en ${d.brote.fincas} fincas o más de un distrito en los últimos ${d.brote.dias} días.`, fontSize: 8, color: '#9f1239', margin: [0, 0, 0, 4] },
          ...d.brotes.map(b => ({
            text: [{ text: b.enfermedad, bold: true }, ` en ${b.fincas} fincas del distrito de ${b.distrito} (${b.provincia}).`,
              b.notificable ? { text: ' De notificación obligatoria: corresponde avisar al MIDA.', bold: true, color: ROJO } : ''],
            fontSize: 8.5, margin: [0, 1, 0, 1] as [number, number, number, number]
          }))
        ],
        fillColor: '#fff1f2', margin: [6, 5, 6, 5]
      }]] },
      layout: 'noBorders'
    });
  }

  if (!d.enfermedades.length) {
    c.push({ text: 'No hay enfermedades anotadas en este período. Se anotan en «Mis Aves», «Mis Cerdos» y «Mis Reses»: en las bajas, las medicinas y los casos de enfermos.', style: 'nota', margin: [0, 12, 0, 0] });
  } else {
    c.push({ text: 'Por enfermedad', style: 'seccion' });
    c.push(tabla(
      [{ t: 'Enfermedad' }, { t: 'Especies', w: 'auto' }, { t: 'Casos', num: true }, { t: 'Enfermos', num: true }, { t: 'Muertes', num: true }, { t: 'Tratamientos', num: true }, { t: 'Fincas', num: true }],
      d.enfermedades.map(e => [
        e.notificable ? { text: [e.nombre, { text: '  notificación obligatoria', color: ROJO, fontSize: 7, bold: true }] } : e.nombre,
        e.especies.map(s => ESPECIE[s] || s).join(', '),
        n(e.casos), n(e.enfermos), e.muertes ? { text: n(e.muertes), color: ROJO, bold: true } : '0', n(e.tratamientos), n(e.fincas)
      ])
    ));

    const semanas = d.semanas.filter(s => s.casos || s.muertes || s.enfermos);
    if (semanas.length) {
      c.push({ text: 'Por semana', style: 'seccion' });
      c.push(tabla(
        [{ t: 'Semana del', w: 'auto' }, { t: '' }, { t: 'Casos', num: true }, { t: 'Enfermos', num: true }, { t: 'Muertes', num: true }],
        semanas.map(s => {
          const max = Math.max(1, ...semanas.map(x => x.casos + x.muertes));
          const ancho = 160;
          const wc = Math.max(1, Math.round((s.casos / max) * ancho)), wm = Math.max(s.muertes ? 1 : 0, Math.round((s.muertes / max) * ancho));
          return [fecha(s.semana), {
            canvas: [
              ...(s.casos ? [{ type: 'rect' as const, x: 0, y: 2, w: wc, h: 5, color: '#f59e0b' }] : []),
              ...(s.muertes ? [{ type: 'rect' as const, x: s.casos ? wc + 1 : 0, y: 2, w: wm, h: 5, color: '#e11d48' }] : [])
            ]
          }, n(s.casos), n(s.enfermos), s.muertes ? { text: n(s.muertes), color: ROJO, bold: true } : '0'];
        })
      ));
      c.push({ text: [{ text: '■ ', color: '#f59e0b' }, 'Casos de enfermos   ', { text: '■ ', color: '#e11d48' }, 'Animales muertos'], style: 'nota', margin: [0, 3, 0, 0] });
    }

    c.push({ text: 'Por zona', style: 'seccion' });
    c.push(tabla(
      [{ t: 'Provincia', w: 'auto' }, { t: 'Distrito', w: 'auto' }, { t: 'Enfermedad' }, { t: 'Fincas', num: true }, { t: 'Casos', num: true }, { t: 'Enfermos', num: true }, { t: 'Muertes', num: true }],
      d.zonas.map(z => {
        const brote = z.fincas >= d.brote.fincas;
        const f = (v: string | number) => brote ? { text: String(v), fillColor: '#fff1f2' } : v;
        return [f(z.provincia), f(z.distrito), f(z.enfermedad + (z.notificable ? ' (notificación obligatoria)' : '')), f(n(z.fincas)), f(n(z.casos)), f(n(z.enfermos)), f(n(z.muertes))];
      })
    ));
    if (d.zonas.some(z => z.fincas >= d.brote.fincas)) c.push({ text: 'Las filas en rojo son posibles brotes.', style: 'nota', margin: [0, 3, 0, 0] });

    if (d.productos.length) {
      c.push({ text: 'Productos más usados', style: 'seccion' });
      c.push(tabla(
        [{ t: 'Enfermedad' }, { t: 'Producto' }, { t: 'Veces', num: true }, { t: 'Animales tratados', num: true }],
        d.productos.map(p => [p.enfermedad, p.producto, n(p.veces), n(p.animales)])
      ));
    }

    if (d.detalle?.length) {
      const conAsociado = d.detalle.some(r => r.asociado !== undefined);
      c.push({ text: 'Registros', style: 'seccion' });
      const que = (r: any) => r.tipo === 'muerte' ? { text: 'Muerte', color: ROJO, bold: true }
        : r.estado === 'confirmada' ? { text: 'Confirmado', color: '#0369a1', bold: true } : { text: 'Sospecha', color: '#b45309', bold: true };
      const lugar = (r: any) => ({
        stack: [
          { text: r.lugar ? (LUGAR[r.lugar_tipo] ? con(LUGAR[r.lugar_tipo], r.lugar) : r.lugar) : (SIN_LUGAR[r.lugar_tipo] || '—'), color: r.lugar ? undefined : '#94a3b8' },
          ...(r.grupo ? [{ text: con(r.especie === 'res' ? 'Res' : 'Lote', r.grupo), fontSize: 7, color: '#64748b' }] : [])
        ]
      });
      c.push(tabla(
        [{ t: 'Fecha', w: 'auto' }, { t: 'Especie', w: 'auto' }, { t: 'Qué', w: 'auto' }, { t: 'Enfermedad' }, { t: 'Animales', num: true }, { t: 'Finca' },
          { t: 'Galera / corral / potrero' }, { t: 'Zona' }, ...(conAsociado ? [{ t: 'Asociado' }] : [])],
        d.detalle.map(r => [
          fecha(r.fecha), ESPECIE1[r.especie] || r.especie, que(r),
          r.notificable ? { text: [r.enfermedad, { text: ' (notif.)', color: ROJO, fontSize: 7, bold: true }] } : r.enfermedad,
          n(r.animales), r.finca || '—', lugar(r),
          `${r.distrito || '—'}${r.provincia ? ', ' + r.provincia : ''}`,
          ...(conAsociado ? [r.asociado || '—'] : [])
        ])
      ));
    }
  }

  c.push({
    text: 'Los datos salen de lo anotado en «Mis Aves», «Mis Cerdos» y «Mis Reses»: las bajas o la muerte con su enfermedad, las medicinas con «Para qué enfermedad» y los casos de enfermos.',
    style: 'nota', margin: [0, 14, 0, 0]
  });

  return {
    pageSize: 'A4',
    pageOrientation: 'landscape',
    pageMargins: [36, 36, 36, MARGEN_PIE_PDF],
    info: { title: TITULO, author: 'AgroAzuero' },
    content: c,
    footer: pie.footer,
    styles: ESTILOS_PDF,
    defaultStyle: { fontSize: 8.5 }
  };
}
