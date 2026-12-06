/**
 * Caché corto de sesiones válidas (token → datos de la sesión) para no consultar
 * la base de datos en cada petición. Dura 15 s y se vacía automáticamente cuando
 * cualquier sentencia modifica la tabla de sesiones (ver db.js), así que cerrar
 * sesión, el cierre por un administrador o la revocación se notan al instante.
 */
export const CACHE_SESION_MS = 15000;
export const cacheSesiones = new Map();

export function invalidarCacheSesiones() {
  cacheSesiones.clear();
}

/** ¿La sentencia SQL modifica la tabla de sesiones? */
const MODIFICA_SESIONES = /^\s*(UPDATE|DELETE\s+FROM)\s+(public\.)?sesiones\b/i;
export function revisarSentencia(text) {
  if (typeof text === 'string' && MODIFICA_SESIONES.test(text)) invalidarCacheSesiones();
}
