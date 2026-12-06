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
 * GET /api/reportes/ganaderia?desde=&hasta=&capitulo=
 * Reses (con su alta, baja, categoría, sector y venta) para el reporte de
 * ganadería: inventario mensual, nacimientos, compras, ventas, bajas y proyección.
 * Mismo permiso y alcance que el reporte de producción, por DUEÑO de la res.
 */
export const getReporteGanaderia = async (req, res, next) => {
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
    const delCapitulo = (n) => `r.id_propietario IN (SELECT ur.id_usuario FROM public.usuario_rol ur WHERE ur.activo = true AND ur.id_capitulo = $${n})`;
    let alcance;
    if (esGlobal) {
      const cap = Number(req.query.capitulo);
      if (Number.isInteger(cap) && cap > 0) { params.push(cap); alcance = delCapitulo(params.length); } else alcance = 'TRUE';
    } else if (esAsociado(req)) {
      params.push(req.userId);
      alcance = `r.id_propietario = $${params.length}`;
    } else {
      if (idCapitulo == null) return res.status(200).json({ desde, hasta, reses: [] });
      params.push(idCapitulo);
      alcance = delCapitulo(params.length);
    }

    const r = await query(
      `WITH base AS (
         SELECT r.id_res, r.sexo, r.categoria, r.proposito, r.origen, r.estado, r.id_finca, r.id_propietario,
                COALESCE(cr.nombre, 'Sin raza') AS raza, r.peso_actual::float AS peso,
                COALESCE(CASE WHEN r.origen = 'nacida' THEN r.fecha_nacimiento END, r.fecha_ingreso, r.fecha_nacimiento, r.creado_en::date) AS alta,
                CASE WHEN r.estado <> 'activa' THEN COALESCE(r.fecha_baja, r.actualizado_en::date) END AS baja,
                COALESCE(NULLIF(TRIM(f.id_privincia::text), ''), 'Sin provincia') AS provincia,
                COALESCE(NULLIF(TRIM(f.id_distrito::text), ''), 'Sin distrito') AS distrito,
                COALESCE(NULLIF(TRIM(f.id_corregimiento::text), ''), 'Sin corregimiento') AS corregimiento
         FROM public.reses r
         JOIN public.fincas f ON f.id_finca = r.id_finca
         LEFT JOIN public.cat_raza cr ON cr.id = r.id_raza
         WHERE ${alcance}
       )
       SELECT b.id_res, b.sexo, b.categoria, b.proposito, b.origen, b.estado, b.id_finca, b.id_propietario, b.raza, b.peso,
              to_char(b.alta, 'YYYY-MM-DD') AS alta, to_char(b.baja, 'YYYY-MM-DD') AS baja,
              b.provincia, b.distrito, b.corregimiento,
              v.kg_venta, v.monto_venta
       FROM base b
       LEFT JOIN LATERAL (
         SELECT vr.peso_venta::float AS kg_venta, vr.precio::float AS monto_venta
         FROM public.venta_reses vr JOIN public.ventas ve ON ve.id_venta = vr.id_venta
         WHERE vr.id_res = b.id_res AND ve.estado <> 'anulada' AND ve.comprador_tipo = 'externo'
         ORDER BY ve.fecha DESC LIMIT 1
       ) v ON b.estado = 'vendida'
       WHERE b.alta <= $2 AND (b.baja IS NULL OR b.baja >= $1)
       LIMIT 50000`,
      params
    );
    return res.status(200).json({ desde, hasta, reses: r.rows });
  } catch (error) {
    next(error);
  }
};

/** Productos de las fincas PROPIAS de la sesión (dueño o propietario legal). */
async function productosPropios(req) {
  const r = await query(
    `SELECT fp.id, fp.precio::float AS precio
     FROM public.finca_productos fp JOIN public.fincas f ON f.id_finca = fp.finca_id
     WHERE (f.id_propietario = $1 OR f.id_propietario_legal = $1) AND fp.activo = true`,
    [req.userId]
  );
  return r.rows;
}

/**
 * POST /api/reportes/produccion/demo { meses }
 * Genera producción de PRUEBA (marcada demo = true) en las fincas propias de la
 * sesión, para ver el reporte y la proyección. No suma a la existencia.
 * Cada producto: base aleatoria, tendencia entre -2 % y +5 % mensual, estacionalidad
 * y ruido; de 2 a 4 registros por mes en meses ya terminados.
 */
export const generarDemoProduccion = async (req, res, next) => {
  try {
    if (!(await puedeVer(req))) return res.status(403).json({ message: 'Su rol no tiene permiso para el reporte de producción.' });
    const productos = await productosPropios(req);
    if (!productos.length) {
      return res.status(400).json({ message: 'No tiene productos activos en sus fincas. Agregue productos a una finca (Mis Fincas › Producción) y vuelva a intentar.' });
    }
    const meses = Math.min(Math.max(Number(req.body?.meses) || 18, 3), 36);
    const filas = [];
    const hoy = new Date();
    for (const p of productos) {
      const base = 50 + Math.random() * 950;
      const tendencia = -0.02 + Math.random() * 0.07;
      const fase = Math.random() * Math.PI * 2;
      for (let k = meses; k >= 1; k--) {
        const ini = new Date(hoy.getFullYear(), hoy.getMonth() - k, 1);
        const diasMes = new Date(ini.getFullYear(), ini.getMonth() + 1, 0).getDate();
        const t = meses - k;
        const estacion = 1 + 0.15 * Math.sin((2 * Math.PI * ini.getMonth()) / 12 + fase);
        const ruido = 0.85 + Math.random() * 0.3;
        const totalMes = Math.max(1, base * (1 + tendencia) ** t * estacion * ruido);
        const n = 2 + Math.floor(Math.random() * 3);
        for (let i = 0; i < n; i++) {
          const dia = 1 + Math.floor(Math.random() * diasMes);
          const fecha = `${ini.getFullYear()}-${String(ini.getMonth() + 1).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
          filas.push([p.id, fecha, Math.round((totalMes / n) * 100) / 100]);
        }
      }
    }
    // Inserción en bloques
    for (let i = 0; i < filas.length; i += 500) {
      const bloque = filas.slice(i, i + 500);
      const params = [];
      const valores = bloque.map((f, j) => {
        params.push(...f);
        return `($${j * 3 + 1}, $${j * 3 + 2}, $${j * 3 + 3}, 'Dato de prueba', ${Number(req.userId)}, true)`;
      });
      await query(
        `INSERT INTO public.produccion_registros (id_finca_producto, fecha, cantidad, notas, creado_por, demo) VALUES ${valores.join(', ')}`,
        params
      );
    }
    return res.status(201).json({ message: `Se generaron ${filas.length} registros de prueba (${productos.length} producto(s), ${meses} meses). No cambian la existencia.` });
  } catch (error) {
    next(error);
  }
};

/** DELETE /api/reportes/produccion/demo — borra los datos de prueba de las fincas propias. */
export const borrarDemoProduccion = async (req, res, next) => {
  try {
    if (!(await puedeVer(req))) return res.status(403).json({ message: 'Su rol no tiene permiso para el reporte de producción.' });
    const r = await query(
      `DELETE FROM public.produccion_registros pr
       USING public.finca_productos fp, public.fincas f
       WHERE pr.id_finca_producto = fp.id AND f.id_finca = fp.finca_id AND pr.demo = true
         AND (f.id_propietario = $1 OR f.id_propietario_legal = $1)`,
      [req.userId]
    );
    return res.status(200).json({ message: r.rowCount ? `Se borraron ${r.rowCount} registros de prueba.` : 'No había datos de prueba en sus fincas.' });
  } catch (error) {
    next(error);
  }
};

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
              COUNT(*)::int AS registros,
              COUNT(*) FILTER (WHERE pr.demo)::int AS demo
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
