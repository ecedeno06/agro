import { query } from '../db.js';
import { resolverScope } from '../security/scope.helper.js';
import { tienePermisoMenu } from '../security/permisos.helper.js';

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;
const esAsociado = (req) => ['aso', 'asociado'].includes(String(req.userRol || '').trim().toLowerCase());

/** ¿El rol de la sesión tiene 'ver' sobre Reportes › Producción vs gastos? */
async function puedeVer(req) {
  if (resolverScope(req).esGlobal) return true;
  if (!req.userRolId) return false;
  const m = await query(`SELECT id FROM public.menus WHERE ruta = '/reporte-balance' ORDER BY id LIMIT 1`);
  if (!m.rowCount) return false;
  return tienePermisoMenu(req.userRolId, req.userId, m.rows[0].id, 'ver');
}

/** Finca y potrero donde estaba la res en la fecha dada (de su historial de estadías). */
const estadia = (res, fecha, dueno = null) => `
  LEFT JOIN LATERAL (
    SELECT e.id_finca, e.id_potrero FROM public.res_estadias e
    WHERE e.id_res = ${res} AND e.desde <= ${fecha} AND (e.hasta IS NULL OR e.hasta >= ${fecha})
      ${dueno ? `AND (e.id_propietario IS NULL OR e.id_propietario = ${dueno})` : ''}
    ORDER BY e.desde DESC LIMIT 1
  ) e ON true`;

/**
 * GET /api/reportes/balance?desde=&hasta=&capitulo=
 * Producción frente a gastos, por mes, finca, potrero (solo ganado) y producto.
 *  - Cultivos y leche: ventas reales; valor estimado = (cosechado − vendido −
 *    salidas sin venta) × precio del producto en la finca; gastos de los ciclos
 *    (la siembra repartida entre N cosechas cuenta su parte); trabajo propio aparte.
 *  - Ganado: ventas de reses; gastos de reses (incluye la parte de los gastos
 *    compartidos), compras de animales y gastos de venta. Cada movimiento va a la
 *    finca y potrero donde estaba la res ese día.
 *  - Cerdos (por lote): ventas, gastos del lote y compra del lote (las camadas
 *    nacidas en la finca no tienen compra). Van a la finca del lote, o a
 *    «Sin finca»; no tienen potrero.
 * Alcance: superadmin todo (o un capítulo); asociado solo lo suyo; demás roles,
 * su capítulo. Solo devuelve totales por mes y grupo: nunca el detalle de un gasto. Los gastos de venta van por concepto (transporte, impuesto…).
 */
export const getReporteBalance = async (req, res, next) => {
  try {
    if (!(await puedeVer(req))) {
      return res.status(403).json({ message: 'Su rol no tiene permiso para ver el reporte de producción vs gastos. Se asigna en Roles y Permisos.' });
    }
    const { esGlobal, idCapitulo } = resolverScope(req);
    const hoy = new Date().toISOString().slice(0, 10);
    const d = new Date();
    const hace12 = new Date(d.getFullYear(), d.getMonth() - 11, 1).toISOString().slice(0, 10);
    const desde = FECHA_RE.test(String(req.query.desde || '')) ? String(req.query.desde) : hace12;
    const hasta = FECHA_RE.test(String(req.query.hasta || '')) ? String(req.query.hasta) : hoy;

    const params = [desde, hasta];
    let dueno;
    let modo;
    const delCapitulo = (n) => (c) => `${c} IN (SELECT ur.id_usuario FROM public.usuario_rol ur WHERE ur.activo = true AND ur.id_capitulo = $${n})`;
    if (esGlobal) {
      const cap = Number(req.query.capitulo);
      if (Number.isInteger(cap) && cap > 0) { params.push(cap); dueno = delCapitulo(params.length); } else dueno = () => 'TRUE';
      modo = 'global';
    } else if (esAsociado(req)) {
      params.push(req.userId);
      const n = params.length;
      dueno = (c) => `${c} = $${n}`;
      modo = 'propio';
    } else {
      if (idCapitulo == null) return res.status(200).json({ desde, hasta, modo: 'capitulo', filas: [], capitulos: [] });
      params.push(idCapitulo);
      dueno = delCapitulo(params.length);
      modo = 'capitulo';
    }
    // Fincas de los productos: el asociado ve también las que tiene como propietario legal
    const fincaPropia = modo === 'propio'
      ? `(${dueno('f.id_propietario')} OR ${dueno('f.id_propietario_legal')})`
      : dueno('f.id_propietario');
    const rango = (c) => `${c} BETWEEN $1 AND $2`;
    // Columnas: fecha, id_finca, id_potrero, id_fp, clase, cantidad, ingreso, estimado, gasto, compra, gasto_venta, propio, demo, tipo_gasto, concepto
    // (concepto: solo en los gastos de venta, p. ej. Transporte o Impuesto)
    // (tipo_gasto: código del catálogo, 'compra_animales' o 'gasto_venta'; solo totales por tipo, nunca un gasto suelto)
    const cultivo = (fecha, desdeTabla, extra, cols) => `
      SELECT ${fecha} AS fecha, f.id_finca, NULL::bigint AS id_potrero, fp.id AS id_fp, 'cultivo' AS clase, ${cols}
      ${desdeTabla}
      JOIN public.fincas f ON f.id_finca = fp.finca_id
      WHERE ${rango(fecha)} AND ${fincaPropia} ${extra}`;
    const precio = 'COALESCE(fp.precio, 0)';
    // Gastos de una venta repartidos por concepto (transporte, impuesto…), en proporción a lo que le
    // tocó a esta línea de la venta. Sin conceptos guardados, todo va a «Gastos de venta».
    const conceptos = (gasto, venta) => `
      CROSS JOIN LATERAL (
        SELECT COALESCE(NULLIF(TRIM(x->>'concepto'), ''), 'Otro')::text AS concepto,
               (${gasto} * COALESCE((x->>'monto')::numeric, 0) / NULLIF(SUM(COALESCE((x->>'monto')::numeric, 0)) OVER (), 0))::float AS parte
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(${venta}.gastos) = 'array' AND jsonb_array_length(${venta}.gastos) > 0
                                       THEN ${venta}.gastos ELSE '[{"concepto": "Gastos de venta", "monto": 1}]'::jsonb END) x
      ) gx`;

    const r = await query(
      `WITH mov AS (
         ${cultivo('pr.fecha', `FROM public.produccion_registros pr JOIN public.finca_productos fp ON fp.id = pr.id_finca_producto`, '',
           `pr.cantidad::float AS cantidad, 0::float AS ingreso, (pr.cantidad * ${precio})::float AS estimado,
            0::float AS gasto, 0::float AS compra, 0::float AS gasto_venta, 0::float AS propio, pr.demo::int AS demo, NULL::text AS tipo_gasto, NULL::text AS concepto`)}
         UNION ALL
         ${cultivo('v.fecha', `FROM public.venta_productos vp
             JOIN public.ventas v ON v.id_venta = vp.id_venta AND v.estado = 'activa'
             JOIN public.finca_productos fp ON fp.id = vp.id_finca_producto`, '',
           `0, vp.total::float, -(vp.cantidad * ${precio})::float, 0, 0, 0, 0, 0, NULL, NULL`)}
         UNION ALL
         ${cultivo('v.fecha', `FROM public.venta_productos vp
             JOIN public.ventas v ON v.id_venta = vp.id_venta AND v.estado = 'activa'
             JOIN public.finca_productos fp ON fp.id = vp.id_finca_producto
             ${conceptos('vp.gasto', 'v')}`, 'AND vp.gasto > 0 AND gx.parte > 0',
           `0, 0, 0, 0, 0, gx.parte, 0, 0, 'gasto_venta', gx.concepto`)}
         UNION ALL
         ${cultivo('s.fecha', `FROM public.produccion_salidas s JOIN public.finca_productos fp ON fp.id = s.id_finca_producto`, '',
           `0, 0, -(s.cantidad * ${precio})::float, 0, 0, 0, 0, 0, NULL, NULL`)}
         UNION ALL
         ${cultivo('g.fecha', `FROM public.produccion_gastos g
             JOIN public.produccion_ciclos pc ON pc.id_ciclo = g.id_ciclo
             JOIN public.finca_productos fp ON fp.id = pc.id_finca_producto`, '',
           `0, 0, 0,
            CASE WHEN g.trabajo_propio THEN 0 ELSE g.monto / GREATEST(g.anios, 1) END::float, 0, 0,
            CASE WHEN g.trabajo_propio THEN g.monto / GREATEST(g.anios, 1) ELSE 0 END::float, 0, g.tipo, NULL`)}
         UNION ALL
         -- Gastos de reses (con su parte de los gastos compartidos activos)
         SELECT g.fecha, COALESCE(e.id_finca, r.id_finca), CASE WHEN e.id_finca IS NOT NULL THEN e.id_potrero ELSE r.id_potrero END,
                NULL::int, 'ganado', 0, 0, 0, g.monto::float, 0, 0, 0, r.demo::int, g.tipo, NULL
         FROM public.res_gastos g
         JOIN public.reses r ON r.id_res = g.id_res
         LEFT JOIN public.gastos_compartidos gc ON gc.id_compra = g.id_compra
         ${estadia('g.id_res', 'g.fecha')}
         WHERE ${rango('g.fecha')} AND (gc.id_compra IS NULL OR gc.estado = 'activa')
           AND ${dueno('COALESCE(g.id_propietario, r.id_propietario)')}
         UNION ALL
         -- Ventas de reses (del vendedor)
         SELECT v.fecha, COALESCE(e.id_finca, r.id_finca), CASE WHEN e.id_finca IS NOT NULL THEN e.id_potrero ELSE r.id_potrero END,
                NULL::int, 'ganado', 1, vr.precio::float, 0, 0, 0, 0, 0, r.demo::int, NULL, NULL
         FROM public.venta_reses vr
         JOIN public.ventas v ON v.id_venta = vr.id_venta AND v.estado = 'activa'
         JOIN public.reses r ON r.id_res = vr.id_res
         ${estadia('vr.id_res', 'v.fecha', 'COALESCE(vr.id_propietario_anterior, v.id_vendedor)')}
         WHERE ${rango('v.fecha')} AND ${dueno('COALESCE(vr.id_propietario_anterior, v.id_vendedor)')}
         UNION ALL
         -- Gastos de la venta de reses, por concepto
         SELECT v.fecha, COALESCE(e.id_finca, r.id_finca), CASE WHEN e.id_finca IS NOT NULL THEN e.id_potrero ELSE r.id_potrero END,
                NULL::int, 'ganado', 0, 0, 0, 0, 0, gx.parte, 0, 0, 'gasto_venta', gx.concepto
         FROM public.venta_reses vr
         JOIN public.ventas v ON v.id_venta = vr.id_venta AND v.estado = 'activa'
         JOIN public.reses r ON r.id_res = vr.id_res
         ${estadia('vr.id_res', 'v.fecha', 'COALESCE(vr.id_propietario_anterior, v.id_vendedor)')}
         ${conceptos('vr.gasto', 'v')}
         WHERE ${rango('v.fecha')} AND ${dueno('COALESCE(vr.id_propietario_anterior, v.id_vendedor)')} AND vr.gasto > 0 AND gx.parte > 0
         UNION ALL
         -- Compra de la res por su dueño actual
         SELECT r.fecha_ingreso, COALESCE(e.id_finca, r.id_finca), CASE WHEN e.id_finca IS NOT NULL THEN e.id_potrero ELSE r.id_potrero END,
                NULL::int, 'ganado', 0, 0, 0, 0, r.precio_compra::float, 0, 0, r.demo::int, 'compra_animales', NULL
         FROM public.reses r
         ${estadia('r.id_res', 'r.fecha_ingreso', 'r.id_propietario')}
         WHERE r.origen = 'comprada' AND r.precio_compra > 0 AND ${rango('r.fecha_ingreso')} AND ${dueno('r.id_propietario')}
         UNION ALL
         -- Compra de la res por un dueño anterior que luego la vendió a otro asociado
         SELECT vr.fecha_ingreso_anterior, COALESCE(e.id_finca, r.id_finca), CASE WHEN e.id_finca IS NOT NULL THEN e.id_potrero ELSE r.id_potrero END,
                NULL::int, 'ganado', 0, 0, 0, 0, vr.precio_compra::float, 0, 0, r.demo::int, 'compra_animales', NULL
         FROM public.venta_reses vr
         JOIN public.ventas v ON v.id_venta = vr.id_venta AND v.estado = 'activa' AND v.comprador_tipo = 'asociado'
         JOIN public.reses r ON r.id_res = vr.id_res
         ${estadia('vr.id_res', 'vr.fecha_ingreso_anterior', 'vr.id_propietario_anterior')}
         WHERE vr.origen_anterior = 'comprada' AND vr.precio_compra > 0 AND ${rango('vr.fecha_ingreso_anterior')}
           AND ${dueno('vr.id_propietario_anterior')}
         UNION ALL
         -- Cerdos: gastos del lote
         SELECT cg.fecha, l.id_finca, NULL::bigint, NULL::int, 'cerdos', 0, 0, 0, cg.monto::float, 0, 0, 0, 0, cg.tipo, NULL
         FROM public.cerdos_gastos cg
         JOIN public.cerdos_lotes l ON l.id_lote = cg.id_lote
         WHERE ${rango('cg.fecha')} AND ${dueno('l.id_propietario')}
         UNION ALL
         -- Cerdos: compra del lote (las camadas no tienen compra)
         SELECT l.fecha_compra, l.id_finca, NULL::bigint, NULL::int, 'cerdos', 0, 0, 0, 0, l.costo_compra::float, 0, 0, 0, 'compra_animales', NULL
         FROM public.cerdos_lotes l
         WHERE COALESCE(l.origen, 'compra') = 'compra' AND l.costo_compra > 0 AND ${rango('l.fecha_compra')} AND ${dueno('l.id_propietario')}
         UNION ALL
         -- Cerdos: ventas del lote
         SELECT cv.fecha, l.id_finca, NULL::bigint, NULL::int, 'cerdos', cv.cabezas::float, cv.monto::float, 0, 0, 0, 0, 0, 0, NULL, NULL
         FROM public.cerdos_ventas cv
         JOIN public.cerdos_lotes l ON l.id_lote = cv.id_lote
         WHERE ${rango('cv.fecha')} AND ${dueno('l.id_propietario')}
         UNION ALL
         -- Cerdos: gastos de la venta, por concepto (las ventas viejas sin «Mis Ventas» van a «Gastos de venta»)
         SELECT cv.fecha, l.id_finca, NULL::bigint, NULL::int, 'cerdos', 0, 0, 0, 0, 0, gx.parte, 0, 0, 'gasto_venta', gx.concepto
         FROM public.cerdos_ventas cv
         JOIN public.cerdos_lotes l ON l.id_lote = cv.id_lote
         LEFT JOIN public.ventas v ON v.id_venta = cv.venta_id
         ${conceptos('cv.gasto', 'v')}
         WHERE ${rango('cv.fecha')} AND ${dueno('l.id_propietario')} AND cv.gasto > 0 AND gx.parte > 0
       )
       SELECT to_char(date_trunc('month', m.fecha), 'YYYY-MM') AS mes,
              f.id_finca, COALESCE(f.nombre_finca, 'Sin finca') AS nombre_finca, f.id_propietario,
              COALESCE(NULLIF(TRIM(f.id_privincia::text), ''), 'Sin provincia') AS provincia,
              COALESCE(NULLIF(TRIM(f.id_distrito::text), ''), 'Sin distrito') AS distrito,
              COALESCE(NULLIF(TRIM(f.id_corregimiento::text), ''), 'Sin corregimiento') AS corregimiento,
              m.clase,
              CASE WHEN m.clase = 'ganado' THEN COALESCE(p.nombre, 'Sin potrero') END AS potrero,
              CASE m.clase WHEN 'ganado' THEN 'Ganado' WHEN 'cerdos' THEN 'Cerdos' ELSE COALESCE(c.nombre, 'Sin tipo') END AS tipo,
              CASE m.clase WHEN 'ganado' THEN 'Reses' WHEN 'cerdos' THEN 'Cerdos' ELSE COALESCE(cp.nombre, c.nombre, 'Producto') END AS producto,
              CASE WHEN m.clase IN ('ganado', 'cerdos') THEN 'cabezas' ELSE COALESCE(u.abrev, u.nombre, '') END AS unidad,
              SUM(m.cantidad)::float AS cantidad,
              SUM(m.ingreso)::float AS ingreso,
              SUM(m.estimado)::float AS estimado,
              SUM(m.gasto)::float AS gasto,
              SUM(m.compra)::float AS compra,
              SUM(m.gasto_venta)::float AS gasto_venta,
              SUM(m.propio)::float AS propio,
              SUM(m.demo)::int AS demo,
              m.tipo_gasto, m.concepto
       FROM mov m
       -- Los lotes de cerdos pueden no tener finca («Sin finca»); el resto sigue exigiendo finca
       LEFT JOIN public.fincas f ON f.id_finca = m.id_finca
       LEFT JOIN public.potreros p ON p.id_potrero = m.id_potrero
       LEFT JOIN public.finca_productos fp ON fp.id = m.id_fp
       LEFT JOIN public.categorias c ON c.id = fp.categoria_producto
       LEFT JOIN public.catalogo_productos cp ON cp.id = COALESCE(fp.subproducto_id, fp.producto_id)
       LEFT JOIN public.unidades_medida u ON u.id = cp.unidad_medida_id
       WHERE f.id_finca IS NOT NULL OR (m.clase = 'cerdos' AND m.id_finca IS NULL)
       GROUP BY 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, m.tipo_gasto, m.concepto
       ORDER BY 1
       LIMIT 50000`,
      params
    );

    const capitulos = esGlobal
      ? (await query('SELECT id_capitulo, nombre_capitulo FROM public.capitulo ORDER BY nombre_capitulo')).rows
      : [];
    return res.status(200).json({ desde, hasta, modo, filas: r.rows, capitulos });
  } catch (error) {
    next(error);
  }
};
