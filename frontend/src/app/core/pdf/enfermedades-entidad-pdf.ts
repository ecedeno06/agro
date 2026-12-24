// -----------------------------------------------------------------------------
// Informe ejecutivo de vigilancia sanitaria para la entidad que monitorea las
// enfermedades (MIDA, Salud Animal). Mismo formato que los demás informes
// ejecutivos: resumen en viñetas, pastillas, alertas, tablas y firma.
// Totales anónimos por especie, enfermedad, zona y semana; solo las enfermedades
// de notificación obligatoria llevan finca, dueño, teléfono y ubicación.
// Lo preparan el superadmin y la administración de cada capítulo.
// -----------------------------------------------------------------------------
import type { Content, TableCell, TDocumentDefinitions } from 'pdfmake/interfaces';
import { FocoEnfermedad, MapaEnfermedadesPdf, prepararMapaEnfermedades, seccionMapaEnfermedades } from './enfermedades-mapa-pdf';
import { graficaSemanalPdf } from './enfermedades-grafica-pdf';
import { cargarPdfMake, encabezadoPdf, tituloPdf, piePdf, MARGEN_PIE_PDF, ESTILOS_PDF, lineasPdf, PDF_GREY } from './pdfmake.util';

export interface DatosInformeEntidad {
  alcance: string;
  destinatario: string;
  filtros: { etiqueta: string; valor: string }[];
  desde: string; hasta: string;
  totales: { casos: number; sospechas: number; confirmados: number; enfermos: number; muertes: number; tratamientos: number; fincas: number; notificables: number };
  previo?: { desde: string; hasta: string; casos: number; enfermos: number; muertes: number; notificables: number };
  especies?: { especie: string; casos: number; enfermos: number; muertes: number; fincas: number }[];
  brotes: { enfermedad: string; notificable: boolean; fincas: number; distrito: string; provincia: string }[];
  brote: { dias: number; fincas: number };
  enfermedades: { nombre: string; notificable: boolean; especies: string[]; casos: number; enfermos: number; muertes: number; tratamientos: number; fincas: number }[];
  semanas: { semana: string; casos: number; enfermos: number; muertes: number }[];
  zonas: { provincia: string; distrito: string; enfermedad: string; notificable: boolean; fincas: number; casos: number; enfermos: number; muertes: number }[];
  /** Puntos del mapa de calor (zonas; las fincas propias si reporta el asociado) y fincas sin ubicación. */
  focos?: FocoEnfermedad[]; focosSinUbicacion?: number;
  /** Lo prepara verInformeEntidad (imagen del mapa). */
  mapa?: MapaEnfermedadesPdf | null;
  notificables_detalle?: {
    fecha: string; especie: string; tipo: 'caso' | 'muerte'; estado: string | null; animales: number; enfermedad: string;
    finca: string | null; propietario: string | null; telefono: string | null; provincia: string | null; distrito: string | null; corregimiento: string | null;
    lat: number | null; lng: number | null; lugar_tipo?: string; lugar: string | null; grupo: string | null;
  }[];
}

const TITULO = 'Informe de vigilancia sanitaria';
const ESPECIE: Record<string, string> = { ave: 'Aves', cerdo: 'Cerdos', res: 'Bovinos' };
const ESPECIE1: Record<string, string> = { ave: 'Aves', cerdo: 'Porcino', res: 'Bovino' };
const LUGAR: Record<string, string> = { galera: 'Galera', corral: 'Corral', potrero: 'Potrero' };
const ROJO = '#be123c', AMBAR = '#b45309', AZUL = '#0369a1', VERDE = '#0f766e', TINTA = '#0f172a', TINTA_2 = '#64748b';
const n = (v: number) => new Intl.NumberFormat('es-PA').format(v || 0);
const fecha = (s: string) => (s || '').slice(0, 10).split('-').reverse().join('/');
const con = (palabra: string, nombre: string) => (nombre.toLowerCase().startsWith(palabra.toLowerCase()) ? nombre : `${palabra} ${nombre}`);
const plural = (v: number, uno: string, varios: string) => `${n(v)} ${v === 1 ? uno : varios}`;

export async function verInformeEntidad(d: DatosInformeEntidad): Promise<void> {
  const pdfMake = await cargarPdfMake();
  d = { ...d, mapa: await prepararMapaEnfermedades(d.focos, d.focosSinUbicacion) };
  const blob = await new Promise<Blob>(ok => pdfMake.createPdf(documento(d)).getBlob((b: Blob) => ok(b)));
  const { abrirVisorPdf } = await import('./visor-pdf');
  abrirVisorPdf({ titulo: TITULO, nombreArchivo: `informe-vigilancia-sanitaria-${d.desde}-al-${d.hasta}.pdf`, blob });
}

/** «▲ 25 % vs. período anterior» / «sin cambio» / «nuevo». */
function variacion(actual: number, antes: number | undefined, malo = true): { texto: string; color: string } {
  if (antes === undefined) return { texto: '', color: TINTA_2 };
  if (!antes && !actual) return { texto: 'Igual que el período anterior (0)', color: TINTA_2 };
  if (!antes) return { texto: `Nuevo: 0 en el período anterior`, color: malo ? ROJO : VERDE };
  const pct = Math.round(((actual - antes) / antes) * 100);
  if (pct === 0) return { texto: `Igual que el período anterior (${n(antes)})`, color: TINTA_2 };
  const sube = pct > 0;
  return { texto: `${sube ? '▲' : '▼'} ${Math.abs(pct)} % vs. anterior (${n(antes)})`, color: sube === malo ? ROJO : VERDE };
}

function tabla(columnas: { t: string; num?: boolean; w?: string | number }[], filas: (string | number | TableCell)[][], fontSize = 8.5): Content {
  const cab: TableCell[] = columnas.map(c => ({ text: c.t, style: 'th' }));
  const cuerpo: TableCell[][] = filas.map((f, i) => f.map((v, j) => {
    const base = typeof v === 'object' && v !== null ? v as any : { text: String(v) };
    return { style: columnas[j].num ? 'tdDerecha' : 'td', fontSize, fillColor: i % 2 ? PDF_GREY : undefined, ...base };
  }));
  return { table: { headerRows: 1, keepWithHeaderRows: 1, dontBreakRows: true, widths: columnas.map(c => c.w ?? (c.num ? 'auto' : '*')), body: [cab, ...cuerpo] }, layout: lineasPdf };
}

/** Un título de sección nunca queda solo al final de la página: si la tabla que le sigue
 *  es corta, título y tabla van juntos (pasan enteros a la página siguiente). */
function juntarTitulos(c: Content[]): Content[] {
  const out: Content[] = [];
  for (let i = 0; i < c.length; i++) {
    const a: any = c[i], b: any = c[i + 1];
    if (a?.style === 'seccion' && b?.table && b.table.body.length <= 18) {
      const { pageBreak, ...titulo } = a;
      out.push({ stack: [titulo, b], unbreakable: true, pageBreak } as any);
      i++;
    } else out.push(a);
  }
  return out;
}

function recuadro(texto: Content, fondo: string, borde?: string): Content {
  return {
    table: { widths: ['*'], body: [[{ stack: Array.isArray(texto) ? texto : [texto], fillColor: fondo, margin: [8, 6, 8, 6] }]] },
    layout: borde ? { hLineColor: () => borde, vLineColor: () => borde, hLineWidth: () => 0.8, vLineWidth: () => 0.8 } : 'noBorders',
    margin: [0, 6, 0, 0]
  };
}

/** Viñetas del resumen ejecutivo, en palabras. */
function resumen(d: DatosInformeEntidad): string[] {
  const t = d.totales, p = d.previo;
  const v: string[] = [];
  v.push(`Del ${fecha(d.desde)} al ${fecha(d.hasta)} los productores anotaron ${plural(t.casos, 'caso', 'casos')} de animales enfermos `
    + `(${plural(t.enfermos, 'animal', 'animales')}; ${plural(t.confirmados, 'confirmado', 'confirmados')} por veterinario y ${n(t.sospechas)} en sospecha) `
    + `y ${plural(t.muertes, 'muerte', 'muertes')} por enfermedad, en ${plural(t.fincas, 'finca', 'fincas')}.`);
  if (p) {
    const cambio = (que: string, art: string, ahora: number, antes: number) => {
      if (ahora === antes) return `${art} ${que} se mantuvieron (${n(ahora)})`;
      if (!antes) return `${art} ${que} pasaron de 0 a ${n(ahora)}`;
      const pct = Math.abs(Math.round(((ahora - antes) / antes) * 100));
      return `${art} ${que} ${ahora > antes ? 'subieron' : 'bajaron'} ${pct} % (de ${n(antes)} a ${n(ahora)})`;
    };
    v.push(`Frente al período anterior (${fecha(p.desde)} al ${fecha(p.hasta)}), ${cambio('casos', 'los', t.casos, p.casos)} y ${cambio('muertes', 'las', t.muertes, p.muertes)}.`);
  }
  const top = d.enfermedades.filter(e => e.nombre !== 'Sin saber cuál')[0];
  if (top) v.push(`La enfermedad con más registros fue ${top.nombre} (${plural(top.casos, 'caso', 'casos')}, ${plural(top.muertes, 'muerte', 'muertes')}, ${plural(top.fincas, 'finca', 'fincas')}).`);
  const sinSaber = d.enfermedades.find(e => e.nombre === 'Sin saber cuál');
  if (sinSaber && (sinSaber.casos + sinSaber.muertes)) v.push(`${plural(sinSaber.casos + sinSaber.muertes, 'registro no indica', 'registros no indican')} la enfermedad (sospecha sin diagnóstico).`);
  const esp = (d.especies || []).filter(e => e.casos || e.muertes).sort((a, b) => (b.casos + b.muertes) - (a.casos + a.muertes));
  if (esp.length) v.push(`Por especie: ${esp.map(e => `${ESPECIE[e.especie] || e.especie} ${plural(e.casos, 'caso', 'casos')} y ${plural(e.muertes, 'muerte', 'muertes')}`).join('; ')}.`);
  const notif = [...new Set((d.notificables_detalle || []).map(r => r.enfermedad))];
  v.push(t.notificables
    ? `Atención: ${plural(t.notificables, 'registro', 'registros')} de enfermedades de notificación obligatoria (${notif.join(', ')}). El detalle con finca, responsable y ubicación está en la sección «Notificación obligatoria».`
    : 'No hubo registros de enfermedades de notificación obligatoria en el período.');
  v.push(d.brotes.length
    ? `Se detectaron ${plural(d.brotes.length, 'posible brote', 'posibles brotes')}: ${d.brotes.map(b => `${b.enfermedad} en ${b.fincas} fincas de ${b.distrito} (${b.provincia})`).join('; ')}.`
    : `No se detectaron posibles brotes (la misma enfermedad en ${d.brote.fincas} o más fincas de un distrito en ${d.brote.dias} días).`);
  return v;
}

export function documento(d: DatosInformeEntidad): TDocumentDefinitions {
  const pie = piePdf({ etiqueta: 'Preparado por' });
  const t = d.totales, p = d.previo;
  const c: Content[] = [
    encabezadoPdf({ nombre: 'AgroAzuero', subtitulo: `Informe ejecutivo · ${d.alcance}` }),
    tituloPdf(TITULO),
    pie.linea,
    {
      table: {
        widths: ['auto', '*'],
        body: [
          [{ text: 'Para:', bold: true, color: TINTA_2 }, { text: d.destinatario, bold: true, color: TINTA }],
          [{ text: 'De:', bold: true, color: TINTA_2 }, { text: `AgroAzuero · ${d.alcance}` }],
          [{ text: 'Período:', bold: true, color: TINTA_2 }, { text: `${fecha(d.desde)} al ${fecha(d.hasta)}` }],
        ]
      },
      layout: 'noBorders', fontSize: 9, margin: [0, 8, 0, 0]
    },
    { text: 'Filtros aplicados', style: 'seccion' },
    {
      text: d.filtros.map((f, i) => [{ text: `${f.etiqueta}: `, bold: true, color: '#334155' }, { text: f.valor + (i < d.filtros.length - 1 ? '   ·   ' : '') }]).flat(),
      fontSize: 8.5, color: '#475569'
    },
    { text: 'Resumen ejecutivo', style: 'seccion' },
    { ul: resumen(d).map(x => ({ text: x, margin: [0, 1.5, 0, 1.5] as [number, number, number, number] })), fontSize: 9.5, color: '#1e293b' },
  ];

  // Pastillas
  const pastilla = (rotulo: string, valor: number, sub: { texto: string; color: string } | string, color: string): TableCell => ({
    stack: [
      { text: rotulo.toUpperCase(), fontSize: 6.5, bold: true, color: TINTA_2 },
      { text: n(valor), fontSize: 15, bold: true, color, margin: [0, 3, 0, 1] },
      typeof sub === 'string' ? { text: sub, fontSize: 7, color: TINTA_2 } : { text: sub.texto, fontSize: 7, color: sub.color }
    ],
    fillColor: PDF_GREY, margin: [6, 6, 6, 6]
  });
  c.push({
    table: {
      widths: ['*', '*', '*', '*', '*'],
      body: [[
        pastilla('Casos de enfermos', t.casos, variacion(t.casos, p?.casos), AMBAR),
        pastilla('Animales enfermos', t.enfermos, variacion(t.enfermos, p?.enfermos), AZUL),
        pastilla('Muertes por enfermedad', t.muertes, variacion(t.muertes, p?.muertes), ROJO),
        pastilla('Notificación obligatoria', t.notificables, variacion(t.notificables, p?.notificables), t.notificables ? ROJO : TINTA),
        pastilla('Fincas con registros', t.fincas, `${n(t.tratamientos)} tratamientos anotados`, VERDE),
      ]]
    },
    layout: { hLineColor: () => '#ffffff', vLineColor: () => '#ffffff', hLineWidth: () => 3, vLineWidth: () => 3 },
    margin: [0, 12, 0, 0]
  });

  // Alertas
  if (d.brotes.length || t.notificables) {
    c.push({ text: 'Alertas', style: 'seccion', color: ROJO });
    const lineas: Content[] = [];
    for (const b of d.brotes) lineas.push({
      text: [{ text: 'Posible brote: ', bold: true, color: ROJO }, { text: b.enfermedad, bold: true }, ` en ${b.fincas} fincas del distrito de ${b.distrito} (${b.provincia}) en los últimos ${d.brote.dias} días.`,
        b.notificable ? { text: ' De notificación obligatoria.', bold: true, color: ROJO } : ''],
      fontSize: 9, margin: [0, 1, 0, 1]
    });
    const porEnf = new Map<string, { registros: number; animales: number; fincas: Set<string> }>();
    for (const r of d.notificables_detalle || []) {
      if (!porEnf.has(r.enfermedad)) porEnf.set(r.enfermedad, { registros: 0, animales: 0, fincas: new Set() });
      const x = porEnf.get(r.enfermedad)!; x.registros++; x.animales += r.animales; if (r.finca) x.fincas.add(r.finca);
    }
    for (const [enf, x] of porEnf) lineas.push({
      text: [{ text: 'Notificación obligatoria: ', bold: true, color: ROJO }, { text: enf, bold: true }, `: ${plural(x.registros, 'registro', 'registros')}, ${plural(x.animales, 'animal', 'animales')}, ${plural(x.fincas.size, 'finca', 'fincas')}.`],
      fontSize: 9, margin: [0, 1, 0, 1]
    });
    c.push(recuadro(lineas, '#fff1f2', '#fda4af'));
  }

  // Por especie
  if (d.especies?.some(e => e.casos || e.muertes)) {
    c.push({ text: 'Por especie', style: 'seccion' });
    c.push(tabla(
      [{ t: 'Especie' }, { t: 'Casos', num: true, w: 60 }, { t: 'Animales enfermos', num: true, w: 80 }, { t: 'Muertes', num: true, w: 60 }, { t: 'Fincas', num: true, w: 60 }],
      d.especies.filter(e => e.casos || e.muertes).map(e => [ESPECIE[e.especie] || e.especie, n(e.casos), n(e.enfermos), e.muertes ? { text: n(e.muertes), color: ROJO, bold: true } : '0', n(e.fincas)])
    ));
  }

  // Por enfermedad
  c.push({ text: 'Por enfermedad', style: 'seccion' });
  if (d.enfermedades.length) {
    c.push(tabla(
      [{ t: 'Enfermedad' }, { t: 'Especies', w: 58 }, { t: 'Casos', num: true }, { t: 'Enfermos', num: true }, { t: 'Muertes', num: true }, { t: 'Fincas', num: true }],
      d.enfermedades.map(e => [
        e.notificable ? { text: [e.nombre, { text: '  notificación obligatoria', color: ROJO, fontSize: 7, bold: true }] } : e.nombre,
        e.especies.map(s => ESPECIE[s] || s).join(', '), n(e.casos), n(e.enfermos), e.muertes ? { text: n(e.muertes), color: ROJO, bold: true } : '0', n(e.fincas)
      ])
    ));
  } else c.push({ text: 'Sin registros en el período.', style: 'nota' });

  // Por zona
  if (d.zonas.length) {
    c.push({ text: 'Por zona', style: 'seccion' });
    c.push(tabla(
      [{ t: 'Provincia', w: 'auto' }, { t: 'Distrito', w: 'auto' }, { t: 'Enfermedad' }, { t: 'Fincas', num: true }, { t: 'Casos', num: true }, { t: 'Enfermos', num: true }, { t: 'Muertes', num: true }],
      d.zonas.map(z => {
        const brote = z.fincas >= d.brote.fincas;
        const f = (v: string) => (brote ? { text: v, fillColor: '#fff1f2' } : v);
        return [f(z.provincia), f(z.distrito), f(z.enfermedad + (z.notificable ? ' (notif. obligatoria)' : '')), f(n(z.fincas)), f(n(z.casos)), f(n(z.enfermos)), f(n(z.muertes))];
      })
    ));
    if (d.zonas.some(z => z.fincas >= d.brote.fincas)) c.push({ text: 'Las filas en rojo son posibles brotes.', style: 'nota', margin: [0, 3, 0, 0] });
  }
  if (d.mapa) c.push(...seccionMapaEnfermedades(d.mapa, 515, false));

  // Evolución semanal: barras apiladas (enfermos + muertos) y la tabla de las semanas con registros.
  const grafica = graficaSemanalPdf(d.semanas, d.desde, d.hasta, 515);
  if (grafica.length) {
    c.push({ stack: [{ text: 'Evolución semanal', style: 'seccion' }, ...grafica], unbreakable: true } as any);
    const conDatos = d.semanas.filter(s => s.casos || s.enfermos || s.muertes);
    if (conDatos.length <= 15) c.push({ ...(tabla(
      [{ t: 'Semana del', w: 'auto' }, { t: 'Casos anotados', num: true, w: '*' }, { t: 'Animales enfermos', num: true, w: '*' }, { t: 'Animales muertos', num: true, w: '*' }, { t: 'Afectados', num: true, w: '*' }],
      conDatos.map(s => [fecha(s.semana), n(s.casos), n(s.enfermos), s.muertes ? { text: n(s.muertes), color: ROJO, bold: true } : '0', { text: n(s.enfermos + s.muertes), bold: true }])
    ) as any), margin: [0, 8, 0, 0] });
  }

  // Notificación obligatoria: identificado
  const det = d.notificables_detalle || [];
  c.push({ text: 'Notificación obligatoria: detalle para seguimiento', style: 'seccion', pageBreak: det.length ? 'before' : undefined });
  if (det.length) {
    c.push(recuadro({ text: 'Uso exclusivo para la vigilancia y el control sanitario. Contiene datos personales de productores: no lo comparta con otros fines.', fontSize: 8, color: '#9f1239', bold: true }, '#fff1f2'));
    c.push({ text: ' ', fontSize: 4 });
    c.push(tabla(
      [{ t: 'Fecha', w: 'auto' }, { t: 'Enfermedad / especie', w: 95 }, { t: 'Situación', w: 'auto' }, { t: 'Anim.', num: true }, { t: 'Finca y responsable' }, { t: 'Ubicación' }],
      det.map(r => [
        fecha(r.fecha),
        { stack: [{ text: r.enfermedad, bold: true }, { text: ESPECIE1[r.especie] || r.especie, fontSize: 7, color: TINTA_2 }] },
        r.tipo === 'muerte' ? { text: 'Muerte', color: ROJO, bold: true } : r.estado === 'confirmada' ? { text: 'Confirmado', color: AZUL, bold: true } : { text: 'Sospecha', color: AMBAR, bold: true },
        n(r.animales),
        { stack: [
          { text: r.finca || '—', bold: true },
          { text: r.propietario || '—', fontSize: 7.5 },
          ...(r.telefono ? [{ text: `Tel. ${r.telefono}`, fontSize: 7.5, color: TINTA_2 }] : []),
          ...(r.lugar || r.grupo ? [{ text: [r.lugar ? (LUGAR[r.lugar_tipo || ''] ? con(LUGAR[r.lugar_tipo || ''], r.lugar) : r.lugar) : '', r.lugar && r.grupo ? ' · ' : '', r.grupo ? con(r.especie === 'res' ? 'Res' : 'Lote', r.grupo) : ''].join(''), fontSize: 7, color: TINTA_2 }] : [])
        ] },
        { stack: [
          { text: [r.corregimiento, r.distrito, r.provincia].filter(Boolean).join(', ') || '—' },
          ...(r.lat && r.lng ? [{ text: `${r.lat.toFixed(5)}, ${r.lng.toFixed(5)}`, fontSize: 7, color: AZUL, link: `https://www.google.com/maps?q=${r.lat},${r.lng}` }] : [{ text: 'Sin coordenadas', fontSize: 7, color: TINTA_2 }])
        ] }
      ]),
      8
    ));
    c.push({ text: 'Las coordenadas abren el mapa al tocarlas. «Sospecha»: el productor lo anotó sin confirmación veterinaria.', style: 'nota', margin: [0, 3, 0, 0] });
  } else {
    c.push({ text: 'Sin registros de enfermedades de notificación obligatoria en el período.', style: 'nota' });
  }

  // Nota sobre los datos
  c.push({ text: 'Sobre los datos', style: 'seccion' });
  c.push({
    ul: [
      'Fuente: lo que cada productor anota en AgroAzuero («Mis Aves», «Mis Cerdos» y «Mis Reses»): casos de animales enfermos, muertes con su enfermedad y tratamientos.',
      '«Confirmado» significa que el productor indicó diagnóstico veterinario; «Sospecha», que aún no está confirmado.',
      `«Posible brote»: la misma enfermedad anotada en ${d.brote.fincas} o más fincas de un mismo distrito en los últimos ${d.brote.dias} días.`,
      'Los totales no identifican a nadie. Solo las enfermedades de notificación obligatoria llevan finca, responsable y ubicación.',
    ],
    fontSize: 8, color: '#475569'
  });

  // Firma
  const linea = (rotulo: string): Content => ({ stack: [{ canvas: [{ type: 'line', x1: 0, y1: 0, x2: 150, y2: 0, lineWidth: 0.6, lineColor: '#94a3b8' }], margin: [0, 26, 0, 3] }, { text: rotulo, fontSize: 8, color: TINTA_2 }] });
  c.push({ columns: [linea('Preparado por (nombre y firma)'), linea('Cargo'), linea('Fecha de entrega')], columnGap: 20, margin: [0, 18, 0, 0], unbreakable: true } as any);

  return {
    pageSize: 'A4',
    pageMargins: [40, 40, 40, MARGEN_PIE_PDF],
    info: { title: TITULO, author: 'AgroAzuero', subject: d.destinatario },
    content: juntarTitulos(c),
    footer: pie.footer,
    styles: ESTILOS_PDF,
    defaultStyle: { fontSize: 9 }
  };
}
