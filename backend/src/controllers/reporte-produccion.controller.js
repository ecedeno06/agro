import { query } from '../db.js';
import { resolverScope } from '../security/scope.helper.js';
import { tienePermisoMenu } from '../security/permisos.helper.js';

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;
const esAsociado = (req) => ['aso', 'asociado'].includes(String(req.userRol || '').trim().toLowerCase());

/** ¿El rol de la sesión tiene 'ver' sobre el menú del reporte en Roles y Permisos? */
async function puedeVer(req) {
  if (resolverScope(req).esGlobal) return true;
  if (!req.userRolId) return false;
  const m = await query(`SELECT id FROM public.menus WHERE ruta = '/reporte-produccion' ORDER BY id LIMIT 1`);
  if (!m.rowCount) return false;
  return tienePermisoMenu(req.userRolId, req.userId, m.rows[0].id, 'ver');
}

/**
 * GET /api/reportes/produccion?desde=&hasta=&capitulo=
 * Producción registrada por mes, finca, tipo de producto, producto y sector
 * (provincia / distrito / corregimiento). Alcance:
 *  - superadmin: todo (o el capítulo indicado);
 *  - asociado (si se le dio el permiso): solo sus fincas;
 *  - demás roles (adm, tesorero…): las fincas de los miembros de su capítulo.
 */
export const getReporteProduccion = async (req, res, next) => {
  try {
    if (!(await puedeVer(req))) {
      return res.status(403).json({ message: 'Su rol no tiene permiso para ver el reporte de producción. Se asigna en Roles y Permisos.' });
    }
    const { esGlobal, idCapitulo } = resolverScope(req);
    const hoy = new Date().toISOString().slice(0, 10);
    const d = new Date();
    const hace24 = new Date(d.getFullYear(), d.getMonth() - 23, 1).toISOString().slice(0, 10);
    const desde = FECHA_RE.test(String(req.query.desde || '')) ? String(req.query.desde) : hace24;
    const hasta = FECHA_RE.test(String(req.query.hasta || '')) ? String(req.query.hasta) : hoy;

    const params = [desde, hasta];
    const delCapitulo = (n) => `f.id_propietario IN (SELECT ur.id_usuario FROM public.usuario_rol ur WHERE ur.activo = true AND ur.id_capitulo = $${n})`;
    let alcance;
    let modo;
    if (esGlobal) {
      const cap = Number(req.query.capitulo);
      if (Number.isInteger(cap) && cap > 0) {
        params.push(cap);
        alcance = delCapitulo(params.length);
      } else {
        alcance = 'TRUE';
      }
      modo = 'global';
    } else if (esAsociado(req)) {
      params.push(req.userId);
      alcance = `(f.id_propietario = $${params.length} OR f.id_propietario_legal = $${params.length})`;
      modo = 'propio';
    } else {
      if (idCapitulo == null) return res.status(200).json({ desde, hasta, modo: 'capitulo', filas: [], capitulos: [] });
      params.push(idCapitulo);
      alcance = delCapitulo(params.length);
      modo = 'capitulo';
    }

    const filas = await query(
      `SELECT to_char(date_trunc('month', pr.fecha), 'YYYY-MM') AS mes,
              f.id_finca, f.nombre_finca, f.id_propietario,
              COALESCE(c.nombre, 'Sin tipo') AS tipo,
              COALESCE(cp.nombre, c.nombre, 'Producto') AS producto,
              COALESCE(u.abrev, u.nombre, '') AS unidad,
              COALESCE(NULLIF(TRIM(f.id_privincia::text), ''), 'Sin provincia') AS provincia,
              COALESCE(NULLIF(TRIM(f.id_distrito::text), ''), 'Sin distrito') AS distrito,
              COALESCE(NULLIF(TRIM(f.id_corregimiento::text), ''), 'Sin corregimiento') AS corregimiento,
              SUM(pr.cantidad)::float AS cantidad,
              SUM(pr.cantidad * COALESCE(fp.precio, 0))::float AS valor,
              COUNT(*)::int AS registros
       FROM public.produccion_registros pr
       JOIN public.finca_productos fp ON fp.id = pr.id_finca_producto
       JOIN public.fincas f ON f.id_finca = fp.finca_id
       LEFT JOIN public.categorias c ON c.id = fp.categoria_producto
       LEFT JOIN public.catalogo_productos cp ON cp.id = COALESCE(fp.subproducto_id, fp.producto_id)
       LEFT JOIN public.unidades_medida u ON u.id = cp.unidad_medida_id
       WHERE pr.fecha BETWEEN $1 AND $2 AND ${alcance}
       GROUP BY 1, 2, 3, 4, 5, 6, 7, 8, 9, 10
       ORDER BY 1`,
      params
    );

    const capitulos = esGlobal
      ? (await query('SELECT id_capitulo, nombre_capitulo FROM public.capitulo ORDER BY nombre_capitulo')).rows
      : [];
    return res.status(200).json({ desde, hasta, modo, filas: filas.rows, capitulos });
  } catch (error) {
    next(error);
  }
};
