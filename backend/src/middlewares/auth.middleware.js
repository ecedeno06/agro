import { query } from '../db.js';
import { esRolGlobal } from '../security/scope.helper.js';
import { AVISO_VERSION, versionConTerminos } from '../security/privacidad.js';
import { terminosVigentes } from '../security/terminos.js';
import { sqlTerminosRequeridos } from '../helpers/parametros.helper.js';
import { CACHE_SESION_MS, cacheSesiones } from '../security/cache-sesiones.js';

/** Última limpieza de sesiones vencidas (se hace como máximo una vez por minuto). */
let ultimaLimpiezaSesiones = 0;


/**
 * Índices de rendimiento: validar la sesión en cada petición y las búsquedas más
 * frecuentes (roles por usuario y capítulo, fincas por dueño, crías por madre/padre,
 * traslados, gastos y ventas). Cada uno por separado: si una tabla aún no existe, sigue.
 */
const INDICES = [
  'CREATE INDEX IF NOT EXISTS sesiones_token_idx ON public.sesiones (token)',
  'CREATE INDEX IF NOT EXISTS sesiones_activas_expira_idx ON public.sesiones (expira_en) WHERE activo = true',
  'CREATE INDEX IF NOT EXISTS usuario_rol_usuario_idx ON public.usuario_rol (id_usuario)',
  'CREATE INDEX IF NOT EXISTS usuario_rol_capitulo_idx ON public.usuario_rol (id_capitulo) WHERE activo = true',
  'CREATE INDEX IF NOT EXISTS rol_menu_permiso_rol_idx ON public.rol_menu_permiso (rol_id)',
  'CREATE INDEX IF NOT EXISTS fincas_propietario_idx ON public.fincas (id_propietario)',
  'CREATE INDEX IF NOT EXISTS fincas_propietario_legal_idx ON public.fincas (id_propietario_legal)',
  'CREATE INDEX IF NOT EXISTS finca_productos_finca_idx ON public.finca_productos (finca_id)',
  'CREATE INDEX IF NOT EXISTS reses_madre_idx ON public.reses (id_madre)',
  'CREATE INDEX IF NOT EXISTS reses_padre_idx ON public.reses (id_padre)',
  'CREATE INDEX IF NOT EXISTS res_gastos_propietario_idx ON public.res_gastos (id_propietario, fecha)',
  'CREATE INDEX IF NOT EXISTS movimiento_reses_res_idx ON public.movimiento_reses (id_res)',
  'CREATE INDEX IF NOT EXISTS movimientos_hato_origen_idx ON public.movimientos_hato (id_finca_origen)',
  'CREATE INDEX IF NOT EXISTS movimientos_hato_destino_idx ON public.movimientos_hato (id_finca_destino)',
  'CREATE INDEX IF NOT EXISTS ventas_finca_idx ON public.ventas (id_finca)',
  'CREATE INDEX IF NOT EXISTS venta_productos_fp_idx ON public.venta_productos (id_finca_producto)',
  // --- Análisis de consultas (dic-2026) ---
  // Permiso por menú en cada endpoint protegido (rol + menú + permiso)
  'CREATE INDEX IF NOT EXISTS rol_menu_permiso_rol_menu_idx ON public.rol_menu_permiso (rol_id, menu_id, permiso_id)',
  // Sesiones: por usuario (FK con cascada, auditoría) y listado por fecha / capítulo
  'CREATE INDEX IF NOT EXISTS sesiones_usuario_idx ON public.sesiones (id_usuario)',
  'CREATE INDEX IF NOT EXISTS sesiones_capitulo_creado_idx ON public.sesiones (id_capitulo, creado_en DESC)',
  'CREATE INDEX IF NOT EXISTS sesiones_creado_idx ON public.sesiones (creado_en DESC)',
  // Ventas: alcance por comprador / creador, orden por fecha y reportes por rango
  'CREATE INDEX IF NOT EXISTS ventas_comprador_fecha_idx ON public.ventas (id_comprador, fecha DESC)',
  'CREATE INDEX IF NOT EXISTS ventas_creado_por_idx ON public.ventas (creado_por)',
  'CREATE INDEX IF NOT EXISTS ventas_fecha_idx ON public.ventas (fecha DESC, id_venta DESC)',
  // Reportes de producción / potreros / monitoreo por rango de fechas
  'CREATE INDEX IF NOT EXISTS produccion_registros_fecha_idx ON public.produccion_registros (fecha)',
  // Reses activas por finca y por dueño; arete repetido; uso de razas; datos de prueba
  "CREATE INDEX IF NOT EXISTS reses_finca_activas_idx ON public.reses (id_finca) WHERE estado = 'activa'",
  'CREATE INDEX IF NOT EXISTS reses_propietario_estado_idx ON public.reses (id_propietario, estado)',
  'CREATE INDEX IF NOT EXISTS reses_propietario_arete_idx ON public.reses (id_propietario, lower(arete))',
  'CREATE INDEX IF NOT EXISTS reses_raza_idx ON public.reses (id_raza)',
  'CREATE INDEX IF NOT EXISTS reses_demo_propietario_idx ON public.reses (id_propietario) WHERE demo = true',
  // Alcance por capítulo (subconsulta usuario_rol en reportes y listas)
  'CREATE INDEX IF NOT EXISTS usuario_rol_capitulo_usuario_idx ON public.usuario_rol (id_capitulo, id_usuario) WHERE activo = true',
  // Movimientos de hato: por creador y por fecha
  'CREATE INDEX IF NOT EXISTS movimientos_hato_creado_por_idx ON public.movimientos_hato (creado_por)',
  'CREATE INDEX IF NOT EXISTS movimientos_hato_fecha_idx ON public.movimientos_hato (fecha DESC, id_movimiento DESC)',
  // Claves foráneas sin índice (borrados y conteos por catálogo)
  'CREATE INDEX IF NOT EXISTS gastos_compartidos_movimiento_idx ON public.gastos_compartidos (id_movimiento)',
  'CREATE INDEX IF NOT EXISTS finca_pastos_pasto_idx ON public.finca_pastos (id_pasto)',
  'CREATE INDEX IF NOT EXISTS potreros_pasto_idx ON public.potreros (id_pasto)',
  // Fenómenos, cuotas anteriores y junta directiva
  'CREATE INDEX IF NOT EXISTS finca_fenomenos_finca_idx ON public.finca_fenomenos (id_finca, id_fenomeno)',
  'CREATE INDEX IF NOT EXISTS cuotas_asociados_usuario_periodo_idx ON public.cuotas_asociados (id_usuario, anio_periodo DESC, mes_periodo DESC)',
  'CREATE INDEX IF NOT EXISTS cuotas_asociados_capitulo_idx ON public.cuotas_asociados (id_capitulo)',
  'CREATE INDEX IF NOT EXISTS junta_directiva_juridico_idx ON public.junta_directiva_usuario (id_usuario_juridico, fecha_registro DESC) WHERE activo = true'
];
export const ensureIndicesSesiones = async () => {
  for (const sql of INDICES) {
    try { await query(sql); } catch { /* tabla o columna aún no creada: se crea en el próximo arranque */ }
  }
};

/** Rutas que se pueden usar sin haber aceptado el aviso de privacidad vigente. */
const RUTAS_SIN_CONSENTIMIENTO = ['/api/privacidad', '/api/auth', '/api/navigation', '/api/usuarios/cambiar-password'];

/**
 * Middleware que valida el token de sesión en la base de datos (como en Mascotas).
 * Si el token es válido y no ha expirado, adjunta req.userId y continúa.
 * Si es inválido o expirado, responde 401.
 */
export default async function authMiddleware(req, res, next) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ message: 'Token de sesión no proporcionado' });
  }

  const token = authHeader.split(' ')[1];

  try {
    // Desactivar sesiones expiradas en la DB: como máximo una vez por minuto y sin
    // hacer esperar la petición (la consulta de abajo ya ignora las vencidas).
    // Antes corría en CADA petición y frenaba todas las pantallas.
    if (Date.now() - ultimaLimpiezaSesiones > 60000) {
      ultimaLimpiezaSesiones = Date.now();
      query(
        `UPDATE public.sesiones
         SET activo = false,
             razon_salida = 'expiracion_automatica',
             duracion_segundos = EXTRACT(EPOCH FROM (expira_en - creado_en))::integer
         WHERE activo = true AND expira_en <= NOW()`
      ).catch(() => {});
    }

    // Consultar validez de la sesión activa (incluye el capítulo del rol activo).
    // Las sesiones normales se recuerdan 15 s para no consultar la DB en cada petición
    // (al abrir una pantalla se hacen varias); cerrar o revocar sesiones vacía el caché.
    let sessionUser = null;
    const enCache = cacheSesiones.get(token);
    if (enCache && enCache.hasta > Date.now() && enCache.expira > Date.now()) {
      sessionUser = enCache.datos;
    } else {
      if (enCache) cacheSesiones.delete(token);
      const result = await query(
        `SELECT s.id_usuario, s.rol_codigo, s.id_capitulo, r.idrol AS rol_id, u.debe_cambiar_password, s.expira_en,
                -- Aviso + términos aceptados; o solo el aviso si el capítulo de la sesión no exige los términos
                EXISTS (
                  SELECT 1 FROM public.consentimientos c
                  WHERE c.id_usuario = s.id_usuario AND c.tipo = 'privacidad' AND c.revocado_en IS NULL
                    AND (c.version = $2 OR (c.version = $3 AND NOT ${sqlTerminosRequeridos('s.id_capitulo')}))
                ) AS tiene_consentimiento
         FROM public.sesiones s
         JOIN public.usuarios u ON u."idUsuario" = s.id_usuario
         LEFT JOIN public.catalogo_rol r ON r.codigo = s.rol_codigo
         WHERE s.token = $1 AND s.activo = true AND s.expira_en > NOW()`,
        [token, versionConTerminos(await terminosVigentes()), AVISO_VERSION]
      );
      if (result.rowCount === 0) {
        return res.status(401).json({ message: 'Sesión expirada o inválida. Inicie sesión nuevamente.' });
      }
      sessionUser = result.rows[0];
      // Solo se recuerdan sesiones "normales" (no las que deben cambiar contraseña o aceptar el aviso)
      if (sessionUser.tiene_consentimiento && !sessionUser.debe_cambiar_password) {
        if (cacheSesiones.size > 5000) cacheSesiones.clear();
        cacheSesiones.set(token, { datos: sessionUser, hasta: Date.now() + CACHE_SESION_MS, expira: new Date(sessionUser.expira_en).getTime() });
      }
    }
    const isChangePasswordRoute = 
      req.path === '/usuarios/cambiar-password' || 
      req.originalUrl === '/api/usuarios/cambiar-password';

    // Bloquear si debe cambiar contraseña y no va hacia cambiar-password
    if (sessionUser.debe_cambiar_password && !isChangePasswordRoute) {
      return res.status(403).json({
        message: 'Debe cambiar su contraseña obligatoriamente para poder continuar.',
        requiresPasswordChange: true
      });
    }

    // Ley 81: sin aceptar el aviso de privacidad vigente no se tratan datos.
    const rutaExenta = RUTAS_SIN_CONSENTIMIENTO.some(r => req.originalUrl.startsWith(r));
    if (!sessionUser.tiene_consentimiento && !rutaExenta) {
      return res.status(403).json({
        message: 'Debe aceptar el aviso de privacidad y los términos vigentes para continuar.',
        requiresPrivacyConsent: true,
        version: AVISO_VERSION
      });
    }

    req.userId = sessionUser.id_usuario;
    req.userRol = sessionUser.rol_codigo;
    req.userRolId = sessionUser.rol_id;

    // Contexto de capítulo de la sesión. Los controladores deben usar
    // security/scope.helper.js para decidir si filtran por este valor.
    req.userCapituloId = sessionUser.id_capitulo != null ? Number(sessionUser.id_capitulo) : null;
    req.isGlobalRole = esRolGlobal(sessionUser.rol_codigo);

    next();
  } catch (error) {
    console.error('Error en middleware de autenticación por DB:', error);
    return res.status(500).json({ message: 'Error interno al validar la sesión' });
  }
}
