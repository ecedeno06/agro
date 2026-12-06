import { query } from '../db.js';
import { resolverScope } from '../security/scope.helper.js';
import { tienePermisoMenu } from '../security/permisos.helper.js';
import { PARAMETROS } from './manejo-hato.controller.js';

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;
const esAsociado = (req) => ['aso', 'asociado'].includes(String(req.userRol || '').trim().toLowerCase());

/** ¿El rol de la sesión tiene 'ver' sobre el menú "Mis Potreros" en Roles y Permisos? */
async function puedeVer(req) {
  if (resolverScope(req).esGlobal) return true;
  if (!req.userRolId) return false;
  const m = await query(`SELECT id FROM public.menus WHERE ruta = '/reporte-potreros' ORDER BY id LIMIT 1`);
  if (!m.rowCount) return false;
  return tienePermisoMenu(req.userRolId, req.userId, m.rows[0].id, 'ver');
}

/**
 * GET /api/reportes/potreros?desde=&hasta=&capitulo=
 * Informe de potreros: fincas (geografía, ubicación), potreros (pasto, ha,
 * ocupación/descanso), ganado dentro, fuentes hídricas, ocupaciones del
 * período y producción de las fincas.
 * Alcance: asociado → solo sus fincas; administrador / tesorero → fincas de
 * su capítulo; superadmin → todas (o un capítulo).
 */
export const getReportePotreros = async (req, res, next) => {
  try {
    if (!(await puedeVer(req))) {
      return res.status(403).json({ message: 'Su rol no tiene permiso para ver el informe de potreros. Se asigna en Roles y Permisos.' });
    }
    const { esGlobal, idCapitulo } = resolverScope(req);
    const hoy = new Date().toISOString().slice(0, 10);
    const d = new Date();
    const hace12 = new Date(d.getFullYear(), d.getMonth() - 11, 1).toISOString().slice(0, 10);
    const desde = FECHA_RE.test(String(req.query.desde || '')) ? String(req.query.desde) : hace12;
    const hasta = FECHA_RE.test(String(req.query.hasta || '')) ? String(req.query.hasta) : hoy;

    const params = [];
    const delCapitulo = (n) => `f.id_propietario IN (SELECT ur.id_usuario FROM public.usuario_rol ur WHERE ur.activo = true AND ur.id_capitulo = $${n})`;
    let alcance, modo;
    if (esGlobal) {
      const cap = Number(req.query.capitulo);
      if (Number.isInteger(cap) && cap > 0) { params.push(cap); alcance = delCapitulo(1); } else alcance = 'TRUE';
      modo = 'global';
    } else if (esAsociado(req)) {
      params.push(req.userId);
      alcance = '(f.id_propietario = $1 OR f.id_propietario_legal = $1)';
      modo = 'propio';
    } else {
      if (idCapitulo == null) return res.status(200).json({ desde, hasta, modo: 'capitulo', fincas: [], potreros: [], reses: [], ocupaciones: [], fuentes: [], produccion: [], capitulos: [] });
      params.push(idCapitulo);
      alcance = delCapitulo(1);
      modo = 'capitulo';
    }
    const n = params.length;
    const pDesde = `$${n + 1}`, pHasta = `$${n + 2}`;
    const conFechas = [...params, desde, hasta];

    const [fincas, potreros, reses, ocupaciones, fuentes, produccion] = await Promise.all([
      query(
        `SELECT f.id_finca, f.nombre_finca, f.id_propietario,
                TRIM(CONCAT(u.nombre, ' ', COALESCE(u.apellidos, ''))) AS propietario,
                COALESCE(NULLIF(TRIM(f.id_privincia::text), ''), 'Sin provincia') AS provincia,
                COALESCE(NULLIF(TRIM(f.id_distrito::text), ''), 'Sin distrito') AS distrito,
                COALESCE(NULLIF(TRIM(f.id_corregimiento::text), ''), 'Sin corregimiento') AS corregimiento,
                COALESCE(tg.descripcion, 'Sin geografía') AS geografia,
                f.distribcion_geografia::float AS distribucion, f.area_terreno::float AS area_m2,
                f.mapa_latitud::float AS lat, f.mapa_logitud::float AS lng, f.ubicacion_mapa
         FROM public.fincas f
         LEFT JOIN public.usuarios u ON u."idUsuario" = f.id_propietario
         LEFT JOIN public.tipo_geografia tg ON tg.id_tipo_geografia = f.tipo_geografia
         WHERE ${alcance}
         ORDER BY f.nombre_finca
         LIMIT 5000`, params),
      query(
        `SELECT p.id_potrero, p.id_finca, p.nombre, p.hectareas::float AS hectareas, p.poligono, p.color,
                cp.nombre AS pasto, cp.carga_ua_ha::float AS carga_ua_ha, cp.dias_descanso, cp.calidad, cp.apto_leche,
                to_char(ab.fecha_entrada, 'YYYY-MM-DD') AS ocupado_desde, ab.reses AS reses_ocupacion,
                CASE WHEN ab.id IS NULL THEN to_char(ul.fecha_salida, 'YYYY-MM-DD') END AS descanso_desde
         FROM public.potreros p
         JOIN public.fincas f ON f.id_finca = p.id_finca
         JOIN public.cat_pasto cp ON cp.id = p.id_pasto
         LEFT JOIN public.potrero_ocupaciones ab ON ab.id_potrero = p.id_potrero AND ab.fecha_salida IS NULL
         LEFT JOIN LATERAL (
           SELECT o.fecha_salida FROM public.potrero_ocupaciones o
           WHERE o.id_potrero = p.id_potrero AND o.fecha_salida IS NOT NULL
           ORDER BY o.fecha_salida DESC, o.id DESC LIMIT 1
         ) ul ON true
         WHERE ${alcance}
         ORDER BY p.id_finca, p.nombre
         LIMIT 20000`, params),
      // Ganado activo por finca y potrero (sin potrero = id_potrero null); "tercero" = la res no es del dueño de la finca
      query(
        `SELECT r.id_finca, r.id_potrero, r.sexo, r.categoria, r.proposito,
                (r.id_propietario IS DISTINCT FROM f.id_propietario) AS tercero,
                COUNT(*)::int AS cabezas,
                (SUM(COALESCE(NULLIF(r.peso_actual, 0), ${Number(PARAMETROS.PESO_DEFECTO_KG)}))::float / ${Number(PARAMETROS.KG_POR_UA)}) AS ua,
                COUNT(*) FILTER (WHERE r.demo)::int AS demo
         FROM public.reses r
         JOIN public.fincas f ON f.id_finca = r.id_finca
         WHERE r.estado = 'activa' AND ${alcance}
         GROUP BY 1, 2, 3, 4, 5, 6`, params),
      query(
        `SELECT o.id_potrero, to_char(o.fecha_entrada, 'YYYY-MM-DD') AS entrada, to_char(o.fecha_salida, 'YYYY-MM-DD') AS salida, o.reses
         FROM public.potrero_ocupaciones o
         JOIN public.potreros p ON p.id_potrero = o.id_potrero
         JOIN public.fincas f ON f.id_finca = p.id_finca
         WHERE ${alcance} AND o.fecha_entrada <= ${pHasta} AND (o.fecha_salida IS NULL OR o.fecha_salida >= ${pDesde})
         ORDER BY o.fecha_entrada
         LIMIT 50000`, conFechas),
      query(
        `SELECT ff.id, ff.id_finca, ff.tipo, ff.nombre, ff.permanente, ff.latitud::float AS lat, ff.longitud::float AS lng
         FROM public.finca_fuentes_hidricas ff
         JOIN public.fincas f ON f.id_finca = ff.id_finca
         WHERE ${alcance}`, params),
      query(
        `SELECT to_char(date_trunc('month', pr.fecha), 'YYYY-MM') AS mes, f.id_finca,
                COALESCE(c.nombre, 'Sin tipo') AS tipo,
                COALESCE(cp.nombre, c.nombre, 'Producto') AS producto,
                COALESCE(um.abrev, um.nombre, '') AS unidad,
                SUM(pr.cantidad)::float AS cantidad,
                SUM(pr.cantidad * COALESCE(fp.precio, 0))::float AS valor,
                COUNT(*) FILTER (WHERE pr.demo)::int AS demo
         FROM public.produccion_registros pr
         JOIN public.finca_productos fp ON fp.id = pr.id_finca_producto
         JOIN public.fincas f ON f.id_finca = fp.finca_id
         LEFT JOIN public.categorias c ON c.id = fp.categoria_producto
         LEFT JOIN public.catalogo_productos cp ON cp.id = COALESCE(fp.subproducto_id, fp.producto_id)
         LEFT JOIN public.unidades_medida um ON um.id = cp.unidad_medida_id
         WHERE pr.fecha BETWEEN ${pDesde} AND ${pHasta} AND ${alcance}
         GROUP BY 1, 2, 3, 4, 5
         ORDER BY 1`, conFechas)
    ]);

    // El área de la finca solo se envía si no tiene punto (para ubicarla por su centro)
    // o si tiene potreros sin dibujo (para mostrar su contorno en el mapa).
    const conPotreros = new Set(potreros.rows.map(p => Number(p.id_finca)));
    const fincasFilas = fincas.rows.map(f => ({
      ...f,
      ubicacion_mapa: conPotreros.has(Number(f.id_finca)) || f.lat == null || f.lng == null ? f.ubicacion_mapa : null
    }));

    const capitulos = esGlobal
      ? (await query('SELECT id_capitulo, nombre_capitulo FROM public.capitulo ORDER BY nombre_capitulo')).rows
      : [];
    return res.status(200).json({
      desde, hasta, modo, capitulos,
      parametros: { kgPorUa: PARAMETROS.KG_POR_UA },
      fincas: fincasFilas, potreros: potreros.rows, reses: reses.rows,
      ocupaciones: ocupaciones.rows, fuentes: fuentes.rows, produccion: produccion.rows
    });
  } catch (error) {
    next(error);
  }
};
