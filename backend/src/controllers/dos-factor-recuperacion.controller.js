import bcrypt from 'bcrypt';
import { query } from '../db.js';
import { registrarAuditoria } from '../security/auditoria.service.js';
import { ticketValido, consumirTicket } from '../security/ticket-login.js';
import { normalizarFrase } from '../security/cifrado-2fa.js';

/**
 * Recuperación del doble factor cuando el usuario no tiene acceso a su autenticador
 * (decisión del usuario 2026-12-06: la frase correcta desactiva el 2FA al instante).
 *  - Solo en pleno login: exige el ticket emitido al validar la contraseña.
 *  - Máximo 3 intentos por hora y usuario (seguridad.middleware.js).
 *  - Al desactivar: cierra todas sus sesiones y queda en la auditoría (por ahora sin correo).
 *  - Sin frase registrada: solo la administración puede reiniciar su 2FA.
 */
function auditar(req, idUsuario, evento, descripcion) {
  registrarAuditoria({ idUsuario, evento, descripcion, ip: req.ip, userAgent: req.headers['user-agent'] }).catch(() => {});
}

/** Usuario en pleno login (contraseña ya validada) con 2FA activo. */
async function usuarioEnLogin(req) {
  const { idUsuario, ticket } = req.body || {};
  if (!idUsuario || !ticketValido(ticket, idUsuario, 'password')) return { error: [401, 'La verificación expiró. Inicie sesión nuevamente.'] };
  const u = (await query(
    `SELECT "idUsuario", nombre, email, two_factor_enabled, two_factor_frase_hash
     FROM public.usuarios WHERE "idUsuario" = $1 AND activo = true`, [idUsuario]
  )).rows[0];
  if (!u || !u.two_factor_enabled) return { error: [400, 'Esta cuenta no tiene la verificación en dos pasos activa.'] };
  return { u, ticket };
}

/** POST /api/auth/2fa/recuperar { idUsuario, ticket, frase } — frase correcta: desactiva el 2FA. */
export const recuperar2FAConFrase = async (req, res, next) => {
  try {
    const { u, ticket, error } = await usuarioEnLogin(req);
    if (error) return res.status(error[0]).json({ message: error[1] });
    if (!u.two_factor_frase_hash) {
      return res.status(409).json({ sinFrase: true, message: 'Su cuenta no tiene frase de recuperación registrada. Comuníquese con el administrador de su capítulo para que reinicie su verificación.' });
    }
    const ok = await bcrypt.compare(normalizarFrase(req.body?.frase), u.two_factor_frase_hash);
    if (!ok) {
      auditar(req, u.idUsuario, '2FA_RECUPERACION_FRASE_INCORRECTA', 'Intentó desactivar su 2FA con una frase incorrecta.');
      return res.status(400).json({ message: 'La frase no coincide. Revísela (no distingue mayúsculas) o comuníquese con el administrador de su capítulo.' });
    }
    await query(
      `UPDATE public.usuarios SET two_factor_enabled = false, two_factor_secret = NULL, two_factor_frase_hash = NULL WHERE "idUsuario" = $1`,
      [u.idUsuario]
    );
    await query(
      `UPDATE public.sesiones SET activo = false, razon_salida = 'recuperacion_2fa',
              duracion_segundos = EXTRACT(EPOCH FROM (NOW() - creado_en))::integer
       WHERE id_usuario = $1 AND activo = true`, [u.idUsuario]
    );
    consumirTicket(ticket);
    auditar(req, u.idUsuario, '2FA_RECUPERADO_FRASE', 'Desactivó su 2FA con la frase de recuperación; se cerraron sus sesiones.');
    return res.json({ message: 'Listo: la verificación en dos pasos quedó desactivada. Ingrese de nuevo con su contraseña y vuelva a activarla en Seguridad.' });
  } catch (error) { next(error); }
};
