import { query } from '../db.js';
import { resolverScope } from '../security/scope.helper.js';

/**
 * Comprobante adjunto de una venta (PDF en base64, como los recibos de cuotas).
 * Lo genera la app del vendedor al registrar la venta y lo guarda aquí; el
 * comprador lo ve en "Mis Compras". Al anular la venta se borra (el
 * comprobante se vuelve a generar con la marca ANULADA).
 */

const MAX_BYTES = 3 * 1024 * 1024;
const PREFIJO = 'data:application/pdf;base64,';
const B64 = /^[A-Za-z0-9+/=]+$/;

const entero = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

/** Columnas del comprobante (se crean al arrancar). */
export const ensureComprobanteVentas = async () => {
  try {
    await query('ALTER TABLE public.ventas ADD COLUMN IF NOT EXISTS comprobante TEXT');
    await query('ALTER TABLE public.ventas ADD COLUMN IF NOT EXISTS comprobante_generado_en TIMESTAMPTZ');
  } catch (error) {
    console.error('[DB Init] ❌ No se pudo agregar el comprobante a ventas:', error.message);
  }
};

async function leerVenta(id) {
  const r = await query('SELECT id_venta, id_vendedor, id_comprador, creado_por, estado FROM public.ventas WHERE id_venta = $1', [id]);
  return r.rows[0] || null;
}

/** PUT /api/ventas/:id/comprobante { comprobante: 'data:application/pdf;base64,...' } — solo el vendedor */
export const guardarComprobante = async (req, res, next) => {
  try {
    const v = await leerVenta(entero(req.params.id));
    if (!v) return res.status(404).json({ message: 'Venta no encontrada.' });
    const yo = Number(req.userId);
    if (!resolverScope(req).esGlobal && Number(v.creado_por) !== yo && Number(v.id_vendedor) !== yo) {
      return res.status(403).json({ message: 'Solo el vendedor puede adjuntar el comprobante.' });
    }
    if (v.estado !== 'activa') return res.status(409).json({ message: 'La venta está anulada.' });
    const pdf = String(req.body?.comprobante || '');
    if (!pdf.startsWith(PREFIJO) || !B64.test(pdf.slice(PREFIJO.length))) {
      return res.status(400).json({ message: 'El comprobante debe ser un PDF en base64.' });
    }
    if (pdf.length > MAX_BYTES * 1.4) return res.status(413).json({ message: 'El comprobante es demasiado grande.' });
    await query('UPDATE public.ventas SET comprobante = $2, comprobante_generado_en = now() WHERE id_venta = $1', [v.id_venta, pdf]);
    return res.status(200).json({ message: 'Comprobante adjuntado a la venta.' });
  } catch (error) {
    next(error);
  }
};

/** GET /api/ventas/:id/comprobante — vendedor, comprador o superadmin */
export const verComprobante = async (req, res, next) => {
  try {
    const v = await leerVenta(entero(req.params.id));
    if (!v) return res.status(404).json({ message: 'Venta no encontrada.' });
    const yo = Number(req.userId);
    const puede = resolverScope(req).esGlobal || [v.creado_por, v.id_vendedor, v.id_comprador].map(Number).includes(yo);
    if (!puede) return res.status(404).json({ message: 'Venta no encontrada.' });
    const r = await query(
      `SELECT comprobante, to_char(comprobante_generado_en, 'YYYY-MM-DD HH24:MI') AS generado FROM public.ventas WHERE id_venta = $1`,
      [v.id_venta]
    );
    if (!r.rows[0]?.comprobante) return res.status(404).json({ message: 'La venta no tiene comprobante adjunto.' });
    return res.status(200).json({ comprobante: r.rows[0].comprobante, generado: r.rows[0].generado });
  } catch (error) {
    next(error);
  }
};
