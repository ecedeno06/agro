import { query, withTransaction } from '../db.js';
import { resolverScope } from '../security/scope.helper.js';
import { registrarAuditoria } from '../security/auditoria.service.js';
import { tienePermiso, resAccesible, esAsociado } from './reses.controller.js';
import { repartirExacto } from '../helpers/reparto.helper.js';
import { enSegundoPlano } from '../notificaciones/notificaciones.service.js';
import { avisarVenta, avisarVentaAnulada } from '../notificaciones/eventos.js';
import { abonosActivos } from './venta-abonos.controller.js';

/**
 * Ventas de reses, por kg en pie o por cabeza, con gastos de la venta
 * (transporte, comisión, guía...) repartidos según el precio de cada res.
 *  - Comprador asociado: la res se le transfiere (pasa a ser su dueño).
 *  - Comprador externo: la res queda "vendida" (baja).
 * Contado o crédito (el saldo baja con los abonos: venta-abonos.controller.js).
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

/** Asociados activos de un capítulo (posibles compradores). */
export async function asociadosDelCapitulo(idCapitulo) {
  const r = await query(
    `SELECT DISTINCT u."idUsuario" AS id_usuario, TRIM(CONCAT(u.nombre, ' ', COALESCE(u.apellidos, ''))) AS nombre
     FROM public.usuario_rol ur
     JOIN public.catalogo_rol cr ON cr.idrol = ur.id_rol
     JOIN public.usuarios u ON u."idUsuario" = ur.id_usuario
     WHERE ur.activo = true AND LOWER(cr.codigo) IN ('aso', 'asociado')
       ${idCapitulo != null ? 'AND ur.id_capitulo = $1' : ''}
     ORDER BY nombre`,
    idCapitulo != null ? [idCapitulo] : []
  );
  return r.rows.map(x => ({ id_usuario: Number(x.id_usuario), nombre: x.nombre }));
}

/** GET /api/ventas/compradores — asociados del capítulo (sin el propio usuario). */
export const getCompradores = async (req, res, next) => {
  try {
    const { esGlobal, idCapitulo } = resolverScope(req);
    if (!esGlobal && idCapitulo == null) return res.status(200).json([]);
    const lista = await asociadosDelCapitulo(esGlobal ? null : idCapitulo);
    return res.status(200).json(lista.filter(a => a.id_usuario !== Number(req.userId)));
  } catch (error) {
    next(error);
  }
};

/** Reses activas que la sesión puede vender, todas del mismo dueño. */
async function cargarReses(req, items) {
  const lista = Array.isArray(items) ? items : [];
  const ids = [...new Set(lista.map(i => entero(i?.id_res)).filter(Boolean))];
  if (!ids.length) return { error: 'Seleccione al menos una res.' };
  if (ids.length > 2000) return { error: 'Demasiadas reses en una venta (máximo 2000).' };
  const reses = [];
  for (const id of ids) {
    const r = await resAccesible(req, id, 'editar');
    if (!r) return { error: `La res #${id} no existe o usted no es su dueño.` };
    if (r.estado !== 'activa') return { error: `La res ${r.arete || '#' + id} no está activa (${r.estado}).` };
    reses.push(r);
  }
  const duenos = new Set(reses.map(r => Number(r.id_dueno)));
  if (duenos.size > 1) return { error: 'Todas las reses de una venta deben ser del mismo dueño.' };
  return { reses, idVendedor: [...duenos][0] };
}

/**
 * Calcula precio, gasto y neto de cada res.
 *  - kg: precio = peso de venta × precio por kg.
 *  - cabeza: precio indicado por res (o el precio por cabeza general).
 * Los gastos de la venta se reparten en proporción al precio de cada res.
 */
function calcularVenta(reses, body, { sinPrecio = false } = {}) {
  const modalidad = body.modalidad === 'cabeza' ? 'cabeza' : 'kg';
  const porId = new Map((Array.isArray(body.items) ? body.items : []).map(i => [Number(i.id_res), i]));
  const precioKg = Number(body.precio_kg);
  const precioCabeza = Number(body.precio_cabeza);
  if (modalidad === 'kg' && !(precioKg > 0) && !sinPrecio) return { error: 'Indique el precio por kg.' };

  const filas = [];
  for (const r of reses) {
    const item = porId.get(Number(r.id_res)) || {};
    const peso = item.peso != null && item.peso !== '' ? Number(item.peso) : Number(r.peso_actual) || null;
    const nombre = r.arete || r.nombre || `#${r.id_res}`;
    let precio;
    if (modalidad === 'kg') {
      if (peso > 5000 || (!(peso > 0) && !sinPrecio)) return { error: `Indique el peso de venta de la res ${nombre}.` };
      precio = peso > 0 && precioKg > 0 ? r2(peso * precioKg) : 0;
    } else {
      precio = item.precio != null && item.precio !== '' ? Number(item.precio) : precioCabeza;
      if (!(precio > 0) && !sinPrecio) return { error: `Indique el precio de la res ${nombre}.` };
      precio = precio > 0 ? r2(precio) : 0;
    }
    filas.push({
      id_res: Number(r.id_res), arete: r.arete || null, nombre: r.nombre || null, nombre_finca: r.nombre_finca || null,
      peso: peso > 0 ? r2(peso) : null, precio,
      precio_compra: r.precio_compra != null ? Number(r.precio_compra) : null,
      // Gastos registrados en la res por su dueño actual (alimento, vacunas, transporte...)
      gastos_previos: r2(Number(r.monto_gastos) || 0)
    });
  }

  const gastos = (Array.isArray(body.gastos) ? body.gastos : [])
    .map(g => ({ concepto: textoCorto(g?.concepto, 80) || 'Gasto', monto: r2(Number(g?.monto) || 0) }))
    .filter(g => g.monto > 0)
    .slice(0, 20);
  const totalGastos = r2(gastos.reduce((s, g) => s + g.monto, 0));
  const bruto = r2(filas.reduce((s, f) => s + f.precio, 0));
  if (totalGastos > bruto && !(sinPrecio && bruto === 0)) return { error: 'Los gastos de la venta no pueden ser mayores que el total vendido.' };
  const partes = repartirExacto(totalGastos, filas.map(f => f.precio));
  filas.forEach((f, i) => {
    f.gasto = partes[i];
    f.neto = r2(f.precio - partes[i]);
    f.costo = r2((f.precio_compra || 0) + f.gastos_previos);
    f.ganancia = r2(f.neto - f.costo);
  });

  return {
    modalidad,
    precioKg: modalidad === 'kg' ? precioKg : null,
    filas,
    gastos,
    totalGastos,
    bruto,
    neto: r2(bruto - totalGastos),
    totalCosto: r2(filas.reduce((s, f) => s + f.costo, 0)),
    ganancia: r2(filas.reduce((s, f) => s + f.ganancia, 0)),
    totalKg: r2(filas.reduce((s, f) => s + (f.peso || 0), 0))
  };
}

/** POST /api/ventas/previsualizar */
export const previsualizarVenta = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: 'Su rol no tiene permiso para vender reses.' });
    const carga = await cargarReses(req, req.body?.items);
    if (carga.error) return res.status(400).json({ message: carga.error });
    // Sin precio todavía: devuelve el costo de cada res para proponer el precio recomendado
    const calc = calcularVenta(carga.reses, req.body || {}, { sinPrecio: true });
    if (calc.error) return res.status(400).json({ message: calc.error });
    return res.status(200).json(calc);
  } catch (error) {
    next(error);
  }
};

/** POST /api/ventas */
export const crearVenta = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: 'Su rol no tiene permiso para vender reses.' });
    const body = req.body || {};
    const fecha = body.fecha ? String(body.fecha).slice(0, 10) : hoyISO();
    if (!fechaValida(fecha) || fecha > hoyISO()) return res.status(400).json({ message: 'La fecha de venta no es válida o es futura.' });

    const carga = await cargarReses(req, body.items);
    if (carga.error) return res.status(400).json({ message: carga.error });
    const calc = calcularVenta(carga.reses, body);
    if (calc.error) return res.status(400).json({ message: calc.error });

    // Comprador
    const tipo = body.comprador_tipo === 'asociado' ? 'asociado' : 'externo';
    let idComprador = null;
    let compradorNombre = textoCorto(body.comprador_nombre, 160);
    if (tipo === 'asociado') {
      idComprador = entero(body.id_comprador);
      const { esGlobal, idCapitulo } = resolverScope(req);
      const posibles = await asociadosDelCapitulo(esGlobal ? null : idCapitulo);
      const comprador = posibles.find(a => a.id_usuario === idComprador);
      if (!comprador) return res.status(400).json({ message: 'Seleccione un asociado comprador de su capítulo.' });
      if (idComprador === carga.idVendedor) return res.status(400).json({ message: 'El comprador no puede ser el mismo dueño de las reses.' });
      compradorNombre = comprador.nombre;
      // El comprador no puede tener otra res activa con el mismo arete
      const aretes = carga.reses.map(r => r.arete).filter(Boolean).map(a => a.toLowerCase());
      if (aretes.length) {
        const choque = await query(
          `SELECT arete FROM public.reses WHERE id_propietario = $1 AND estado = 'activa' AND lower(arete) = ANY($2::text[]) LIMIT 1`,
          [idComprador, aretes]
        );
        if (choque.rows[0]) return res.status(409).json({ message: `El comprador ya tiene una res activa con el arete ${choque.rows[0].arete}.` });
      }
    } else if (!compradorNombre) {
      return res.status(400).json({ message: 'Indique el nombre del comprador.' });
    }

    const formaPago = body.forma_pago === 'credito' ? 'credito' : 'contado';
    let vence = null;
    if (formaPago === 'credito') {
      vence = body.fecha_vencimiento ? String(body.fecha_vencimiento).slice(0, 10) : null;
      if (!vence || !fechaValida(vence) || vence < fecha) return res.status(400).json({ message: 'Indique la fecha en que vence el crédito (igual o posterior a la venta).' });
    }

    const idVenta = await withTransaction(async (tx) => {
      const ins = await tx(
        `INSERT INTO public.ventas
           (fecha, id_vendedor, comprador_tipo, id_comprador, comprador_nombre, comprador_documento, comprador_telefono,
            modalidad, precio_kg, total_reses, total_kg, total_bruto, gastos, total_gastos, total_neto,
            forma_pago, fecha_vencimiento, saldo, guia_movilizacion, notas, creado_por, id_finca)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15,$16,$17,$18,$19,$20,$21,$22) RETURNING id_venta`,
        [fecha, carga.idVendedor, tipo, idComprador, compradorNombre, textoCorto(body.comprador_documento, 40),
         textoCorto(body.comprador_telefono, 30), calc.modalidad, calc.precioKg, calc.filas.length, calc.totalKg || null,
         calc.bruto, JSON.stringify(calc.gastos), calc.totalGastos, calc.neto, formaPago, vence,
         formaPago === 'credito' ? calc.neto : 0, textoCorto(body.guia_movilizacion, 60), textoCorto(body.notas, 1000), req.userId,
         // Finca de origen de la venta (para el reporte por región)
         Number(carga.reses[0].id_finca)]
      );
      const id = ins.rows[0].id_venta;
      const porId = new Map(carga.reses.map(r => [Number(r.id_res), r]));
      for (const f of calc.filas) {
        const r = porId.get(f.id_res);
        await tx(
          `INSERT INTO public.venta_reses (id_venta, id_res, peso_venta, precio, gasto, neto, estado_anterior,
             id_propietario_anterior, fecha_baja_anterior, motivo_baja_anterior, precio_compra, gastos_previos,
             origen_anterior, fecha_ingreso_anterior)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
          [id, f.id_res, f.peso, f.precio, f.gasto, f.neto, r.estado, r.id_dueno, r.fecha_baja, r.motivo_baja, f.precio_compra, f.gastos_previos,
           r.origen, r.fecha_ingreso]
        );
        if (tipo === 'asociado') {
          // Pasa al comprador: sigue activa, ahora con nuevo dueño (pastando en la finca del vendedor hasta moverla)
          // Para el comprador es una res comprada: su precio de compra es el de esta venta
          await tx(
            `UPDATE public.reses SET id_propietario = $2, peso_actual = COALESCE($3, peso_actual),
                    origen = 'comprada', precio_compra = $4, fecha_ingreso = $5, actualizado_en = now()
             WHERE id_res = $1`,
            [f.id_res, idComprador, f.peso, f.precio, fecha]
          );
        } else {
          await tx(
            `UPDATE public.reses SET estado = 'vendida', fecha_baja = $2, motivo_baja = $3, id_potrero = NULL,
                    peso_actual = COALESCE($4, peso_actual), actualizado_en = now()
             WHERE id_res = $1`,
            [f.id_res, fecha, `Venta #${id} a ${compradorNombre}`.slice(0, 300), f.peso]
          );
        }
      }
      return id;
    });

    enSegundoPlano(() => avisarVenta(idVenta, req.userId));
    auditar(req, 'VENTA_RESES', `Venta #${idVenta}: ${calc.filas.length} res(es) a ${compradorNombre} (${tipo}) por ${calc.neto} neto, ${formaPago}`);
    return res.status(201).json({
      message: tipo === 'asociado'
        ? `Venta #${idVenta} registrada: ${calc.filas.length} res(es) pasaron a ${compradorNombre}.`
        : `Venta #${idVenta} registrada: ${calc.filas.length} res(es) quedaron como vendidas.`,
      id_venta: idVenta
    });
  } catch (error) {
    next(error);
  }
};

/** Ventas visibles: las propias (como vendedor o comprador); capítulo: las de sus asociados. */
function condicionVentas(req, params) {
  const { esGlobal, idCapitulo } = resolverScope(req);
  if (esGlobal) return 'TRUE';
  // "Mis …" = solo datos propios: ningún rol (asociado, adm, tesorero…) ve datos ajenos.
  params.push(req.userId);
  return `(v.id_vendedor = $${params.length} OR v.id_comprador = $${params.length} OR v.creado_por = $${params.length})`;
}

const SELECT_VENTA = `
  SELECT v.id_venta, to_char(v.fecha, 'YYYY-MM-DD') AS fecha, v.id_vendedor, v.comprador_tipo, v.id_comprador,
         v.comprador_nombre, v.comprador_documento, v.comprador_telefono, v.modalidad, v.precio_kg::float AS precio_kg,
         v.total_reses, v.total_kg::float AS total_kg, v.total_bruto::float AS total_bruto, v.gastos,
         v.total_gastos::float AS total_gastos, v.total_neto::float AS total_neto, v.forma_pago,
         to_char(v.fecha_vencimiento, 'YYYY-MM-DD') AS fecha_vencimiento, v.saldo::float AS saldo,
         v.guia_movilizacion, v.notas, v.estado, v.motivo_anulacion, v.creado_en, v.tipo, v.id_finca, v.liquidacion,
         fv.nombre_finca AS nombre_finca_venta,
         TRIM(CONCAT(uv.nombre, ' ', COALESCE(uv.apellidos, ''))) AS nombre_vendedor
  FROM public.ventas v
  LEFT JOIN public.usuarios uv ON uv."idUsuario" = v.id_vendedor
  LEFT JOIN public.fincas fv ON fv.id_finca = v.id_finca`;

/** GET /api/ventas — últimas 300 */
export const getVentas = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'ver'))) return res.status(403).json({ message: 'Su rol no tiene permiso para ver ventas.' });
    const params = [];
    const cond = condicionVentas(req, params);
    if (!cond) return res.status(200).json([]);
    // Filtros opcionales: ?tipo=reses|productos y ?finca_id= (ventas de productos de una finca)
    let extra = '';
    if (['reses', 'productos', 'cerdos', 'aves'].includes(req.query.tipo)) { params.push(req.query.tipo); extra += ` AND v.tipo = $${params.length}`; }
    const idFinca = entero(req.query.finca_id);
    if (idFinca) { params.push(idFinca); extra += ` AND v.id_finca = $${params.length}`; }
    const r = await query(`${SELECT_VENTA} WHERE ${cond}${extra} ORDER BY v.fecha DESC, v.id_venta DESC LIMIT 300`, params);
    return res.status(200).json(r.rows.map(v => ({ ...v, soy_comprador: Number(v.id_comprador) === Number(req.userId) })));
  } catch (error) {
    next(error);
  }
};

/** GET /api/ventas/:id — venta con sus reses (el comprador asociado no ve precio de compra). */
export const getVenta = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'ver'))) return res.status(403).json({ message: 'Su rol no tiene permiso para ver ventas.' });
    const id = entero(req.params.id);
    const params = [id];
    const cond = id ? condicionVentas(req, params) : null;
    if (!cond) return res.status(404).json({ message: 'Venta no encontrada.' });
    const v = await query(`${SELECT_VENTA} WHERE v.id_venta = $1 AND ${cond}`, params);
    const venta = v.rows[0];
    if (!venta) return res.status(404).json({ message: 'Venta no encontrada.' });
    const esComprador = Number(venta.id_comprador) === Number(req.userId);
    const reses = await query(
      `SELECT vr.id_res, vr.peso_venta::float AS peso, vr.precio::float AS precio, vr.gasto::float AS gasto, vr.neto::float AS neto,
              r.arete, r.nombre, r.sexo, r.categoria, f.nombre_finca,
              ${esComprador ? 'NULL' : 'vr.precio_compra::float'} AS precio_compra,
              ${esComprador ? 'NULL' : 'vr.gastos_previos::float'} AS gastos_previos
       FROM public.venta_reses vr JOIN public.reses r ON r.id_res = vr.id_res JOIN public.fincas f ON f.id_finca = r.id_finca
       WHERE vr.id_venta = $1 ORDER BY r.arete NULLS LAST, vr.id_res`,
      [id]
    );
    const productos = await query(
      `SELECT id_finca_producto, producto, unidad, cantidad::float AS cantidad, precio_unitario::float AS precio_unitario,
              total::float AS total, gasto::float AS gasto, neto::float AS neto
       FROM public.venta_productos WHERE id_venta = $1 ORDER BY producto`,
      [id]
    );
    // Cerdos: cada lote vendido es una línea (en cabezas)
    if (venta.tipo === 'cerdos') {
      const cerdos = await query(
        `SELECT 'Cerdos · ' || l.nombre AS producto, 'cerdos' AS unidad, cv.cabezas::float AS cantidad,
                (cv.monto / cv.cabezas)::float AS precio_unitario, cv.monto::float AS total, cv.gasto::float AS gasto,
                COALESCE(cv.neto, cv.monto - cv.gasto)::float AS neto
         FROM public.cerdos_ventas cv JOIN public.cerdos_lotes l ON l.id_lote = cv.id_lote WHERE cv.venta_id = $1`,
        [id]
      );
      productos.rows.push(...cerdos.rows);
      const det = await query(
        `SELECT modalidad, precio_lb::float AS precio_lb, SUM(peso_kg) OVER ()::float AS peso_pie_kg,
                SUM(peso_canal_kg) OVER ()::float AS peso_canal_kg, SUM(peso_salida_kg) OVER ()::float AS peso_salida_kg
         FROM public.cerdos_ventas WHERE venta_id = $1 LIMIT 1`,
        [id]
      );
      venta.cerdos_venta = det.rows[0] || null;
    }
    // Aves: cada línea vendida (aves en pie, pollos enteros o piezas por libra)
    if (venta.tipo === 'aves') {
      const av = await query(`SELECT av.clase, av.detalle, av.gasto::float AS gasto, av.monto::float AS monto, l.nombre AS lote
                               FROM public.aves_ventas av JOIN public.aves_lotes l ON l.id_lote = av.id_lote WHERE av.venta_id = $1`, [id]);
      for (const a of av.rows) {
        for (const d of a.detalle || []) {
          const porPieza = d.modalidad === 'pollo' || d.modalidad === 'ave';
          const cantidad = porPieza ? (d.pollos || d.aves || 0) : Number(d.lb) || 0;
          const parteGasto = a.monto ? Math.round((a.gasto * d.total / a.monto) * 100) / 100 : 0;
          productos.rows.push({
            producto: `${d.nombre}${d.producto === 'entero' || d.producto === 'en_pie' ? '' : ' (pieza)'} · ${a.lote}`,
            unidad: porPieza ? (d.producto === 'en_pie' ? 'aves' : 'pollos') : 'lb', cantidad, precio_unitario: Number(d.precio) || 0,
            total: Number(d.total) || 0, gasto: parteGasto, neto: Math.round(((Number(d.total) || 0) - parteGasto) * 100) / 100
          });
        }
      }
    }
    return res.status(200).json({ ...venta, soy_comprador: esComprador, reses: reses.rows, productos: productos.rows });
  } catch (error) {
    next(error);
  }
};

/**
 * POST /api/ventas/:id/anular { motivo } — devuelve las reses a como estaban.
 * Si la res ya cambió después (el comprador la movió de dueño, la vendió o la dio de baja), no se puede.
 */
export const anularVenta = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: 'Su rol no tiene permiso para anular ventas.' });
    const id = entero(req.params.id);
    const v = id ? await query('SELECT id_venta, estado, comprador_tipo, id_comprador, id_vendedor, creado_por FROM public.ventas WHERE id_venta = $1', [id]) : { rows: [] };
    const venta = v.rows[0];
    if (!venta) return res.status(404).json({ message: 'Venta no encontrada.' });
    const esGlobal = resolverScope(req).esGlobal;
    if (!esGlobal && Number(venta.creado_por) !== Number(req.userId) && Number(venta.id_vendedor) !== Number(req.userId)) {
      return res.status(403).json({ message: 'Solo el vendedor puede anular la venta.' });
    }
    if (venta.estado === 'anulada') return res.status(409).json({ message: 'La venta ya está anulada.' });
    const nAbonos = await abonosActivos(query, id);
    if (nAbonos) return res.status(409).json({ message: `La venta tiene ${nAbonos} abono(s) registrado(s); anúlelos primero.` });

    const detalle = await query(
      `SELECT vr.*, r.estado AS estado_actual, r.id_propietario AS dueno_actual, r.arete,
              EXISTS (SELECT 1 FROM public.venta_reses x JOIN public.ventas y ON y.id_venta = x.id_venta
                      WHERE x.id_res = vr.id_res AND y.estado = 'activa' AND y.id_venta > vr.id_venta) AS vendida_despues
       FROM public.venta_reses vr JOIN public.reses r ON r.id_res = vr.id_res WHERE vr.id_venta = $1`,
      [id]
    );
    for (const d of detalle.rows) {
      const nombre = d.arete || `#${d.id_res}`;
      if (d.vendida_despues) return res.status(409).json({ message: `La res ${nombre} se volvió a vender después; anule primero esa venta.` });
      if (venta.comprador_tipo === 'asociado') {
        if (Number(d.dueno_actual) !== Number(venta.id_comprador) || d.estado_actual !== 'activa') {
          return res.status(409).json({ message: `La res ${nombre} ya no está activa con el comprador; no se puede anular la venta.` });
        }
      } else if (d.estado_actual !== 'vendida') {
        return res.status(409).json({ message: `La res ${nombre} cambió de estado después de la venta; corríjala antes de anular.` });
      }
    }

    const motivo = textoCorto(req.body?.motivo, 300);
    let entregas = 0;
    let cerdos = 0;
    let aves = 0;
    await withTransaction(async (tx) => {
      // Venta de cerdos: se borra la salida del lote y los cerdos vuelven a él (se reabre si estaba cerrado)
      const cv = await tx('DELETE FROM public.cerdos_ventas WHERE venta_id = $1 RETURNING id_lote, cabezas', [id]);
      for (const x of cv.rows) {
        cerdos += Number(x.cabezas);
        await tx(`UPDATE public.cerdos_lotes SET estado = 'activo', actualizado_en = now() WHERE id_lote = $1`, [x.id_lote]);
      }
      // Venta de aves: se borra la venta del lote y lo vendido vuelve (aves vivas o el congelador); el lote se reabre
      const av = await tx('DELETE FROM public.aves_ventas WHERE venta_id = $1 RETURNING id_lote, aves, pollos, peso_lb', [id]);
      if (av.rowCount) await tx("DELETE FROM public.aves_congelador WHERE venta_id = $1 AND tipo = 'venta'", [id]);
      for (const x of av.rows) {
        aves += Number(x.aves) || Number(x.pollos) || 1;
        await tx(`UPDATE public.aves_lotes SET estado = 'activo', actualizado_en = now() WHERE id_lote = $1`, [x.id_lote]);
      }
      for (const d of detalle.rows) {
        await tx(
          `UPDATE public.reses SET estado = $2, id_propietario = $3, fecha_baja = $4, motivo_baja = $5, actualizado_en = now()
           WHERE id_res = $1`,
          [d.id_res, d.estado_anterior, d.id_propietario_anterior, d.fecha_baja_anterior, d.motivo_baja_anterior]
        );
        // Transferencia a asociado: vuelven el origen, precio de compra y fecha de ingreso del vendedor
        if (venta.comprador_tipo === 'asociado' && d.origen_anterior) {
          await tx(
            'UPDATE public.reses SET origen = $2, precio_compra = $3, fecha_ingreso = $4 WHERE id_res = $1',
            [d.id_res, d.origen_anterior, d.precio_compra, d.fecha_ingreso_anterior]
          );
        }
      }
      // Pago de entregas a una planta: la leche ya se entregó, así que vuelve a quedar por cobrar (no a la existencia)
      entregas = (await tx('UPDATE public.produccion_entregas SET id_venta = NULL WHERE id_venta = $1', [id])).rowCount;
      // Venta de productos: la cantidad vuelve a la existencia
      if (!entregas && !cerdos && !aves) await tx(
        `UPDATE public.finca_productos fp SET stock = fp.stock + vp.cantidad, actualizado_en = now()
         FROM public.venta_productos vp WHERE vp.id_venta = $1 AND vp.id_finca_producto = fp.id`,
        [id]
      );
      await tx(
        `UPDATE public.ventas SET estado = 'anulada', saldo = 0, comprobante = NULL, motivo_anulacion = $2, anulado_por = $3, anulado_en = now() WHERE id_venta = $1`,
        [id, motivo, req.userId]
      );
    });
    enSegundoPlano(() => avisarVentaAnulada(id, req.userId));
    auditar(req, 'VENTA_ANULADA', `Venta #${id} anulada${motivo ? ': ' + motivo : ''}`);
    return res.status(200).json({ message: detalle.rowCount
      ? `Venta #${id} anulada: ${detalle.rowCount} res(es) volvieron a su dueño como activas.`
      : cerdos
        ? `Venta #${id} anulada: ${cerdos} cerdo(s) volvieron a su lote.`
      : aves
        ? `Venta #${id} anulada: lo vendido volvió al lote de aves.`
      : entregas
        ? `Venta #${id} anulada: ${entregas} entrega(s) volvieron a quedar por cobrar.`
        : `Venta #${id} anulada: los productos volvieron a la existencia.` });
  } catch (error) {
    next(error);
  }
};
