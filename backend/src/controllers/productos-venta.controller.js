import { query, withTransaction } from '../db.js';
import { resolverScope } from '../security/scope.helper.js';
import { registrarAuditoria } from '../security/auditoria.service.js';
import { repartirExacto } from '../helpers/reparto.helper.js';
import { asociadosDelCapitulo } from './ventas.controller.js';
import { enSegundoPlano } from '../notificaciones/notificaciones.service.js';
import { avisarVenta } from '../notificaciones/eventos.js';
import { esDuenoDeFinca } from '../helpers/acceso-finca.helper.js';
import { calcularCostos, cicloCerradoEn, datosDeCosto } from '../helpers/costo-produccion.helper.js';

/**
 * Producción y venta de productos de una finca (huevos, leche, cosechas…).
 *  - Registrar producción suma a la existencia (finca_productos.stock).
 *  - Vender descuenta de la existencia (avisa si no alcanza); anular la devuelve.
 * Solo el dueño de la finca (o su propietario legal, o el superadmin).
 */

const auditar = (req, evento, descripcion) =>
  registrarAuditoria({ idUsuario: req.userId, evento, descripcion, ip: req.ip, userAgent: req.headers['user-agent'] }).catch(() => {});

const entero = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};
const textoCorto = (v, max) => {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
};
const r2 = (n) => Math.round(Number(n) * 100) / 100;
const hoyISO = () => new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10);
const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;
const fechaValida = (v) => FECHA_RE.test(v) && !Number.isNaN(Date.parse(v));

/** Finca que la sesión puede operar (dueño, propietario legal o superadmin). */
async function fincaPropia(req, idFinca) {
  if (!idFinca) return null;
  const r = await query('SELECT id_finca, nombre_finca, id_propietario, id_propietario_legal FROM public.fincas WHERE id_finca = $1', [idFinca]);
  const f = r.rows[0];
  if (!f) return null;
  if (resolverScope(req).esGlobal) return f;
  const yo = Number(req.userId);
  return Number(f.id_propietario) === yo || Number(f.id_propietario_legal) === yo ? f : null;
}

const SELECT_PRODUCTO = `
  SELECT fp.id AS id_finca_producto, fp.finca_id, fp.precio::float AS precio, fp.stock::float AS stock, fp.activo,
         COALESCE(cp.nombre, c.nombre, 'Producto') AS producto, c.nombre AS categoria, c.icono,
         COALESCE(u.abrev, u.nombre) AS unidad
  FROM public.finca_productos fp
  LEFT JOIN public.categorias c ON c.id = fp.categoria_producto
  LEFT JOIN public.catalogo_productos cp ON cp.id = COALESCE(fp.subproducto_id, fp.producto_id)
  LEFT JOIN public.unidades_medida u ON u.id = cp.unidad_medida_id`;

/** Producto de una finca propia (o null). */
async function productoPropio(req, idFP) {
  const r = await query(`${SELECT_PRODUCTO} WHERE fp.id = $1`, [idFP]);
  const p = r.rows[0];
  if (!p || !(await fincaPropia(req, p.finca_id))) return null;
  return p;
}

// ---------------------------------------------------------------------------
// Producción
// ---------------------------------------------------------------------------

/** GET /api/ventas-productos/productos?finca_id= — productos con existencia y precio */
export const getProductosFinca = async (req, res, next) => {
  try {
    const finca = await fincaPropia(req, entero(req.query.finca_id));
    if (!finca) return res.status(404).json({ message: 'Finca no encontrada o no es suya.' });
    const r = await query(`${SELECT_PRODUCTO} WHERE fp.finca_id = $1 ORDER BY fp.activo DESC, producto`, [finca.id_finca]);
    return res.status(200).json(r.rows);
  } catch (error) {
    next(error);
  }
};

/** GET /api/ventas-productos/produccion/:id — últimos 100 registros de producción */
export const getRegistrosProduccion = async (req, res, next) => {
  try {
    const p = await productoPropio(req, entero(req.params.id));
    if (!p) return res.status(404).json({ message: 'Producto no encontrado.' });
    const r = await query(
      `SELECT id, to_char(fecha, 'YYYY-MM-DD') AS fecha, cantidad::float AS cantidad, notas
       FROM public.produccion_registros WHERE id_finca_producto = $1 ORDER BY fecha DESC, id DESC LIMIT 100`,
      [p.id_finca_producto]
    );
    const mes = await query(
      `SELECT COALESCE(SUM(cantidad), 0)::float AS total FROM public.produccion_registros
       WHERE id_finca_producto = $1 AND date_trunc('month', fecha) = date_trunc('month', CURRENT_DATE)`,
      [p.id_finca_producto]
    );
    return res.status(200).json({ producto: p, registros: r.rows, total_mes: mes.rows[0].total });
  } catch (error) {
    next(error);
  }
};

const MSG_CERRADO = 'Esa fecha es de un ciclo cerrado. En «💵 Gastos» reabra el ciclo o abra uno nuevo.';

/** POST /api/ventas-productos/produccion/:id { fecha, cantidad, notas } — suma a la existencia */
export const registrarProduccion = async (req, res, next) => {
  try {
    const p = await productoPropio(req, entero(req.params.id));
    if (!p) return res.status(404).json({ message: 'Producto no encontrado.' });
    const fecha = req.body?.fecha ? String(req.body.fecha).slice(0, 10) : hoyISO();
    if (!fechaValida(fecha) || fecha > hoyISO()) return res.status(400).json({ message: 'La fecha no es válida o es futura.' });
    const cantidad = r2(Number(req.body?.cantidad));
    if (!(cantidad > 0) || cantidad > 99999999) return res.status(400).json({ message: 'Indique una cantidad mayor que 0.' });
    if (await cicloCerradoEn(p.id_finca_producto, fecha)) return res.status(409).json({ message: MSG_CERRADO });
    await withTransaction(async (tx) => {
      await tx(
        'INSERT INTO public.produccion_registros (id_finca_producto, fecha, cantidad, notas, creado_por) VALUES ($1, $2, $3, $4, $5)',
        [p.id_finca_producto, fecha, cantidad, textoCorto(req.body?.notas, 500), req.userId]
      );
      await tx('UPDATE public.finca_productos SET stock = stock + $2, actualizado_en = now() WHERE id = $1', [p.id_finca_producto, cantidad]);
    });
    auditar(req, 'PRODUCCION_REGISTRADA', `${p.producto}: +${cantidad} ${p.unidad || ''} (${fecha})`);
    return res.status(201).json({ message: `Se sumaron ${cantidad} ${p.unidad || ''} de ${p.producto} a la existencia.` });
  } catch (error) {
    next(error);
  }
};

/** DELETE /api/ventas-productos/produccion/registro/:id — quita un registro (resta de la existencia) */
export const eliminarRegistroProduccion = async (req, res, next) => {
  try {
    const id = entero(req.params.id);
    const r = id ? await query("SELECT id, id_finca_producto, to_char(fecha, 'YYYY-MM-DD') AS fecha, cantidad::float AS cantidad, demo, id_ciclo FROM public.produccion_registros WHERE id = $1", [id]) : { rows: [] };
    const reg = r.rows[0];
    const p = reg ? await productoPropio(req, reg.id_finca_producto) : null;
    if (!reg || !p) return res.status(404).json({ message: 'Registro no encontrado.' });
    // Los datos de prueba no sumaron a la existencia: se quitan sin tocarla
    if (reg.demo) {
      await query('DELETE FROM public.produccion_registros WHERE id = $1', [id]);
      return res.status(200).json({ message: 'Registro de prueba quitado.' });
    }
    if (reg.id_ciclo || await cicloCerradoEn(p.id_finca_producto, reg.fecha)) return res.status(409).json({ message: MSG_CERRADO });
    if (p.stock < reg.cantidad) {
      return res.status(409).json({ message: `No se puede quitar: la existencia (${p.stock}) es menor que lo registrado (${reg.cantidad}); ya se vendió.` });
    }
    await withTransaction(async (tx) => {
      await tx('DELETE FROM public.produccion_registros WHERE id = $1', [id]);
      await tx('UPDATE public.finca_productos SET stock = stock - $2, actualizado_en = now() WHERE id = $1', [p.id_finca_producto, reg.cantidad]);
    });
    auditar(req, 'PRODUCCION_ELIMINADA', `${p.producto}: -${reg.cantidad} (registro #${id})`);
    return res.status(200).json({ message: 'Registro quitado y existencia ajustada.' });
  } catch (error) {
    next(error);
  }
};

// ---------------------------------------------------------------------------
// Venta de productos
// ---------------------------------------------------------------------------

/** Valida las líneas y calcula totales, gastos repartidos y neto. */
async function calcularVentaProductos(req, body) {
  const finca = await fincaPropia(req, entero(body.finca_id));
  if (!finca) return { error: 'Finca no encontrada o no es suya.' };
  const lineas = (Array.isArray(body.items) ? body.items : []).filter(i => entero(i?.id_finca_producto));
  if (!lineas.length) return { error: 'Agregue al menos un producto.' };
  if (lineas.length > 50) return { error: 'Demasiados productos en una venta.' };
  const ids = [...new Set(lineas.map(i => Number(i.id_finca_producto)))];
  if (ids.length !== lineas.length) return { error: 'Hay un producto repetido en la venta.' };
  const prods = await query(`${SELECT_PRODUCTO} WHERE fp.id = ANY($1::int[]) AND fp.finca_id = $2`, [ids, finca.id_finca]);
  const porId = new Map(prods.rows.map(p => [Number(p.id_finca_producto), p]));

  const filas = [];
  for (const l of lineas) {
    const p = porId.get(Number(l.id_finca_producto));
    if (!p) return { error: 'Algún producto no pertenece a esta finca.' };
    const cantidad = r2(Number(l.cantidad));
    const precio = Math.round(Number(l.precio) * 10000) / 10000;
    if (!(cantidad > 0)) return { error: `Indique la cantidad de ${p.producto}.` };
    if (!(precio > 0)) return { error: `Indique el precio de ${p.producto}.` };
    filas.push({
      id_finca_producto: Number(p.id_finca_producto), producto: p.producto, unidad: p.unidad, existencia: p.stock,
      cantidad, precio_unitario: precio, total: r2(cantidad * precio), sin_existencia: cantidad > p.stock
    });
  }
  const gastos = (Array.isArray(body.gastos) ? body.gastos : [])
    .map(g => ({ concepto: textoCorto(g?.concepto, 80) || 'Gasto', monto: r2(Number(g?.monto) || 0) }))
    .filter(g => g.monto > 0).slice(0, 20);
  const totalGastos = r2(gastos.reduce((s, g) => s + g.monto, 0));
  const bruto = r2(filas.reduce((s, f) => s + f.total, 0));
  if (totalGastos > bruto) return { error: 'Los gastos de la venta no pueden ser mayores que el total vendido.' };
  const partes = repartirExacto(totalGastos, filas.map(f => f.total));
  filas.forEach((f, i) => { f.gasto = partes[i]; f.neto = r2(f.total - partes[i]); });
  return { finca, filas, gastos, totalGastos, bruto, neto: r2(bruto - totalGastos) };
}

/**
 * Agrega a cada línea cuánto costó producirla y su ganancia. Son datos privados:
 * solo para el dueño de la finca (no para el superadmin).
 */
async function agregarCostos(req, c, fecha) {
  if (!(await esDuenoDeFinca(req, c.finca.id_finca))) return;
  const datos = await datosDeCosto(c.filas.map(f => f.id_finca_producto));
  for (const f of c.filas) {
    const d = datos.get(f.id_finca_producto);
    if (!d || f.sin_existencia) continue;
    const r = calcularCostos({ ...d, ventas: [...d.ventas, { clave: 'nueva', fecha, cantidad: f.cantidad, neto: f.neto, nueva: true }] });
    Object.assign(f, r.ventas.get('nueva'));
  }
}

/** POST /api/ventas-productos/previsualizar */
export const previsualizarVentaProductos = async (req, res, next) => {
  try {
    const c = await calcularVentaProductos(req, req.body || {});
    if (c.error) return res.status(400).json({ message: c.error });
    await agregarCostos(req, c, hoyISO());
    return res.status(200).json({ filas: c.filas, bruto: c.bruto, totalGastos: c.totalGastos, neto: c.neto });
  } catch (error) {
    next(error);
  }
};

/** POST /api/ventas-productos — registra la venta y descuenta la existencia */
export const crearVentaProductos = async (req, res, next) => {
  try {
    const body = req.body || {};
    const fecha = body.fecha ? String(body.fecha).slice(0, 10) : hoyISO();
    if (!fechaValida(fecha) || fecha > hoyISO()) return res.status(400).json({ message: 'La fecha de venta no es válida o es futura.' });
    const c = await calcularVentaProductos(req, body);
    if (c.error) return res.status(400).json({ message: c.error });
    const falta = c.filas.find(f => f.sin_existencia);
    if (falta) {
      return res.status(409).json({ message: `No alcanza la existencia de ${falta.producto}: hay ${falta.existencia} ${falta.unidad || ''} y quiere vender ${falta.cantidad}. Registre la producción primero.` });
    }

    const tipo = body.comprador_tipo === 'asociado' ? 'asociado' : 'externo';
    let idComprador = null;
    let compradorNombre = textoCorto(body.comprador_nombre, 160);
    if (tipo === 'asociado') {
      idComprador = entero(body.id_comprador);
      const { esGlobal, idCapitulo } = resolverScope(req);
      const comprador = (await asociadosDelCapitulo(esGlobal ? null : idCapitulo)).find(a => a.id_usuario === idComprador);
      if (!comprador) return res.status(400).json({ message: 'Seleccione un asociado comprador de su capítulo.' });
      compradorNombre = comprador.nombre;
    } else if (!compradorNombre) {
      return res.status(400).json({ message: 'Indique el nombre del comprador.' });
    }
    const formaPago = body.forma_pago === 'credito' ? 'credito' : 'contado';
    let vence = null;
    if (formaPago === 'credito') {
      vence = body.fecha_vencimiento ? String(body.fecha_vencimiento).slice(0, 10) : null;
      if (!vence || !fechaValida(vence) || vence < fecha) return res.status(400).json({ message: 'Indique la fecha en que vence el crédito.' });
    }

    const idVenta = await withTransaction(async (tx) => {
      const ins = await tx(
        `INSERT INTO public.ventas
           (tipo, id_finca, fecha, id_vendedor, comprador_tipo, id_comprador, comprador_nombre, comprador_documento, comprador_telefono,
            modalidad, total_reses, total_bruto, gastos, total_gastos, total_neto, forma_pago, fecha_vencimiento, saldo, notas, creado_por)
         VALUES ('productos',$1,$2,$3,$4,$5,$6,$7,$8,'unidad',0,$9,$10::jsonb,$11,$12,$13,$14,$15,$16,$17) RETURNING id_venta`,
        [c.finca.id_finca, fecha, c.finca.id_propietario, tipo, idComprador, compradorNombre, textoCorto(body.comprador_documento, 40),
         textoCorto(body.comprador_telefono, 30), c.bruto, JSON.stringify(c.gastos), c.totalGastos, c.neto, formaPago, vence,
         formaPago === 'credito' ? c.neto : 0, textoCorto(body.notas, 1000), req.userId]
      );
      const id = ins.rows[0].id_venta;
      for (const f of c.filas) {
        await tx(
          `INSERT INTO public.venta_productos (id_venta, id_finca_producto, producto, unidad, cantidad, precio_unitario, total, gasto, neto)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [id, f.id_finca_producto, f.producto.slice(0, 160), f.unidad, f.cantidad, f.precio_unitario, f.total, f.gasto, f.neto]
        );
        // Descuenta la existencia (el CHECK stock >= 0 impide quedar en negativo)
        // y el precio queda como referencia para la próxima venta
        await tx('UPDATE public.finca_productos SET stock = stock - $2, precio = $3, actualizado_en = now() WHERE id = $1', [f.id_finca_producto, f.cantidad, r2(f.precio_unitario)]);
      }
      return id;
    });
    enSegundoPlano(() => avisarVenta(idVenta, req.userId));
    auditar(req, 'VENTA_PRODUCTOS', `Venta #${idVenta}: ${c.filas.map(f => f.cantidad + ' ' + f.producto).join(', ')} a ${compradorNombre} por ${c.neto} neto`);
    return res.status(201).json({ message: `Venta #${idVenta} registrada.`, id_venta: idVenta });
  } catch (error) {
    next(error);
  }
};
