import { query } from '../db.js';
import { repartirExacto } from './reparto.helper.js';

/**
 * Costo de producir y ganancia de lo vendido, por producto de la finca.
 *
 *  - Costo del ciclo: sus gastos. Un gasto repartido entre N cosechas (cultivos de varios
 *    años) carga una parte a su ciclo y las demás a los ciclos siguientes.
 *  - Lo producido pertenece al ciclo que estaba corriendo en su fecha; al cerrar el ciclo
 *    su cosecha queda marcada (id_ciclo) y ya no cambia.
 *  - Costo por unidad = costo del ciclo ÷ lo cosechado. Con el ciclo abierto, si el asociado
 *    indicó cuánto espera cosechar, se divide entre lo esperado mientras no lo supere.
 *  - Se vende primero lo más antiguo (como sale de la existencia), así cada venta toma el
 *    costo de la cosecha de la que salió, aunque ya haya empezado otro ciclo.
 *  - Lo que sale sin venderse (animales, casa, pérdidas) también sale de lo más antiguo. Su
 *    costo no se le carga a las ventas: baja el resultado del ciclo.
 *  - Lo entregado a una planta que paga después sale en la fecha de cada entrega, no en la del
 *    pago. Mientras no se cobre, cuenta como entregado y no como vendido.
 *  - Lo vendido de existencia sin ciclo o de un ciclo sin gastos queda "sin costo": no se
 *    informa como ganancia total.
 * Todo se calcula al consultar; no se guarda.
 */

const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const r4 = (n) => Math.round((Number(n) + Number.EPSILON) * 10000) / 10000;
const CERO = 1e-6;

/** Ciclo al que pertenece una fecha (el de inicio más reciente), o null. Los ciclos llegan ordenados por inicio. */
export function cicloDeFecha(ciclos, fecha) {
  for (let i = ciclos.length - 1; i >= 0; i--) {
    const c = ciclos[i];
    if (c.desde <= fecha && (c.estado === 'abierto' || !c.hasta || fecha <= c.hasta)) return c;
  }
  return null;
}

/**
 * @param {object} d
 *  ciclos    [{ id_ciclo, desde, hasta, estado, cosecha_esperada }]
 *  gastos    [{ id_ciclo, monto, anios }]
 *  registros [{ id, fecha, cantidad, id_ciclo? }]  lo producido
 *  ventas    [{ clave, fecha, cantidad, neto, nueva? }]  "nueva": aún sin registrar (vista previa); va al final
 *            Con "entregas" [{ clave, fecha, cantidad }] la venta es el pago de esas entregas (cantidad = lo pagado)
 *  pendientes [{ clave, fecha, cantidad }]  entregas aún sin pagar
 *  salidas   [{ clave, fecha, cantidad, destino }]  lo que salió sin venderse
 *  existencia número actual en existencia
 */
export function calcularCostos({ ciclos, gastos, registros, ventas, salidas = [], pendientes = [], existencia }) {
  const orden = [...ciclos]
    .sort((a, b) => (a.desde < b.desde ? -1 : a.desde > b.desde ? 1 : Number(a.id_ciclo) - Number(b.id_ciclo)))
    .map(c => ({ ...c, costo: 0, cosechado: 0, vendido: 0, ingresos: 0, usado: 0, perdido: 0, entregado: 0 }));
  const posicion = new Map(orden.map((c, i) => [String(c.id_ciclo), i]));

  for (const g of gastos) {
    const i = posicion.get(String(g.id_ciclo));
    if (i === undefined) continue;
    const n = Math.max(1, Number(g.anios) || 1);
    repartirExacto(Number(g.monto), Array(n).fill(1)).forEach((parte, k) => { if (orden[i + k]) orden[i + k].costo += parte; });
  }

  const regs = [...registros].sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : Number(a.id) - Number(b.id)));
  let antesDeCiclos = 0;
  const lotes = regs.map(r => {
    const ciclo = orden[posicion.get(String(r.id_ciclo))] || cicloDeFecha(orden, r.fecha);
    const cantidad = Number(r.cantidad);
    if (ciclo) ciclo.cosechado += cantidad;
    else if (orden.length && r.fecha < orden[0].desde) antesDeCiclos += cantidad;
    return { ciclo, queda: cantidad };
  });
  // Existencia que no viene de un registro de producción (anterior a llevarlos): es lo más antiguo
  const suma = (lista) => lista.reduce((s, x) => s + Number(x.cantidad), 0);
  const saleDe = (v) => (v.entregas?.length ? suma(v.entregas) : Number(v.cantidad));
  const vendidoTotal = ventas.filter(v => !v.nueva).reduce((s, v) => s + saleDe(v), 0);
  const producido = regs.reduce((s, r) => s + Number(r.cantidad), 0);
  const sinRegistro = Number(existencia || 0) + vendidoTotal + suma(salidas) + suma(pendientes) - producido;
  if (sinRegistro > CERO) lotes.unshift({ ciclo: null, queda: sinRegistro });

  for (const c of orden) {
    c.costo = r2(c.costo);
    const base = c.estado === 'abierto' ? Math.max(c.cosechado, Number(c.cosecha_esperada) || 0) : c.cosechado;
    c.costo_unidad = c.costo > 0 && base > CERO ? c.costo / base : null;
  }

  const resultadoVentas = new Map();
  // El mismo día, lo que no se vendió sale antes que las ventas
  const PRIMERO = { salida: 0, entrega: 1, venta: 2 };
  const enOrden = [
    ...salidas.map(x => ({ ...x, clase: 'salida' })),
    ...pendientes.map(x => ({ ...x, clase: 'entrega' })),
    ...ventas.flatMap(v => (v.entregas?.length
      ? v.entregas.map(e => ({ ...e, clase: 'entrega', venta: v }))
      : [{ ...v, clase: 'venta', venta: v }]))
  ].sort((a, b) =>
    (a.nueva ? 1 : 0) - (b.nueva ? 1 : 0) || (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 :
      PRIMERO[a.clase] - PRIMERO[b.clase] || Number(a.clave) - Number(b.clave)));
  const acumulado = new Map(ventas.map(v => [v, { costo: 0, conCosto: 0, provisional: false }]));
  let pos = 0;
  for (const m of enOrden) {
    const v = m.venta;
    const a = v && acumulado.get(v);
    let falta = Number(m.cantidad);
    while (falta > CERO && pos < lotes.length) {
      const l = lotes[pos];
      const toma = Math.min(falta, l.queda);
      l.queda -= toma;
      falta -= toma;
      if (l.ciclo && toma > 0) {
        if (m.clase === 'salida') l.ciclo[m.destino === 'perdida' ? 'perdido' : 'usado'] += toma;
        else if (!v) l.ciclo.entregado += toma;
        else if (!v.nueva) { l.ciclo.vendido += toma; l.ciclo.ingresos += Number(v.neto) * toma / saleDe(v); }
        if (a && l.ciclo.costo_unidad != null) {
          a.costo += toma * l.ciclo.costo_unidad;
          a.conCosto += toma;
          if (l.ciclo.estado === 'abierto') a.provisional = true;
        }
      }
      if (l.queda <= CERO) pos++;
    }
  }
  for (const [v, { costo, conCosto, provisional }] of acumulado) {
    const hay = conCosto > CERO;
    const parte = conCosto / saleDe(v);
    resultadoVentas.set(v.clave, {
      costo: hay ? r2(costo) : null,
      // Si solo una parte tiene costo, la ganancia es la de esa parte
      ganancia: hay ? r2(Number(v.neto) * parte - costo) : null,
      con_costo: r2(Number(v.cantidad) * parte),
      provisional
    });
  }

  return {
    ventas: resultadoVentas,
    antes_de_ciclos: r2(antesDeCiclos),
    ciclos: new Map(orden.map(c => [String(c.id_ciclo), {
      costo: c.costo,
      cosechado: r2(c.cosechado),
      costo_unidad: c.costo_unidad != null ? r4(c.costo_unidad) : null,
      vendido: r2(c.vendido),
      ingresos: r2(c.ingresos),
      usado: r2(c.usado),
      perdido: r2(c.perdido),
      entregado: r2(c.entregado),
      resultado: r2(c.ingresos - c.costo)
    }]))
  };
}

/** Carga los datos de varios productos. Devuelve Map id_finca_producto → datos para calcularCostos. */
export async function datosDeCosto(ids) {
  const datos = new Map();
  if (!ids.length) return datos;
  const [productos, ciclos, gastos, registros, ventas, salidas, entregas] = await Promise.all([
    query('SELECT id, stock::float AS stock FROM public.finca_productos WHERE id = ANY($1::int[])', [ids]),
    query(
      `SELECT id_finca_producto, id_ciclo, estado, to_char(desde, 'YYYY-MM-DD') AS desde, to_char(hasta, 'YYYY-MM-DD') AS hasta,
              cosecha_esperada::float AS cosecha_esperada
       FROM public.produccion_ciclos WHERE id_finca_producto = ANY($1::int[])`, [ids]),
    query(
      `SELECT pc.id_finca_producto, g.id_ciclo, g.monto::float AS monto, g.anios
       FROM public.produccion_gastos g JOIN public.produccion_ciclos pc ON pc.id_ciclo = g.id_ciclo
       WHERE pc.id_finca_producto = ANY($1::int[])`, [ids]),
    query(
      `SELECT id_finca_producto, id, id_ciclo, to_char(fecha, 'YYYY-MM-DD') AS fecha, cantidad::float AS cantidad
       FROM public.produccion_registros WHERE id_finca_producto = ANY($1::int[]) AND NOT demo`, [ids]),
    query(
      `SELECT vp.id_finca_producto, v.id_venta AS clave, to_char(v.fecha, 'YYYY-MM-DD') AS fecha, vp.cantidad::float AS cantidad, vp.neto::float AS neto
       FROM public.venta_productos vp JOIN public.ventas v ON v.id_venta = vp.id_venta
       WHERE vp.id_finca_producto = ANY($1::int[]) AND v.estado = 'activa'`, [ids]),
    query(
      `SELECT id_finca_producto, id AS clave, to_char(fecha, 'YYYY-MM-DD') AS fecha, cantidad::float AS cantidad, destino
       FROM public.produccion_salidas WHERE id_finca_producto = ANY($1::int[])`, [ids]),
    query(
      `SELECT id_finca_producto, id AS clave, id_venta, to_char(fecha, 'YYYY-MM-DD') AS fecha, cantidad::float AS cantidad
       FROM public.produccion_entregas WHERE id_finca_producto = ANY($1::int[])`, [ids])
  ]);
  for (const p of productos.rows) datos.set(Number(p.id), { existencia: p.stock, ciclos: [], gastos: [], registros: [], ventas: [], salidas: [], pendientes: [] });
  for (const [campo, r] of [['ciclos', ciclos], ['gastos', gastos], ['registros', registros], ['ventas', ventas], ['salidas', salidas]]) {
    for (const fila of r.rows) datos.get(Number(fila.id_finca_producto))?.[campo].push(campo === 'ventas' ? { ...fila, clave: Number(fila.clave) } : fila);
  }
  for (const e of entregas.rows) {
    const d = datos.get(Number(e.id_finca_producto));
    const venta = e.id_venta ? d?.ventas.find(v => v.clave === Number(e.id_venta)) : null;
    if (venta) (venta.entregas ??= []).push(e);
    else d?.pendientes.push(e);
  }
  return datos;
}

/** Costos de varios productos: Map id_finca_producto → resultado de calcularCostos. */
export async function costosDeProductos(ids) {
  const datos = await datosDeCosto(ids);
  return new Map([...datos].map(([id, d]) => [id, calcularCostos(d)]));
}

/** Ciclo cerrado al que pertenece una fecha de producción (o null): su cosecha ya no se cambia. */
export async function cicloCerradoEn(idFP, fecha) {
  const r = await query(
    `SELECT id_ciclo, nombre, estado, to_char(desde, 'YYYY-MM-DD') AS desde, to_char(hasta, 'YYYY-MM-DD') AS hasta
     FROM public.produccion_ciclos WHERE id_finca_producto = $1 ORDER BY desde, id_ciclo`, [idFP]);
  const c = cicloDeFecha(r.rows, fecha);
  return c?.estado === 'cerrado' ? c : null;
}
