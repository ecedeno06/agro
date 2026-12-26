import { query, withTransaction } from '../db.js';
import { registrarAuditoria } from '../security/auditoria.service.js';
import { cicloCerradoEn } from '../helpers/costo-produccion.helper.js';
import { CAMPOS_CALIDAD, REFERENCIAS_CALIDAD, leerCalidad, olvidarReferenciasCalidad, referenciasCalidad, revisarCalidad } from '../helpers/leche-calidad.js';
import { crearNotificaciones } from '../notificaciones/notificaciones.service.js';
import { esRolGlobal } from '../security/scope.helper.js';
import { retirosDelDia } from './leche-vacas.controller.js';
import {
  MSG_CERRADO, cantidadOpcional, entero, esLeche, fallo, fechaValida, hoyISO, productoPropio, r2,
  registrarEntregaTx, registrarSalidaTx, textoCorto
} from './productos-venta.controller.js';

/**
 * «🥛 Mi Lechería» (L1b): una sola pantalla para el ordeño, las entregas y el cobro de la leche.
 *  - Compradores de cada leche (planta, quesera…) con su precio por fecha (leche_precios).
 *  - Cada entrega queda con el precio de su día: la deuda del comprador = litros × precio de las entregas sin pagar.
 *  - «Me pagaron» pide el monto: paga las entregas más antiguas primero. Si cubre parte de una entrega, esta se divide
 *    (la parte pagada y la que queda por cobrar). Cada pago es una venta de contado con `liquidacion`, como antes,
 *    así Mis Ventas, el comprobante, la ganancia y el informe de lechería siguen igual. Anular esa venta deja las
 *    entregas otra vez por cobrar.
 *  - Solo el dueño de la finca (productoPropio). «Mis …» = solo datos propios.
 */

const auditar = (req, evento, descripcion) =>
  registrarAuditoria({ idUsuario: req.userId, evento, descripcion, ip: req.ip, userAgent: req.headers['user-agent'] }).catch(() => {});
const responder = (error, res, next) => (error?.status ? res.status(error.status).json({ message: error.message }) : next(error));
const r4 = (n) => Math.round(Number(n) * 10000) / 10000;
const normalizar = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').trim();
const numero = (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 });
const enLetra = (iso) => iso.split('-').reverse().join('/');
const METODOS = { efectivo: 'efectivo', transferencia: 'transferencia', yappy: 'Yappy', cheque: 'cheque', otro: 'otro medio' };

export async function ensureLecheria() {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS public.leche_compradores (
        id serial PRIMARY KEY,
        id_finca_producto integer NOT NULL REFERENCES public.finca_productos(id) ON DELETE CASCADE,
        nombre varchar(160) NOT NULL,
        habitual boolean NOT NULL DEFAULT false,
        activo boolean NOT NULL DEFAULT true,
        creado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now()
      )`);
    await query('CREATE UNIQUE INDEX IF NOT EXISTS leche_compradores_nombre_uq ON public.leche_compradores (id_finca_producto, lower(nombre))');
    await query(`
      CREATE TABLE IF NOT EXISTS public.leche_precios (
        id serial PRIMARY KEY,
        id_comprador integer NOT NULL REFERENCES public.leche_compradores(id) ON DELETE CASCADE,
        desde date NOT NULL,
        precio numeric(10,4) NOT NULL CHECK (precio > 0),
        creado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now(),
        UNIQUE (id_comprador, desde)
      )`);
    await query('ALTER TABLE public.produccion_entregas ADD COLUMN IF NOT EXISTS id_comprador integer REFERENCES public.leche_compradores(id) ON DELETE SET NULL');
    await query('ALTER TABLE public.produccion_entregas ADD COLUMN IF NOT EXISTS precio numeric(10,4)');
    // Plazo de pago: cada entrega vence N días después de su fecha (null = sin plazo)
    await query('ALTER TABLE public.leche_compradores ADD COLUMN IF NOT EXISTS plazo_dias smallint CHECK (plazo_dias BETWEEN 1 AND 365)');
    await query('CREATE INDEX IF NOT EXISTS produccion_entregas_comprador_idx ON public.produccion_entregas (id_comprador) WHERE id_venta IS NULL');
    // Envíos de la app: el ordeño guardado sin señal se manda con una clave; si llega dos veces, la segunda no anota nada
    await query(`
      CREATE TABLE IF NOT EXISTS public.lecheria_envios (
        clave varchar(64) PRIMARY KEY,
        id_finca_producto integer NOT NULL REFERENCES public.finca_productos(id) ON DELETE CASCADE,
        id_usuario bigint,
        creado_en timestamptz NOT NULL DEFAULT now()
      )`);
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar Mi Lechería:', error.message);
  }
}

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

/** Leche de una finca propia, o error 404. */
async function lechePropia(req, idFP) {
  const p = await productoPropio(req, entero(idFP));
  if (!p || !esLeche(p.producto)) throw fallo(404, 'Leche no encontrada en sus fincas.');
  return p;
}

/** Comprador de una leche propia, o error 404. */
async function compradorPropio(req, id) {
  const c = entero(id) ? (await query('SELECT * FROM public.leche_compradores WHERE id = $1', [entero(id)])).rows[0] : null;
  if (!c) throw fallo(404, 'Comprador no encontrado.');
  const p = await lechePropia(req, c.id_finca_producto);
  return { c, p };
}

/** Pone el precio de su día a las entregas sin pagar del comprador (o de todos los de esa leche). */
async function repreciar(tx, { idComprador = null, idFP = null }) {
  await tx(
    `UPDATE public.produccion_entregas pe SET precio = (
       SELECT lp.precio FROM public.leche_precios lp WHERE lp.id_comprador = pe.id_comprador AND lp.desde <= pe.fecha
       ORDER BY lp.desde DESC LIMIT 1)
     WHERE pe.id_venta IS NULL AND pe.id_comprador IS NOT NULL
       AND ${idComprador ? 'pe.id_comprador = $1' : 'pe.id_finca_producto = $1'}`,
    [idComprador || idFP]);
}

/**
 * Las entregas anteriores a Mi Lechería solo tienen el nombre del comprador: se le crea su ficha (sin precio)
 * y se enlazan. Si no hay comprador habitual, lo es el de la entrega más reciente.
 */
async function vincularEntregasViejas(idFP, idUsuario) {
  const sueltas = (await query(
    `SELECT comprador, MAX(fecha) AS ultima FROM public.produccion_entregas
     WHERE id_finca_producto = $1 AND id_comprador IS NULL GROUP BY comprador`, [idFP])).rows;
  if (!sueltas.length) return;
  await withTransaction(async (tx) => {
    const fichas = (await tx('SELECT id, nombre FROM public.leche_compradores WHERE id_finca_producto = $1', [idFP])).rows;
    for (const s of sueltas) {
      let f = fichas.find(x => normalizar(x.nombre) === normalizar(s.comprador));
      if (!f) {
        f = (await tx(
          `INSERT INTO public.leche_compradores (id_finca_producto, nombre, creado_por) VALUES ($1, $2, $3)
           ON CONFLICT DO NOTHING RETURNING id, nombre`, [idFP, String(s.comprador).slice(0, 160), idUsuario])).rows[0]
          || (await tx('SELECT id, nombre FROM public.leche_compradores WHERE id_finca_producto = $1 AND lower(nombre) = lower($2)', [idFP, s.comprador])).rows[0];
        fichas.push(f);
      }
      await tx('UPDATE public.produccion_entregas SET id_comprador = $3 WHERE id_finca_producto = $1 AND comprador = $2 AND id_comprador IS NULL', [idFP, s.comprador, f.id]);
    }
    const hay = await tx('SELECT 1 FROM public.leche_compradores WHERE id_finca_producto = $1 AND habitual', [idFP]);
    if (!hay.rowCount) {
      await tx(
        `UPDATE public.leche_compradores SET habitual = true WHERE id = (
           SELECT id_comprador FROM public.produccion_entregas WHERE id_finca_producto = $1 AND id_comprador IS NOT NULL
           ORDER BY fecha DESC, id DESC LIMIT 1)`, [idFP]);
    }
    await repreciar(tx, { idFP });
  });
}

const SQL_COMPRADORES = `
  SELECT c.id, c.nombre, c.habitual, c.activo, c.plazo_dias,
         (SELECT lp.precio::float FROM public.leche_precios lp WHERE lp.id_comprador = c.id AND lp.desde <= $2 ORDER BY lp.desde DESC LIMIT 1) AS precio,
         (SELECT to_char(lp.desde, 'YYYY-MM-DD') FROM public.leche_precios lp WHERE lp.id_comprador = c.id AND lp.desde <= $2 ORDER BY lp.desde DESC LIMIT 1) AS precio_desde,
         COALESCE((SELECT json_agg(json_build_object('desde', to_char(lp.desde, 'YYYY-MM-DD'), 'precio', lp.precio::float) ORDER BY lp.desde DESC)
                   FROM public.leche_precios lp WHERE lp.id_comprador = c.id), '[]') AS precios,
         COALESCE(e.litros, 0)::float AS litros_por_cobrar, COALESCE(e.deuda, 0)::float AS deuda,
         COALESCE(e.sin_precio, 0)::float AS litros_sin_precio, e.desde AS pendiente_desde,
         COALESCE(e.vencido, 0)::float AS vencido, COALESCE(e.litros_vencidos, 0)::float AS litros_vencidos, e.vence AS vence,
         (SELECT to_char(MAX(v.fecha), 'YYYY-MM-DD') FROM public.ventas v
          WHERE v.estado = 'activa' AND (v.liquidacion->>'comprador_leche')::int = c.id) AS ultimo_pago
  FROM public.leche_compradores c
  LEFT JOIN LATERAL (
    SELECT SUM(pe.cantidad) AS litros, SUM(pe.cantidad * pe.precio) AS deuda,
           SUM(pe.cantidad) FILTER (WHERE pe.precio IS NULL) AS sin_precio, to_char(MIN(pe.fecha), 'YYYY-MM-DD') AS desde,
           -- Con plazo: lo que ya pasó su fecha de pago y la próxima fecha en que vence algo
           SUM(pe.cantidad * COALESCE(pe.precio, 0)) FILTER (WHERE pe.fecha + c.plazo_dias < $2::date) AS vencido,
           SUM(pe.cantidad) FILTER (WHERE pe.fecha + c.plazo_dias < $2::date) AS litros_vencidos,
           to_char(MIN(pe.fecha + c.plazo_dias) FILTER (WHERE pe.fecha + c.plazo_dias >= $2::date), 'YYYY-MM-DD') AS vence
    FROM public.produccion_entregas pe WHERE pe.id_comprador = c.id AND pe.id_venta IS NULL
  ) e ON true
  WHERE c.id_finca_producto = $1
  ORDER BY c.activo DESC, c.habitual DESC, c.nombre`;

// ---------------------------------------------------------------------------
// Consultas
// ---------------------------------------------------------------------------

/** GET /api/lecheria/productos — la leche de las fincas propias. */
export const getLeches = async (req, res, next) => {
  try {
    const r = await query(
      `SELECT fp.id AS id_finca_producto, fp.finca_id, f.nombre_finca, COALESCE(cp.nombre, c.nombre, 'Producto') AS producto,
              COALESCE(u.abrev, u.nombre, 'l') AS unidad, fp.stock::float AS existencia, fp.activo
       FROM public.finca_productos fp
       JOIN public.fincas f ON f.id_finca = fp.finca_id
       LEFT JOIN public.categorias c ON c.id = fp.categoria_producto
       LEFT JOIN public.catalogo_productos cp ON cp.id = COALESCE(fp.subproducto_id, fp.producto_id)
       LEFT JOIN public.unidades_medida u ON u.id = cp.unidad_medida_id
       WHERE (f.id_propietario = $1 OR f.id_propietario_legal = $1)
       ORDER BY fp.activo DESC, f.nombre_finca, producto`, [req.userId]);
    return res.status(200).json(r.rows.filter(x => esLeche(x.producto)));
  } catch (error) {
    next(error);
  }
};

/** GET /api/lecheria/:id?fecha= — el día, los compradores con lo que deben y los últimos 14 días. */
export const getLecheria = async (req, res, next) => {
  try {
    const p = await lechePropia(req, req.params.id);
    const fecha = fechaValida(String(req.query.fecha || '')) ? String(req.query.fecha) : hoyISO();
    await vincularEntregasViejas(p.id_finca_producto, req.userId);
    const id = p.id_finca_producto;
    const [compradores, registros, salidas, entregas, dias, cerrado, retiros] = await Promise.all([
      query(SQL_COMPRADORES, [id, hoyISO()]),
      query(`SELECT id, turno, cantidad::float AS cantidad FROM public.produccion_registros
             WHERE id_finca_producto = $1 AND fecha = $2 AND NOT demo ORDER BY id`, [id, fecha]),
      query(`SELECT id, destino, cantidad::float AS cantidad FROM public.produccion_salidas
             WHERE id_finca_producto = $1 AND fecha = $2 ORDER BY id`, [id, fecha]),
      query(`SELECT pe.id, pe.comprador, pe.id_comprador, pe.cantidad::float AS cantidad, pe.precio::float AS precio, pe.id_venta
             FROM public.produccion_entregas pe WHERE pe.id_finca_producto = $1 AND pe.fecha = $2 ORDER BY pe.id`, [id, fecha]),
      query(
        `WITH d AS (SELECT generate_series($2::date - 13, $2::date, '1 day')::date AS fecha)
         SELECT to_char(d.fecha, 'YYYY-MM-DD') AS fecha,
                COALESCE((SELECT SUM(cantidad) FROM public.produccion_registros r WHERE r.id_finca_producto = $1 AND r.fecha = d.fecha AND NOT r.demo), 0)::float AS ordeno,
                COALESCE((SELECT SUM(cantidad) FROM public.produccion_entregas e WHERE e.id_finca_producto = $1 AND e.fecha = d.fecha), 0)::float AS entregado,
                COALESCE((SELECT SUM(cantidad) FROM public.produccion_salidas s WHERE s.id_finca_producto = $1 AND s.fecha = d.fecha), 0)::float AS otros
         FROM d ORDER BY d.fecha DESC`, [id, hoyISO()]),
      cicloCerradoEn(id, fecha),
      // L8: vacas con la leche en retiro por medicamento ese día (su leche va a pérdida)
      retirosDelDia(p, req.userId, fecha)
    ]);
    return res.status(200).json({
      producto: p, fecha, ciclo_cerrado: !!cerrado,
      compradores: compradores.rows,
      dia: { registros: registros.rows, salidas: salidas.rows, entregas: entregas.rows },
      dias: dias.rows,
      retiros
    });
  } catch (error) {
    return responder(error, res, next);
  }
};

/** GET /api/lecheria/compradores/:id/cuenta — entregas por cobrar y los últimos pagos. */
export const getCuenta = async (req, res, next) => {
  try {
    const { c } = await compradorPropio(req, req.params.id);
    const [pendientes, pagos] = await Promise.all([
      query(`SELECT id, to_char(fecha, 'YYYY-MM-DD') AS fecha, cantidad::float AS cantidad, precio::float AS precio
             FROM public.produccion_entregas WHERE id_comprador = $1 AND id_venta IS NULL ORDER BY fecha, id`, [c.id]),
      query(`SELECT v.id_venta, to_char(v.fecha, 'YYYY-MM-DD') AS fecha, v.total_neto::float AS neto, v.estado, v.notas,
                    (v.liquidacion->>'pagado')::float AS litros, (v.liquidacion->>'entregado')::float AS entregado,
                    v.liquidacion->>'desde' AS desde, v.liquidacion->>'hasta' AS hasta, v.liquidacion->'calidad' AS calidad
             FROM public.ventas v WHERE (v.liquidacion->>'comprador_leche')::int = $1
             ORDER BY v.fecha DESC, v.id_venta DESC LIMIT 30`, [c.id])
    ]);
    return res.status(200).json({ comprador: c, pendientes: pendientes.rows, pagos: pagos.rows });
  } catch (error) {
    return responder(error, res, next);
  }
};

// ---------------------------------------------------------------------------
// Día: ordeño, usos y entregas
// ---------------------------------------------------------------------------

/**
 * POST /api/lecheria/:id/dia { fecha, manana, tarde, animales, casa, perdida, entregas: [{ id_comprador, cantidad }] }
 * Todo o nada. La pantalla propone entregar el resto al comprador habitual; el asociado puede cambiarlo.
 */
export const registrarDia = async (req, res, next) => {
  try {
    const p = await lechePropia(req, req.params.id);
    const b = req.body || {};
    const fecha = b.fecha ? String(b.fecha).slice(0, 10) : hoyISO();
    if (!fechaValida(fecha) || fecha > hoyISO()) return res.status(400).json({ message: 'La fecha no es válida o es futura.' });
    const turnos = ['manana', 'tarde'].map(t => ({ turno: t, cantidad: cantidadOpcional(b[t]) }));
    const usos = ['animales', 'casa', 'perdida'].map(d => ({ destino: d, cantidad: cantidadOpcional(b[d]) }));
    const entregas = (Array.isArray(b.entregas) ? b.entregas : []).slice(0, 10)
      .map(e => ({ idComprador: entero(e?.id_comprador), cantidad: cantidadOpcional(e?.cantidad) }));
    if ([...turnos, ...usos, ...entregas].some(x => Number.isNaN(x.cantidad))) return res.status(400).json({ message: 'Alguna cantidad no es válida.' });
    const ordenos = turnos.filter(t => t.cantidad > 0);
    const salidas = usos.filter(u => u.cantidad > 0);
    const aEntregar = entregas.filter(e => e.cantidad > 0);
    if (!ordenos.length && !salidas.length && !aEntregar.length) return res.status(400).json({ message: 'Escriba el ordeño de la mañana o de la tarde.' });
    if (aEntregar.some(e => !e.idComprador)) return res.status(400).json({ message: 'Elija a quién le entregó la leche.' });
    if (await cicloCerradoEn(p.id_finca_producto, fecha)) return res.status(409).json({ message: MSG_CERRADO });
    const compradores = (await query('SELECT id, nombre FROM public.leche_compradores WHERE id_finca_producto = $1', [p.id_finca_producto])).rows;
    for (const e of aEntregar) {
      const c = compradores.find(x => x.id === e.idComprador);
      if (!c) return res.status(400).json({ message: 'Ese comprador no es de esta leche.' });
      e.nombre = c.nombre;
    }
    const total = r2(ordenos.reduce((s, t) => s + t.cantidad, 0));
    // Clave del envío (app sin señal): si ya llegó, no se anota otra vez
    const clave = b.clave == null || b.clave === '' ? null : String(b.clave);
    if (clave !== null && !/^[A-Za-z0-9-]{8,64}$/.test(clave)) return res.status(400).json({ message: 'La clave del envío no es válida.' });
    const repetido = await withTransaction(async (tx) => {
      // Bloquea el producto: dos toques seguidos no anotan el mismo día dos veces
      await tx('SELECT id FROM public.finca_productos WHERE id = $1 FOR UPDATE', [p.id_finca_producto]);
      if (clave) {
        const nuevo = await tx(
          'INSERT INTO public.lecheria_envios (clave, id_finca_producto, id_usuario) VALUES ($1, $2, $3) ON CONFLICT (clave) DO NOTHING RETURNING clave',
          [clave, p.id_finca_producto, req.userId]);
        if (!nuevo.rowCount) return true;
      }
      if (ordenos.length) {
        const ya = await tx(
          `SELECT turno, cantidad::float AS cantidad FROM public.produccion_registros
           WHERE id_finca_producto = $1 AND fecha = $2 AND turno = ANY($3::text[]) AND NOT demo`,
          [p.id_finca_producto, fecha, ordenos.map(o => o.turno)]);
        if (ya.rows.length) {
          const y = ya.rows[0];
          throw fallo(409, `El ordeño de la ${y.turno === 'manana' ? 'mañana' : 'tarde'} de ese día ya está anotado (${numero(y.cantidad)} ${p.unidad || ''}). Para corregirlo, quítelo de la lista del día y anótelo de nuevo.`.replace(' )', ')'));
        }
        for (const o of ordenos) {
          await tx(
            'INSERT INTO public.produccion_registros (id_finca_producto, fecha, cantidad, turno, creado_por) VALUES ($1, $2, $3, $4, $5)',
            [p.id_finca_producto, fecha, o.cantidad, o.turno, req.userId]);
        }
        await tx('UPDATE public.finca_productos SET stock = stock + $2, actualizado_en = now() WHERE id = $1', [p.id_finca_producto, total]);
      }
      // Terneros, casa y pérdida: una vez por día cada uno (como los turnos); para cambiarlo se quita y se anota de nuevo
      if (salidas.length) {
        const ya = await tx(
          `SELECT destino, SUM(cantidad)::float AS cantidad FROM public.produccion_salidas
           WHERE id_finca_producto = $1 AND fecha = $2 AND destino = ANY($3::text[]) GROUP BY destino`,
          [p.id_finca_producto, fecha, salidas.map(s => s.destino)]);
        if (ya.rows.length) {
          const y = ya.rows[0];
          const nombre = { animales: 'lo de los terneros', casa: 'lo de la casa', perdida: 'la pérdida' }[y.destino];
          throw fallo(409, `Ya anotó ${nombre} de ese día (${numero(y.cantidad)} ${p.unidad || ''}). Para cambiarlo, quítelo de la lista del día y anótelo de nuevo con el total.`.replace(' )', ')'));
        }
      }
      for (const s of salidas) await registrarSalidaTx(tx, p, { fecha, ...s, notas: null }, req.userId);
      for (const e of aEntregar) {
        const pr = (await tx('SELECT precio FROM public.leche_precios WHERE id_comprador = $1 AND desde <= $2 ORDER BY desde DESC LIMIT 1', [e.idComprador, fecha])).rows[0];
        await registrarEntregaTx(tx, p, { fecha, comprador: e.nombre, cantidad: e.cantidad, notas: null, idComprador: e.idComprador, precio: pr ? pr.precio : null }, req.userId);
      }
      return false;
    });
    if (repetido) return res.status(200).json({ message: 'Este ordeño ya se había recibido.', repetido: true });
    const entregado = r2(aEntregar.reduce((s, e) => s + e.cantidad, 0));
    auditar(req, 'LECHERIA_DIA', `${p.producto} ${fecha}: ordeño ${total}, entregado ${entregado}`);
    return res.status(201).json({
      message: [total ? `Ordeño anotado: ${numero(total)} ${p.unidad || ''}.` : null,
        entregado ? `Entregado: ${numero(entregado)} ${p.unidad || ''} por cobrar.` : null].filter(Boolean).join(' ').replace(/\s+\./g, '.') || 'Día anotado.'
    });
  } catch (error) {
    return responder(error, res, next);
  }
};

// ---------------------------------------------------------------------------
// Compradores y precios
// ---------------------------------------------------------------------------

/** Plazo de pago en días (1 a 365) o null; NaN si no es válido. */
function leerPlazo(v) {
  if (v === undefined || v === null || v === '' || Number(v) === 0) return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 365 ? n : NaN;
}

function leerPrecio(b) {
  const precio = r4(b?.precio);
  if (!(precio > 0) || precio > 9999) throw fallo(400, 'Indique el precio por litro.');
  const desde = b?.desde ? String(b.desde).slice(0, 10) : hoyISO();
  if (!fechaValida(desde)) throw fallo(400, 'La fecha del precio no es válida.');
  return { precio, desde };
}

async function marcarHabitual(tx, idFP, idComprador) {
  await tx('UPDATE public.leche_compradores SET habitual = (id = $2) WHERE id_finca_producto = $1', [idFP, idComprador]);
}

/** POST /api/lecheria/:id/compradores { nombre, precio, desde, habitual, plazo_dias } */
export const crearComprador = async (req, res, next) => {
  try {
    const p = await lechePropia(req, req.params.id);
    const b = req.body || {};
    const nombre = textoCorto(b.nombre, 160);
    if (!nombre) return res.status(400).json({ message: 'Escriba el nombre del comprador.' });
    const precio = b.precio ? leerPrecio(b) : null;
    const plazo = leerPlazo(b.plazo_dias);
    if (Number.isNaN(plazo)) return res.status(400).json({ message: 'El plazo de pago debe ser de 1 a 365 días.' });
    const id = await withTransaction(async (tx) => {
      const ya = await tx('SELECT id FROM public.leche_compradores WHERE id_finca_producto = $1 AND lower(nombre) = lower($2)', [p.id_finca_producto, nombre]);
      if (ya.rowCount) throw fallo(409, `Ya tiene un comprador llamado ${nombre}.`);
      const hay = (await tx('SELECT COUNT(*)::int AS n FROM public.leche_compradores WHERE id_finca_producto = $1 AND activo', [p.id_finca_producto])).rows[0].n;
      const nuevo = (await tx('INSERT INTO public.leche_compradores (id_finca_producto, nombre, creado_por, plazo_dias) VALUES ($1, $2, $3, $4) RETURNING id',
        [p.id_finca_producto, nombre, req.userId, plazo])).rows[0].id;
      if (b.habitual || !hay) await marcarHabitual(tx, p.id_finca_producto, nuevo);
      if (precio) await tx('INSERT INTO public.leche_precios (id_comprador, desde, precio, creado_por) VALUES ($1, $2, $3, $4)', [nuevo, precio.desde, precio.precio, req.userId]);
      return nuevo;
    });
    auditar(req, 'LECHERIA_COMPRADOR', `${p.producto}: comprador ${nombre}`);
    return res.status(201).json({ message: `Comprador ${nombre} agregado.`, id });
  } catch (error) {
    return responder(error, res, next);
  }
};

/** PATCH /api/lecheria/compradores/:id { nombre?, habitual?, activo?, plazo_dias? } */
export const editarComprador = async (req, res, next) => {
  try {
    const { c, p } = await compradorPropio(req, req.params.id);
    const b = req.body || {};
    const nombre = b.nombre !== undefined ? textoCorto(b.nombre, 160) : c.nombre;
    const plazo = b.plazo_dias !== undefined ? leerPlazo(b.plazo_dias) : c.plazo_dias;
    if (Number.isNaN(plazo)) return res.status(400).json({ message: 'El plazo de pago debe ser de 1 a 365 días.' });
    if (!nombre) return res.status(400).json({ message: 'Escriba el nombre del comprador.' });
    await withTransaction(async (tx) => {
      if (normalizar(nombre) !== normalizar(c.nombre)) {
        const ya = await tx('SELECT id FROM public.leche_compradores WHERE id_finca_producto = $1 AND lower(nombre) = lower($2) AND id <> $3', [p.id_finca_producto, nombre, c.id]);
        if (ya.rowCount) throw fallo(409, `Ya tiene un comprador llamado ${nombre}.`);
      }
      const activo = b.activo === undefined ? c.activo : !!b.activo;
      await tx('UPDATE public.leche_compradores SET nombre = $2, activo = $3, plazo_dias = $4, habitual = CASE WHEN $3 THEN habitual ELSE false END WHERE id = $1', [c.id, nombre, activo, plazo]);
      // Las entregas sin pagar toman el nombre nuevo (las pagadas guardan el que tenían)
      if (nombre !== c.nombre) await tx('UPDATE public.produccion_entregas SET comprador = $2 WHERE id_comprador = $1 AND id_venta IS NULL', [c.id, nombre]);
      if (b.habitual && activo) await marcarHabitual(tx, p.id_finca_producto, c.id);
    });
    return res.status(200).json({ message: 'Comprador actualizado.' });
  } catch (error) {
    return responder(error, res, next);
  }
};

/** POST /api/lecheria/compradores/:id/precios { precio, desde } — las entregas sin pagar toman el precio de su día. */
export const fijarPrecio = async (req, res, next) => {
  try {
    const { c } = await compradorPropio(req, req.params.id);
    const { precio, desde } = leerPrecio(req.body);
    await withTransaction(async (tx) => {
      await tx(
        `INSERT INTO public.leche_precios (id_comprador, desde, precio, creado_por) VALUES ($1, $2, $3, $4)
         ON CONFLICT (id_comprador, desde) DO UPDATE SET precio = EXCLUDED.precio, creado_por = EXCLUDED.creado_por, creado_en = now()`,
        [c.id, desde, precio, req.userId]);
      await repreciar(tx, { idComprador: c.id });
    });
    auditar(req, 'LECHERIA_PRECIO', `${c.nombre}: B/. ${precio} desde ${desde}`);
    return res.status(200).json({ message: `Precio de ${c.nombre}: B/. ${precio.toFixed(4)} por litro desde el ${enLetra(desde)}.` });
  } catch (error) {
    return responder(error, res, next);
  }
};

// ---------------------------------------------------------------------------
// Me pagaron
// ---------------------------------------------------------------------------

/**
 * Reparte un pago entre las entregas sin pagar, de la más antigua a la más nueva.
 * monto = lo que recibió (neto). Lo que cubre litros = monto + descuentos − bonificación.
 * Los litros que la planta no pagó salen primero de las entregas más antiguas (cuentan como merma).
 * Lo que sobre después de pagar toda la deuda se toma como bonificación.
 */
function repartirPago(pendientes, { monto, bonificacion, totalDescuentos, noPagados }) {
  let porCubrir = r2(monto + totalDescuentos - bonificacion);
  let sinPagar = noPagados;
  const partes = []; // { e, litros, valor, noPagado }
  for (const e of pendientes) {
    let disponible = e.cantidad;
    if (sinPagar > 0) {
      const l = Math.min(sinPagar, disponible);
      partes.push({ e, litros: r2(l), valor: 0, noPagado: true });
      sinPagar = r2(sinPagar - l);
      disponible = r2(disponible - l);
    }
    if (disponible <= 0 || porCubrir <= 0) continue;
    const valor = r2(disponible * e.precio);
    if (valor <= porCubrir + 0.004) {
      partes.push({ e, litros: disponible, valor, noPagado: false });
      porCubrir = r2(porCubrir - valor);
    } else {
      const litros = Math.floor((porCubrir / e.precio) * 100) / 100;
      if (litros > 0) partes.push({ e, litros, valor: porCubrir, noPagado: false });
      porCubrir = 0;
    }
  }
  return { partes, sobrante: r2(Math.max(0, porCubrir)), sinCubrirNoPagados: sinPagar };
}

async function calcularPago(req, c, p, lector = query) {
  const b = req.body || {};
  const monto = r2(b.monto);
  if (!(monto > 0) || monto > 999999999) throw fallo(400, 'Escriba cuánto le pagaron.');
  const fecha = b.fecha ? String(b.fecha).slice(0, 10) : hoyISO();
  if (!fechaValida(fecha) || fecha > hoyISO()) throw fallo(400, 'La fecha del pago no es válida o es futura.');
  const bonificacion = r2(Number(b.bonificacion) || 0);
  const noPagados = r2(Number(b.no_pagados) || 0);
  if (bonificacion < 0 || noPagados < 0) throw fallo(400, 'Revise la bonificación y los litros no pagados.');
  const descuentos = (Array.isArray(b.descuentos) ? b.descuentos : [])
    .map(g => ({ concepto: textoCorto(g?.concepto, 80) || 'Descuento', monto: r2(Number(g?.monto) || 0) }))
    .filter(g => g.monto > 0).slice(0, 20);
  const totalDescuentos = r2(descuentos.reduce((s, g) => s + g.monto, 0));
  const pendientes = (await lector(
    `SELECT id, to_char(fecha, 'YYYY-MM-DD') AS fecha, cantidad::float AS cantidad, precio::float AS precio, comprador, notas, creado_por
     FROM public.produccion_entregas WHERE id_comprador = $1 AND id_venta IS NULL AND fecha <= $2
     ORDER BY fecha, id ${lector === query ? '' : 'FOR UPDATE'}`, [c.id, fecha])).rows;
  if (!pendientes.length) throw fallo(409, `No hay leche por cobrar a ${c.nombre} hasta esa fecha.`);
  if (pendientes.some(e => !(e.precio > 0))) throw fallo(409, `Ponga primero el precio por litro de ${c.nombre}: hay entregas sin precio.`);
  const totalLitros = r2(pendientes.reduce((s, e) => s + e.cantidad, 0));
  if (noPagados > totalLitros) throw fallo(400, `Los litros no pagados no pueden ser más que los entregados (${numero(totalLitros)}).`);
  const deuda = r2(pendientes.reduce((s, e) => s + e.cantidad * e.precio, 0));
  const reparto = repartirPago(pendientes, { monto, bonificacion, totalDescuentos, noPagados });
  const pagadas = reparto.partes.filter(x => !x.noPagado);
  const litrosPagados = r2(pagadas.reduce((s, x) => s + x.litros, 0));
  if (!(litrosPagados > 0)) throw fallo(400, 'Ese monto no alcanza para pagar ningún litro. Revise el monto, la bonificación y los descuentos.');
  const litrosNoPagados = r2(reparto.partes.filter(x => x.noPagado).reduce((s, x) => s + x.litros, 0));
  const valorCubierto = r2(pagadas.reduce((s, x) => s + x.valor, 0));
  const bonificacionTotal = r2(bonificacion + reparto.sobrante);
  const bruto = r2(monto + totalDescuentos);
  // Lo que queda debiendo: deuda menos lo cubierto y menos el valor de los litros no pagados
  const valorNoPagado = r2(reparto.partes.filter(x => x.noPagado).reduce((s, x) => s + x.litros * x.e.precio, 0));
  const quedaDebiendo = r2(Math.max(0, deuda - valorCubierto - valorNoPagado));
  const fechas = reparto.partes.map(x => x.e.fecha);
  return {
    monto, fecha, bonificacion: bonificacionTotal, sobrante: reparto.sobrante, descuentos, totalDescuentos, bruto,
    litrosPagados, litrosNoPagados, valorCubierto, deuda, quedaDebiendo, partes: reparto.partes,
    desde: fechas.reduce((a, f) => (f < a ? f : a)), hasta: fechas.reduce((a, f) => (f > a ? f : a)),
    precio: r4(valorCubierto / litrosPagados),
    metodo: Object.hasOwn(METODOS, b.metodo) ? b.metodo : 'transferencia',
    referencia: textoCorto(b.referencia, 80), notas: textoCorto(b.notas, 500)
  };
}

/** POST /api/lecheria/compradores/:id/pagos/previsualizar — qué paga y cuánto queda debiendo. */
export const previsualizarPago = async (req, res, next) => {
  try {
    const { c, p } = await compradorPropio(req, req.params.id);
    const x = await calcularPago(req, c, p);
    return res.status(200).json({
      deuda: x.deuda, litros_pagados: x.litrosPagados, litros_no_pagados: x.litrosNoPagados, precio: x.precio,
      desde: x.desde, hasta: x.hasta, bonificacion: x.bonificacion, sobrante: x.sobrante, total_descuentos: x.totalDescuentos,
      queda_debiendo: x.quedaDebiendo
    });
  } catch (error) {
    return responder(error, res, next);
  }
};

/** POST /api/lecheria/compradores/:id/pagos { monto, fecha, metodo, referencia, bonificacion, descuentos, no_pagados, notas } */
export const registrarPago = async (req, res, next) => {
  try {
    const { c, p } = await compradorPropio(req, req.params.id);
    const finca = (await query('SELECT id_propietario FROM public.fincas WHERE id_finca = $1', [p.finca_id])).rows[0];
    // Calidad del recibo (L5): opcional; un dato fuera de rango responde 400
    const calidad = leerCalidad(req.body?.calidad);
    let x;
    const idVenta = await withTransaction(async (tx) => {
      // Se bloquean las entregas: dos toques seguidos no cobran lo mismo dos veces
      x = await calcularPago(req, c, p, tx);
      const u = p.unidad || 'l';
      const detalle = [
        `Pago de ${c.nombre} por ${METODOS[x.metodo]}${x.referencia ? ` (ref. ${x.referencia})` : ''}.`,
        `Entregas del ${enLetra(x.desde)} al ${enLetra(x.hasta)}: pagó ${numero(x.litrosPagados)} ${u}${x.litrosNoPagados ? `, no pagó ${numero(x.litrosNoPagados)} ${u}` : ''}.`,
        x.bonificacion > 0 ? `Bonificación de B/. ${x.bonificacion.toFixed(2)}.` : null,
        x.notas
      ].filter(Boolean).join(' ');
      const liquidacion = {
        desde: x.desde, hasta: x.hasta, entregas: new Set(x.partes.map(y => y.e.id)).size,
        entregado: r2(x.litrosPagados + x.litrosNoPagados), pagado: x.litrosPagados, precio: x.precio, bonificacion: x.bonificacion,
        comprador_leche: c.id, metodo: x.metodo, referencia: x.referencia, ...(calidad ? { calidad } : {})
      };
      const ins = await tx(
        `INSERT INTO public.ventas
           (tipo, id_finca, fecha, id_vendedor, comprador_tipo, id_comprador, comprador_nombre, modalidad, total_reses, total_bruto, gastos,
            total_gastos, total_neto, forma_pago, fecha_vencimiento, saldo, notas, creado_por, liquidacion)
         VALUES ('productos',$1,$2,$3,'externo',NULL,$4,'unidad',0,$5,$6::jsonb,$7,$8,'contado',NULL,0,$9,$10,$11::jsonb) RETURNING id_venta`,
        [p.finca_id, x.fecha, finca.id_propietario, c.nombre, x.bruto, JSON.stringify(x.descuentos), x.totalDescuentos, x.monto,
         detalle, req.userId, JSON.stringify(liquidacion)]);
      const id = ins.rows[0].id_venta;
      await tx(
        `INSERT INTO public.venta_productos (id_venta, id_finca_producto, producto, unidad, cantidad, precio_unitario, total, gasto, neto)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [id, p.id_finca_producto, p.producto.slice(0, 160), p.unidad, x.litrosPagados, r4(x.bruto / x.litrosPagados), x.bruto, x.totalDescuentos, x.monto]);
      // Cada entrega tocada queda en esta venta; si solo se cubrió una parte, el resto sigue por cobrar en otra fila
      const usado = new Map();
      for (const parte of x.partes) usado.set(parte.e.id, r2((usado.get(parte.e.id) || 0) + parte.litros));
      for (const e of new Map(x.partes.map(y => [y.e.id, y.e])).values()) {
        const litros = usado.get(e.id);
        const resto = r2(e.cantidad - litros);
        await tx('UPDATE public.produccion_entregas SET cantidad = $2, id_venta = $3 WHERE id = $1', [e.id, litros, id]);
        if (resto > 0) {
          await tx(
            `INSERT INTO public.produccion_entregas (id_finca_producto, fecha, comprador, cantidad, notas, creado_por, id_comprador, precio)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [p.id_finca_producto, e.fecha, e.comprador, resto, e.notas, e.creado_por, c.id, e.precio]);
        }
      }
      const actual = (await tx('SELECT precio FROM public.leche_precios WHERE id_comprador = $1 AND desde <= $2 ORDER BY desde DESC LIMIT 1', [c.id, hoyISO()])).rows[0];
      if (actual) await tx('UPDATE public.finca_productos SET precio = $2, actualizado_en = now() WHERE id = $1', [p.id_finca_producto, r2(actual.precio)]);
      return id;
    });
    auditar(req, 'LECHERIA_PAGO', `Venta #${idVenta}: ${c.nombre} pagó B/. ${x.monto.toFixed(2)} (${x.litrosPagados} l)`);
    const queda = x.quedaDebiendo > 0 ? ` ${c.nombre} todavía le debe B/. ${x.quedaDebiendo.toFixed(2)}.` : ` ${c.nombre} quedó al día.`;
    // Calidad fuera de referencia: aviso al dueño con el consejo (sin montos)
    const alertas = revisarCalidad(calidad, await referenciasCalidad());
    if (alertas.length && finca?.id_propietario) {
      await crearNotificaciones([{
        idUsuario: finca.id_propietario, tipo: 'lecheria', titulo: '⚠️ Calidad de la leche fuera de referencia',
        mensaje: `En el pago de ${c.nombre} del ${enLetra(x.fecha)}: ${alertas.map(a => a.texto).join('; ')}. ${[...new Set(alertas.map(a => a.consejo))].join(' ')}`,
        enlace: `/dashboard/mi-lecheria?producto=${p.id_finca_producto}`,
      }]).catch(() => 0);
    }
    return res.status(201).json({ message: `Pago registrado: B/. ${x.monto.toFixed(2)} por ${numero(x.litrosPagados)} ${p.unidad || 'l'}.${queda}`, id_venta: idVenta, queda_debiendo: x.quedaDebiendo, alertas });
  } catch (error) {
    return responder(error, res, next);
  }
};

/** Menú «Mi Lechería» (raíz, junto a Mis Cerdos y Mis Aves). Hereda los permisos que cada rol tiene en Mis Reses. */
/** GET /api/lecheria/calidad/referencias — campos y referencias de calidad (todos los ven). */
export const getReferenciasCalidad = async (req, res, next) => {
  try {
    const v = await referenciasCalidad();
    res.json({ campos: CAMPOS_CALIDAD, referencias: REFERENCIAS_CALIDAD.map(r => ({ clave: r.clave, campo: r.campo, tipo: r.tipo, nombre: r.nombre, inicial: r.valor, valor: v[r.clave] })) });
  } catch (e) { next(e); }
};

/** PUT /api/lecheria/calidad/referencias { clave: valor } — solo superadmin. */
export const guardarReferenciasCalidad = async (req, res, next) => {
  try {
    if (!esRolGlobal(req.userRol)) return res.status(403).json({ message: 'Solo el SUPERADMIN cambia las referencias de calidad de la leche.' });
    const b = req.body || {};
    const nuevos = {};
    for (const r of REFERENCIAS_CALIDAD) {
      if (b[r.clave] === undefined || b[r.clave] === null || b[r.clave] === '') continue;
      const n = Number(b[r.clave]);
      const c = CAMPOS_CALIDAD.find(x => x.clave === r.campo);
      if (!Number.isFinite(n) || n < c.min || n > c.max) return res.status(400).json({ message: `${r.nombre}: escriba un número entre ${c.min} y ${c.max.toLocaleString('en-US')}.` });
      nuevos[r.clave] = n;
    }
    for (const [clave, valor] of Object.entries(nuevos)) {
      await query(
        `INSERT INTO public.leche_calidad_referencias (clave, valor, actualizado_por, actualizado_en) VALUES ($1, $2, $3, now())
         ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor, actualizado_por = EXCLUDED.actualizado_por, actualizado_en = now()`,
        [clave, valor, req.userId]);
    }
    olvidarReferenciasCalidad();
    auditar(req, 'LECHE_CALIDAD_REFERENCIAS', `Referencias de calidad de la leche: ${JSON.stringify(nuevos)}`);
    res.json({ message: 'Referencias de calidad guardadas.' });
  } catch (e) { next(e); }
};

export async function ensureMenuLecheria() {
  try {
    const RUTA = '/mi-lecheria';
    let menu = await query('SELECT id FROM public.menus WHERE ruta = $1 ORDER BY id LIMIT 1', [RUTA]);
    if (menu.rowCount === 0) {
      const orden = await query(
        `SELECT COALESCE((SELECT orden FROM public.menus WHERE ruta = '/mis-aves' AND padre_id IS NULL LIMIT 1),
                         (SELECT MAX(orden) FROM public.menus WHERE padre_id IS NULL), 0) + 1 AS orden`);
      menu = await query(
        `INSERT INTO public.menus (nombre, ruta, icono, padre_id, orden, estado)
         VALUES ('Mi Lechería', $1, '🥛', NULL, $2, true) RETURNING id`, [RUTA, orden.rows[0].orden]);
      await query(
        `INSERT INTO public.rol_menu_permiso (rol_id, menu_id, permiso_id)
         SELECT DISTINCT x.rol_id, $1::bigint, x.permiso_id
         FROM public.rol_menu_permiso x
         JOIN public.menus m ON m.id = x.menu_id
         JOIN public.catalogo_rol cr ON cr.idrol = x.rol_id
         WHERE m.ruta = '/mis-reses' AND LOWER(cr.codigo) IN ('aso', 'asociado', 'superadmin')`,
        [menu.rows[0].id]);
      console.log('[DB Init] ✅ Menú "Mi Lechería" creado.');
    }
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar el menú de Mi Lechería:', error.message);
  }
}
