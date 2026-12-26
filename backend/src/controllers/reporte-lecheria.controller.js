import { query } from '../db.js';
import { resolverScope } from '../security/scope.helper.js';
import { tienePermisoMenu } from '../security/permisos.helper.js';
import { tiposGasto } from '../helpers/tipos-gasto.js';
import { CAMPOS_CALIDAD, REFERENCIAS_CALIDAD, referenciasCalidad } from '../helpers/leche-calidad.js';
import { vacasDeLeche } from './leche-vacas.controller.js';

/** ¿El rol de la sesión tiene 'ver' sobre el menú "Lechería" en Roles y Permisos? */
async function puedeVer(req) {
  if (resolverScope(req).esGlobal) return true;
  if (!req.userRolId) return false;
  const m = await query(`SELECT id FROM public.menus WHERE ruta = '/reporte-lecheria' ORDER BY id LIMIT 1`);
  if (!m.rowCount) return false;
  return tienePermisoMenu(req.userRolId, req.userId, m.rows[0].id, 'ver');
}

const NO_DISPONIBLE = ['En venta', 'Inutilizada'];

/**
 * Estado del potrero (o de la finca sin potreros) para lechería:
 *  - ocupado: tiene reses activas o una entrada de ganado abierta;
 *  - no_disponible: la finca o el potrero está En venta o Inutilizada;
 *  - descanso: sin ganado y aún no cumple los días de descanso del pasto
 *    (o marcado En descanso sin fecha de salida);
 *  - disponible: descanso cumplido o sin registro de ganado.
 */
export function estadoDe(x) {
  if (x.cabezas > 0 || x.ocupado_desde) {
    return { estado: 'ocupado', dias: x.dias_ocupado ?? null, faltan: null, listo_el: null };
  }
  if (NO_DISPONIBLE.includes(x.estado_finca) || NO_DISPONIBLE.includes(x.estado_potrero)) {
    return { estado: 'no_disponible', dias: null, faltan: null, listo_el: null };
  }
  const req = Number(x.dias_descanso) || 0;
  if (x.descanso_desde) {
    const dias = Number(x.dias_descanso_lleva) || 0;
    if (dias < req) return { estado: 'descanso', dias, faltan: req - dias, listo_el: x.listo_el };
    return { estado: 'disponible', dias, faltan: 0, listo_el: x.listo_el };
  }
  if (x.estado_finca === 'En descanso' || x.estado_potrero === 'En descanso') {
    return { estado: 'descanso', dias: null, faltan: null, listo_el: null };
  }
  return { estado: 'disponible', dias: null, faltan: null, listo_el: null };
}

/**
 * GET /api/reportes/lecheria?capitulo=
 * Fincas y potreros con pasto apto para lechería (cat_pasto.apto_leche) y su
 * estado: ocupado, en descanso, disponible o no disponible.
 * Alcance: cualquier usuario ve las fincas de su capítulo (no solo las suyas);
 * superadmin → todas o un capítulo.
 */
/**
 * GET /api/reportes/lecheria/fincas/:id/mapa
 * Límite de la finca y sus potreros (dibujo, pasto y si es apto para leche),
 * para el mapa emergente del informe. Mismo permiso y alcance que el informe:
 * fincas del capítulo de la sesión; superadmin, todas.
 */
export const getMapaFincaLecheria = async (req, res, next) => {
  try {
    if (!(await puedeVer(req))) {
      return res.status(403).json({ message: 'Su rol no tiene permiso para ver el informe de lechería. Se asigna en Roles y Permisos.' });
    }
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: 'Finca no válida.' });
    const { esGlobal, idCapitulo } = resolverScope(req);
    if (!esGlobal && idCapitulo == null) return res.status(404).json({ message: 'Finca no encontrada.' });
    const params = [id];
    let alcance = 'TRUE';
    if (!esGlobal) {
      params.push(idCapitulo);
      alcance = 'f.id_propietario IN (SELECT ur.id_usuario FROM public.usuario_rol ur WHERE ur.activo = true AND ur.id_capitulo = $2)';
    }
    const f = await query(
      `SELECT f.id_finca, f.nombre_finca, f.mapa_latitud::float AS lat, f.mapa_logitud::float AS lng, f.ubicacion_mapa AS poligono
       FROM public.fincas f WHERE f.id_finca = $1 AND ${alcance}`, params);
    if (!f.rowCount) return res.status(404).json({ message: 'Finca no encontrada.' });
    const p = await query(
      `SELECT p.id_potrero, p.nombre, p.hectareas::float AS hectareas, p.poligono, p.color,
              cp.nombre AS pasto, COALESCE(cp.apto_leche, false) AS apto_leche
       FROM public.potreros p
       LEFT JOIN public.cat_pasto cp ON cp.id = p.id_pasto
       WHERE p.id_finca = $1
       ORDER BY p.nombre`, [id]);
    res.json({ finca: f.rows[0], potreros: p.rows.map(r => ({ ...r, id_potrero: Number(r.id_potrero) })) });
  } catch (e) { next(e); }
};

export const getReporteLecheria = async (req, res, next) => {
  try {
    if (!(await puedeVer(req))) {
      return res.status(403).json({ message: 'Su rol no tiene permiso para ver el informe de lechería. Se asigna en Roles y Permisos.' });
    }
    const { esGlobal, idCapitulo } = resolverScope(req);
    const params = [];
    const delCapitulo = (n) => `f.id_propietario IN (SELECT ur.id_usuario FROM public.usuario_rol ur WHERE ur.activo = true AND ur.id_capitulo = $${n})`;
    let alcance, modo;
    if (esGlobal) {
      const cap = Number(req.query.capitulo);
      if (Number.isInteger(cap) && cap > 0) { params.push(cap); alcance = delCapitulo(1); } else alcance = 'TRUE';
      modo = 'global';
    } else {
      if (idCapitulo == null) return res.status(200).json({ modo: 'capitulo', capitulos: [], filas: [] });
      params.push(idCapitulo);
      alcance = delCapitulo(1);
      modo = 'capitulo';
    }

    const finca = `f.id_finca, f.nombre_finca, f.estado AS estado_finca,
                TRIM(CONCAT(u.nombre, ' ', COALESCE(u.apellidos, ''))) AS propietario,
                COALESCE(NULLIF(TRIM(f.id_privincia::text), ''), 'Sin provincia') AS provincia,
                COALESCE(NULLIF(TRIM(f.id_distrito::text), ''), 'Sin distrito') AS distrito,
                COALESCE(NULLIF(TRIM(f.id_corregimiento::text), ''), 'Sin corregimiento') AS corregimiento,
                f.mapa_latitud::float AS lat, f.mapa_logitud::float AS lng,
                (f.ubicacion_mapa IS NOT NULL) AS con_limite`;

    const [potreros, fincasSinPotreros] = await Promise.all([
      query(
        `SELECT ${finca},
                p.id_potrero, p.nombre AS potrero, p.estado AS estado_potrero, p.hectareas::float AS hectareas,
                cp.nombre AS pasto, cp.dias_descanso, cp.calidad,
                (cp.carga_ua_ha * p.hectareas)::float AS capacidad_ua,
                (SELECT COUNT(*) FROM public.reses r WHERE r.id_potrero = p.id_potrero AND r.estado = 'activa')::int AS cabezas,
                to_char(ab.fecha_entrada, 'YYYY-MM-DD') AS ocupado_desde,
                (CURRENT_DATE - ab.fecha_entrada) AS dias_ocupado,
                CASE WHEN ab.id IS NULL THEN to_char(ul.fecha_salida, 'YYYY-MM-DD') END AS descanso_desde,
                CASE WHEN ab.id IS NULL THEN (CURRENT_DATE - ul.fecha_salida) END AS dias_descanso_lleva,
                CASE WHEN ab.id IS NULL THEN to_char(ul.fecha_salida + cp.dias_descanso, 'YYYY-MM-DD') END AS listo_el
         FROM public.potreros p
         JOIN public.fincas f ON f.id_finca = p.id_finca
         JOIN public.cat_pasto cp ON cp.id = p.id_pasto
         LEFT JOIN public.usuarios u ON u."idUsuario" = f.id_propietario
         LEFT JOIN public.potrero_ocupaciones ab ON ab.id_potrero = p.id_potrero AND ab.fecha_salida IS NULL
         LEFT JOIN LATERAL (
           SELECT o.fecha_salida FROM public.potrero_ocupaciones o
           WHERE o.id_potrero = p.id_potrero AND o.fecha_salida IS NOT NULL
           ORDER BY o.fecha_salida DESC, o.id DESC LIMIT 1
         ) ul ON true
         WHERE cp.apto_leche = true AND ${alcance}
         ORDER BY f.nombre_finca, p.nombre
         LIMIT 20000`, params),
      // Fincas sin potreros: cuentan como un solo terreno con sus pastos aptos
      query(
        `SELECT ${finca},
                NULL::bigint AS id_potrero, NULL AS potrero, NULL AS estado_potrero,
                SUM(fp.hectareas)::float AS hectareas,
                string_agg(cp.nombre, ', ' ORDER BY cp.nombre) AS pasto,
                MAX(cp.dias_descanso) AS dias_descanso, MAX(cp.calidad) AS calidad,
                SUM(cp.carga_ua_ha * fp.hectareas)::float AS capacidad_ua,
                (SELECT COUNT(*) FROM public.reses r WHERE r.id_finca = f.id_finca AND r.estado = 'activa')::int AS cabezas,
                NULL AS ocupado_desde, NULL::int AS dias_ocupado,
                to_char(f.descanso_desde, 'YYYY-MM-DD') AS descanso_desde,
                (CURRENT_DATE - f.descanso_desde) AS dias_descanso_lleva,
                to_char(f.descanso_desde + MAX(cp.dias_descanso), 'YYYY-MM-DD') AS listo_el
         FROM public.fincas f
         JOIN public.finca_pastos fp ON fp.id_finca = f.id_finca
         JOIN public.cat_pasto cp ON cp.id = fp.id_pasto
         LEFT JOIN public.usuarios u ON u."idUsuario" = f.id_propietario
         WHERE cp.apto_leche = true AND ${alcance}
           AND NOT EXISTS (SELECT 1 FROM public.potreros p2 WHERE p2.id_finca = f.id_finca)
         GROUP BY f.id_finca, u.nombre, u.apellidos
         ORDER BY f.nombre_finca
         LIMIT 5000`, params)
    ]);

    const filas = [...potreros.rows, ...fincasSinPotreros.rows].map((x) => {
      const e = estadoDe(x);
      return {
        id_finca: Number(x.id_finca), nombre_finca: x.nombre_finca, propietario: x.propietario,
        provincia: x.provincia, distrito: x.distrito, corregimiento: x.corregimiento, lat: x.lat, lng: x.lng, con_limite: !!x.con_limite,
        estado_finca: x.estado_finca || 'En producción', en_alquiler: x.estado_finca === 'En alquiler',
        id_potrero: x.id_potrero ? Number(x.id_potrero) : null, potrero: x.potrero || 'Finca completa (sin potreros)',
        pasto: x.pasto, calidad: x.calidad, hectareas: Number(x.hectareas) || 0,
        capacidad_ua: Math.round((Number(x.capacidad_ua) || 0) * 10) / 10,
        dias_descanso: Number(x.dias_descanso) || 0, cabezas: x.cabezas,
        ocupado_desde: x.ocupado_desde, descanso_desde: x.descanso_desde, ...e
      };
    });

    const capitulos = esGlobal
      ? (await query('SELECT id_capitulo, nombre_capitulo FROM public.capitulo ORDER BY nombre_capitulo')).rows
      : [];
    return res.status(200).json({ modo, capitulos, filas });
  } catch (error) {
    next(error);
  }
};

// ---------------------------------------------------------------------------
// Resultados de la leche: producción, ventas, salidas sin venta y gastos
// ---------------------------------------------------------------------------

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;
const esAsociado = (req) => ['aso', 'asociado'].includes(String(req.userRol || '').trim().toLowerCase());
/** Leche recién ordeñada (mismo criterio que esLeche en productos-venta). */
const ES_LECHE = `(lower(COALESCE(cp.nombre, c.nombre, '')) ~ '^leche\\M' AND lower(COALESCE(cp.nombre, c.nombre, '')) !~ '(polvo|condensada|evaporada)')`;

/**
 * GET /api/reportes/lecheria/resultados?desde=&hasta=&capitulo=
 * Por cada producto de leche de una finca, en el período:
 *  - ordeño (mañana, tarde, sin turno), entregas a planta y las que siguen por cobrar;
 *  - ventas (incluye los pagos de la planta): litros pagados, bruto, descuentos y neto;
 *    litros entregados que la planta no pagó;
 *  - salidas sin venta: animales, casa, pérdida, otro;
 *  - gastos de los ciclos (la siembra repartida cuenta su parte) y trabajo propio aparte.
 * Además, el ordeño por día y los gastos por tipo (solo totales).
 * Alcance como Producción vs gastos: asociado solo lo suyo; demás roles, su capítulo;
 * superadmin todo o un capítulo. Nunca devuelve un gasto suelto.
 */
export const getResultadosLecheria = async (req, res, next) => {
  try {
    if (!(await puedeVer(req))) {
      return res.status(403).json({ message: 'Su rol no tiene permiso para ver el informe de lechería. Se asigna en Roles y Permisos.' });
    }
    const { esGlobal, idCapitulo } = resolverScope(req);
    const hoy = new Date().toISOString().slice(0, 10);
    const desde = FECHA_RE.test(String(req.query.desde || '')) ? String(req.query.desde) : hoy.slice(0, 8) + '01';
    const hasta = FECHA_RE.test(String(req.query.hasta || '')) ? String(req.query.hasta) : hoy;
    if (desde > hasta) return res.status(400).json({ message: 'La fecha «Desde» no puede ser posterior a «Hasta».' });

    const params = [desde, hasta];
    let alcance, modo;
    const delCapitulo = (n) => `f.id_propietario IN (SELECT ur.id_usuario FROM public.usuario_rol ur WHERE ur.activo = true AND ur.id_capitulo = $${n})`;
    if (esGlobal) {
      const cap = Number(req.query.capitulo);
      if (Number.isInteger(cap) && cap > 0) { params.push(cap); alcance = delCapitulo(3); } else alcance = 'TRUE';
      modo = 'global';
    } else if (esAsociado(req)) {
      params.push(req.userId);
      alcance = '(f.id_propietario = $3 OR f.id_propietario_legal = $3)';
      modo = 'propio';
    } else {
      if (idCapitulo == null) return res.status(200).json({ desde, hasta, modo: 'capitulo', capitulos: [], filas: [], serie: [], gastos_tipo: [], calidad: [] });
      params.push(idCapitulo);
      alcance = delCapitulo(3);
      modo = 'capitulo';
    }

    const lp = `
      lp AS (
        SELECT fp.id, fp.finca_id, f.nombre_finca, f.id_propietario,
               TRIM(CONCAT(u.nombre, ' ', COALESCE(u.apellidos, ''))) AS propietario,
               COALESCE(NULLIF(TRIM(f.id_privincia::text), ''), 'Sin provincia') AS provincia,
               COALESCE(cp.nombre, c.nombre, 'Leche') AS producto, COALESCE(um.abrev, um.nombre, 'l') AS unidad,
               COALESCE(fp.stock, 0)::float AS existencia, COALESCE(fp.precio, 0)::float AS precio, fp.activo
        FROM public.finca_productos fp
        JOIN public.fincas f ON f.id_finca = fp.finca_id
        LEFT JOIN public.usuarios u ON u."idUsuario" = f.id_propietario
        LEFT JOIN public.categorias c ON c.id = fp.categoria_producto
        LEFT JOIN public.catalogo_productos cp ON cp.id = COALESCE(fp.subproducto_id, fp.producto_id)
        LEFT JOIN public.unidades_medida um ON um.id = cp.unidad_medida_id
        WHERE ${ES_LECHE} AND ${alcance}
      )`;

    const [filas, serie, gastos, capitulos, calidad, refsCalidad, controles, porVaca] = await Promise.all([
      query(
        `WITH ${lp}
         SELECT lp.*,
           COALESCE(o.total, 0)::float AS ordeno, COALESCE(o.manana, 0)::float AS manana, COALESCE(o.tarde, 0)::float AS tarde, COALESCE(o.dias, 0)::int AS dias_ordeno,
           COALESCE(e.entregado, 0)::float AS entregado, COALESCE(e.por_cobrar, 0)::float AS por_cobrar, e.por_cobrar_valor::float AS por_cobrar_valor,
           COALESCE(v.litros, 0)::float AS vendido, COALESCE(v.directo, 0)::float AS directo, COALESCE(v.bruto, 0)::float AS bruto, COALESCE(v.descuentos, 0)::float AS descuentos,
           COALESCE(v.neto, 0)::float AS neto, COALESCE(v.no_pagado, 0)::float AS no_pagado, COALESCE(v.sin_cobrar, 0)::float AS sin_cobrar, COALESCE(v.ventas, 0)::int AS ventas,
           COALESCE(s.animales, 0)::float AS animales, COALESCE(s.casa, 0)::float AS casa,
           COALESCE(s.perdida, 0)::float AS perdida, COALESCE(s.otro, 0)::float AS otro,
           COALESCE(g.gasto, 0)::float AS gasto, COALESCE(g.propio, 0)::float AS propio
         FROM lp
         LEFT JOIN LATERAL (
           SELECT SUM(pr.cantidad) AS total, SUM(pr.cantidad) FILTER (WHERE pr.turno = 'manana') AS manana,
                  SUM(pr.cantidad) FILTER (WHERE pr.turno = 'tarde') AS tarde, COUNT(DISTINCT pr.fecha) AS dias
           FROM public.produccion_registros pr
           WHERE pr.id_finca_producto = lp.id AND NOT pr.demo AND pr.fecha BETWEEN $1 AND $2
         ) o ON true
         LEFT JOIN LATERAL (
           SELECT SUM(pe.cantidad) AS entregado, SUM(pe.cantidad) FILTER (WHERE pe.id_venta IS NULL) AS por_cobrar,
                  -- Mi Lechería: cada entrega tiene el precio de su comprador; sin precio se estima con el último precio
                  SUM(pe.cantidad * COALESCE(pe.precio, lp.precio)) FILTER (WHERE pe.id_venta IS NULL) AS por_cobrar_valor
           FROM public.produccion_entregas pe
           WHERE pe.id_finca_producto = lp.id AND pe.fecha BETWEEN $1 AND $2
         ) e ON true
         LEFT JOIN LATERAL (
           SELECT SUM(vp.cantidad) AS litros, SUM(vp.cantidad) FILTER (WHERE vt.liquidacion IS NULL) AS directo, SUM(vp.total) AS bruto, SUM(vp.gasto) AS descuentos, SUM(vp.neto) AS neto, COUNT(*) AS ventas,
                  SUM(GREATEST(COALESCE((vt.liquidacion->>'entregado')::numeric, 0) - COALESCE((vt.liquidacion->>'pagado')::numeric, 0), 0)) AS no_pagado,
                  -- Dinero vendido a crédito que todavía no se ha cobrado (saldo de la venta, repartido por producto)
                  SUM(CASE WHEN vt.total_neto > 0 THEN vt.saldo * vp.neto / vt.total_neto ELSE 0 END) AS sin_cobrar
           FROM public.venta_productos vp
           JOIN public.ventas vt ON vt.id_venta = vp.id_venta AND vt.estado = 'activa'
           WHERE vp.id_finca_producto = lp.id AND vt.fecha BETWEEN $1 AND $2
         ) v ON true
         LEFT JOIN LATERAL (
           SELECT SUM(ps.cantidad) FILTER (WHERE ps.destino = 'animales') AS animales, SUM(ps.cantidad) FILTER (WHERE ps.destino = 'casa') AS casa,
                  SUM(ps.cantidad) FILTER (WHERE ps.destino = 'perdida') AS perdida, SUM(ps.cantidad) FILTER (WHERE ps.destino = 'otro') AS otro
           FROM public.produccion_salidas ps
           WHERE ps.id_finca_producto = lp.id AND ps.fecha BETWEEN $1 AND $2
         ) s ON true
         LEFT JOIN LATERAL (
           SELECT SUM(CASE WHEN pg.trabajo_propio THEN 0 ELSE pg.monto / GREATEST(pg.anios, 1) END) AS gasto,
                  SUM(CASE WHEN pg.trabajo_propio THEN pg.monto / GREATEST(pg.anios, 1) ELSE 0 END) AS propio
           FROM public.produccion_gastos pg
           JOIN public.produccion_ciclos pc ON pc.id_ciclo = pg.id_ciclo
           WHERE pc.id_finca_producto = lp.id AND pg.fecha BETWEEN $1 AND $2
         ) g ON true
         ORDER BY lp.nombre_finca, lp.producto
         LIMIT 5000`, params),
      query(
        `WITH ${lp}
         SELECT to_char(pr.fecha, 'YYYY-MM-DD') AS fecha, SUM(pr.cantidad)::float AS litros
         FROM public.produccion_registros pr JOIN lp ON lp.id = pr.id_finca_producto
         WHERE NOT pr.demo AND pr.fecha BETWEEN $1 AND $2
         GROUP BY pr.fecha ORDER BY pr.fecha`, params),
      query(
        `WITH ${lp}
         SELECT pg.tipo, SUM(pg.monto / GREATEST(pg.anios, 1))::float AS monto
         FROM public.produccion_gastos pg
         JOIN public.produccion_ciclos pc ON pc.id_ciclo = pg.id_ciclo
         JOIN lp ON lp.id = pc.id_finca_producto
         WHERE NOT pg.trabajo_propio AND pg.fecha BETWEEN $1 AND $2
         GROUP BY pg.tipo ORDER BY 2 DESC`, params),
      esGlobal ? query('SELECT id_capitulo, nombre_capitulo FROM public.capitulo ORDER BY nombre_capitulo') : Promise.resolve({ rows: [] }),
      // Calidad de la leche (L5): pagos del período con datos del recibo
      query(
        `WITH ${lp}
         SELECT v.id_venta, to_char(v.fecha, 'YYYY-MM-DD') AS fecha, lp.id, lp.nombre_finca, v.comprador_nombre AS comprador,
                v.liquidacion->'calidad' AS calidad, (v.liquidacion->>'precio')::float AS precio,
                COALESCE((v.liquidacion->>'bonificacion')::float, 0) AS bonificacion,
                CASE WHEN (v.liquidacion->>'pagado')::numeric > 0 THEN (v.total_neto / (v.liquidacion->>'pagado')::numeric)::float END AS precio_neto
         FROM public.ventas v
         JOIN public.venta_productos vp ON vp.id_venta = v.id_venta
         JOIN lp ON lp.id = vp.id_finca_producto
         WHERE v.estado = 'activa' AND v.liquidacion ? 'calidad' AND v.fecha BETWEEN $1 AND $2
         ORDER BY v.fecha, v.id_venta
         LIMIT 2000`, params),
      referenciasCalidad(),
      // Producción por vaca (L8): controles lecheros del período
      query(
        `WITH ${lp}
         SELECT w.id_finca_producto AS id, COUNT(DISTINCT w.fecha)::int AS controles, COUNT(DISTINCT w.id_res)::int AS vacas_control,
                AVG(COALESCE(w.manana, 0) + COALESCE(w.tarde, 0))::float AS litros_vaca_control
         FROM public.res_pesajes_leche w JOIN lp ON lp.id = w.id_finca_producto
         WHERE w.fecha BETWEEN $1 AND $2 GROUP BY w.id_finca_producto`, params),
      // Cada vaca solo la ve su dueño
      modo === 'propio' ? query(
        `WITH ${lp}, w AS (
           SELECT w.id_res, w.id_finca_producto, w.fecha, (COALESCE(w.manana, 0) + COALESCE(w.tarde, 0)) AS total
           FROM public.res_pesajes_leche w JOIN lp ON lp.id = w.id_finca_producto WHERE w.fecha BETWEEN $1 AND $2)
         SELECT w.id_res, r.arete, r.nombre, lp.nombre_finca, lp.finca_id, COUNT(*)::int AS controles,
                AVG(w.total)::float AS promedio, MAX(w.total)::float AS maximo,
                (array_agg(w.total ORDER BY w.fecha DESC))[1]::float AS ultimo, to_char(MAX(w.fecha), 'YYYY-MM-DD') AS ultima_fecha
         FROM w JOIN public.reses r ON r.id_res = w.id_res JOIN lp ON lp.id = w.id_finca_producto
         GROUP BY w.id_res, r.arete, r.nombre, lp.nombre_finca, lp.finca_id
         ORDER BY AVG(w.total) DESC LIMIT 1000`, params) : Promise.resolve({ rows: [] })
    ]);

    const tipos = (await tiposGasto()).filter(t => t.ambito === 'produccion');
    const gastos_tipo = gastos.rows.map(g => {
      const t = tipos.find(x => x.codigo === g.tipo);
      return { tipo: g.tipo, nombre: t?.nombre || g.tipo || 'Otro', icono: t?.icono || '📦', monto: g.monto };
    });
    const ctl = new Map(controles.rows.map(c => [Number(c.id), c]));
    // Vacas en ordeño y secas hoy, por leche (de las vacas del dueño de la finca)
    const hoyPa = new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10);
    const hato = new Map();
    if (filas.rows.length <= 300) {
      for (const x of filas.rows) {
        if (!x.id_propietario) continue;
        const vs = await vacasDeLeche({ finca_id: x.finca_id }, x.id_propietario, hoyPa);
        hato.set(Number(x.id), { vacas_ordeno: vs.filter(v => v.en_ordeno).length, vacas_secas: vs.filter(v => v.seca).length });
      }
    }
    const filasOk = filas.rows.map(({ id_propietario, ...x }) => {
      const c = ctl.get(Number(x.id));
      const h = hato.get(Number(x.id));
      return { ...x, id: Number(x.id), finca_id: Number(x.finca_id),
        controles: c?.controles || 0, vacas_control: c?.vacas_control || 0, litros_vaca_control: c ? Math.round(c.litros_vaca_control * 10) / 10 : null,
        vacas_ordeno: h ? h.vacas_ordeno : null, vacas_secas: h ? h.vacas_secas : null };
    });
    const vacas = porVaca.rows.map(v => ({ ...v, id_res: Number(v.id_res), finca_id: Number(v.finca_id), promedio: Math.round(v.promedio * 10) / 10 }));
    // El nombre del comprador solo lo ve el dueño de la leche
    const calidadOk = calidad.rows.map(x => ({ ...x, id: Number(x.id), comprador: modo === 'propio' ? x.comprador : null }));
    const referencias_calidad = REFERENCIAS_CALIDAD.map(r => ({ campo: r.campo, tipo: r.tipo, valor: refsCalidad[r.clave] }));
    return res.status(200).json({ desde, hasta, modo, capitulos: capitulos.rows, filas: filasOk, serie: serie.rows, gastos_tipo,
      calidad: calidadOk, campos_calidad: CAMPOS_CALIDAD, referencias_calidad, vacas });
  } catch (error) {
    next(error);
  }
};
