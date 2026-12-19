import { query } from '../db.js';
import { registrarAuditoria } from '../security/auditoria.service.js';
import { AVISO_VERSION, versionConTerminos, avisoPrivacidad } from '../security/privacidad.js';
import { terminosRequeridos, terminosEnAlgunCapitulo, terminosVigentes } from '../security/terminos.js';
import { obtenerIpCliente } from '../helpers/geoip.helper.js';

/**
 * Consentimiento del aviso de privacidad (Ley 81) y de los términos de uso:
 * consultar, aceptar y revocar. Cada aceptación/revocación queda registrada con
 * versión, fecha, IP, navegador y la firma (nombre completo) cuando hay términos.
 *
 * Los términos se exigen según el parámetro «terminos_activos» del capítulo de la
 * sesión. Aceptar la versión con términos vale también donde no se exigen.
 */

const auditar = (req, evento, descripcion) =>
  registrarAuditoria({
    idUsuario: req.userId,
    evento,
    descripcion,
    ip: req.ip,
    userAgent: req.headers['user-agent']
  }).catch(() => {});

/** Capítulo de la sesión si la petición trae token (las rutas públicas no pasan por el middleware). */
async function capituloDeToken(req) {
  const h = String(req.headers.authorization || '');
  const token = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  if (!token) return { conSesion: false, idCapitulo: null };
  const r = await query('SELECT id_capitulo FROM public.sesiones WHERE token = $1 AND activo = true AND expira_en > now()', [token]);
  return r.rowCount ? { conSesion: true, idCapitulo: r.rows[0].id_capitulo } : { conSesion: false, idCapitulo: null };
}

/**
 * GET /api/privacidad/aviso (público). Con sesión: según el capítulo. Sin sesión
 * (o apps anteriores que lo piden sin token): con términos si algún capítulo los exige.
 */
export const getAviso = async (req, res, next) => {
  try {
    const { conSesion, idCapitulo } = await capituloDeToken(req);
    const conTerminos = conSesion ? await terminosRequeridos(idCapitulo) : await terminosEnAlgunCapitulo();
    return res.status(200).json(avisoPrivacidad(conTerminos ? await terminosVigentes() : null));
  } catch (error) {
    next(error);
  }
};

/** GET /api/privacidad/terminos (público): los términos de uso solos, para leerlos o revisarlos. */
export const getTerminos = async (req, res, next) => {
  try { return res.status(200).json(await terminosVigentes()); } catch (error) { next(error); }
};

/** Aceptación vigente: la versión con términos, o la del aviso solo si el capítulo no exige términos. */
async function consentimientoVigente(idUsuario, conTerminos) {
  const conVersion = versionConTerminos(await terminosVigentes());
  const r = await query(
    `SELECT id, version, aceptado_en FROM public.consentimientos
     WHERE id_usuario = $1 AND tipo = 'privacidad' AND version = ANY($2::text[]) AND revocado_en IS NULL
     ORDER BY aceptado_en DESC LIMIT 1`,
    [idUsuario, conTerminos ? [conVersion] : [AVISO_VERSION, conVersion]]
  );
  return r.rows[0] || null;
}

/** GET /api/privacidad/estado */
export const getEstado = async (req, res, next) => {
  try {
    const conTerminos = await terminosRequeridos(req.userCapituloId);
    const c = await consentimientoVigente(req.userId, conTerminos);
    const historial = await query(
      `SELECT version, aceptado_en, revocado_en, firma FROM public.consentimientos
       WHERE id_usuario = $1 AND tipo = 'privacidad' ORDER BY aceptado_en DESC LIMIT 20`,
      [req.userId]
    );
    // Términos de uso: última aceptación sin revocar (con fecha, hora y firma)
    const vigentes = await terminosVigentes();
    const t = (await query(
      `SELECT version, aceptado_en, firma FROM public.consentimientos
       WHERE id_usuario = $1 AND tipo = 'terminos' AND revocado_en IS NULL
       ORDER BY aceptado_en DESC LIMIT 1`,
      [req.userId]
    )).rows[0] || null;
    return res.status(200).json({
      version_vigente: conTerminos ? versionConTerminos(vigentes) : AVISO_VERSION,
      incluye_terminos: conTerminos,
      aceptado: !!c,
      aceptado_en: c?.aceptado_en || null,
      historial: historial.rows,
      terminos: {
        version_vigente: vigentes.version,
        fecha_vigente: vigentes.fecha,
        requeridos: conTerminos,
        aceptados: !!t && t.version === vigentes.version,
        version_aceptada: t?.version || null,
        aceptado_en: t?.aceptado_en || null,
        firma: t?.firma || null
      }
    });
  } catch (error) {
    next(error);
  }
};

/** POST /api/privacidad/aceptar { version, firma? } */
export const aceptar = async (req, res, next) => {
  try {
    const requiere = await terminosRequeridos(req.userCapituloId);
    const terminos = await terminosVigentes();
    const conVersion = versionConTerminos(terminos);
    const version = String(req.body?.version || '');
    // Vale la versión con términos siempre; la del aviso solo, si el capítulo no exige términos
    const valida = version === conVersion || (version === AVISO_VERSION && !requiere);
    if (!valida) {
      return res.status(409).json({ message: 'El aviso de privacidad o los términos de uso cambiaron. Recargue la página y léalos de nuevo.', version_vigente: requiere ? conVersion : AVISO_VERSION });
    }
    const conTerminos = version === conVersion;
    // Firma: nombre completo escrito por el usuario (las apps anteriores no la envían)
    const firma = req.body?.firma ? String(req.body.firma).replace(/\s+/g, ' ').trim().slice(0, 150) : null;
    if (firma !== null && firma.length < 5) return res.status(400).json({ message: 'Escriba su nombre completo como firma.' });
    const ip = obtenerIpCliente(req), agente = String(req.headers['user-agent'] || '').slice(0, 300);
    if (!(await consentimientoVigente(req.userId, conTerminos))) {
      await query(
        `INSERT INTO public.consentimientos (id_usuario, tipo, version, ip, user_agent, firma)
         VALUES ($1, 'privacidad', $2, $3, $4, $5)`,
        [req.userId, version, ip, agente, firma]
      );
      // Constancia aparte de la aceptación de los términos de uso (responsabilidad del usuario)
      if (conTerminos) {
        await query(
          `INSERT INTO public.consentimientos (id_usuario, tipo, version, ip, user_agent, firma)
           VALUES ($1, 'terminos', $2, $3, $4, $5)`,
          [req.userId, terminos.version, ip, agente, firma]
        );
      }
      auditar(req, 'PRIVACIDAD_ACEPTADA', `Aviso de privacidad${conTerminos ? ' y términos de uso' : ''} ${version} aceptado${firma ? ' · firma: ' + firma : ''}`);
    }
    return res.status(200).json({ message: conTerminos ? 'Aviso de privacidad y términos de uso aceptados.' : 'Aviso de privacidad aceptado.', version });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/privacidad/revocar
 * Revoca el consentimiento y cierra todas las sesiones del usuario: sin
 * consentimiento no puede seguir usando la plataforma (sin efecto retroactivo).
 */
export const revocar = async (req, res, next) => {
  try {
    const r = await query(
      `UPDATE public.consentimientos SET revocado_en = now()
       WHERE id_usuario = $1 AND tipo IN ('privacidad', 'terminos') AND revocado_en IS NULL`,
      [req.userId]
    );
    await query(
      `UPDATE public.sesiones SET activo = false, razon_salida = 'revocacion_consentimiento'
       WHERE id_usuario = $1 AND activo = true`,
      [req.userId]
    );
    auditar(req, 'PRIVACIDAD_REVOCADA', `Consentimiento revocado (${r.rowCount} registro(s)); sesiones cerradas`);
    return res.status(200).json({ message: 'Consentimiento revocado. Su sesión se cerró.' });
  } catch (error) {
    next(error);
  }
};
