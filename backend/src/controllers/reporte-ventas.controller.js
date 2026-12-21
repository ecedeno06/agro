import { query } from '../db.js';
import { tienePermiso, esAsociado } from './reses.controller.js';
import { costosDeProductos } from '../helpers/costo-produccion.helper.js';

/**
 * Reporte "Mis Ventas": las ventas propias del asociado de la sesión (nunca las
 * de otros), con su detalle por res o por
 * producto y la región (provincia) de la finca de origen.
 * El filtrado fino (producto, región, estado...) se hace en pantalla.
 */

const CATEGORIAS = { ternero: 'Ternero', ternera: 'Ternera', novillo: 'Novillo', novilla: 'Novilla', vaca: 'Vaca', toro: 'Toro', buey: 'Buey' };
const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;

/** GET /api/ventas/reporte?desde=YYYY-MM-DD&hasta=YYYY-MM-DD (por defecto: últimos 12 meses) */
export const getReporteVentas = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'ver'))) return res.status(403).json({ message: 'Su rol no tiene permiso para ver ventas.' });
    // "Mis Ventas" = las ventas propias. Solo con el rol de asociado y nunca las de otros (ningún rol ve las ajenas aquí).
    if (!esAsociado(req)) {
      return res.status(403).json({ message: 'Mis Ventas es solo para asociados: muestra únicamente sus propias ventas. Ingrese con su perfil de asociado.' });
    }
    const params = [req.userId];
    const cond = 'v.id_vendedor = $1';

    const hoy = new Date().toISOString().slice(0, 10);
    const desde = FECHA_RE.test(String(req.query.desde || '')) ? String(req.query.desde) : `${Number(hoy.slice(0, 4)) - 1}${hoy.slice(4)}`;
    const hasta = FECHA_RE.test(String(req.query.hasta || '')) ? String(req.query.hasta) : hoy;
    params.push(desde, hasta);
    const nD = params.length - 1;
    const nH = params.length;

    const ventas = await query(
      `SELECT v.id_venta, v.tipo, to_char(v.fecha, 'YYYY-MM-DD') AS fecha, v.estado, v.comprador_tipo, v.comprador_nombre,
              v.modalidad, v.precio_kg::float AS precio_kg, v.total_reses, v.total_kg::float AS total_kg,
              v.total_bruto::float AS total_bruto, v.total_gastos::float AS total_gastos, v.total_neto::float AS total_neto,
              v.forma_pago, to_char(v.fecha_vencimiento, 'YYYY-MM-DD') AS fecha_vencimiento, v.saldo::float AS saldo, v.liquidacion,
              f.id_finca, f.nombre_finca, COALESCE(NULLIF(TRIM(f.id_privincia::text), ''), 'Sin provincia') AS region,
              f.mapa_latitud::float AS lat, f.mapa_logitud::float AS lng, f.ubicacion_mapa AS poligono_finca,
              TRIM(CONCAT(uv.nombre, ' ', COALESCE(uv.apellidos, ''))) AS nombre_vendedor
       FROM public.ventas v
       LEFT JOIN public.fincas f ON f.id_finca = v.id_finca
       LEFT JOIN public.usuarios uv ON uv."idUsuario" = v.id_vendedor
       WHERE ${cond} AND v.fecha BETWEEN $${nD} AND $${nH}
       ORDER BY v.fecha DESC, v.id_venta DESC
       LIMIT 2000`,
      params
    );
    const ids = ventas.rows.map(v => Number(v.id_venta));
    if (!ids.length) return res.status(200).json({ desde, hasta, ventas: [] });

    const [reses, productos, cerdos, aves] = await Promise.all([
      query(
        `SELECT vr.id_venta, vr.id_res, r.arete, r.nombre, r.sexo, r.categoria, vr.peso_venta::float AS peso,
                vr.precio::float AS precio, vr.gasto::float AS gasto, vr.neto::float AS neto,
                (COALESCE(vr.precio_compra, 0) + COALESCE(vr.gastos_previos, 0))::float AS costo
         FROM public.venta_reses vr JOIN public.reses r ON r.id_res = vr.id_res
         WHERE vr.id_venta = ANY($1::bigint[])`,
        [ids]
      ),
      query(
        `SELECT id_venta, id_finca_producto, producto, unidad, cantidad::float AS cantidad,
                precio_unitario::float AS precio_unitario, total::float AS total, gasto::float AS gasto, neto::float AS neto
         FROM public.venta_productos WHERE id_venta = ANY($1::bigint[])`,
        [ids]
      ),
      // Cerdos: costo de lo vendido = (compra + gastos del lote) / cerdos del lote × cerdos vendidos
      query(
        `SELECT cv.venta_id AS id_venta, l.nombre AS lote, cv.cabezas::float AS cantidad, cv.peso_kg::float AS peso,
                cv.monto::float AS total, cv.gasto::float AS gasto, COALESCE(cv.neto, cv.monto - cv.gasto)::float AS neto,
                ((l.costo_compra + COALESCE((SELECT SUM(g.monto) FROM public.cerdos_gastos g WHERE g.id_lote = l.id_lote), 0))
                  / l.cabezas * cv.cabezas)::float AS costo
         FROM public.cerdos_ventas cv JOIN public.cerdos_lotes l ON l.id_lote = cv.id_lote
         WHERE cv.venta_id = ANY($1::bigint[])`,
        [ids]
      ),
      // Aves: costo de lo vendido = (compra + gastos del lote) / aves del lote × aves equivalentes vendidas
      query(
        `SELECT av.venta_id AS id_venta, l.nombre AS lote, av.clase, av.aves, av.pollos, av.peso_lb::float AS peso_lb,
                av.monto::float AS total, av.gasto::float AS gasto, av.neto::float AS neto,
                ((l.costo_compra + COALESCE((SELECT SUM(g.monto) FROM public.aves_gastos g WHERE g.id_lote = l.id_lote), 0))
                  / l.aves * av.aves_equiv)::float AS costo
         FROM public.aves_ventas av JOIN public.aves_lotes l ON l.id_lote = av.id_lote
         WHERE av.venta_id = ANY($1::bigint[])`,
        [ids]
      )
    ]);

    const porVenta = new Map(ventas.rows.map(v => [Number(v.id_venta), { ...v, items: [] }]));
    for (const r of reses.rows) {
      porVenta.get(Number(r.id_venta))?.items.push({
        tipo: 'res',
        producto: `Ganado · ${CATEGORIAS[r.categoria] || (r.sexo === 'H' ? 'Hembra' : 'Macho')}`,
        descripcion: r.arete || r.nombre || `#${r.id_res}`,
        cantidad: 1, unidad: 'cabeza', peso: r.peso, total: r.precio, gasto: r.gasto, neto: r.neto,
        costo: r.costo, ganancia: Math.round((r.neto - r.costo) * 100) / 100
      });
    }
    // Las anuladas no tienen costo: lo vendido volvió a la existencia
    const costos = await costosDeProductos([...new Set(productos.rows.map(p => Number(p.id_finca_producto)))]);
    for (const p of productos.rows) {
      porVenta.get(Number(p.id_venta))?.items.push({
        tipo: 'producto', producto: p.producto, descripcion: p.producto, cantidad: p.cantidad, unidad: p.unidad,
        precio_unitario: p.precio_unitario, total: p.total, gasto: p.gasto, neto: p.neto,
        ...costos.get(Number(p.id_finca_producto))?.ventas.get(Number(p.id_venta))
      });
    }
    for (const c of cerdos.rows) {
      const costo = Math.round(c.costo * 100) / 100;
      porVenta.get(Number(c.id_venta))?.items.push({
        tipo: 'cerdo', producto: 'Cerdos', descripcion: `Cerdos · ${c.lote}`, cantidad: c.cantidad, unidad: 'cerdos', peso: c.peso,
        precio_unitario: c.cantidad ? Math.round((c.total / c.cantidad) * 100) / 100 : 0, total: c.total, gasto: c.gasto, neto: c.neto,
        costo, ganancia: Math.round((c.neto - costo) * 100) / 100
      });
    }
    for (const a of aves.rows) {
      const costo = Math.round(a.costo * 100) / 100;
      const pie = a.clase === 'pie';
      const cantidad = pie ? a.aves : (a.pollos || a.peso_lb);
      porVenta.get(Number(a.id_venta))?.items.push({
        tipo: 'ave', producto: pie ? 'Aves en pie' : 'Pollos pelados', descripcion: `${pie ? 'Aves en pie' : 'Pollos pelados'} · ${a.lote}`,
        cantidad, unidad: pie ? 'aves' : a.pollos ? 'pollos' : 'lb', peso: a.peso_lb ? Math.round((a.peso_lb / 2.20462) * 100) / 100 : null,
        precio_unitario: cantidad ? Math.round((a.total / cantidad) * 100) / 100 : 0, total: a.total, gasto: a.gasto, neto: a.neto,
        costo, ganancia: Math.round((a.neto - costo) * 100) / 100
      });
    }
    return res.status(200).json({ desde, hasta, ventas: [...porVenta.values()] });
  } catch (error) {
    next(error);
  }
};
