import { query } from '../db.js';

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * GET /api/monitoreo/produccion?desde=&hasta=
 * Producción registrada en las fincas PROPIAS del usuario de la sesión (dueño o
 * propietario legal), agrupada por producto y por región (provincia de la finca).
 * Incluye el valor estimado al precio actual de cada producto, para poder sumar
 * productos con unidades distintas.
 */
export const getProduccionMonitoreo = async (req, res, next) => {
  try {
    const hoy = new Date().toISOString().slice(0, 10);
    const hace = new Date(Date.now() - 364 * 86400000).toISOString().slice(0, 10);
    const desde = FECHA_RE.test(String(req.query.desde || '')) ? String(req.query.desde) : hace;
    const hasta = FECHA_RE.test(String(req.query.hasta || '')) ? String(req.query.hasta) : hoy;

    const r = await query(
      `SELECT COALESCE(cp.nombre, c.nombre, 'Producto') AS producto,
              COALESCE(u.abrev, u.nombre, '') AS unidad,
              COALESCE(NULLIF(TRIM(f.id_privincia::text), ''), 'Sin provincia') AS region,
              SUM(pr.cantidad)::float AS cantidad,
              SUM(pr.cantidad * COALESCE(fp.precio, 0))::float AS valor,
              COUNT(*)::int AS registros
       FROM public.produccion_registros pr
       JOIN public.finca_productos fp ON fp.id = pr.id_finca_producto
       JOIN public.fincas f ON f.id_finca = fp.finca_id
       LEFT JOIN public.categorias c ON c.id = fp.categoria_producto
       LEFT JOIN public.catalogo_productos cp ON cp.id = COALESCE(fp.subproducto_id, fp.producto_id)
       LEFT JOIN public.unidades_medida u ON u.id = cp.unidad_medida_id
       WHERE (f.id_propietario = $1 OR f.id_propietario_legal = $1)
         AND pr.fecha BETWEEN $2 AND $3
       GROUP BY 1, 2, 3`,
      [req.userId, desde, hasta]
    );
    return res.status(200).json({ desde, hasta, filas: r.rows });
  } catch (error) {
    next(error);
  }
};

/**
 * GET /api/monitoreo/ganado
 * Reses activas PROPIAS del usuario de la sesión, agrupadas por región (provincia
 * de la finca donde están), sexo y rango de edad.
 */
export const getGanadoMonitoreo = async (req, res, next) => {
  try {
    const r = await query(
      `SELECT COALESCE(NULLIF(TRIM(f.id_privincia::text), ''), 'Sin provincia') AS region,
              r.sexo,
              CASE
                WHEN r.fecha_nacimiento IS NULL THEN 'sin_fecha'
                WHEN r.fecha_nacimiento > CURRENT_DATE - INTERVAL '1 year' THEN '0-1'
                WHEN r.fecha_nacimiento > CURRENT_DATE - INTERVAL '2 years' THEN '1-2'
                WHEN r.fecha_nacimiento > CURRENT_DATE - INTERVAL '3 years' THEN '2-3'
                WHEN r.fecha_nacimiento > CURRENT_DATE - INTERVAL '5 years' THEN '3-5'
                ELSE '5+'
              END AS edad,
              COUNT(*)::int AS cabezas
       FROM public.reses r
       JOIN public.fincas f ON f.id_finca = r.id_finca
       WHERE r.id_propietario = $1 AND r.estado = 'activa'
       GROUP BY 1, 2, 3`,
      [req.userId]
    );
    // Cerdos y aves vivos de los lotes activos propios (misma cuenta que Mis Cerdos y Mis Aves)
    const [c, a] = await Promise.all([
      query(
        `SELECT COALESCE(NULLIF(TRIM(f.id_privincia::text), ''), 'Sin provincia') AS region,
                COUNT(*)::int AS lotes,
                SUM(GREATEST(0, l.cabezas - COALESCE(v.n, 0) - COALESCE(b.n, 0)))::int AS animales
         FROM public.cerdos_lotes l
         LEFT JOIN public.fincas f ON f.id_finca = l.id_finca
         LEFT JOIN LATERAL (SELECT SUM(cabezas) AS n FROM public.cerdos_ventas WHERE id_lote = l.id_lote) v ON true
         LEFT JOIN LATERAL (SELECT SUM(cabezas) AS n FROM public.cerdos_bajas WHERE id_lote = l.id_lote) b ON true
         WHERE l.id_propietario = $1 AND l.estado = 'activo'
         GROUP BY 1`,
        [req.userId]
      ),
      query(
        `SELECT COALESCE(NULLIF(TRIM(f.id_privincia::text), ''), 'Sin provincia') AS region, l.tipo,
                COUNT(*)::int AS lotes,
                SUM(GREATEST(0, l.aves - COALESCE(b.n, 0) - COALESCE(m.n, 0) - COALESCE(v.n, 0)))::int AS animales
         FROM public.aves_lotes l
         LEFT JOIN public.fincas f ON f.id_finca = l.id_finca
         LEFT JOIN LATERAL (SELECT SUM(aves) AS n FROM public.aves_bajas WHERE id_lote = l.id_lote) b ON true
         LEFT JOIN LATERAL (SELECT SUM(aves) AS n FROM public.aves_matanzas WHERE id_lote = l.id_lote) m ON true
         LEFT JOIN LATERAL (SELECT SUM(aves) AS n FROM public.aves_ventas WHERE id_lote = l.id_lote) v ON true
         WHERE l.id_propietario = $1 AND l.estado = 'activo'
         GROUP BY 1, 2`,
        [req.userId]
      ),
    ]);
    return res.status(200).json({ filas: r.rows, cerdos: c.rows, aves: a.rows });
  } catch (error) {
    next(error);
  }
};
