import { query } from '../db.js';
import { resolverScope } from '../security/scope.helper.js';
import { tienePermisoMenu } from '../security/permisos.helper.js';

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
                f.mapa_latitud::float AS lat, f.mapa_logitud::float AS lng`;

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
        provincia: x.provincia, distrito: x.distrito, corregimiento: x.corregimiento, lat: x.lat, lng: x.lng,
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
