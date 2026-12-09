import bcrypt from 'bcrypt';
import { authenticator } from 'otplib';
import { query } from '../db.js';
import { descifrarSecreto2FA } from './cifrado-2fa.js';

/**
 * Confirma que quien hace una acción delicada es el dueño de la sesión, con
 * cualquiera de estos métodos:
 *  - { password }: la contraseña (la app la envía también tras validar la huella:
 *    la saca del almacén seguro del teléfono).
 *  - { codigo }: el código de 6 dígitos del autenticador, si tiene el 2FA activo.
 * Límite: 5 intentos fallidos por usuario cada 10 minutos.
 * Devuelve null si está bien, o { status, message } si no.
 */
const VENTANA_MS = 10 * 60 * 1000;
const MAX_FALLOS = 5;
const fallos = new Map(); // idUsuario → { n, desde }

/** La administración libera al usuario: se borran sus intentos fallidos de confirmación. */
export const liberarConfirmaciones = (idUsuario) => fallos.delete(Number(idUsuario)) || fallos.delete(String(idUsuario));

export async function confirmarIdentidad(idUsuario, datos = {}) {
  const f = fallos.get(idUsuario);
  if (f && Date.now() - f.desde < VENTANA_MS && f.n >= MAX_FALLOS) {
    return { status: 429, message: 'Demasiados intentos. Espere unos minutos e intente de nuevo.' };
  }
  const password = String(datos.password || '');
  const codigo = String(datos.codigo || '').replace(/\s+/g, '');
  if (!password && !codigo) return { status: 400, message: 'Confirme con su contraseña, su huella o el código del autenticador.' };

  const r = await query('SELECT password, two_factor_enabled, two_factor_secret FROM public.usuarios WHERE "idUsuario" = $1 AND activo = true', [idUsuario]);
  const u = r.rows[0];
  let ok = false;
  if (u && password) ok = !!u.password && await bcrypt.compare(password, u.password);
  else if (u && codigo) {
    if (!u.two_factor_enabled || !u.two_factor_secret) return { status: 400, message: 'Usted no tiene activada la verificación en dos pasos: use su contraseña.' };
    try { ok = /^\d{6}$/.test(codigo) && authenticator.check(codigo, descifrarSecreto2FA(u.two_factor_secret)); } catch { ok = false; }
  }
  if (ok) { fallos.delete(idUsuario); return null; }

  const nuevo = f && Date.now() - f.desde < VENTANA_MS ? { n: f.n + 1, desde: f.desde } : { n: 1, desde: Date.now() };
  fallos.set(idUsuario, nuevo);
  // 403 (no 401): la sesión sigue válida, solo falló la confirmación
  return { status: 403, message: codigo ? 'El código no es correcto o ya venció.' : 'La contraseña no es correcta.' };
}
