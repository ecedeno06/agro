/**
 * Estados de una finca o de un potrero (lista fija, igual en la web y la app).
 *  - 'En alquiler': la finca se ofrece para pastar ganado ajeno (activa el cobro de su tarifa).
 *  - 'En venta' e 'Inutilizada': no aparecen como destino en Mover hato.
 */
export const ESTADOS_TERRENO = ['En producción', 'En alquiler', 'En descanso', 'En venta', 'Inutilizada'];
export const ESTADO_POR_DEFECTO = 'En producción';
export const ESTADOS_NO_DESTINO = ['En venta', 'Inutilizada'];

const sinTildes = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();

/** Devuelve el estado de la lista que corresponde al texto (sin importar tildes/mayúsculas) o null. */
export function normalizarEstado(valor) {
  if (valor === undefined || valor === null || valor === '') return null;
  const clave = sinTildes(valor);
  return ESTADOS_TERRENO.find(e => sinTildes(e) === clave) || null;
}
