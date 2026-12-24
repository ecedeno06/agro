import { query } from '../db.js';
import { crearNotificaciones } from './notificaciones.service.js';
import { nombresTiposGasto } from '../helpers/tipos-gasto.js';

/**
 * Avisos de ventas, transferencias, movimientos de ganado y gastos compartidos (fase 6).
 * Se llaman en segundo plano DESPUÉS de confirmar la operación; leen de la BD a quién avisar.
 * Nunca avisan a quien hizo la acción. Sin montos: el detalle se ve en la app.
 */
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

async function datosVenta(idVenta) {
  const r = await query(
    `SELECT v.id_venta, v.tipo, v.comprador_tipo, v.id_comprador, v.id_vendedor, v.total_reses, v.estado,
            TRIM(CONCAT(u.nombre, ' ', COALESCE(u.apellidos, ''))) AS vendedor,
            (SELECT string_agg(vp.producto, ', ' ORDER BY vp.producto) FROM public.venta_productos vp WHERE vp.id_venta = v.id_venta) AS productos
     FROM public.ventas v LEFT JOIN public.usuarios u ON u."idUsuario" = v.id_vendedor
     WHERE v.id_venta = $1`,
    [idVenta]
  );
  return r.rows[0] || null;
}

const queVendio = (v) => v.tipo === 'cerdos'
  ? plural(Number(v.total_reses) || 0, 'cerdo', 'cerdos')
  : v.tipo === 'aves'
  ? (Number(v.total_reses) ? plural(Number(v.total_reses), 'ave', 'aves') : 'pollo pelado')
  : v.tipo === 'productos'
  ? (v.productos ? `productos (${String(v.productos).slice(0, 80)})` : 'productos')
  : plural(Number(v.total_reses) || 0, 'res', 'reses');

/** Venta registrada: al comprador asociado (le pasan reses o productos) y al vendedor si la registró otra persona. */
export async function avisarVenta(idVenta, idActor) {
  const v = await datosVenta(idVenta);
  if (!v) return;
  const filas = [];
  if (v.comprador_tipo === 'asociado' && v.id_comprador && Number(v.id_comprador) !== Number(idActor)) {
    filas.push({
      idUsuario: v.id_comprador, tipo: 'venta',
      titulo: v.tipo === 'productos' ? '🤝 Le vendieron productos' : `🤝 Le transfirieron ${plural(Number(v.total_reses) || 0, 'res', 'reses')}`,
      mensaje: `${v.vendedor || 'Un asociado'} registró la venta #${v.id_venta} a su nombre${v.tipo === 'productos' ? `: ${queVendio(v)}` : ''}. Véala en Mis Compras.`,
      enlace: '/dashboard/mis-compras',
    });
  }
  if (v.id_vendedor && Number(v.id_vendedor) !== Number(idActor)) {
    filas.push({
      idUsuario: v.id_vendedor, tipo: 'venta', titulo: '🤝 Se registró una venta suya',
      mensaje: `Se registró la venta #${v.id_venta} de ${queVendio(v)} a su nombre. Véala en Mis Ventas.`,
      enlace: '/dashboard/mis-ventas',
    });
  }
  await crearNotificaciones(filas);
}

/** Venta anulada: al comprador asociado y al vendedor (menos quien la anuló). */
export async function avisarVentaAnulada(idVenta, idActor) {
  const v = await datosVenta(idVenta);
  if (!v) return;
  const filas = [];
  if (v.comprador_tipo === 'asociado' && v.id_comprador && Number(v.id_comprador) !== Number(idActor)) {
    filas.push({
      idUsuario: v.id_comprador, tipo: 'venta', titulo: '🚫 Venta anulada',
      mensaje: `La venta #${v.id_venta} de ${queVendio(v)} a su nombre fue anulada${v.tipo === 'productos' ? '' : ': las reses volvieron a su dueño anterior'}.`,
      enlace: '/dashboard/mis-compras',
    });
  }
  if (v.id_vendedor && Number(v.id_vendedor) !== Number(idActor)) {
    filas.push({
      idUsuario: v.id_vendedor, tipo: 'venta', titulo: '🚫 Venta anulada',
      mensaje: `La venta #${v.id_venta} de ${queVendio(v)} fue anulada.`,
      enlace: '/dashboard/mis-ventas',
    });
  }
  await crearNotificaciones(filas);
}

/** Abono a una venta a crédito: al comprador asociado (el vendedor lo registró). Sin montos. */
export async function avisarAbono(idVenta, idActor, pagada) {
  const v = await datosVenta(idVenta);
  if (!v || v.comprador_tipo !== 'asociado' || !v.id_comprador || Number(v.id_comprador) === Number(idActor)) return;
  await crearNotificaciones([{
    idUsuario: v.id_comprador, tipo: 'venta', titulo: pagada ? '✅ Compra pagada' : '💵 Abono registrado',
    mensaje: pagada
      ? `${v.vendedor || 'El vendedor'} registró el último pago de la compra #${v.id_venta}: quedó pagada.`
      : `${v.vendedor || 'El vendedor'} registró un abono a la compra #${v.id_venta}. Vea el saldo en Mis Compras.`,
    enlace: '/dashboard/mis-compras',
  }]);
}

/** Mover hato / Entregar al dueño: a los dueños de las reses y de las fincas de origen y destino. */
export async function avisarMovimiento(idMovimiento, idActor) {
  const m = (await query(
    `SELECT m.id_movimiento, m.total_reses,
            CONCAT_WS(' · potrero ', fo.nombre_finca, po.nombre) AS origen, CONCAT_WS(' · potrero ', fd.nombre_finca, pd.nombre) AS destino,
            fo.id_propietario AS dueno_origen, fd.id_propietario AS dueno_destino
     FROM public.movimientos_hato m
     JOIN public.fincas fo ON fo.id_finca = m.id_finca_origen
     JOIN public.fincas fd ON fd.id_finca = m.id_finca_destino
     LEFT JOIN public.potreros po ON po.id_potrero = m.id_potrero_origen
     LEFT JOIN public.potreros pd ON pd.id_potrero = m.id_potrero_destino
     WHERE m.id_movimiento = $1`,
    [idMovimiento]
  )).rows[0];
  if (!m) return;
  const duenos = await query(
    `SELECT r.id_propietario AS id, COUNT(*)::int AS n
     FROM public.movimiento_reses mr JOIN public.reses r ON r.id_res = mr.id_res
     WHERE mr.id_movimiento = $1 AND r.id_propietario IS NOT NULL GROUP BY r.id_propietario`,
    [idMovimiento]
  );
  const total = Number(m.total_reses) || 0;
  const porUsuario = new Map();
  for (const d of duenos.rows) {
    porUsuario.set(Number(d.id), `${plural(d.n, 'res suya se movió', 'reses suyas se movieron')} de ${m.origen} a ${m.destino}.`);
  }
  if (m.dueno_destino && !porUsuario.has(Number(m.dueno_destino))) {
    porUsuario.set(Number(m.dueno_destino), `Llegaron ${plural(total, 'res', 'reses')} a su finca ${m.destino} desde ${m.origen}.`);
  }
  if (m.dueno_origen && !porUsuario.has(Number(m.dueno_origen))) {
    porUsuario.set(Number(m.dueno_origen), `Salieron ${plural(total, 'res', 'reses')} de su finca ${m.origen} hacia ${m.destino}.`);
  }
  porUsuario.delete(Number(idActor));
  await crearNotificaciones([...porUsuario].map(([idUsuario, mensaje]) => ({
    idUsuario, tipo: 'ganado', titulo: '🐄 Movimiento de ganado', mensaje, enlace: '/dashboard/mis-reses',
  })));
}

/** Gasto compartido: a cada dueño de las reses a las que se cargó (el transporte de un movimiento ya va en su aviso). */
export async function avisarGastoCompartido(idCompra, idActor) {
  const c = (await query('SELECT id_compra, tipo, descripcion, origen FROM public.gastos_compartidos WHERE id_compra = $1', [idCompra])).rows[0];
  if (!c || c.origen === 'traslado') return;
  const duenos = await query(
    `SELECT r.id_propietario AS id, COUNT(*)::int AS n
     FROM public.res_gastos g JOIN public.reses r ON r.id_res = g.id_res
     WHERE g.id_compra = $1 AND r.id_propietario IS NOT NULL GROUP BY r.id_propietario`,
    [idCompra]
  );
  // Nombre del tipo según el catálogo (Configuración › Tipos de gasto); «Otro» se dice «Gasto»
  const etiqueta = (c.tipo !== 'otro' && (await nombresTiposGasto('res'))[c.tipo]) || 'Gasto';
  const detalle = c.descripcion ? ` (${String(c.descripcion).slice(0, 60)})` : '';
  await crearNotificaciones(duenos.rows
    .filter(d => Number(d.id) !== Number(idActor))
    .map(d => ({
      idUsuario: d.id, tipo: 'ganado', titulo: '🧾 Gasto cargado a sus reses',
      mensaje: `${etiqueta}${detalle}: se repartió entre ${plural(d.n, 'res suya', 'reses suyas')}. Vea el detalle en Mis Reses.`,
      enlace: '/dashboard/mis-reses',
    })));
}

/** Alquiler de pasto: avisa al dueño de las reses de un cobro nuevo, pagado o anulado (sin montos). */
export async function avisarCobroAlquiler(idCobro, evento) {
  const c = (await query(
    `SELECT c.id_arrendatario, c.total_reses, to_char(c.desde, 'DD/MM/YYYY') AS desde, to_char(c.hasta, 'DD/MM/YYYY') AS hasta, f.nombre_finca
     FROM public.alquiler_cobros c JOIN public.fincas f ON f.id_finca = c.id_finca WHERE c.id_cobro = $1`,
    [idCobro]
  )).rows[0];
  if (!c) return;
  const periodo = `del ${c.desde} al ${c.hasta}`;
  const textos = {
    nuevo: ['🏷️ Cobro de alquiler de pasto', `${c.nombre_finca}: ${plural(Number(c.total_reses) || 0, 'res suya', 'reses suyas')} ${periodo}. Vea el detalle en Alquiler de pasto.`],
    pagado: ['✅ Alquiler de pasto pagado', `${c.nombre_finca} registró el pago del alquiler ${periodo}.`],
    anulado: ['🏷️ Cobro de alquiler anulado', `${c.nombre_finca} anuló el cobro de alquiler ${periodo}; se quitó de sus reses.`],
  };
  const [titulo, mensaje] = textos[evento] || textos.nuevo;
  await crearNotificaciones([{ idUsuario: c.id_arrendatario, tipo: 'ganado', titulo, mensaje, enlace: '/dashboard/alquiler-pasto' }]);
}
