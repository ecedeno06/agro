import { query } from '../db.js';

/**
 * GET /api/guia/progreso — qué pasos de la Guía del asociado ya hizo el usuario de la sesión.
 * Solo datos propios (por req.userId). Cada consulta es independiente: si una falla, ese paso queda en null
 * (la guía lo muestra sin marca) y las demás siguen.
 */
const CONSULTAS = {
  perfil: `SELECT (COALESCE(TRIM(telefono), '') <> '' AND COALESCE(TRIM(ocupacion), '') <> '') AS ok FROM public.usuarios WHERE "idUsuario" = $1`,
  direccion: `SELECT EXISTS (SELECT 1 FROM public.usuario_direcciones WHERE id_usuario = $1) AS ok`,
  dos_pasos: `SELECT COALESCE(two_factor_enabled, false) AS ok FROM public.usuarios WHERE "idUsuario" = $1`,
  finca: `SELECT EXISTS (SELECT 1 FROM public.fincas WHERE id_propietario = $1 OR id_propietario_legal = $1) AS ok`,
  ubicacion: `SELECT EXISTS (SELECT 1 FROM public.fincas WHERE (id_propietario = $1 OR id_propietario_legal = $1)
                AND (ubicacion_mapa IS NOT NULL OR mapa_latitud IS NOT NULL)) AS ok`,
  potrero: `SELECT EXISTS (SELECT 1 FROM public.potreros p JOIN public.fincas f ON f.id_finca = p.id_finca
              WHERE f.id_propietario = $1 OR f.id_propietario_legal = $1) AS ok`,
  agua: `SELECT EXISTS (SELECT 1 FROM public.finca_fuentes_hidricas a JOIN public.fincas f ON f.id_finca = a.id_finca
           WHERE f.id_propietario = $1 OR f.id_propietario_legal = $1) AS ok`,
  produccion: `SELECT EXISTS (SELECT 1 FROM public.finca_productos fp JOIN public.fincas f ON f.id_finca = fp.finca_id
                 WHERE f.id_propietario = $1 OR f.id_propietario_legal = $1) AS ok`,
  res: `SELECT EXISTS (SELECT 1 FROM public.reses WHERE id_propietario = $1 AND NOT COALESCE(demo, false)) AS ok`,
  gasto: `SELECT EXISTS (SELECT 1 FROM public.res_gastos g JOIN public.reses r ON r.id_res = g.id_res WHERE r.id_propietario = $1) AS ok`,
  compartido: `SELECT EXISTS (SELECT 1 FROM public.gastos_compartidos WHERE creado_por = $1) AS ok`,
  movimiento: `SELECT EXISTS (SELECT 1 FROM public.movimientos_hato WHERE creado_por = $1) AS ok`,
  venta: `SELECT EXISTS (SELECT 1 FROM public.ventas WHERE id_vendedor = $1) AS ok`,
  anuncio: `SELECT EXISTS (SELECT 1 FROM public.anuncios WHERE creado_por = $1) AS ok`,
};

export const getProgresoGuia = async (req, res, next) => {
  try {
    const claves = Object.keys(CONSULTAS);
    const valores = await Promise.all(claves.map(k =>
      query(CONSULTAS[k], [req.userId]).then(r => Boolean(r.rows[0]?.ok)).catch(() => null)
    ));
    return res.status(200).json(Object.fromEntries(claves.map((k, i) => [k, valores[i]])));
  } catch (error) { next(error); }
};
