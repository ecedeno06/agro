import { query } from '../db.js';
import { tienePermiso, esAsociado } from './reses.controller.js';

/**
 * Reporte "Mis Compras": todo lo que el asociado pagó en el período.
 *  - Ganado comprado a otro asociado (ventas donde es comprador).
 *  - Ganado comprado afuera (reses registradas como "comprada" con precio de compra).
 *  - Productos comprados a otro asociado.
 *  - Insumos: gastos compartidos (alimento, vacunas, transporte...) y gastos de una res.
 * Alcance: solo las compras propias del asociado de la sesión (ningún otro rol ni datos ajenos).
 */

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;
const CATEGORIAS = { ternero: 'Ternero', ternera: 'Ternera', novillo: 'Novillo', novilla: 'Novilla', vaca: 'Vaca', toro: 'Toro', buey: 'Buey' };
const TIPOS_GASTO = {
  vacuna: 'Vacunas', vitamina: 'Vitaminas', desparasitante: 'Desparasitantes', medicamento: 'Medicamentos', veterinario: 'Veterinario',
  alimento: 'Alimento', suplemento: 'Suplementos', inseminacion: 'Inseminación', transporte: 'Transporte', alquiler: 'Alquiler de pasto', otro: 'Otros gastos'
};
const categoriaRes = (r) => `Ganado · ${CATEGORIAS[r.categoria] || (r.sexo === 'H' ? 'Hembra' : 'Macho')}`;

/** Condición SQL de alcance sobre una columna de usuario (comprador / dueño). */
/** "Mis Compras" = las compras propias: siempre filtra por el usuario de la sesión. */
function alcance(req, params, columna) {
  params.push(req.userId);
  return `${columna} = $${params.length}`;
}

const FINCA_COLS = `f.id_finca, f.nombre_finca, COALESCE(NULLIF(TRIM(f.id_privincia::text), ''), 'Sin provincia') AS region,
                    f.mapa_latitud::float AS lat, f.mapa_logitud::float AS lng, f.ubicacion_mapa AS poligono_finca`;

/** GET /api/compras/reporte?desde=&hasta= (por defecto: últimos 12 meses) */
export const getReporteCompras = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'ver'))) return res.status(403).json({ message: 'Su rol no tiene permiso para ver compras.' });
    // Solo con el rol de asociado y solo sus propias compras
    if (!esAsociado(req)) {
      return res.status(403).json({ message: 'Mis Compras es solo para asociados: muestra únicamente sus propias compras. Ingrese con su perfil de asociado.' });
    }
    const hoy = new Date().toISOString().slice(0, 10);
    const desde = FECHA_RE.test(String(req.query.desde || '')) ? String(req.query.desde) : `${Number(hoy.slice(0, 4)) - 1}${hoy.slice(4)}`;
    const hasta = FECHA_RE.test(String(req.query.hasta || '')) ? String(req.query.hasta) : hoy;
    const compras = [];

    // --- A y C: compras a otros asociados (ventas donde la sesión es comprador) ---
    {
      const p = [];
      const cond = alcance(req, p, 'v.id_comprador');
      if (cond) {
        p.push(desde, hasta);
        const v = await query(
          `SELECT v.id_venta, v.tipo, to_char(v.fecha, 'YYYY-MM-DD') AS fecha, v.estado, v.total_reses, v.total_kg::float AS total_kg,
                  v.total_bruto::float AS total, v.forma_pago, v.saldo::float AS saldo, to_char(v.fecha_vencimiento, 'YYYY-MM-DD') AS fecha_vencimiento,
                  (v.comprobante IS NOT NULL) AS tiene_comprobante,
                  TRIM(CONCAT(uv.nombre, ' ', COALESCE(uv.apellidos, ''))) AS proveedor, ${FINCA_COLS}
           FROM public.ventas v
           LEFT JOIN public.usuarios uv ON uv."idUsuario" = v.id_vendedor
           LEFT JOIN public.fincas f ON f.id_finca = v.id_finca
           WHERE ${cond} AND v.fecha BETWEEN $${p.length - 1} AND $${p.length}`,
          p
        );
        const ids = v.rows.map(x => Number(x.id_venta));
        const [rv, pv] = ids.length ? await Promise.all([
          query(`SELECT vr.id_venta, vr.id_res, r.arete, r.nombre, r.sexo, r.categoria, vr.peso_venta::float AS peso, vr.precio::float AS precio,
                        ${FINCA_COLS}
                 FROM public.venta_reses vr JOIN public.reses r ON r.id_res = vr.id_res LEFT JOIN public.fincas f ON f.id_finca = r.id_finca
                 WHERE vr.id_venta = ANY($1::bigint[])`, [ids]),
          query(`SELECT id_venta, producto, unidad, cantidad::float AS cantidad, precio_unitario::float AS precio_unitario, total::float AS total
                 FROM public.venta_productos WHERE id_venta = ANY($1::bigint[])`, [ids])
        ]) : [{ rows: [] }, { rows: [] }];
        for (const x of v.rows) {
          const reses = rv.rows.filter(r => Number(r.id_venta) === Number(x.id_venta));
          const prods = pv.rows.filter(r => Number(r.id_venta) === Number(x.id_venta));
          // Para ganado, la ubicación es la finca donde está hoy la res comprada
          const fincaRes = reses[0];
          compras.push({
            id: `v${x.id_venta}`, id_venta: Number(x.id_venta), tiene_comprobante: !!x.tiene_comprobante, origen: x.tipo === 'reses' ? 'ganado' : 'producto', fuente: 'asociado',
            fecha: x.fecha, estado: x.estado, proveedor: x.proveedor || 'Asociado',
            forma_pago: x.forma_pago, saldo: x.saldo, fecha_vencimiento: x.fecha_vencimiento, total: x.total,
            kg: x.total_kg || 0, reses: reses.length,
            ...(fincaRes ? { id_finca: fincaRes.id_finca, nombre_finca: fincaRes.nombre_finca, region: fincaRes.region, lat: fincaRes.lat, lng: fincaRes.lng, poligono_finca: fincaRes.poligono_finca }
              : { id_finca: x.id_finca, nombre_finca: x.nombre_finca, region: x.region, lat: x.lat, lng: x.lng, poligono_finca: x.poligono_finca }),
            items: x.tipo === 'reses'
              ? reses.map(r => ({ concepto: categoriaRes(r), descripcion: r.arete || r.nombre || `#${r.id_res}`, cantidad: 1, unidad: 'cab.', peso: r.peso, total: r.precio, sexo: r.sexo }))
              : prods.map(r => ({ concepto: r.producto, descripcion: r.producto, cantidad: r.cantidad, unidad: r.unidad, total: r.total }))
          });
        }
      }
    }

    // --- B: ganado comprado afuera (registrado como "comprada"), sin las compras a asociados ---
    {
      const p = [];
      const cond = alcance(req, p, 'r.id_propietario');
      if (cond) {
        p.push(desde, hasta);
        const r = await query(
          `SELECT r.id_res, r.arete, r.nombre, r.sexo, r.categoria, r.estado, r.peso_actual::float AS peso, r.precio_compra::float AS precio,
                  to_char(COALESCE(r.fecha_ingreso, r.creado_en::date), 'YYYY-MM-DD') AS fecha, ${FINCA_COLS}
           FROM public.reses r LEFT JOIN public.fincas f ON f.id_finca = r.id_finca
           WHERE ${cond} AND r.origen = 'comprada' AND r.precio_compra > 0
             AND COALESCE(r.fecha_ingreso, r.creado_en::date) BETWEEN $${p.length - 1} AND $${p.length}
             AND NOT EXISTS (SELECT 1 FROM public.venta_reses vr JOIN public.ventas v ON v.id_venta = vr.id_venta
                             WHERE vr.id_res = r.id_res AND v.estado = 'activa' AND v.id_comprador = r.id_propietario)`,
          p
        );
        for (const x of r.rows) {
          compras.push({
            id: `r${x.id_res}`, origen: 'ganado', fuente: 'externo', fecha: x.fecha, estado: 'activa', proveedor: 'Compra externa',
            forma_pago: 'contado', saldo: 0, fecha_vencimiento: null, total: x.precio, kg: 0, reses: 1,
            id_finca: x.id_finca, nombre_finca: x.nombre_finca, region: x.region, lat: x.lat, lng: x.lng, poligono_finca: x.poligono_finca,
            items: [{ concepto: categoriaRes(x), descripcion: x.arete || x.nombre || `#${x.id_res}`, cantidad: 1, unidad: 'cab.', peso: null, total: x.precio, sexo: x.sexo }]
          });
        }
      }
    }

    // --- D: insumos en gastos compartidos ---
    {
      const p = [];
      const cond = alcance(req, p, 'c.creado_por');
      if (cond) {
        p.push(desde, hasta);
        const c = await query(
          `SELECT c.id_compra, to_char(c.fecha, 'YYYY-MM-DD') AS fecha, c.tipo, c.descripcion, c.cantidad::float AS cantidad, c.unidad,
                  c.monto_total::float AS total, c.proveedor, c.total_reses, c.estado, c.origen,
                  (SELECT r.id_finca FROM public.res_gastos g JOIN public.reses r ON r.id_res = g.id_res
                   WHERE g.id_compra = c.id_compra GROUP BY r.id_finca ORDER BY COUNT(*) DESC LIMIT 1) AS id_finca_mayor
           FROM public.gastos_compartidos c
           WHERE ${cond} AND c.fecha BETWEEN $${p.length - 1} AND $${p.length}`,
          p
        );
        const fincaIds = [...new Set(c.rows.map(x => x.id_finca_mayor).filter(Boolean))];
        const fincas = fincaIds.length ? await query(`SELECT ${FINCA_COLS} FROM public.fincas f WHERE f.id_finca = ANY($1::bigint[])`, [fincaIds]) : { rows: [] };
        const porFinca = new Map(fincas.rows.map(f => [Number(f.id_finca), f]));
        for (const x of c.rows) {
          const f = porFinca.get(Number(x.id_finca_mayor)) || {};
          compras.push({
            id: `c${x.id_compra}`, id_compra: Number(x.id_compra), origen: 'insumo', fuente: x.origen === 'traslado' ? 'traslado' : 'compartido',
            fecha: x.fecha, estado: x.estado, proveedor: x.proveedor || (x.origen === 'traslado' ? 'Transporte de traslado' : 'Sin proveedor'),
            forma_pago: 'contado', saldo: 0, fecha_vencimiento: null, total: x.total, kg: 0, reses: x.total_reses,
            id_finca: f.id_finca || null, nombre_finca: f.nombre_finca || null, region: f.region || 'Sin provincia', lat: f.lat ?? null, lng: f.lng ?? null, poligono_finca: f.poligono_finca || null,
            items: [{ concepto: TIPOS_GASTO[x.tipo] || x.tipo, descripcion: x.descripcion || TIPOS_GASTO[x.tipo] || x.tipo, cantidad: x.cantidad ?? 1, unidad: x.unidad, total: x.total }]
          });
        }
      }
    }

    // --- E: gastos de una sola res (no son parte de un gasto compartido) ---
    {
      const p = [];
      const cond = alcance(req, p, 'g.id_propietario');
      if (cond) {
        p.push(desde, hasta);
        const g = await query(
          `SELECT g.id_gasto, to_char(g.fecha, 'YYYY-MM-DD') AS fecha, g.tipo, g.descripcion, g.cantidad::float AS cantidad, g.unidad,
                  g.monto::float AS total, g.proveedor, r.arete, r.nombre, r.id_res, ${FINCA_COLS}
           FROM public.res_gastos g JOIN public.reses r ON r.id_res = g.id_res LEFT JOIN public.fincas f ON f.id_finca = r.id_finca
           WHERE ${cond} AND g.id_compra IS NULL AND g.monto > 0 AND g.fecha BETWEEN $${p.length - 1} AND $${p.length}`,
          p
        );
        for (const x of g.rows) {
          compras.push({
            id: `g${x.id_gasto}`, origen: 'insumo', fuente: 'individual', fecha: x.fecha, estado: 'activa', proveedor: x.proveedor || 'Sin proveedor',
            forma_pago: 'contado', saldo: 0, fecha_vencimiento: null, total: x.total, kg: 0, reses: 1,
            id_finca: x.id_finca, nombre_finca: x.nombre_finca, region: x.region, lat: x.lat, lng: x.lng, poligono_finca: x.poligono_finca,
            items: [{ concepto: TIPOS_GASTO[x.tipo] || x.tipo, descripcion: `${x.descripcion || TIPOS_GASTO[x.tipo] || x.tipo} · res ${x.arete || x.nombre || '#' + x.id_res}`, cantidad: x.cantidad ?? 1, unidad: x.unidad, total: x.total }]
          });
        }
      }
    }

    compras.sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : 0));
    return res.status(200).json({ desde, hasta, compras: compras.slice(0, 3000) });
  } catch (error) {
    next(error);
  }
};
