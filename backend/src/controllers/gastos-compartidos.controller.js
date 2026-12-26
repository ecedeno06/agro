import { query, withTransaction } from '../db.js';
import { resolverScope } from '../security/scope.helper.js';
import { registrarAuditoria } from '../security/auditoria.service.js';
import { tienePermiso, resAccesible, condicionRes } from './reses.controller.js';
import { tipoGastoValido } from '../helpers/tipos-gasto.js';
import { MSG_RETIRO, esTipoSalud, leerDiasRetiro } from '../helpers/leche-retiro.js';
import { calcularReparto, METODOS_REPARTO } from '../helpers/reparto.helper.js';
import { enSegundoPlano } from '../notificaciones/notificaciones.service.js';
import { avisarGastoCompartido } from '../notificaciones/eventos.js';

/**
 * Gastos compartidos: una compra (alimento, vacunas, transporte...) que se
 * reparte entre varias reses en partes iguales, por peso o por unidad animal.
 * La compra se guarda una vez; cada res recibe su parte en res_gastos con
 * id_compra. Anular la compra quita todas las partes.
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
const hoyISO = () => {
  const d = new Date();
  return new Date(d.getTime() - 5 * 3600000).toISOString().slice(0, 10);
};
const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Reses activas que la sesión puede editar (es dueña); error si alguna no lo es. */
async function cargarReses(req, ids) {
  const unicos = [...new Set((Array.isArray(ids) ? ids : []).map(entero).filter(Boolean))];
  if (!unicos.length) return { error: 'Seleccione al menos una res.' };
  if (unicos.length > 2000) return { error: 'Demasiadas reses en un solo gasto (máximo 2000).' };
  const reses = [];
  for (const id of unicos) {
    const r = await resAccesible(req, id, 'editar');
    if (!r) return { error: `La res #${id} no existe o usted no es su dueño.` };
    if (r.estado !== 'activa') return { error: `La res ${r.arete || '#' + id} no está activa (${r.estado}).` };
    reses.push(r);
  }
  return { reses };
}

/** Valida los datos de la compra. Devuelve { datos } o { error }. */
function normalizarCompra(body) {
  const datos = {
    fecha: body.fecha ? String(body.fecha).slice(0, 10) : hoyISO(),
    tipo: String(body.tipo || '').trim().toLowerCase(),
    descripcion: textoCorto(body.descripcion, 200),
    cantidad: body.cantidad === '' || body.cantidad == null ? null : Number(body.cantidad),
    unidad: textoCorto(body.unidad, 20),
    monto: Number(body.monto_total),
    proveedor: textoCorto(body.proveedor, 120),
    notas: textoCorto(body.notas, 1000),
    metodo: String(body.metodo || 'iguales'),
    // Lechería L8: días en que la leche no se vende (solo gastos de salud)
    dias_retiro_leche: leerDiasRetiro(body.dias_retiro_leche)
  };
  if (Number.isNaN(datos.dias_retiro_leche)) return { error: MSG_RETIRO };
  if (!FECHA_RE.test(datos.fecha) || Number.isNaN(Date.parse(datos.fecha))) return { error: 'La fecha no es válida.' };
  if (datos.fecha > hoyISO()) return { error: 'La fecha no puede ser futura.' };
  if (!datos.tipo) return { error: 'Seleccione un tipo de gasto válido.' };
  if (!Number.isFinite(datos.monto) || datos.monto <= 0 || datos.monto > 9999999999) return { error: 'Indique un costo total mayor que 0.' };
  if (datos.cantidad !== null && (!Number.isFinite(datos.cantidad) || datos.cantidad < 0 || datos.cantidad > 99999999)) {
    return { error: 'La cantidad debe ser un número mayor o igual a 0.' };
  }
  if (!METODOS_REPARTO.includes(datos.metodo)) return { error: 'Forma de reparto inválida.' };
  return { datos };
}

/**
 * Crea la compra y sus partes dentro de una transacción. La usan este módulo
 * y "Mover hato" (costo de transporte). Devuelve { idCompra } o { error }.
 */
export async function crearCompraTx(tx, { reses, datos, origen = 'manual', idMovimiento = null, idUsuario }) {
  const reparto = calcularReparto(reses, { metodo: datos.metodo, monto: datos.monto, cantidad: datos.cantidad });
  if (reparto.error) return { error: reparto.error };
  const ins = await tx(
    `INSERT INTO public.gastos_compartidos
       (fecha, tipo, descripcion, cantidad, unidad, monto_total, proveedor, notas, metodo, total_reses, origen, id_movimiento, creado_por, dias_retiro_leche)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING id_compra`,
    [datos.fecha, datos.tipo, datos.descripcion, datos.cantidad, datos.unidad, datos.monto, datos.proveedor, datos.notas,
     datos.metodo, reses.length, origen, idMovimiento, idUsuario, datos.dias_retiro_leche || null]
  );
  const idCompra = ins.rows[0].id_compra;
  const nota = `Parte de la compra #${idCompra} (${reses.length} reses, ${datos.metodo === 'iguales' ? 'partes iguales' : datos.metodo === 'peso' ? 'por peso' : 'por unidad animal'})`;
  for (const f of reparto.filas) {
    await tx(
      `INSERT INTO public.res_gastos (id_res, fecha, tipo, descripcion, cantidad, unidad, monto, proveedor, notas, creado_por, id_compra, dias_retiro_leche)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [f.id_res, datos.fecha, datos.tipo, datos.descripcion, f.cantidad, f.cantidad != null ? datos.unidad : null,
       f.monto, datos.proveedor, nota, idUsuario, idCompra, datos.dias_retiro_leche || null]
    );
  }
  return { idCompra, filas: reparto.filas };
}

/** POST /api/gastos-compartidos/previsualizar { reses, monto_total, cantidad, metodo } */
export const previsualizar = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'crear'))) return res.status(403).json({ message: 'Su rol no tiene permiso para registrar gastos.' });
    const carga = await cargarReses(req, req.body?.reses);
    if (carga.error) return res.status(400).json({ message: carga.error });
    const monto = Number(req.body?.monto_total) || 0;
    const cantidad = req.body?.cantidad === '' || req.body?.cantidad == null ? null : Number(req.body.cantidad);
    const r = calcularReparto(carga.reses, { metodo: String(req.body?.metodo || 'iguales'), monto, cantidad });
    if (r.error) return res.status(400).json({ message: r.error });
    return res.status(200).json({ filas: r.filas, sin_peso: carga.reses.filter(x => !(Number(x.peso_actual) > 0)).length });
  } catch (error) {
    next(error);
  }
};

/** POST /api/gastos-compartidos { reses, fecha, tipo, descripcion, cantidad, unidad, monto_total, proveedor, notas, metodo } */
export const crearGastoCompartido = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'crear'))) return res.status(403).json({ message: 'Su rol no tiene permiso para registrar gastos.' });
    const { datos, error } = normalizarCompra(req.body || {});
    if (error) return res.status(400).json({ message: error });
    if (!(await tipoGastoValido('res', datos.tipo))) return res.status(400).json({ message: 'Seleccione un tipo de gasto válido.' });
    if (datos.dias_retiro_leche && !(await esTipoSalud(datos.tipo))) datos.dias_retiro_leche = null;
    const carga = await cargarReses(req, req.body?.reses);
    if (carga.error) return res.status(400).json({ message: carga.error });
    const r = await withTransaction(tx => crearCompraTx(tx, { reses: carga.reses, datos, idUsuario: req.userId }));
    if (r.error) return res.status(400).json({ message: r.error });
    enSegundoPlano(() => avisarGastoCompartido(r.idCompra, req.userId));
    auditar(req, 'GASTO_COMPARTIDO', `Compra #${r.idCompra}: ${datos.tipo} ${datos.monto} repartido entre ${carga.reses.length} res(es) (${datos.metodo})`);
    return res.status(201).json({ message: `Gasto repartido entre ${carga.reses.length} res(es).`, id_compra: r.idCompra });
  } catch (error) {
    next(error);
  }
};

/** Compras visibles: las que registró la sesión o que tocan reses a su alcance. */
function condicionCompras(req, params) {
  if (resolverScope(req).esGlobal) return 'TRUE';
  const cond = condicionRes(req, params, 'ver');
  if (!cond) return null;
  params.push(req.userId);
  return `(c.creado_por = $${params.length} OR EXISTS (
            SELECT 1 FROM public.res_gastos g JOIN public.reses r ON r.id_res = g.id_res
            JOIN public.fincas f ON f.id_finca = r.id_finca
            WHERE g.id_compra = c.id_compra AND ${cond}))`;
}

const SELECT_COMPRA = `
  SELECT c.id_compra, to_char(c.fecha, 'YYYY-MM-DD') AS fecha, c.tipo, c.descripcion, c.cantidad::float AS cantidad,
         c.unidad, c.monto_total::float AS monto_total, c.proveedor, c.notas, c.metodo, c.total_reses, c.origen,
         c.id_movimiento, c.dias_retiro_leche, c.estado, c.motivo_anulacion, c.creado_por, c.creado_en, c.anulado_en,
         TRIM(CONCAT(u.nombre, ' ', COALESCE(u.apellidos, ''))) AS nombre_creador
  FROM public.gastos_compartidos c
  LEFT JOIN public.usuarios u ON u."idUsuario" = c.creado_por`;

/** GET /api/gastos-compartidos — últimas 300 compras */
export const getGastosCompartidos = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'ver'))) return res.status(403).json({ message: 'Su rol no tiene permiso para ver gastos.' });
    const params = [];
    const cond = condicionCompras(req, params);
    if (!cond) return res.status(200).json([]);
    const r = await query(`${SELECT_COMPRA} WHERE ${cond} ORDER BY c.fecha DESC, c.id_compra DESC LIMIT 300`, params);
    return res.status(200).json(r.rows);
  } catch (error) {
    next(error);
  }
};

/** GET /api/gastos-compartidos/:id — compra con su reparto */
export const getGastoCompartido = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'ver'))) return res.status(403).json({ message: 'Su rol no tiene permiso para ver gastos.' });
    const id = entero(req.params.id);
    const params = [id];
    const cond = id ? condicionCompras(req, params) : null;
    if (!cond) return res.status(404).json({ message: 'Compra no encontrada.' });
    const c = await query(`${SELECT_COMPRA} WHERE c.id_compra = $1 AND ${cond}`, params);
    if (!c.rows[0]) return res.status(404).json({ message: 'Compra no encontrada.' });
    const partes = await query(
      `SELECT g.id_gasto, g.id_res, g.monto::float AS monto, g.cantidad::float AS cantidad, g.unidad,
              r.arete, r.nombre, r.peso_actual::float AS peso_actual, f.nombre_finca
       FROM public.res_gastos g JOIN public.reses r ON r.id_res = g.id_res JOIN public.fincas f ON f.id_finca = r.id_finca
       WHERE g.id_compra = $1 ORDER BY g.monto DESC, r.arete`,
      [id]
    );
    return res.status(200).json({ ...c.rows[0], partes: partes.rows });
  } catch (error) {
    next(error);
  }
};

/** POST /api/gastos-compartidos/:id/anular { motivo } — quita todas las partes. */
export const anularGastoCompartido = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'eliminar'))) return res.status(403).json({ message: 'Su rol no tiene permiso para anular gastos.' });
    const id = entero(req.params.id);
    const c = id ? await query('SELECT id_compra, estado, creado_por, id_movimiento, total_reses FROM public.gastos_compartidos WHERE id_compra = $1', [id]) : { rows: [] };
    const compra = c.rows[0];
    if (!compra) return res.status(404).json({ message: 'Compra no encontrada.' });
    if (!resolverScope(req).esGlobal && Number(compra.creado_por) !== Number(req.userId)) {
      return res.status(403).json({ message: 'Solo quien registró la compra puede anularla.' });
    }
    if (compra.estado === 'anulada') return res.status(409).json({ message: 'La compra ya está anulada.' });
    const motivo = textoCorto(req.body?.motivo, 300);
    await withTransaction(async (tx) => {
      const del = await tx('DELETE FROM public.res_gastos WHERE id_compra = $1', [id]);
      await tx(
        `UPDATE public.gastos_compartidos SET estado = 'anulada', motivo_anulacion = $2, anulado_por = $3, anulado_en = now()
         WHERE id_compra = $1`,
        [id, motivo, req.userId]
      );
      // Si era el costo de un traslado, el traslado queda sin costo (se puede volver a registrar)
      if (compra.id_movimiento) {
        await tx('UPDATE public.movimientos_hato SET costo_transporte = NULL WHERE id_movimiento = $1', [compra.id_movimiento]);
      }
      return del.rowCount;
    });
    auditar(req, 'GASTO_COMPARTIDO_ANULADO', `Compra #${id} anulada${motivo ? ': ' + motivo : ''}`);
    return res.status(200).json({ message: `Compra #${id} anulada: se quitó el gasto de sus ${compra.total_reses} res(es).` });
  } catch (error) {
    next(error);
  }
};
