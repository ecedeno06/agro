import crypto from 'crypto';

/**
 * Tickets de inicio de sesión de un solo uso.
 *
 * Prueban, entre pasos del login, qué factores ya se verificaron, para que los
 * pasos siguientes no puedan invocarse solo con el id del usuario:
 *  - 'password': contraseña correcta, falta el código 2FA.
 *  - 'completo': contraseña (y 2FA si aplica) correctos, falta elegir el rol.
 *
 * Se guardan en memoria (una instancia de API). Expiran a los 10 minutos.
 */
const VIGENCIA_MS = 10 * 60 * 1000;
const tickets = new Map(); // ticket -> { idUsuario, etapa, expira }

setInterval(() => {
  const ahora = Date.now();
  for (const [k, v] of tickets) if (v.expira < ahora) tickets.delete(k);
}, 60 * 1000).unref();

export function emitirTicket(idUsuario, etapa) {
  const ticket = crypto.randomBytes(32).toString('hex');
  tickets.set(ticket, { idUsuario: String(idUsuario), etapa, expira: Date.now() + VIGENCIA_MS });
  return ticket;
}

/** ¿El ticket es válido para ese usuario y etapa? (no lo consume) */
export function ticketValido(ticket, idUsuario, etapa) {
  if (!ticket || typeof ticket !== 'string') return false;
  const t = tickets.get(ticket);
  if (!t) return false;
  if (t.expira < Date.now()) {
    tickets.delete(ticket);
    return false;
  }
  return t.idUsuario === String(idUsuario) && t.etapa === etapa;
}

export function consumirTicket(ticket) {
  tickets.delete(ticket);
}
