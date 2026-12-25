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
 *  - La leche se anota por ordeño (mañana y tarde).
 *  - Lo que no se vende (animales, casa, pérdida) descuenta la existencia como salida.
 *  - Vender descuenta de la existencia (avisa si no alcanza); anular la devuelve.
 * Solo el dueño de la finca (o su propietario legal, o el superadmin).
 */

const auditar = (req, evento, descripcion) =>
  registrarAuditoria({ idUsuario: req.userId, evento, descripcion, ip: req.ip, userAgent: req.headers['user-agent'] }).catch(() => {});

export const entero = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};
export const textoCorto = (v, max) => {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
};
export const r2 = (n) => Math.round(Number(n) * 100) / 100;
export const hoyISO = () => new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10);
const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;
export const fechaValida = (v) => FECHA_RE.test(v) && !Number.isNaN(Date.parse(v));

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
export async function productoPropio(req, idFP) {
  const r = await query(`${SELECT_PRODUCTO} WHERE fp.id = $1`, [idFP]);
  const p = r.rows[0];
  if (!p || !(await fincaPropia(req, p.finca_id))) return null;
  return p;
}

// ---------------------------------------------------------------------------
// Producción
// ---------------------------------------------------------------------------

const DESTINOS = { animales: 'para los animales', casa: 'para la casa', perdida: 'por pérdida', otro: 'por otro uso' };
const TURNOS = { manana: 'mañana', tarde: 'tarde' };
const CANTIDAD_MAX = 99999999;

/** ¿Es leche recién ordeñada? Se reconoce por el nombre del catálogo («Leche», «Leche cruda», «Leche de cabra»…). */
export const esLeche = (nombre) => {
  const n = String(nombre || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').trim();
  return /^leche\b/.test(n) && !/polvo|condensada|evaporada/.test(n);
};
export const fallo = (status, message) => Object.assign(new Error(message), { status });
/** Cantidad opcional del formulario: 0 si viene vacía, NaN si no es válida. */
export const cantidadOpcional = (v) => {
  if (v === undefined || v === null || v === '') return 0;
  const n = r2(Number(v));
  return n >= 0 && n <= CANTIDAD_MAX ? n : NaN;
};

/** Quita de la existencia lo que salió sin venderse (dentro de una transacción). */
export async function registrarSalidaTx(tx, p, { fecha, destino, cantidad, notas }, idUsuario) {
  const r = await tx('UPDATE public.finca_productos SET stock = stock - $2, actualizado_en = now() WHERE id = $1 AND stock >= $2', [p.id_finca_producto, cantidad]);
  if (!r.rowCount) throw fallo(409, `No alcanza la existencia de ${p.producto} para descontar ${cantidad} ${p.unidad || ''} ${DESTINOS[destino]}.`.replace(/\s+/g, ' '));
  await tx(
    'INSERT INTO public.produccion_salidas (id_finca_producto, fecha, destino, cantidad, notas, creado_por) VALUES ($1, $2, $3, $4, $5, $6)',
    [p.id_finca_producto, fecha, destino, cantidad, notas, idUsuario]
  );
}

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

const normalizar = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').trim();

/**
 * Entrega a una planta o quesera que paga después: descuenta la existencia y queda por cobrar.
 * Si ya le entregó a ese comprador, usa el nombre como lo escribió la primera vez (sin duplicarlo por mayúsculas o tildes).
 */
export async function registrarEntregaTx(tx, p, { fecha, comprador, cantidad, notas, idComprador = null, precio = null }, idUsuario) {
  const r = await tx('UPDATE public.finca_productos SET stock = stock - $2, actualizado_en = now() WHERE id = $1 AND stock >= $2', [p.id_finca_producto, cantidad]);
  if (!r.rowCount) throw fallo(409, `No alcanza la existencia de ${p.producto} para entregar ${cantidad} ${p.unidad || ''}. Anote primero el ordeño.`.replace(' .', '.'));
  const previos = await tx('SELECT comprador FROM public.produccion_entregas WHERE id_finca_producto = $1 GROUP BY comprador ORDER BY MIN(id)', [p.id_finca_producto]);
  const nombre = previos.rows.find(x => normalizar(x.comprador) === normalizar(comprador))?.comprador || comprador;
  await tx(
    'INSERT INTO public.produccion_entregas (id_finca_producto, fecha, comprador, cantidad, notas, creado_por, id_comprador, precio) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
    [p.id_finca_producto, fecha, idComprador ? comprador : nombre, cantidad, notas, idUsuario, idComprador, precio]
  );
}

/** GET /api/ventas-productos/produccion/:id — últimos 100 registros y 100 salidas, y en qué se fue lo del mes */
export const getRegistrosProduccion = async (req, res, next) => {
  try {
    const p = await productoPropio(req, entero(req.params.id));
    if (!p) return res.status(404).json({ message: 'Producto no encontrado.' });
    const r = await query(
      `SELECT id, to_char(fecha, 'YYYY-MM-DD') AS fecha, cantidad::float AS cantidad, notas, turno
       FROM public.produccion_registros WHERE id_finca_producto = $1 ORDER BY fecha DESC, id DESC LIMIT 100`,
      [p.id_finca_producto]
    );
    const inicioMes = `${hoyISO().slice(0, 7)}-01`;
    const [salidas, mes, salidasMes, vendidoMes, entregas, entregadoMes, ultimoPago] = await Promise.all([
      query(
        `SELECT id, to_char(fecha, 'YYYY-MM-DD') AS fecha, destino, cantidad::float AS cantidad, notas
         FROM public.produccion_salidas WHERE id_finca_producto = $1 ORDER BY fecha DESC, id DESC LIMIT 100`, [p.id_finca_producto]),
      query(
        `SELECT COALESCE(SUM(cantidad), 0)::float AS total, COUNT(DISTINCT fecha)::int AS dias FROM public.produccion_registros
         WHERE id_finca_producto = $1 AND fecha >= $2`, [p.id_finca_producto, inicioMes]),
      query(
        `SELECT destino, SUM(cantidad)::float AS total FROM public.produccion_salidas
         WHERE id_finca_producto = $1 AND fecha >= $2 GROUP BY destino`, [p.id_finca_producto, inicioMes]),
      query(
        `SELECT COALESCE(SUM(vp.cantidad), 0)::float AS total FROM public.venta_productos vp JOIN public.ventas v ON v.id_venta = vp.id_venta
         WHERE vp.id_finca_producto = $1 AND v.estado = 'activa' AND v.fecha >= $2
           AND v.liquidacion IS NULL`, [p.id_finca_producto, inicioMes]),
      // Todas las que faltan por cobrar, y las últimas ya pagadas
      query(
        `(SELECT id, to_char(fecha, 'YYYY-MM-DD') AS fecha, comprador, cantidad::float AS cantidad, notas, id_venta
          FROM public.produccion_entregas WHERE id_finca_producto = $1 AND id_venta IS NULL)
         UNION ALL
         (SELECT id, to_char(fecha, 'YYYY-MM-DD'), comprador, cantidad::float, notas, id_venta
          FROM public.produccion_entregas WHERE id_finca_producto = $1 AND id_venta IS NOT NULL ORDER BY fecha DESC, id DESC LIMIT 100)
         ORDER BY fecha DESC, id DESC`, [p.id_finca_producto]),
      query(
        `SELECT COALESCE(SUM(cantidad), 0)::float AS total FROM public.produccion_entregas
         WHERE id_finca_producto = $1 AND fecha >= $2`, [p.id_finca_producto, inicioMes]),
      // Precio exacto del último pago (el "último precio" del producto solo guarda 2 decimales)
      query(
        `SELECT (v.liquidacion->>'precio')::float AS precio FROM public.ventas v
         JOIN public.venta_productos vp ON vp.id_venta = v.id_venta
         WHERE vp.id_finca_producto = $1 AND v.estado = 'activa' AND v.liquidacion IS NOT NULL
         ORDER BY v.id_venta DESC LIMIT 1`, [p.id_finca_producto])
    ]);
    return res.status(200).json({
      producto: p, es_leche: esLeche(p.producto), registros: r.rows, salidas: salidas.rows, entregas: entregas.rows, precio_entrega: ultimoPago.rows[0]?.precio ?? null, total_mes: mes.rows[0].total,
      mes: {
        dias: mes.rows[0].dias, vendido: vendidoMes.rows[0].total, entregado: entregadoMes.rows[0].total,
        ...Object.fromEntries(Object.keys(DESTINOS).map(d => [d, salidasMes.rows.find(x => x.destino === d)?.total || 0]))
      }
    });
  } catch (error) {
    next(error);
  }
};

export const MSG_CERRADO = 'Esa fecha es de un ciclo cerrado. En «💵 Gastos» reabra el ciclo o abra uno nuevo.';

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

/**
 * POST /api/ventas-productos/ordeno/:id { fecha, manana, tarde, animales, casa, perdida, entrega, comprador, notas }
 * Ordeño del día: una cantidad por turno y, si quiere, lo que no se va a vender y lo entregado a la planta. Todo o nada.
 */
export const registrarOrdeno = async (req, res, next) => {
  try {
    const p = await productoPropio(req, entero(req.params.id));
    if (!p) return res.status(404).json({ message: 'Producto no encontrado.' });
    if (!esLeche(p.producto)) return res.status(400).json({ message: 'El ordeño solo se anota en la leche.' });
    const b = req.body || {};
    const fecha = b.fecha ? String(b.fecha).slice(0, 10) : hoyISO();
    if (!fechaValida(fecha) || fecha > hoyISO()) return res.status(400).json({ message: 'La fecha no es válida o es futura.' });
    const turnos = Object.keys(TURNOS).map(t => ({ turno: t, cantidad: cantidadOpcional(b[t]) }));
    const salidas = ['animales', 'casa', 'perdida'].map(d => ({ destino: d, cantidad: cantidadOpcional(b[d]) }));
    const entrega = { cantidad: cantidadOpcional(b.entrega), comprador: textoCorto(b.comprador, 160) };
    if ([...turnos, ...salidas, entrega].some(x => Number.isNaN(x.cantidad))) return res.status(400).json({ message: 'Alguna cantidad no es válida.' });
    const ordenos = turnos.filter(t => t.cantidad > 0);
    const usos = salidas.filter(s => s.cantidad > 0);
    const total = r2(ordenos.reduce((s, t) => s + t.cantidad, 0));
    if (!ordenos.length) return res.status(400).json({ message: 'Indique cuánto ordeñó en la mañana o en la tarde.' });
    if (entrega.cantidad > 0 && !entrega.comprador) return res.status(400).json({ message: 'Indique a quién le entregó la leche.' });
    if (await cicloCerradoEn(p.id_finca_producto, fecha)) return res.status(409).json({ message: MSG_CERRADO });
    const notas = textoCorto(b.notas, 500);
    await withTransaction(async (tx) => {
      // Bloquea el producto: dos toques seguidos no anotan el mismo ordeño dos veces
      await tx('SELECT id FROM public.finca_productos WHERE id = $1 FOR UPDATE', [p.id_finca_producto]);
      const ya = await tx(
        `SELECT turno, cantidad::float AS cantidad FROM public.produccion_registros
         WHERE id_finca_producto = $1 AND fecha = $2 AND turno = ANY($3::text[]) AND NOT demo`,
        [p.id_finca_producto, fecha, ordenos.map(o => o.turno)]);
      if (ya.rows.length) {
        const y = ya.rows[0];
        throw fallo(409, `El ordeño de la ${TURNOS[y.turno]} de esa fecha ya está anotado (${y.cantidad} ${p.unidad || ''}). Para corregirlo, quítelo de la lista y anótelo de nuevo.`.replace(' )', ')'));
      }
      for (const o of ordenos) {
        await tx(
          'INSERT INTO public.produccion_registros (id_finca_producto, fecha, cantidad, notas, turno, creado_por) VALUES ($1, $2, $3, $4, $5, $6)',
          [p.id_finca_producto, fecha, o.cantidad, notas, o.turno, req.userId]);
      }
      await tx('UPDATE public.finca_productos SET stock = stock + $2, actualizado_en = now() WHERE id = $1', [p.id_finca_producto, total]);
      for (const s of usos) await registrarSalidaTx(tx, p, { fecha, ...s, notas }, req.userId);
      if (entrega.cantidad > 0) await registrarEntregaTx(tx, p, { fecha, ...entrega, notas }, req.userId);
    });
    auditar(req, 'PRODUCCION_REGISTRADA', `Ordeño de ${p.producto}: +${total} ${p.unidad || ''} (${fecha})`);
    return res.status(201).json({ message: `Ordeño anotado: ${total} ${p.unidad || ''}.` });
  } catch (error) {
    if (error?.status) return res.status(error.status).json({ message: error.message });
    next(error);
  }
};

/** POST /api/ventas-productos/salidas/:id { fecha, destino, cantidad, notas } — lo que salió sin venderse */
export const registrarSalida = async (req, res, next) => {
  try {
    const p = await productoPropio(req, entero(req.params.id));
    if (!p) return res.status(404).json({ message: 'Producto no encontrado.' });
    const b = req.body || {};
    const fecha = b.fecha ? String(b.fecha).slice(0, 10) : hoyISO();
    if (!fechaValida(fecha) || fecha > hoyISO()) return res.status(400).json({ message: 'La fecha no es válida o es futura.' });
    const destino = String(b.destino || '');
    if (!Object.hasOwn(DESTINOS, destino)) return res.status(400).json({ message: 'Indique en qué se fue el producto.' });
    const cantidad = cantidadOpcional(b.cantidad);
    if (!(cantidad > 0)) return res.status(400).json({ message: 'Indique una cantidad mayor que 0.' });
    await withTransaction(tx => registrarSalidaTx(tx, p, { fecha, destino, cantidad, notas: textoCorto(b.notas, 500) }, req.userId));
    auditar(req, 'PRODUCCION_SALIDA', `${p.producto}: -${cantidad} ${p.unidad || ''} ${DESTINOS[destino]} (${fecha})`);
    return res.status(201).json({ message: `Se descontaron ${cantidad} ${p.unidad || ''} de ${p.producto} ${DESTINOS[destino]}.`.replace(/\s+/g, ' ') });
  } catch (error) {
    if (error?.status) return res.status(error.status).json({ message: error.message });
    next(error);
  }
};

/** DELETE /api/ventas-productos/salidas/:id — quita una salida (la cantidad vuelve a la existencia) */
export const eliminarSalida = async (req, res, next) => {
  try {
    const id = entero(req.params.id);
    const r = id ? await query('SELECT id, id_finca_producto FROM public.produccion_salidas WHERE id = $1', [id]) : { rows: [] };
    const p = r.rows[0] ? await productoPropio(req, r.rows[0].id_finca_producto) : null;
    if (!p) return res.status(404).json({ message: 'Registro no encontrado.' });
    await withTransaction(async (tx) => {
      const del = await tx('DELETE FROM public.produccion_salidas WHERE id = $1 RETURNING cantidad', [id]);
      if (del.rowCount) await tx('UPDATE public.finca_productos SET stock = stock + $2, actualizado_en = now() WHERE id = $1', [p.id_finca_producto, del.rows[0].cantidad]);
    });
    auditar(req, 'PRODUCCION_SALIDA_ELIMINADA', `${p.producto}: salida #${id}`);
    return res.status(200).json({ message: 'Registro quitado: la cantidad volvió a la existencia.' });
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
      return res.status(409).json({ message: `No se puede quitar: la existencia (${p.stock}) es menor que lo registrado (${reg.cantidad}); ya se vendió o se usó.` });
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
async function calcularVentaProductos(req, body, { sinPrecio = false } = {}) {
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
    if (!(precio > 0) && !sinPrecio) return { error: `Indique el precio de ${p.producto}.` };
    filas.push({
      id_finca_producto: Number(p.id_finca_producto), producto: p.producto, unidad: p.unidad, existencia: p.stock,
      cantidad, precio_unitario: precio > 0 ? precio : 0, total: precio > 0 ? r2(cantidad * precio) : 0, sin_existencia: cantidad > p.stock
    });
  }
  const gastos = (Array.isArray(body.gastos) ? body.gastos : [])
    .map(g => ({ concepto: textoCorto(g?.concepto, 80) || 'Gasto', monto: r2(Number(g?.monto) || 0) }))
    .filter(g => g.monto > 0).slice(0, 20);
  const totalGastos = r2(gastos.reduce((s, g) => s + g.monto, 0));
  const bruto = r2(filas.reduce((s, f) => s + f.total, 0));
  if (totalGastos > bruto && !(sinPrecio && bruto === 0)) return { error: 'Los gastos de la venta no pueden ser mayores que el total vendido.' };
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
    // Sin precio todavía: igual calcula el costo para proponer el precio recomendado
    const c = await calcularVentaProductos(req, req.body || {}, { sinPrecio: true });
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
