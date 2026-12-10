import { query, withTransaction } from '../db.js';
import { resolverScope } from '../security/scope.helper.js';
import { registrarAuditoria } from '../security/auditoria.service.js';
import { asociadosDelCapitulo } from './ventas.controller.js';
import { enSegundoPlano } from '../notificaciones/notificaciones.service.js';
import { avisarVenta } from '../notificaciones/eventos.js';
import { esDuenoDeFinca } from '../helpers/acceso-finca.helper.js';
import { calcularCostos, datosDeCosto } from '../helpers/costo-produccion.helper.js';
import {
  cantidadOpcional, entero, esLeche, fallo, fechaValida, hoyISO, productoPropio, r2, registrarEntregaTx, textoCorto
} from './productos-venta.controller.js';

/**
 * Entregas diarias de leche a una planta o quesera, y su liquidación.
 *  - Entrega: fecha, comprador y litros, sin precio. Sale de la existencia y queda por cobrar.
 *  - Liquidación: cuando llega el pago, las entregas de un período se unen a UNA venta con los
 *    litros que reconoció la planta, el precio, la bonificación y los descuentos. No vuelve a
 *    descontar la existencia. Anular esa venta deja las entregas otra vez por cobrar.
 */

const auditar = (req, evento, descripcion) =>
  registrarAuditoria({ idUsuario: req.userId, evento, descripcion, ip: req.ip, userAgent: req.headers['user-agent'] }).catch(() => {});

const responderError = (error, res, next) =>
  (error?.status ? res.status(error.status).json({ message: error.message }) : next(error));

const enLetra = (iso) => iso.split('-').reverse().join('/');
const numero = (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });

/** POST /api/ventas-productos/entregas/:id { fecha, comprador, cantidad, notas } */
export const registrarEntrega = async (req, res, next) => {
  try {
    const p = await productoPropio(req, entero(req.params.id));
    if (!p) return res.status(404).json({ message: 'Producto no encontrado.' });
    if (!esLeche(p.producto)) return res.status(400).json({ message: 'Las entregas solo se anotan en la leche.' });
    const b = req.body || {};
    const fecha = b.fecha ? String(b.fecha).slice(0, 10) : hoyISO();
    if (!fechaValida(fecha) || fecha > hoyISO()) return res.status(400).json({ message: 'La fecha no es válida o es futura.' });
    const comprador = textoCorto(b.comprador, 160);
    if (!comprador) return res.status(400).json({ message: 'Indique a quién le entregó la leche.' });
    const cantidad = cantidadOpcional(b.cantidad);
    if (!(cantidad > 0)) return res.status(400).json({ message: 'Indique una cantidad mayor que 0.' });
    await withTransaction(tx => registrarEntregaTx(tx, p, { fecha, comprador, cantidad, notas: textoCorto(b.notas, 500) }, req.userId));
    auditar(req, 'PRODUCCION_ENTREGA', `${p.producto}: ${cantidad} ${p.unidad || ''} a ${comprador} (${fecha})`);
    return res.status(201).json({ message: `Entrega anotada: ${numero(cantidad)} ${p.unidad || ''} por cobrar a ${comprador}.`.replace(/\s+/g, ' ') });
  } catch (error) {
    return responderError(error, res, next);
  }
};

/** DELETE /api/ventas-productos/entregas/:id — solo si aún no se ha cobrado; vuelve a la existencia */
export const eliminarEntrega = async (req, res, next) => {
  try {
    const id = entero(req.params.id);
    const r = id ? await query('SELECT id_finca_producto FROM public.produccion_entregas WHERE id = $1', [id]) : { rows: [] };
    const p = r.rows[0] ? await productoPropio(req, r.rows[0].id_finca_producto) : null;
    if (!p) return res.status(404).json({ message: 'Entrega no encontrada.' });
    await withTransaction(async (tx) => {
      const del = await tx('DELETE FROM public.produccion_entregas WHERE id = $1 AND id_venta IS NULL RETURNING cantidad', [id]);
      if (!del.rowCount) throw fallo(409, 'Esa entrega ya se cobró. Para corregirla, anule primero la venta.');
      await tx('UPDATE public.finca_productos SET stock = stock + $2, actualizado_en = now() WHERE id = $1', [p.id_finca_producto, del.rows[0].cantidad]);
    });
    auditar(req, 'PRODUCCION_ENTREGA_ELIMINADA', `${p.producto}: entrega #${id}`);
    return res.status(200).json({ message: 'Entrega quitada: la leche volvió a la existencia.' });
  } catch (error) {
    return responderError(error, res, next);
  }
};

const SQL_PENDIENTES = `
  SELECT id, to_char(fecha, 'YYYY-MM-DD') AS fecha, cantidad::float AS cantidad
  FROM public.produccion_entregas
  WHERE id_finca_producto = $1 AND comprador = $2 AND fecha BETWEEN $3 AND $4 AND id_venta IS NULL
  ORDER BY fecha, id`;

/** Valida la liquidación y calcula sus totales. */
async function calcularLiquidacion(req) {
  const p = await productoPropio(req, entero(req.params.id));
  if (!p) throw fallo(404, 'Producto no encontrado.');
  const b = req.body || {};
  const comprador = textoCorto(b.comprador, 160);
  const desde = String(b.desde || '').slice(0, 10);
  const hasta = String(b.hasta || '').slice(0, 10);
  if (!comprador) throw fallo(400, 'Indique el comprador.');
  if (!fechaValida(desde) || !fechaValida(hasta) || desde > hasta) throw fallo(400, 'Indique bien las fechas del período.');
  const entregas = (await query(SQL_PENDIENTES, [p.id_finca_producto, comprador, desde, hasta])).rows;
  if (!entregas.length) throw fallo(409, `No hay entregas por cobrar a ${comprador} en ese período.`);
  const entregado = r2(entregas.reduce((s, e) => s + e.cantidad, 0));
  const pagado = cantidadOpcional(b.pagado);
  const precio = Math.round(Number(b.precio) * 10000) / 10000;
  const bonificacion = cantidadOpcional(b.bonificacion);
  if (!(pagado > 0)) throw fallo(400, 'Indique cuántos litros le pagaron.');
  if (!(precio > 0) || precio > 999999) throw fallo(400, 'Indique el precio.');
  if (Number.isNaN(bonificacion)) throw fallo(400, 'La bonificación no es válida.');
  const descuentos = (Array.isArray(b.descuentos) ? b.descuentos : [])
    .map(g => ({ concepto: textoCorto(g?.concepto, 80) || 'Descuento', monto: r2(Number(g?.monto) || 0) }))
    .filter(g => g.monto > 0).slice(0, 20);
  const totalDescuentos = r2(descuentos.reduce((s, g) => s + g.monto, 0));
  const bruto = r2(pagado * precio + bonificacion);
  if (!(bruto > 0) || bruto > 999999999) throw fallo(400, 'Revise los litros y el precio: el total no es válido.');
  if (totalDescuentos > bruto) throw fallo(400, 'Los descuentos no pueden ser mayores que lo pagado.');
  return { p, comprador, desde, hasta, entregas, entregado, pagado, precio, bonificacion, descuentos, totalDescuentos, bruto, neto: r2(bruto - totalDescuentos) };
}

/** POST /api/ventas-productos/liquidaciones/:id/previsualizar — totales y, para el dueño, costo y ganancia */
export const previsualizarLiquidacion = async (req, res, next) => {
  try {
    const l = await calcularLiquidacion(req);
    let costos = {};
    if (await esDuenoDeFinca(req, l.p.finca_id)) {
      const d = (await datosDeCosto([l.p.id_finca_producto])).get(Number(l.p.id_finca_producto));
      const suyas = new Set(l.entregas.map(e => String(e.id)));
      const r = calcularCostos({
        ...d,
        pendientes: d.pendientes.filter(e => !suyas.has(String(e.clave))),
        ventas: [...d.ventas, { clave: 'nueva', fecha: hoyISO(), cantidad: l.pagado, neto: l.neto, entregas: d.pendientes.filter(e => suyas.has(String(e.clave))) }]
      });
      costos = r.ventas.get('nueva');
    }
    return res.status(200).json({ entregado: l.entregado, entregas: l.entregas.length, bruto: l.bruto, total_descuentos: l.totalDescuentos, neto: l.neto, ...costos });
  } catch (error) {
    return responderError(error, res, next);
  }
};

/**
 * POST /api/ventas-productos/liquidaciones/:id
 * { comprador, desde, hasta, entregado, pagado, precio, bonificacion, descuentos: [{ concepto, monto }],
 *   fecha, forma_pago, fecha_vencimiento, id_comprador, notas }
 * "entregado" es lo que vio el asociado en pantalla: si las entregas cambiaron, no se registra.
 */
export const crearLiquidacion = async (req, res, next) => {
  try {
    const b = req.body || {};
    const l = await calcularLiquidacion(req);
    const fecha = b.fecha ? String(b.fecha).slice(0, 10) : hoyISO();
    if (!fechaValida(fecha) || fecha > hoyISO()) return res.status(400).json({ message: 'La fecha del pago no es válida o es futura.' });
    const formaPago = b.forma_pago === 'credito' ? 'credito' : 'contado';
    let vence = null;
    if (formaPago === 'credito') {
      vence = b.fecha_vencimiento ? String(b.fecha_vencimiento).slice(0, 10) : null;
      if (!vence || !fechaValida(vence) || vence < fecha) return res.status(400).json({ message: 'Indique la fecha en que le van a pagar.' });
    }
    let idComprador = null;
    let nombre = l.comprador;
    if (b.id_comprador) {
      const { esGlobal, idCapitulo } = resolverScope(req);
      const a = (await asociadosDelCapitulo(esGlobal ? null : idCapitulo)).find(x => x.id_usuario === entero(b.id_comprador));
      if (!a) return res.status(400).json({ message: 'Seleccione un asociado comprador de su capítulo.' });
      idComprador = a.id_usuario;
      nombre = a.nombre;
    }
    const finca = (await query('SELECT id_propietario FROM public.fincas WHERE id_finca = $1', [l.p.finca_id])).rows[0];
    const u = l.p.unidad || '';
    const detalle = [
      `Entregas del ${enLetra(l.desde)} al ${enLetra(l.hasta)}: entregado ${numero(l.entregado)} ${u}, pagado ${numero(l.pagado)} ${u}.`,
      l.bonificacion > 0 ? `Precio B/. ${l.precio} más bonificación de B/. ${l.bonificacion.toFixed(2)}.` : null,
      textoCorto(b.notas, 700)
    ].filter(Boolean).join(' ');
    const liquidacion = {
      desde: l.desde, hasta: l.hasta, entregas: l.entregas.length, entregado: l.entregado, pagado: l.pagado, precio: l.precio, bonificacion: l.bonificacion
    };

    const idVenta = await withTransaction(async (tx) => {
      // Se bloquean las entregas: dos toques seguidos no las cobran dos veces
      const actuales = (await tx(`${SQL_PENDIENTES} FOR UPDATE`, [l.p.id_finca_producto, l.comprador, l.desde, l.hasta])).rows;
      const suma = r2(actuales.reduce((s, e) => s + e.cantidad, 0));
      if (!actuales.length || suma !== l.entregado || (b.entregado != null && r2(b.entregado) !== suma)) {
        throw fallo(409, 'Las entregas de ese período cambiaron. Actualice la pantalla y revise los litros.');
      }
      const ins = await tx(
        `INSERT INTO public.ventas
           (tipo, id_finca, fecha, id_vendedor, comprador_tipo, id_comprador, comprador_nombre, modalidad, total_reses, total_bruto, gastos,
            total_gastos, total_neto, forma_pago, fecha_vencimiento, saldo, notas, creado_por, liquidacion)
         VALUES ('productos',$1,$2,$3,$4,$5,$6,'unidad',0,$7,$8::jsonb,$9,$10,$11,$12,$13,$14,$15,$16::jsonb) RETURNING id_venta`,
        [l.p.finca_id, fecha, finca.id_propietario, idComprador ? 'asociado' : 'externo', idComprador, nombre, l.bruto, JSON.stringify(l.descuentos),
         l.totalDescuentos, l.neto, formaPago, vence, formaPago === 'credito' ? l.neto : 0, detalle, req.userId, JSON.stringify(liquidacion)]
      );
      const id = ins.rows[0].id_venta;
      // El precio por litro del comprobante ya incluye la bonificación
      await tx(
        `INSERT INTO public.venta_productos (id_venta, id_finca_producto, producto, unidad, cantidad, precio_unitario, total, gasto, neto)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [id, l.p.id_finca_producto, l.p.producto.slice(0, 160), l.p.unidad, l.pagado, Math.round(l.bruto / l.pagado * 10000) / 10000, l.bruto, l.totalDescuentos, l.neto]
      );
      await tx('UPDATE public.produccion_entregas SET id_venta = $1 WHERE id = ANY($2::bigint[])', [id, actuales.map(e => e.id)]);
      await tx('UPDATE public.finca_productos SET precio = $2, actualizado_en = now() WHERE id = $1', [l.p.id_finca_producto, r2(l.precio)]);
      return id;
    });
    enSegundoPlano(() => avisarVenta(idVenta, req.userId));
    auditar(req, 'VENTA_PRODUCTOS', `Venta #${idVenta}: liquidación de ${l.entregas.length} entrega(s) a ${nombre} por ${l.neto} neto`);
    return res.status(201).json({ message: `Pago registrado como venta #${idVenta}.`, id_venta: idVenta });
  } catch (error) {
    return responderError(error, res, next);
  }
};
