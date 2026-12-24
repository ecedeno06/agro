import { query } from '../db.js';
import { resolverScope } from '../security/scope.helper.js';
import { tienePermisoMenu } from '../security/permisos.helper.js';
import { BROTE_DIAS, BROTE_FINCAS } from '../notificaciones/avisos-enfermedades.js';

/**
 * Estadísticas de enfermedades (fase E4), por niveles de privacidad:
 *  - asociado: solo sus registros (con sus fincas);
 *  - administración del capítulo: su capítulo por zona y semana, SIN nombres de asociados ni de fincas;
 *  - superadmin: todo, con el detalle (asociado y finca) para dar seguimiento.
 * El informe para proveedores (PDF) se arma en la web con `modo=proveedores` (solo superadmin):
 * totales por provincia y mes, sin asociados ni fincas.
 *
 * Cuentan: casos de enfermos (sospecha o confirmada), muertes con enfermedad (y las bajas de aves
 * por «enfermedad» sin saber cuál) y tratamientos (medicinas de aves y cerdos, gastos de salud de reses).
 */
export const MENU_ESTADISTICAS = '/enfermedades-estadisticas';
const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;
const ESPECIES = ['ave', 'cerdo', 'res'];
const esAsociado = (req) => ['aso', 'asociado'].includes(String(req.userRol || '').trim().toLowerCase());

async function puedeVer(req) {
  if (resolverScope(req).esGlobal) return true;
  if (!req.userRolId) return false;
  const m = await query('SELECT id FROM public.menus WHERE ruta = $1 ORDER BY id LIMIT 1', [MENU_ESTADISTICAS]);
  if (!m.rowCount) return false;
  return tienePermisoMenu(req.userRolId, req.userId, m.rows[0].id, 'ver');
}

/** Casos y muertes: especie, tipo, estado, animales, fecha, enfermedad, finca, dueño, y dónde estaban (galera, corral o potrero) con su lote o res. */
const SQL_EVENTOS = `
  SELECT 'ave' AS especie, 'muerte' AS tipo, NULL::text AS estado, b.aves AS animales, b.fecha, b.id_enfermedad, l.id_finca, l.id_propietario,
      'galera' AS lugar_tipo, (SELECT g.nombre FROM public.aves_galpones g WHERE g.id_galpon = l.id_galpon) AS lugar, l.nombre AS grupo
    FROM public.aves_bajas b JOIN public.aves_lotes l ON l.id_lote = b.id_lote
    WHERE b.id_enfermedad IS NOT NULL OR b.causa = 'enfermedad'
  UNION ALL SELECT 'ave', 'caso', c.estado, c.aves, c.fecha, c.id_enfermedad, l.id_finca, l.id_propietario,
      'galera', (SELECT g.nombre FROM public.aves_galpones g WHERE g.id_galpon = l.id_galpon), l.nombre
    FROM public.aves_casos c JOIN public.aves_lotes l ON l.id_lote = c.id_lote
  UNION ALL SELECT 'cerdo', 'muerte', NULL, b.cabezas, b.fecha, b.id_enfermedad, l.id_finca, l.id_propietario,
      'corral', (SELECT co.nombre FROM public.cerdos_corrales co WHERE co.id_corral = l.id_corral), l.nombre
    FROM public.cerdos_bajas b JOIN public.cerdos_lotes l ON l.id_lote = b.id_lote
    WHERE b.id_enfermedad IS NOT NULL
  UNION ALL SELECT 'cerdo', 'caso', c.estado, c.cerdos, c.fecha, c.id_enfermedad, l.id_finca, l.id_propietario,
      'corral', (SELECT co.nombre FROM public.cerdos_corrales co WHERE co.id_corral = l.id_corral), l.nombre
    FROM public.cerdos_casos c JOIN public.cerdos_lotes l ON l.id_lote = c.id_lote
  UNION ALL SELECT 'res', 'muerte', NULL, 1, COALESCE(r.fecha_baja, r.actualizado_en::date), r.id_enfermedad, r.id_finca, r.id_propietario,
      'potrero', (SELECT po.nombre FROM public.potreros po WHERE po.id_potrero = r.id_potrero), NULLIF(TRIM(CONCAT_WS(' · ', r.arete, r.nombre)), '')
    FROM public.reses r WHERE r.id_enfermedad IS NOT NULL AND r.estado = 'muerta'
  UNION ALL SELECT 'res', 'caso', c.estado, 1, c.fecha, c.id_enfermedad, r.id_finca, r.id_propietario,
      'potrero', (SELECT po.nombre FROM public.potreros po WHERE po.id_potrero = r.id_potrero), NULLIF(TRIM(CONCAT_WS(' · ', r.arete, r.nombre)), '')
    FROM public.res_casos c JOIN public.reses r ON r.id_res = c.id_res`;

/** Tratamientos con enfermedad: especie, animales, producto, fecha, enfermedad, finca y dueño. */
const SQL_TRATAMIENTOS = `
  SELECT 'ave' AS especie, COALESCE(a.aves, 0) AS animales, a.producto, a.fecha, a.id_enfermedad, l.id_finca, l.id_propietario
    FROM public.aves_aplicaciones a JOIN public.aves_lotes l ON l.id_lote = a.id_lote WHERE a.id_enfermedad IS NOT NULL
  UNION ALL SELECT 'cerdo', COALESCE(a.cerdos, 0), a.producto, a.fecha, a.id_enfermedad, l.id_finca, l.id_propietario
    FROM public.cerdos_aplicaciones a JOIN public.cerdos_lotes l ON l.id_lote = a.id_lote WHERE a.id_enfermedad IS NOT NULL
  UNION ALL SELECT 'res', 1, g.descripcion, g.fecha, g.id_enfermedad, r.id_finca, r.id_propietario
    FROM public.res_gastos g JOIN public.reses r ON r.id_res = g.id_res WHERE g.id_enfermedad IS NOT NULL`;

const lunes = (iso) => {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
};
const sinZona = (v, txt) => (v && String(v).trim()) || txt;
/** Tamaño de la zona del mapa de calor del capítulo (grados; 0.05 ≈ 5.5 km): no deja ver la finca exacta. */
const CELDA_ZONA = 0.05;
/** Punto de la finca: el que marcó o, si no, el centro de su polígono. [lat, lng] o null. */
function puntoFinca(r) {
  const lat = Number(r.f_lat), lng = Number(r.f_lng);
  if (Number.isFinite(lat) && Number.isFinite(lng) && lat && lng) return [lat, lng];
  let geo = r.f_area;
  if (typeof geo === 'string') { try { geo = JSON.parse(geo); } catch { return null; } }
  if (geo?.type === 'Feature') geo = geo.geometry;
  const anillo = geo?.type === 'Polygon' && Array.isArray(geo.coordinates) ? geo.coordinates[0] : null;
  if (!Array.isArray(anillo)) return null;
  const pts = anillo.filter(p => Array.isArray(p) && Number.isFinite(Number(p[0])) && Number.isFinite(Number(p[1])));
  if (pts.length < 3) return null;
  return [pts.reduce((t, p) => t + Number(p[1]), 0) / pts.length, pts.reduce((t, p) => t + Number(p[0]), 0) / pts.length];
}

/**
 * GET /api/enfermedades/estadisticas?desde=&hasta=&especie=&id_enfermedad=&capitulo=1,3&modo=proveedores
 */
export const getEstadisticas = async (req, res, next) => {
  try {
    if (!(await puedeVer(req))) return res.status(403).json({ message: 'Su rol no tiene permiso para ver las estadísticas de enfermedades. Se asigna en Roles y Permisos.' });
    const { esGlobal, idCapitulo } = resolverScope(req);
    const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Panama' }).format(new Date());
    const hace = new Date(Date.parse(hoy) - 89 * 86400000).toISOString().slice(0, 10);
    const desde = FECHA_RE.test(String(req.query.desde || '')) ? String(req.query.desde) : hace;
    const hasta = FECHA_RE.test(String(req.query.hasta || '')) ? String(req.query.hasta) : hoy;
    const especie = ESPECIES.includes(req.query.especie) ? req.query.especie : null;
    const idEnf = Number(req.query.id_enfermedad) > 0 ? Number(req.query.id_enfermedad) : null;
    const proveedores = req.query.modo === 'proveedores';
    if (proveedores && !esGlobal) return res.status(403).json({ message: 'Solo el superadmin prepara el informe para proveedores.' });
    // Informe para la entidad que vigila las enfermedades: superadmin (todos o un capítulo), administración (su capítulo)
    // y el asociado (solo sus propios animales, para reportar él mismo al MIDA)
    const entidad = req.query.modo === 'entidad';

    // Alcance por dueño de los animales
    const params = [desde, hasta, especie, idEnf];
    const caps = [...new Set(String(req.query.capitulo || '').split(',').map(Number).filter(v => Number.isInteger(v) && v > 0))].slice(0, 100);
    let modo, cond;
    if (esGlobal) {
      modo = proveedores ? 'proveedores' : entidad ? 'entidad' : 'global';
      // Uno o varios capítulos (capitulo=1,3,5); sin capítulo = todos
      if (caps.length) {
        params.push(caps);
        cond = `x.id_propietario IN (SELECT ur.id_usuario FROM public.usuario_rol ur WHERE ur.activo = true AND ur.id_capitulo = ANY($${params.length}::int[]))`;
      } else cond = 'TRUE';
    } else if (esAsociado(req)) {
      modo = entidad ? 'entidad' : 'propio';
      params.push(req.userId);
      cond = `x.id_propietario = $${params.length}`;
    } else {
      modo = entidad ? 'entidad' : 'capitulo';
      if (idCapitulo == null) return res.json({ modo, desde, hasta, vacio: true });
      params.push(idCapitulo);
      cond = `x.id_propietario IN (SELECT ur.id_usuario FROM public.usuario_rol ur WHERE ur.activo = true AND ur.id_capitulo = $${params.length})`;
    }
    const filtro = `x.fecha BETWEEN $1 AND $2 AND ($3::text IS NULL OR x.especie = $3) AND ($4::int IS NULL OR x.id_enfermedad = $4) AND ${cond}`;
    const conNombres = modo === 'global' || modo === 'propio' || modo === 'entidad';
    const columnas = `x.*, x.fecha::text AS dia, e.nombre AS enfermedad, COALESCE(e.notificable, false) AS notificable,
      NULLIF(TRIM(f.id_privincia::text), '') AS provincia, NULLIF(TRIM(f.id_distrito::text), '') AS distrito,
      f.mapa_latitud::float AS f_lat, f.mapa_logitud::float AS f_lng, f.ubicacion_mapa AS f_area
      ${conNombres ? ", f.nombre_finca, TRIM(CONCAT(u.nombre, ' ', COALESCE(u.apellidos, ''))) AS asociado, f.tamano::float AS f_tam" : ''}
      ${modo === 'entidad' ? ", NULLIF(TRIM(f.id_corregimiento::text), '') AS corregimiento, f.mapa_latitud::float AS lat, f.mapa_logitud::float AS lng, NULLIF(TRIM(u.telefono), '') AS telefono" : ''}`;
    const joins = `LEFT JOIN public.enfermedades e ON e.id_enfermedad = x.id_enfermedad
      LEFT JOIN public.fincas f ON f.id_finca = x.id_finca
      ${conNombres ? 'LEFT JOIN public.usuarios u ON u."idUsuario" = x.id_propietario' : ''}`;
    const [ev, tr] = await Promise.all([
      query(`SELECT ${columnas} FROM (${SQL_EVENTOS}) x ${joins} WHERE ${filtro} ORDER BY x.fecha DESC`, params),
      query(`SELECT ${columnas} FROM (${SQL_TRATAMIENTOS}) x ${joins} WHERE ${filtro} ORDER BY x.fecha DESC`, params),
    ]);
    const eventos = ev.rows, trat = tr.rows;
    const nombreEnf = (r) => r.enfermedad || 'Sin saber cuál';
    const claveEnf = (r) => r.id_enfermedad ?? 0;

    // Por enfermedad
    const enf = new Map();
    const porEnf = (r) => {
      const k = claveEnf(r);
      if (!enf.has(k)) enf.set(k, { id_enfermedad: r.id_enfermedad, nombre: nombreEnf(r), notificable: r.notificable, casos: 0, sospechas: 0, confirmados: 0, enfermos: 0, muertes: 0, tratamientos: 0, tratados: 0, fincas: new Set(), especies: new Set() });
      return enf.get(k);
    };
    for (const r of eventos) {
      const e = porEnf(r);
      e.especies.add(r.especie);
      if (r.id_finca) e.fincas.add(r.id_finca);
      if (r.tipo === 'caso') { e.casos++; e.enfermos += Number(r.animales) || 0; r.estado === 'confirmada' ? e.confirmados++ : e.sospechas++; }
      else e.muertes += Number(r.animales) || 0;
    }
    for (const r of trat) { const e = porEnf(r); e.especies.add(r.especie); e.tratamientos++; e.tratados += Number(r.animales) || 0; }
    const enfermedades = [...enf.values()]
      .map(e => ({ ...e, fincas: e.fincas.size, especies: [...e.especies] }))
      .sort((a, b) => (b.casos + b.muertes) - (a.casos + a.muertes) || b.tratamientos - a.tratamientos);

    // Por zona (provincia y distrito) y enfermedad
    const zonas = new Map();
    for (const r of eventos) {
      const k = `${sinZona(r.provincia, 'Sin provincia')}|${sinZona(r.distrito, 'Sin distrito')}|${claveEnf(r)}`;
      if (!zonas.has(k)) zonas.set(k, { provincia: sinZona(r.provincia, 'Sin provincia'), distrito: sinZona(r.distrito, 'Sin distrito'), enfermedad: nombreEnf(r), notificable: r.notificable, casos: 0, enfermos: 0, muertes: 0, fincas: new Set() });
      const z = zonas.get(k);
      if (r.id_finca) z.fincas.add(r.id_finca);
      if (r.tipo === 'caso') { z.casos++; z.enfermos += Number(r.animales) || 0; } else z.muertes += Number(r.animales) || 0;
    }
    const porZona = [...zonas.values()].map(z => ({ ...z, fincas: z.fincas.size }))
      .sort((a, b) => b.fincas - a.fincas || (b.casos + b.muertes) - (a.casos + a.muertes));

    // Por semana (lunes)
    const sem = new Map();
    for (const r of eventos) {
      const k = lunes(r.dia);
      if (!sem.has(k)) sem.set(k, { semana: k, casos: 0, enfermos: 0, muertes: 0 });
      const s = sem.get(k);
      if (r.tipo === 'caso') { s.casos++; s.enfermos += Number(r.animales) || 0; } else s.muertes += Number(r.animales) || 0;
    }
    const semanas = [...sem.values()].sort((a, b) => a.semana.localeCompare(b.semana));


    // Productos usados por enfermedad (insumo para proveedores; sin dueños)
    const prod = new Map();
    for (const r of trat) {
      const p = String(r.producto || '').trim().replace(/\s+/g, ' ');
      if (!p) continue;
      const k = `${claveEnf(r)}|${p.toLowerCase()}`;
      if (!prod.has(k)) prod.set(k, { enfermedad: nombreEnf(r), producto: p, veces: 0, animales: 0 });
      const x = prod.get(k); x.veces++; x.animales += Number(r.animales) || 0;
    }
    const productos = [...prod.values()].sort((a, b) => b.veces - a.veces).slice(0, 40);

    // Por provincia y mes (informe para proveedores)
    const pm = new Map();
    const fila = (r) => {
      const mes = r.dia.slice(0, 7), prov = sinZona(r.provincia, 'Sin provincia');
      const k = `${mes}|${prov}|${claveEnf(r)}`;
      if (!pm.has(k)) pm.set(k, { mes, provincia: prov, enfermedad: nombreEnf(r), casos: 0, enfermos: 0, muertes: 0, tratamientos: 0, tratados: 0 });
      return pm.get(k);
    };
    for (const r of eventos) { const x = fila(r); if (r.tipo === 'caso') { x.casos++; x.enfermos += Number(r.animales) || 0; } else x.muertes += Number(r.animales) || 0; }
    for (const r of trat) { const x = fila(r); x.tratamientos++; x.tratados += Number(r.animales) || 0; }
    const regionMes = [...pm.values()].sort((a, b) => a.mes.localeCompare(b.mes) || a.provincia.localeCompare(b.provincia) || a.enfermedad.localeCompare(b.enfermedad));

    // Posibles brotes vigentes (últimos BROTE_DIAS días, misma enfermedad en BROTE_FINCAS fincas de un distrito)
    const desdeBrote = new Date(Date.parse(hoy) - BROTE_DIAS * 86400000).toISOString().slice(0, 10);
    const br = new Map();
    for (const r of eventos) {
      if (!r.id_enfermedad || !r.id_finca || !r.distrito || !r.provincia || r.dia < desdeBrote) continue;
      const k = `${r.id_enfermedad}|${r.provincia}|${r.distrito}`;
      if (!br.has(k)) br.set(k, { enfermedad: r.enfermedad, notificable: r.notificable, provincia: r.provincia, distrito: r.distrito, fincas: new Set() });
      br.get(k).fincas.add(r.id_finca);
    }
    const brotes = [...br.values()].map(b => ({ ...b, fincas: b.fincas.size })).filter(b => b.fincas >= BROTE_FINCAS);

    // Mapa de calor: enfermos y muertos por finca (asociado y superadmin) o por zona de unos 5 km sin
    // nombres ni ubicación exacta (administración del capítulo). La fecha del primer registro ayuda a ver el origen.
    // Por finca: asociado (lo suyo, también en su informe para el MIDA) y superadmin (pantalla e informe para el MIDA);
    // la administración del capítulo, por zona.
    const porFinca = modo === 'global' || modo === 'propio' || (modo === 'entidad' && (esGlobal || esAsociado(req)));
    const focosMap = new Map();
    const sinUbic = new Set();
    for (const r of eventos) {
      if (!r.id_finca) continue;
      const pto = puntoFinca(r);
      if (!pto) { sinUbic.add(r.id_finca); continue; }
      const celda = [Math.floor(pto[0] / CELDA_ZONA), Math.floor(pto[1] / CELDA_ZONA)];
      const k = porFinca ? `f${r.id_finca}` : celda.join(':');
      let fo = focosMap.get(k);
      if (!fo) {
        fo = porFinca
          ? { lat: pto[0], lng: pto[1], finca: r.nombre_finca || 'Finca', id_finca: r.id_finca }
          : { lat: (celda[0] + 0.5) * CELDA_ZONA, lng: (celda[1] + 0.5) * CELDA_ZONA };
        Object.assign(fo, { provincia: r.provincia, distrito: r.distrito, fincas: new Set(), casos: 0, enfermos: 0, muertes: 0, primero: r.dia, ultimo: r.dia, enf: new Map() });
        focosMap.set(k, fo);
      }
      fo.fincas.add(r.id_finca);
      if (!fo.distrito && r.distrito) { fo.distrito = r.distrito; fo.provincia = r.provincia; }
      if (r.dia < fo.primero) fo.primero = r.dia;
      if (r.dia > fo.ultimo) fo.ultimo = r.dia;
      const n = Number(r.animales) || 0;
      const ke = claveEnf(r);
      if (!fo.enf.has(ke)) fo.enf.set(ke, { nombre: nombreEnf(r), notificable: r.notificable, enfermos: 0, muertes: 0 });
      const e = fo.enf.get(ke);
      if (r.tipo === 'caso') { fo.casos++; fo.enfermos += n; e.enfermos += n; } else { fo.muertes += n; e.muertes += n; }
    }
    const focos = [...focosMap.values()].map(({ enf: em, fincas, ...fo }) => ({
      ...fo, fincas: fincas.size,
      enfermedades: [...em.values()].sort((a, b) => (b.enfermos + b.muertes) - (a.enfermos + a.muertes)),
    }));

    const fincasTot = new Set(eventos.filter(r => r.id_finca).map(r => r.id_finca));
    const casos = eventos.filter(r => r.tipo === 'caso');
    const respuesta = {
      modo, desde, hasta, especie, id_enfermedad: idEnf, brote: { dias: BROTE_DIAS, fincas: BROTE_FINCAS },
      totales: {
        casos: casos.length,
        sospechas: casos.filter(r => r.estado !== 'confirmada').length,
        confirmados: casos.filter(r => r.estado === 'confirmada').length,
        enfermos: casos.reduce((a, r) => a + (Number(r.animales) || 0), 0),
        muertes: eventos.filter(r => r.tipo === 'muerte').reduce((a, r) => a + (Number(r.animales) || 0), 0),
        tratamientos: trat.length,
        fincas: fincasTot.size,
        notificables: eventos.filter(r => r.notificable).length,
      },
      enfermedades, zonas: porZona, semanas, productos, region_mes: regionMes, brotes,
      focos, focos_sin_ubicacion: sinUbic.size,
    };
    if (modo === 'proveedores') { delete respuesta.focos; delete respuesta.focos_sin_ubicacion; }
    // Informe para la entidad: totales anónimos y, solo en las enfermedades de notificación obligatoria, dónde y de quién
    if (modo === 'entidad') {
      // Período anterior del mismo largo, para comparar
      const largo = Math.round((Date.parse(hasta) - Date.parse(desde)) / 86400000) + 1;
      const pHasta = new Date(Date.parse(desde) - 86400000).toISOString().slice(0, 10);
      const pDesde = new Date(Date.parse(pHasta) - (largo - 1) * 86400000).toISOString().slice(0, 10);
      const pr = await query(`SELECT x.tipo, x.animales, COALESCE(e.notificable, false) AS notificable FROM (${SQL_EVENTOS}) x LEFT JOIN public.enfermedades e ON e.id_enfermedad = x.id_enfermedad WHERE ${filtro}`, [pDesde, pHasta, ...params.slice(2)]);
      const pc = pr.rows.filter(r => r.tipo === 'caso');
      respuesta.previo = {
        desde: pDesde, hasta: pHasta, casos: pc.length,
        enfermos: pc.reduce((a, r) => a + (Number(r.animales) || 0), 0),
        muertes: pr.rows.filter(r => r.tipo === 'muerte').reduce((a, r) => a + (Number(r.animales) || 0), 0),
        notificables: pr.rows.filter(r => r.notificable).length,
      };
      // Por especie
      respuesta.especies = ESPECIES.map(es => {
        const ev = eventos.filter(r => r.especie === es), cs = ev.filter(r => r.tipo === 'caso');
        return { especie: es, casos: cs.length, enfermos: cs.reduce((a, r) => a + (Number(r.animales) || 0), 0),
          muertes: ev.filter(r => r.tipo === 'muerte').reduce((a, r) => a + (Number(r.animales) || 0), 0),
          fincas: new Set(ev.filter(r => r.id_finca).map(r => r.id_finca)).size };
      });
      respuesta.notificables_detalle = eventos.filter(r => r.notificable).map(r => ({
        fecha: r.dia, especie: r.especie, tipo: r.tipo, estado: r.estado, animales: Number(r.animales) || 0, enfermedad: nombreEnf(r),
        finca: r.nombre_finca || null, propietario: r.asociado || null, telefono: r.telefono || null,
        provincia: r.provincia, distrito: r.distrito, corregimiento: r.corregimiento || null,
        lat: Number.isFinite(r.lat) && r.lat ? r.lat : null, lng: Number.isFinite(r.lng) && r.lng ? r.lng : null,
        lugar_tipo: r.lugar_tipo, lugar: r.lugar || null, grupo: r.grupo || null,
      }));
      if (!esGlobal && esAsociado(req)) {
        // El asociado reporta lo suyo: el informe sale a su nombre, no del capítulo
        const u = await query(`SELECT TRIM(CONCAT(nombre, ' ', COALESCE(apellidos, ''))) AS nombre FROM public.usuarios WHERE "idUsuario" = $1`, [req.userId]);
        respuesta.productor = u.rows[0]?.nombre || 'Productor';
        delete respuesta.region_mes;
        return res.json(respuesta);
      }
      const ids = esGlobal ? caps : (Number(idCapitulo) > 0 ? [Number(idCapitulo)] : []);
      if (ids.length) {
        const nom = (await query('SELECT nombre_capitulo FROM public.capitulo WHERE id_capitulo = ANY($1::int[]) ORDER BY nombre_capitulo', [ids])).rows.map(r => r.nombre_capitulo);
        respuesta.capitulo = nom.join(', ') || null;
        respuesta.capitulos = nom;
      }
      delete respuesta.region_mes;
      return res.json(respuesta);
    }
    // Informe para proveedores: nada que identifique fincas o personas
    if (modo === 'proveedores') {
      delete respuesta.zonas; delete respuesta.brotes;
      respuesta.enfermedades = enfermedades.map(({ fincas, ...e }) => e);
      return res.json(respuesta);
    }
    if (conNombres) {
      respuesta.detalle = eventos.slice(0, 300).map(r => ({
        fecha: r.dia, especie: r.especie, tipo: r.tipo, estado: r.estado, animales: Number(r.animales) || 0,
        enfermedad: nombreEnf(r), notificable: r.notificable, finca: r.nombre_finca || null, id_finca: r.id_finca || null,
        lugar_tipo: r.lugar_tipo, lugar: r.lugar || null, grupo: r.grupo || null,
        provincia: r.provincia, distrito: r.distrito, ...(modo === 'global' ? { asociado: r.asociado || null } : {}),
      }));
      // Ubicación de cada finca del detalle (una vez por finca), para verla en el mapa sin salir de la pantalla
      const mapa = {};
      for (const r of eventos.slice(0, 300)) {
        if (!r.id_finca || mapa[r.id_finca]) continue;
        const lat = Number.isFinite(r.f_lat) && r.f_lat ? r.f_lat : null, lng = Number.isFinite(r.f_lng) && r.f_lng ? r.f_lng : null;
        if (lat != null && lng != null || r.f_area) mapa[r.id_finca] = { lat, lng, area: r.f_area || null, tamano: Number(r.f_tam) > 0 ? Number(r.f_tam) : null };
      }
      respuesta.fincas_mapa = mapa;
    }
    res.json(respuesta);
  } catch (e) { next(e); }
};

/** Menú «Reportes › Enfermedades»: lo ven asociado (lo suyo), administración del capítulo y superadmin. */
export async function ensureMenuEstadisticasEnfermedades() {
  try {
    const padre = (await query("SELECT id FROM public.menus WHERE ruta = '/reportes' ORDER BY id LIMIT 1")).rows[0];
    if (!padre) return;
    const existe = await query('SELECT id FROM public.menus WHERE ruta = $1 LIMIT 1', [MENU_ESTADISTICAS]);
    if (existe.rowCount) return;
    const orden = await query('SELECT COALESCE(MAX(orden), 0) + 1 AS orden FROM public.menus WHERE padre_id = $1', [padre.id]);
    const menu = await query(
      "INSERT INTO public.menus (nombre, ruta, icono, padre_id, orden, estado) VALUES ('Enfermedades', $1, '🦠', $2, $3, true) RETURNING id",
      [MENU_ESTADISTICAS, padre.id, orden.rows[0].orden]);
    await query(
      `INSERT INTO public.rol_menu_permiso (rol_id, menu_id, permiso_id)
       SELECT cr.idrol, m.id, p.id
       FROM public.catalogo_rol cr
       CROSS JOIN (VALUES ($1::bigint), ($2::bigint)) AS m(id)
       JOIN public.permisos p ON LOWER(p.codigo) = 'ver'
       WHERE LOWER(cr.codigo) IN ('aso', 'asociado', 'adm', 'admin', 'superadmin')
         AND NOT EXISTS (SELECT 1 FROM public.rol_menu_permiso x WHERE x.rol_id = cr.idrol AND x.menu_id = m.id AND x.permiso_id = p.id)`,
      [padre.id, menu.rows[0].id]);
    console.log('[DB Init] ✅ Menú "Reportes › Enfermedades" creado.');
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar el menú de estadísticas de enfermedades:', error.message);
  }
}
