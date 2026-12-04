/**
 * IP de origen de la petición (para la auditoría de sesiones).
 *
 * Ley 81 / minimización: la geolocalización por IP mediante un servicio
 * externo (ip-api.com, sin cifrar y de uso no comercial) fue retirada. Solo
 * se conserva la IP, útil para la seguridad de la cuenta. La ubicación de las
 * fincas (GPS del navegador, mapas y polígonos) no depende de este helper.
 */

/** Extrae la IP real del cliente a partir de req.ip (requiere `trust proxy`). */
export function obtenerIpCliente(req) {
  const ip = req.ip || req.connection?.remoteAddress || null;
  return ip ? ip.replace('::ffff:', '') : null;
}
