import { randomUUID } from 'node:crypto';
import { query, withTransaction } from '../db.js';
import { registrarAuditoria } from '../security/auditoria.service.js';
import { tipoGastoValido } from '../helpers/tipos-gasto.js';
import { repartirExacto } from '../helpers/reparto.helper.js';
import { cicloDeFecha, costosDeProductos } from '../helpers/costo-produccion.helper.js';

/**
 * Gastos de producción (cultivos, leche, huevos…) por ciclo o siembra.
 *  - Cada producto de la finca (finca_productos) tiene ciclos; solo uno abierto a la vez.
 *  - El gasto se anota al ciclo abierto. Si el producto aún no tiene ciclos, el primero
 *    se crea solo con las fechas de la producción.
 *  - Un gasto puede repartirse entre varios productos de la finca (por hectáreas, o en
 *    partes iguales si a alguno le falta el área); las partes comparten "grupo".
 * Son datos privados: solo el dueño de la finca o su propietario legal los ve
 * (ni el capítulo ni el superadmin).
 */

const auditar = (req, evento, descripcion) =>
  registrarAuditoria({ idUsuario: req.userId, evento, descripcion, ip: req.ip, userAgent: req.headers['user-agent'] }).catch(() => {});

// Los tipos de gasto válidos viven en public.tipos_gasto (ámbito 'produccion'); ver helpers/tipos-gasto.js

const entero = (v) => {
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};
const textoCorto = (v, max) => {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
};
const r2 = (n) => Math.round(Number(n) * 100) / 100;
const hoyISO = () => new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10);
const fechaValida = (v) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
};
const fallo = (status, message) => Object.assign(new Error(message), { status });

/** Error controlado → su mensaje; cualquier otro sigue al manejador general. */
const responderError = (error, res, next) => {
  if (error?.status) return res.status(error.status).json({ message: error.message });
  // Dos pantallas abriendo un ciclo a la vez
  if (error?.code === '23505') return res.status(409).json({ message: 'Ese producto ya tiene un ciclo abierto. Actualice la pantalla.' });
  return next(error);
};

const MIA = (p) => `(f.id_propietario = $${p} OR f.id_propietario_legal = $${p})`;

const SELECT_PRODUCTO = `
  SELECT fp.id, fp.finca_id, fp.activo, fp.area_produccion::float AS area,
         to_char(fp.desde, 'YYYY-MM-DD') AS desde, to_char(fp.hasta, 'YYYY-MM-DD') AS hasta,
         COALESCE(cp.nombre, c.nombre, 'Producto') AS producto, COALESCE(u.abrev, u.nombre) AS unidad
  FROM public.finca_productos fp
  JOIN public.fincas f ON f.id_finca = fp.finca_id
  LEFT JOIN public.categorias c ON c.id = fp.categoria_producto
  LEFT JOIN public.catalogo_productos cp ON cp.id = COALESCE(fp.subproducto_id, fp.producto_id)
  LEFT JOIN public.unidades_medida u ON u.id = cp.unidad_medida_id`;

async function productoMio(req, idFP) {
  if (!idFP) return null;
  const r = await query(`${SELECT_PRODUCTO} WHERE fp.id = $1 AND ${MIA(2)}`, [idFP, req.userId]);
  return r.rows[0] || null;
}

async function cicloMio(req, idCiclo) {
  if (!idCiclo) return null;
  const r = await query(
    `SELECT pc.id_ciclo, pc.id_finca_producto, pc.nombre, pc.estado,
            to_char(pc.desde, 'YYYY-MM-DD') AS desde, to_char(pc.hasta, 'YYYY-MM-DD') AS hasta
     FROM public.produccion_ciclos pc
     JOIN public.finca_productos fp ON fp.id = pc.id_finca_producto
     JOIN public.fincas f ON f.id_finca = fp.finca_id
     WHERE pc.id_ciclo = $1 AND ${MIA(2)}`,
    [idCiclo, req.userId]
  );
  return r.rows[0] || null;
}

async function gastoMio(req, idGasto) {
  if (!idGasto) return null;
  const r = await query(
    `SELECT g.id_gasto, g.id_ciclo, g.grupo, g.tipo, g.monto::float AS monto, pc.estado AS estado_ciclo
     FROM public.produccion_gastos g
     JOIN public.produccion_ciclos pc ON pc.id_ciclo = g.id_ciclo
     JOIN public.finca_productos fp ON fp.id = pc.id_finca_producto
     JOIN public.fincas f ON f.id_finca = fp.finca_id
     WHERE g.id_gasto = $1 AND ${MIA(2)}`,
    [idGasto, req.userId]
  );
  return r.rows[0] || null;
}

/** Valida los datos del gasto. Devuelve { datos } o { error }. */
function normalizarGasto(body) {
  const d = {
    fecha: body.fecha ? String(body.fecha).slice(0, 10) : hoyISO(),
    tipo: String(body.tipo || '').trim().toLowerCase(),
    descripcion: textoCorto(body.descripcion, 200),
    cantidad: body.cantidad === '' || body.cantidad == null ? null : r2(body.cantidad),
    unidad: textoCorto(body.unidad, 20),
    monto: r2(body.monto),
    proveedor: textoCorto(body.proveedor, 120),
    notas: textoCorto(body.notas, 1000),
    trabajo_propio: body.trabajo_propio === true,
    anios: body.anios === '' || body.anios == null ? 1 : Number(body.anios),
    hectareas: body.hectareas === '' || body.hectareas == null ? null : r2(body.hectareas)
  };
  if (!fechaValida(d.fecha)) return { error: 'La fecha no es válida.' };
  if (d.fecha > hoyISO()) return { error: 'La fecha no puede ser futura.' };
  if (!d.tipo) return { error: 'Seleccione el tipo de gasto.' };
  if (!(d.monto > 0) || d.monto > 999999999) return { error: 'Indique un monto mayor que 0.' };
  if (d.cantidad !== null && (!Number.isFinite(d.cantidad) || d.cantidad < 0 || d.cantidad > 99999999)) return { error: 'La cantidad no es válida.' };
  if (!Number.isInteger(d.anios) || d.anios < 1 || d.anios > 30) return { error: 'El gasto se puede repartir entre 1 y 30 cosechas.' };
  if (d.hectareas !== null && (!Number.isFinite(d.hectareas) || d.hectareas <= 0 || d.hectareas > 100000)) return { error: 'Las hectáreas no son válidas.' };
  return { datos: d };
}

/**
 * Ciclo abierto del producto (bloquea el producto para que no se creen dos a la vez).
 * Si nunca ha tenido ciclos, crea el primero con las fechas de la producción.
 */
async function cicloAbiertoTx(tx, producto, fechaGasto, idUsuario) {
  await tx('SELECT id FROM public.finca_productos WHERE id = $1 FOR UPDATE', [producto.id]);
  const r = await tx('SELECT id_ciclo, estado FROM public.produccion_ciclos WHERE id_finca_producto = $1', [producto.id]);
  const abierto = r.rows.find(c => c.estado === 'abierto');
  if (abierto) return abierto.id_ciclo;
  if (r.rows.length) throw fallo(409, `${producto.producto} no tiene un ciclo abierto. Abra un ciclo nuevo para anotar gastos.`);
  const desde = producto.desde || fechaGasto;
  const hasta = producto.hasta && producto.hasta >= desde ? producto.hasta : null;
  const ins = await tx(
    'INSERT INTO public.produccion_ciclos (id_finca_producto, desde, hasta, creado_por) VALUES ($1, $2, $3, $4) RETURNING id_ciclo',
    [producto.id, desde, hasta, idUsuario]
  );
  return ins.rows[0].id_ciclo;
}

/** GET /api/produccion-gastos/resumen?finca_id= — gastado en el ciclo abierto de cada producto */
export const getResumen = async (req, res, next) => {
  try {
    const idFinca = entero(req.query.finca_id);
    const f = idFinca ? await query(`SELECT 1 FROM public.fincas f WHERE f.id_finca = $1 AND ${MIA(2)}`, [idFinca, req.userId]) : { rowCount: 0 };
    if (!f.rowCount) return res.status(200).json({ propia: false, productos: [] });
    const r = await query(
      `SELECT fp.id AS id_finca_producto, pc.id_ciclo, pc.nombre,
              to_char(pc.desde, 'YYYY-MM-DD') AS desde, to_char(pc.hasta, 'YYYY-MM-DD') AS hasta,
              COALESCE(SUM(g.monto), 0)::float AS total, COUNT(g.id_gasto)::int AS cantidad
       FROM public.finca_productos fp
       JOIN public.produccion_ciclos pc ON pc.id_finca_producto = fp.id AND pc.estado = 'abierto'
       LEFT JOIN public.produccion_gastos g ON g.id_ciclo = pc.id_ciclo
       WHERE fp.finca_id = $1
       GROUP BY fp.id, pc.id_ciclo`,
      [idFinca]
    );
    return res.status(200).json({ propia: true, productos: r.rows });
  } catch (error) {
    next(error);
  }
};

/** GET /api/produccion-gastos/producto/:id — ciclos del producto y sus gastos */
export const getGastosProducto = async (req, res, next) => {
  try {
    const p = await productoMio(req, entero(req.params.id));
    if (!p) return res.status(404).json({ message: 'Producto no encontrado o no es suyo.' });
    const [ciclos, gastos, otros, costos] = await Promise.all([
      query(
        `SELECT id_ciclo, nombre, estado, to_char(desde, 'YYYY-MM-DD') AS desde, to_char(hasta, 'YYYY-MM-DD') AS hasta,
                cosecha_esperada::float AS cosecha_esperada
         FROM public.produccion_ciclos WHERE id_finca_producto = $1
         ORDER BY (estado = 'abierto') DESC, desde DESC, id_ciclo DESC`,
        [p.id]
      ),
      query(
        `SELECT g.id_gasto, g.id_ciclo, to_char(g.fecha, 'YYYY-MM-DD') AS fecha, g.tipo, g.descripcion, g.cantidad::float AS cantidad,
                g.unidad, g.monto::float AS monto, g.proveedor, g.notas, g.trabajo_propio, g.anios, g.grupo, g.monto_total::float AS monto_total,
                g.hectareas::float AS hectareas
         FROM public.produccion_gastos g JOIN public.produccion_ciclos pc ON pc.id_ciclo = g.id_ciclo
         WHERE pc.id_finca_producto = $1
         ORDER BY g.fecha DESC, g.id_gasto DESC`,
        [p.id]
      ),
      query(`${SELECT_PRODUCTO} WHERE fp.finca_id = $1 AND fp.id <> $2 AND fp.activo = true ORDER BY producto`, [p.finca_id, p.id]),
      costosDeProductos([p.id])
    ]);
    const costo = costos.get(Number(p.id));
    return res.status(200).json({
      producto: p, antes_de_ciclos: costo?.antes_de_ciclos || 0,
      ciclos: ciclos.rows.map(c => ({ ...c, ...costo?.ciclos.get(String(c.id_ciclo)) })), gastos: gastos.rows, otros: otros.rows
    });
  } catch (error) {
    next(error);
  }
};

/** POST /api/produccion-gastos/producto/:id { fecha, tipo, monto, …, repartir_con: [idFincaProducto] } */
export const crearGasto = async (req, res, next) => {
  try {
    const p = await productoMio(req, entero(req.params.id));
    if (!p) return res.status(404).json({ message: 'Producto no encontrado o no es suyo.' });
    const { datos: d, error } = normalizarGasto(req.body || {});
    if (error) return res.status(400).json({ message: error });
    if (!(await tipoGastoValido('produccion', d.tipo))) return res.status(400).json({ message: 'Seleccione el tipo de gasto.' });

    const ids = [...new Set((Array.isArray(req.body.repartir_con) ? req.body.repartir_con : []).map(entero))].filter(i => i && i !== Number(p.id));
    if (ids.length > 50) return res.status(400).json({ message: 'Demasiados productos para repartir.' });
    let productos = [p];
    if (ids.length) {
      const r = await query(`${SELECT_PRODUCTO} WHERE fp.id = ANY($1::int[]) AND fp.finca_id = $2 AND fp.activo = true AND ${MIA(3)}`, [ids, p.finca_id, req.userId]);
      if (r.rows.length !== ids.length) return res.status(400).json({ message: 'Algún producto para repartir no está activo o no es de esta finca.' });
      productos = [p, ...r.rows];
    }
    const porArea = productos.every(x => x.area > 0);
    const pesos = productos.map(x => (porArea ? x.area : 1));
    const montos = repartirExacto(d.monto, pesos);
    if (montos.some(m => !(m > 0))) return res.status(400).json({ message: 'El monto es muy pequeño para repartirlo entre esos productos.' });
    const cantidades = d.cantidad != null ? repartirExacto(d.cantidad, pesos) : null;
    const hectareas = d.hectareas != null ? repartirExacto(d.hectareas, pesos) : null;
    if (productos.length === 1 && d.hectareas != null && p.area > 0 && d.hectareas > Number(p.area)) {
      return res.status(400).json({ message: `Este cultivo tiene ${Number(p.area)} ha: el gasto no puede aplicarse a más hectáreas.` });
    }
    const grupo = productos.length > 1 ? randomUUID() : null;

    await withTransaction(async (tx) => {
      // Siempre en el mismo orden, para que dos registros a la vez no se bloqueen entre sí
      const orden = productos.map((x, i) => i).sort((a, b) => Number(productos[a].id) - Number(productos[b].id));
      for (const i of orden) {
        const idCiclo = await cicloAbiertoTx(tx, productos[i], d.fecha, req.userId);
        await tx(
          `INSERT INTO public.produccion_gastos
             (id_ciclo, fecha, tipo, descripcion, cantidad, unidad, monto, proveedor, notas, trabajo_propio, anios, grupo, monto_total, creado_por, hectareas)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
          [idCiclo, d.fecha, d.tipo, d.descripcion, cantidades ? cantidades[i] : null, d.unidad, montos[i], d.proveedor, d.notas,
           d.trabajo_propio, d.anios, grupo, grupo ? d.monto : null, req.userId, hectareas ? hectareas[i] : null]
        );
      }
    });
    auditar(req, 'PRODUCCION_GASTO', `${productos.map(x => x.producto).join(', ')}: ${d.tipo} (${d.fecha})`);
    return res.status(201).json({ message: grupo ? `Gasto repartido entre ${productos.length} productos.` : 'Gasto registrado.' });
  } catch (error) {
    return responderError(error, res, next);
  }
};

/** PUT /api/produccion-gastos/:id — corrige un gasto (los repartidos se eliminan y se anotan de nuevo) */
export const editarGasto = async (req, res, next) => {
  try {
    const g = await gastoMio(req, entero(req.params.id));
    if (!g) return res.status(404).json({ message: 'Gasto no encontrado.' });
    if (g.grupo) return res.status(409).json({ message: 'Este gasto está repartido entre varios productos. Elimínelo y anótelo de nuevo.' });
    if (g.estado_ciclo !== 'abierto') return res.status(409).json({ message: 'El ciclo está cerrado. Reábralo para corregir sus gastos.' });
    const { datos: d, error } = normalizarGasto(req.body || {});
    if (error) return res.status(400).json({ message: error });
    if (!(await tipoGastoValido('produccion', d.tipo, g.tipo))) return res.status(400).json({ message: 'Seleccione el tipo de gasto.' });
    await query(
      `UPDATE public.produccion_gastos
       SET fecha = $2, tipo = $3, descripcion = $4, cantidad = $5, unidad = $6, monto = $7, proveedor = $8, notas = $9,
           trabajo_propio = $10, anios = $11, hectareas = $12, actualizado_en = now()
       WHERE id_gasto = $1`,
      [g.id_gasto, d.fecha, d.tipo, d.descripcion, d.cantidad, d.unidad, d.monto, d.proveedor, d.notas, d.trabajo_propio, d.anios, d.hectareas]
    );
    auditar(req, 'PRODUCCION_GASTO_EDITADO', `Gasto #${g.id_gasto}`);
    return res.status(200).json({ message: 'Gasto corregido.' });
  } catch (error) {
    return responderError(error, res, next);
  }
};

/** DELETE /api/produccion-gastos/:id — si está repartido, quita todas sus partes */
export const eliminarGasto = async (req, res, next) => {
  try {
    const g = await gastoMio(req, entero(req.params.id));
    if (!g) return res.status(404).json({ message: 'Gasto no encontrado.' });
    const cerrado = g.grupo
      ? (await query(
          `SELECT 1 FROM public.produccion_gastos x JOIN public.produccion_ciclos pc ON pc.id_ciclo = x.id_ciclo
           WHERE x.grupo = $1 AND pc.estado <> 'abierto' LIMIT 1`, [g.grupo])).rowCount > 0
      : g.estado_ciclo !== 'abierto';
    if (cerrado) return res.status(409).json({ message: g.grupo ? 'Una parte de este gasto está en un ciclo cerrado. Reábralo para poder eliminarlo.' : 'El ciclo está cerrado. Reábralo para eliminar sus gastos.' });
    const del = g.grupo
      ? await query('DELETE FROM public.produccion_gastos WHERE grupo = $1', [g.grupo])
      : await query('DELETE FROM public.produccion_gastos WHERE id_gasto = $1', [g.id_gasto]);
    auditar(req, 'PRODUCCION_GASTO_ELIMINADO', `Gasto #${g.id_gasto}${g.grupo ? ` y sus ${del.rowCount} partes` : ''}`);
    return res.status(200).json({ message: g.grupo ? `Gasto eliminado de los ${del.rowCount} productos.` : 'Gasto eliminado.' });
  } catch (error) {
    return responderError(error, res, next);
  }
};

/** Fechas y nombre de un ciclo. Devuelve { datos } o { error }. */
function normalizarCiclo(body) {
  const d = {
    nombre: textoCorto(body.nombre, 80),
    desde: String(body.desde || '').slice(0, 10),
    hasta: body.hasta ? String(body.hasta).slice(0, 10) : null,
    esperada: body.cosecha_esperada === '' || body.cosecha_esperada == null ? null : r2(body.cosecha_esperada)
  };
  if (!fechaValida(d.desde)) return { error: 'Indique la fecha de inicio del ciclo.' };
  if (d.hasta && !fechaValida(d.hasta)) return { error: 'La fecha final no es válida.' };
  if (d.hasta && d.hasta < d.desde) return { error: 'La fecha final no puede ser antes del inicio.' };
  if (d.esperada !== null && (!(d.esperada > 0) || d.esperada > 99999999)) return { error: 'La cosecha esperada debe ser mayor que 0.' };
  return { datos: d };
}

/** Ciclo cerrado del mismo producto dentro del cual caería la fecha de inicio (su cosecha ya está contada). */
async function chocaConCerrado(idFP, desde, idCiclo = null) {
  const r = await query(
    `SELECT to_char(hasta, 'DD/MM/YYYY') AS hasta FROM public.produccion_ciclos
     WHERE id_finca_producto = $1 AND estado = 'cerrado' AND desde <= $2::date AND hasta > $2::date
       AND ($3::bigint IS NULL OR id_ciclo <> $3) LIMIT 1`,
    [idFP, desde, idCiclo]
  );
  return r.rows[0] ? `Hay un ciclo cerrado que llega hasta el ${r.rows[0].hasta}. El nuevo debe empezar ese día o después.` : null;
}

/** POST /api/produccion-gastos/producto/:id/ciclos { nombre, desde, hasta, cosecha_esperada } */
export const crearCiclo = async (req, res, next) => {
  try {
    const p = await productoMio(req, entero(req.params.id));
    if (!p) return res.status(404).json({ message: 'Producto no encontrado o no es suyo.' });
    const { datos: d, error } = normalizarCiclo(req.body || {});
    if (error) return res.status(400).json({ message: error });
    const abierto = await query("SELECT 1 FROM public.produccion_ciclos WHERE id_finca_producto = $1 AND estado = 'abierto'", [p.id]);
    if (abierto.rowCount) return res.status(409).json({ message: 'Cierre el ciclo actual antes de abrir otro.' });
    const choque = await chocaConCerrado(p.id, d.desde);
    if (choque) return res.status(409).json({ message: choque });
    const ins = await query(
      'INSERT INTO public.produccion_ciclos (id_finca_producto, nombre, desde, hasta, cosecha_esperada, creado_por) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id_ciclo',
      [p.id, d.nombre, d.desde, d.hasta, d.esperada, req.userId]
    );
    auditar(req, 'PRODUCCION_CICLO', `${p.producto}: ciclo #${ins.rows[0].id_ciclo} abierto`);
    return res.status(201).json({ message: 'Ciclo abierto.', id_ciclo: ins.rows[0].id_ciclo });
  } catch (error) {
    return responderError(error, res, next);
  }
};

/** PUT /api/produccion-gastos/ciclos/:id { nombre, desde, hasta, cosecha_esperada } — cerrado: solo el nombre */
export const editarCiclo = async (req, res, next) => {
  try {
    const c = await cicloMio(req, entero(req.params.id));
    if (!c) return res.status(404).json({ message: 'Ciclo no encontrado.' });
    const { datos: d, error } = normalizarCiclo(req.body || {});
    if (error) return res.status(400).json({ message: error });
    if (c.estado !== 'abierto') {
      if (d.desde !== c.desde || d.hasta !== c.hasta) return res.status(409).json({ message: 'El ciclo está cerrado. Reábralo para cambiar sus fechas.' });
      await query('UPDATE public.produccion_ciclos SET nombre = $2 WHERE id_ciclo = $1', [c.id_ciclo, d.nombre]);
      return res.status(200).json({ message: 'Ciclo actualizado.' });
    }
    const choque = await chocaConCerrado(c.id_finca_producto, d.desde, c.id_ciclo);
    if (choque) return res.status(409).json({ message: choque });
    await query('UPDATE public.produccion_ciclos SET nombre = $2, desde = $3, hasta = $4, cosecha_esperada = $5 WHERE id_ciclo = $1', [c.id_ciclo, d.nombre, d.desde, d.hasta, d.esperada]);
    return res.status(200).json({ message: 'Ciclo actualizado.' });
  } catch (error) {
    return responderError(error, res, next);
  }
};

/** POST /api/produccion-gastos/ciclos/:id/cerrar — deja de recibir gastos; la fecha final queda a más tardar hoy */
export const cerrarCiclo = async (req, res, next) => {
  try {
    const c = await cicloMio(req, entero(req.params.id));
    if (!c) return res.status(404).json({ message: 'Ciclo no encontrado.' });
    if (c.estado !== 'abierto') return res.status(409).json({ message: 'El ciclo ya está cerrado.' });
    const hoy = hoyISO();
    if (c.desde > hoy) return res.status(400).json({ message: 'El ciclo aún no comienza. Corrija su fecha de inicio o elimínelo.' });
    // Termina en la fecha prevista, o en la de su última cosecha si fue después
    await withTransaction(async (tx) => {
      await tx('SELECT id FROM public.finca_productos WHERE id = $1 FOR UPDATE', [c.id_finca_producto]);
      const ciclos = await tx(
        `SELECT id_ciclo, estado, to_char(desde, 'YYYY-MM-DD') AS desde, to_char(hasta, 'YYYY-MM-DD') AS hasta
         FROM public.produccion_ciclos WHERE id_finca_producto = $1 ORDER BY desde, id_ciclo`, [c.id_finca_producto]);
      const regs = await tx(
        `SELECT id, to_char(fecha, 'YYYY-MM-DD') AS fecha FROM public.produccion_registros
         WHERE id_finca_producto = $1 AND NOT demo AND id_ciclo IS NULL ORDER BY fecha`, [c.id_finca_producto]);
      const suyos = regs.rows.filter(r => String(cicloDeFecha(ciclos.rows, r.fecha)?.id_ciclo) === String(c.id_ciclo));
      let hasta = c.hasta && c.hasta < hoy ? c.hasta : hoy;
      const ultima = suyos.at(-1)?.fecha;
      if (ultima > hasta) hasta = ultima;
      if (suyos.length) await tx('UPDATE public.produccion_registros SET id_ciclo = $1 WHERE id = ANY($2::bigint[])', [c.id_ciclo, suyos.map(r => r.id)]);
      await tx("UPDATE public.produccion_ciclos SET estado = 'cerrado', hasta = $2, cerrado_en = now() WHERE id_ciclo = $1", [c.id_ciclo, hasta]);
    });
    auditar(req, 'PRODUCCION_CICLO', `Ciclo #${c.id_ciclo} cerrado`);
    return res.status(200).json({ message: 'Ciclo cerrado.' });
  } catch (error) {
    return responderError(error, res, next);
  }
};

/** POST /api/produccion-gastos/ciclos/:id/reabrir */
export const reabrirCiclo = async (req, res, next) => {
  try {
    const c = await cicloMio(req, entero(req.params.id));
    if (!c) return res.status(404).json({ message: 'Ciclo no encontrado.' });
    if (c.estado === 'abierto') return res.status(409).json({ message: 'El ciclo ya está abierto.' });
    await withTransaction(async (tx) => {
      await tx("UPDATE public.produccion_ciclos SET estado = 'abierto', cerrado_en = NULL WHERE id_ciclo = $1", [c.id_ciclo]);
      await tx('UPDATE public.produccion_registros SET id_ciclo = NULL WHERE id_ciclo = $1', [c.id_ciclo]);
    });
    auditar(req, 'PRODUCCION_CICLO', `Ciclo #${c.id_ciclo} reabierto`);
    return res.status(200).json({ message: 'Ciclo reabierto.' });
  } catch (error) {
    if (error?.code === '23505') return res.status(409).json({ message: 'Hay otro ciclo abierto. Ciérrelo antes de reabrir este.' });
    return responderError(error, res, next);
  }
};

/** DELETE /api/produccion-gastos/ciclos/:id — solo si no tiene gastos */
export const eliminarCiclo = async (req, res, next) => {
  try {
    const c = await cicloMio(req, entero(req.params.id));
    if (!c) return res.status(404).json({ message: 'Ciclo no encontrado.' });
    const del = await query(
      `DELETE FROM public.produccion_ciclos pc WHERE pc.id_ciclo = $1
         AND NOT EXISTS (SELECT 1 FROM public.produccion_gastos g WHERE g.id_ciclo = pc.id_ciclo)`,
      [c.id_ciclo]
    );
    if (!del.rowCount) return res.status(409).json({ message: 'El ciclo tiene gastos. Elimínelos primero.' });
    auditar(req, 'PRODUCCION_CICLO', `Ciclo #${c.id_ciclo} eliminado`);
    return res.status(200).json({ message: 'Ciclo eliminado.' });
  } catch (error) {
    return responderError(error, res, next);
  }
};
