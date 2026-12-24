import { query, withTransaction } from '../db.js';
import { resolverScope } from '../security/scope.helper.js';
import { registrarAuditoria } from '../security/auditoria.service.js';
import { enSegundoPlano } from '../notificaciones/notificaciones.service.js';
import { avisarAbono } from '../notificaciones/eventos.js';

/**
 * Abonos a ventas a crédito (lechería L1; vale para reses, productos, leche, cerdos y aves).
 *  - Solo el vendedor (el asociado) registra o anula abonos de sus ventas.
 *  - El comprador asociado los ve en Mis Compras.
 *  - Un abono no se borra: se anula con motivo y el saldo vuelve a subir.
 *  - ventas.saldo = total_neto − abonos activos (se recalcula en la misma transacción).
 */

export const METODOS_ABONO = ['efectivo', 'transferencia', 'yappy', 'cheque', 'otro'];

const auditar = (req, evento, descripcion) =>
  registrarAuditoria({ idUsuario: req.userId, evento, descripcion, ip: req.ip, userAgent: req.headers['user-agent'] }).catch(() => {});
const entero = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
const textoCorto = (v, max) => {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
};
const r2 = (n) => Math.round(Number(n) * 100) / 100;
const hoyISO = () => new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10);
const fechaValida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

export async function ensureVentaAbonos() {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS public.venta_abonos (
        id_abono serial PRIMARY KEY,
        id_venta integer NOT NULL REFERENCES public.ventas(id_venta) ON DELETE CASCADE,
        fecha date NOT NULL,
        monto numeric(12,2) NOT NULL CHECK (monto > 0),
        metodo varchar(15) NOT NULL DEFAULT 'efectivo',
        referencia varchar(80),
        notas varchar(300),
        estado varchar(10) NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'anulado')),
        motivo_anulacion varchar(300),
        anulado_por bigint,
        anulado_en timestamptz,
        creado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now()
      )`);
    await query('CREATE INDEX IF NOT EXISTS idx_venta_abonos_venta ON public.venta_abonos (id_venta)');
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar venta_abonos:', error.message);
  }
}

const SELECT_ABONOS = `
  SELECT a.id_abono, to_char(a.fecha, 'YYYY-MM-DD') AS fecha, a.monto::float AS monto, a.metodo, a.referencia, a.notas,
         a.estado, a.motivo_anulacion, a.anulado_en, a.creado_en
  FROM public.venta_abonos a WHERE a.id_venta = $1 ORDER BY a.fecha, a.id_abono`;

/** GET /api/ventas/:id/abonos — el vendedor y el comprador asociado (superadmin, todo). */
export const getAbonos = async (req, res, next) => {
  try {
    const id = entero(req.params.id);
    const v = id ? (await query('SELECT id_vendedor, id_comprador, creado_por FROM public.ventas WHERE id_venta = $1', [id])).rows[0] : null;
    if (!v) return res.status(404).json({ message: 'Venta no encontrada.' });
    const yo = Number(req.userId);
    if (!resolverScope(req).esGlobal && ![v.id_vendedor, v.id_comprador, v.creado_por].map(Number).includes(yo)) {
      return res.status(403).json({ message: 'No tiene acceso a esta venta.' });
    }
    const r = await query(SELECT_ABONOS, [id]);
    return res.status(200).json(r.rows);
  } catch (error) {
    next(error);
  }
};

/** Bloquea la venta y comprueba que la sesión es su vendedor. Devuelve { error, status } o { venta }. */
async function ventaDelVendedor(tx, req, id) {
  const v = (await tx(
    `SELECT id_venta, id_vendedor, estado, forma_pago, total_neto::float AS total_neto, saldo::float AS saldo,
            to_char(fecha, 'YYYY-MM-DD') AS fecha
     FROM public.ventas WHERE id_venta = $1 FOR UPDATE`, [id])).rows[0];
  if (!v) return { status: 404, error: 'Venta no encontrada.' };
  if (Number(v.id_vendedor) !== Number(req.userId)) return { status: 403, error: 'Solo el asociado que vendió puede registrar o anular abonos.' };
  if (v.estado !== 'activa') return { status: 409, error: 'La venta está anulada.' };
  if (v.forma_pago !== 'credito') return { status: 409, error: 'La venta fue de contado; no lleva abonos.' };
  return { venta: v };
}

async function recalcularSaldo(tx, id) {
  const r = await tx(
    `UPDATE public.ventas v SET saldo = GREATEST(0, v.total_neto - COALESCE(
       (SELECT SUM(a.monto) FROM public.venta_abonos a WHERE a.id_venta = v.id_venta AND a.estado = 'activo'), 0))
     WHERE v.id_venta = $1 RETURNING saldo::float AS saldo`, [id]);
  return r.rows[0]?.saldo ?? 0;
}

/** POST /api/ventas/:id/abonos { fecha, monto, metodo, referencia?, notas? } */
export const crearAbono = async (req, res, next) => {
  try {
    const id = entero(req.params.id);
    if (!id) return res.status(404).json({ message: 'Venta no encontrada.' });
    const b = req.body || {};
    const monto = r2(b.monto);
    const fecha = String(b.fecha || hoyISO());
    const metodo = METODOS_ABONO.includes(b.metodo) ? b.metodo : 'efectivo';
    if (!(monto > 0)) return res.status(400).json({ message: 'Indique el monto del abono.' });
    if (!fechaValida(fecha)) return res.status(400).json({ message: 'La fecha del abono no es válida.' });
    if (fecha > hoyISO()) return res.status(400).json({ message: 'La fecha del abono no puede ser futura.' });

    let salida;
    await withTransaction(async (tx) => {
      const { venta, error, status } = await ventaDelVendedor(tx, req, id);
      if (error) { salida = { status, body: { message: error } }; return; }
      if (fecha < venta.fecha) { salida = { status: 400, body: { message: 'El abono no puede ser anterior a la venta.' } }; return; }
      if (venta.saldo <= 0) { salida = { status: 409, body: { message: 'La venta ya está pagada.' } }; return; }
      if (monto > r2(venta.saldo)) {
        salida = { status: 400, body: { message: `El abono es mayor que el saldo (B/. ${venta.saldo.toFixed(2)}).` } };
        return;
      }
      const ins = await tx(
        `INSERT INTO public.venta_abonos (id_venta, fecha, monto, metodo, referencia, notas, creado_por)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id_abono`,
        [id, fecha, monto, metodo, textoCorto(b.referencia, 80), textoCorto(b.notas, 300), req.userId]);
      const saldo = await recalcularSaldo(tx, id);
      salida = { status: 201, body: {
        message: saldo > 0 ? `Abono registrado. Saldo pendiente: B/. ${saldo.toFixed(2)}.` : 'Abono registrado. La venta quedó pagada.',
        id_abono: ins.rows[0].id_abono, saldo } };
    });
    if (salida.status === 201) {
      enSegundoPlano(() => avisarAbono(id, req.userId, salida.body.saldo <= 0));
      auditar(req, 'VENTA_ABONO', `Venta #${id}: abono #${salida.body.id_abono} de B/. ${monto.toFixed(2)}`);
    }
    return res.status(salida.status).json(salida.body);
  } catch (error) {
    next(error);
  }
};

/** POST /api/ventas/:id/abonos/:idAbono/anular { motivo } — el abono queda tachado y el saldo vuelve a subir. */
export const anularAbono = async (req, res, next) => {
  try {
    const id = entero(req.params.id);
    const idAbono = entero(req.params.idAbono);
    if (!id || !idAbono) return res.status(404).json({ message: 'Abono no encontrado.' });
    const motivo = textoCorto(req.body?.motivo, 300);
    if (!motivo) return res.status(400).json({ message: 'Indique el motivo de la anulación.' });

    let salida;
    await withTransaction(async (tx) => {
      const { error, status } = await ventaDelVendedor(tx, req, id);
      if (error) { salida = { status, body: { message: error } }; return; }
      const r = await tx(
        `UPDATE public.venta_abonos SET estado = 'anulado', motivo_anulacion = $3, anulado_por = $4, anulado_en = now()
         WHERE id_abono = $1 AND id_venta = $2 AND estado = 'activo' RETURNING monto::float AS monto`,
        [idAbono, id, motivo, req.userId]);
      if (!r.rowCount) { salida = { status: 404, body: { message: 'El abono no existe o ya está anulado.' } }; return; }
      const saldo = await recalcularSaldo(tx, id);
      salida = { status: 200, body: { message: `Abono anulado. Saldo pendiente: B/. ${saldo.toFixed(2)}.`, saldo, monto: r.rows[0].monto } };
    });
    if (salida.status === 200) auditar(req, 'VENTA_ABONO_ANULADO', `Venta #${id}: abono #${idAbono} anulado: ${motivo}`);
    return res.status(salida.status).json(salida.body);
  } catch (error) {
    next(error);
  }
};

/** Abonos activos de una venta (para bloquear su anulación). */
export async function abonosActivos(tx, idVenta) {
  const r = await tx("SELECT COUNT(*)::int AS n FROM public.venta_abonos WHERE id_venta = $1 AND estado = 'activo'", [idVenta]);
  return r.rows[0]?.n || 0;
}
