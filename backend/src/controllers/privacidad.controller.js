import { query } from '../db.js';
import { registrarAuditoria } from '../security/auditoria.service.js';
import { versionVigente, avisoPrivacidad } from '../security/privacidad.js';
import { TERMINOS_VERSION, terminosActivos, terminosUso } from '../security/terminos.js';
import { obtenerIpCliente } from '../helpers/geoip.helper.js';

/**
 * Consentimiento del aviso de privacidad (Ley 81): consultar, aceptar y revocar.
 * Cada aceptación/revocación queda registrada con versión, fecha, IP y navegador.
 */

const auditar = (req, evento, descripcion) =>
  registrarAuditoria({
    idUsuario: req.userId,
    evento,
    descripcion,
    ip: req.ip,
    userAgent: req.headers['user-agent']
  }).catch(() => {});

/** GET /api/privacidad/aviso (público) */
export const getAviso = (req, res) => res.status(200).json(avisoPrivacidad());

/** GET /api/privacidad/terminos (público): los términos de uso solos (aunque estén apagados, para revisarlos). */
export const getTerminos = (req, res) => res.status(200).json({ ...terminosUso(), activos: terminosActivos() });

async function consentimientoVigente(idUsuario) {
  const r = await query(
    `SELECT id, version, aceptado_en FROM public.consentimientos
     WHERE id_usuario = $1 AND tipo = 'privacidad' AND version = $2 AND revocado_en IS NULL
     ORDER BY aceptado_en DESC LIMIT 1`,
    [idUsuario, versionVigente()]
  );
  return r.rows[0] || null;
}

/** GET /api/privacidad/estado */
export const getEstado = async (req, res, next) => {
  try {
    const c = await consentimientoVigente(req.userId);
    const historial = await query(
      `SELECT version, aceptado_en, revocado_en FROM public.consentimientos
       WHERE id_usuario = $1 AND tipo = 'privacidad' ORDER BY aceptado_en DESC LIMIT 20`,
      [req.userId]
    );
    return res.status(200).json({
      version_vigente: versionVigente(),
      incluye_terminos: terminosActivos(),
      aceptado: !!c,
      aceptado_en: c?.aceptado_en || null,
      historial: historial.rows
    });
  } catch (error) {
    next(error);
  }
};

/** POST /api/privacidad/aceptar { version } */
export const aceptar = async (req, res, next) => {
  try {
    const vigente = versionVigente();
    if (req.body?.version !== vigente) {
      return res.status(409).json({ message: 'El aviso de privacidad o los términos de uso cambiaron. Recargue la página y léalos de nuevo.', version_vigente: vigente });
    }
    // Firma: nombre completo escrito por el usuario (las apps anteriores no la envían)
    const firma = req.body?.firma ? String(req.body.firma).replace(/s+/g, ' ').trim().slice(0, 150) : null;
    if (firma !== null && firma.length < 5) return res.status(400).json({ message: 'Escriba su nombre completo como firma.' });
    const ip = obtenerIpCliente(req), agente = String(req.headers['user-agent'] || '').slice(0, 300);
    if (!(await consentimientoVigente(req.userId))) {
      await query(
        `INSERT INTO public.consentimientos (id_usuario, tipo, version, ip, user_agent, firma)
         VALUES ($1, 'privacidad', $2, $3, $4, $5)`,
        [req.userId, vigente, ip, agente, firma]
      );
      // Constancia aparte de la aceptación de los términos de uso (responsabilidad del usuario)
      if (terminosActivos()) {
        await query(
          `INSERT INTO public.consentimientos (id_usuario, tipo, version, ip, user_agent, firma)
           VALUES ($1, 'terminos', $2, $3, $4, $5)`,
          [req.userId, TERMINOS_VERSION, ip, agente, firma]
        );
      }
      auditar(req, 'PRIVACIDAD_ACEPTADA', `Aviso de privacidad${terminosActivos() ? ' y términos de uso' : ''} ${vigente} aceptado${firma ? ' · firma: ' + firma : ''}`);
    }
    return res.status(200).json({ message: terminosActivos() ? 'Aviso de privacidad y términos de uso aceptados.' : 'Aviso de privacidad aceptado.', version: vigente });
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
