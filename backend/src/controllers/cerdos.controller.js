import { query, withTransaction } from '../db.js';
import { resolverScope } from '../security/scope.helper.js';
import { registrarAuditoria } from '../security/auditoria.service.js';
import { fincaAccesible } from './reses.controller.js';
import { enSegundoPlano } from '../notificaciones/notificaciones.service.js';
import { avisarVenta } from '../notificaciones/eventos.js';

/**
 * Mis Cerdos (prueba de concepto): cría y engorde de cerdos POR LOTE.
 *  - Compra: el lote nace con la compra (cabezas, kg y costo).
 *  - Camada: o nace en la finca (fecha de nacimiento, nacidos vivos, nacidos
 *    muertos y la cerda madre), sin costo de compra. Los nacidos muertos son
 *    un dato de la camada: no cuentan en las cabezas ni en la mortalidad.
 *  - Gastos: alimento, medicinas, veterinario... se anotan al lote.
 *  - Bajas: muertes u otras salidas sin venta (bajan las cabezas).
 *  - Ventas: por cabezas y kg; el lote se cierra solo al quedar en 0.
 * El resumen da costo total, ingresos, utilidad, costo por cabeza y por kg.
 * Permisos: matriz del menú /mis-cerdos. Alcance: solo los lotes propios
 * (el superadmin ve todos).
 */

const MENU = '/mis-cerdos';
export const TIPOS_GASTO_CERDOS = [
  { codigo: 'alimento', nombre: 'Alimento' },
  { codigo: 'medicina', nombre: 'Vacunas y medicinas' },
  { codigo: 'veterinario', nombre: 'Veterinario' },
  { codigo: 'mano_obra', nombre: 'Mano de obra' },
  { codigo: 'transporte', nombre: 'Transporte' },
  { codigo: 'instalaciones', nombre: 'Instalaciones y equipo' },
  { codigo: 'otro', nombre: 'Otro' }
];
const MOTIVOS_BAJA = ['muerte', 'consumo', 'robo', 'otro'];

// ---------------------------------------------------------------------------
// Tablas y menú (idempotente; se llama al arrancar el servidor)
// ---------------------------------------------------------------------------
export const ensureCerdos = async () => {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS public.cerdos_lotes (
        id_lote bigserial PRIMARY KEY,
        id_propietario bigint NOT NULL,
        id_finca bigint REFERENCES public.fincas(id_finca) ON DELETE RESTRICT,
        nombre varchar(80) NOT NULL,
        fecha_compra date NOT NULL,
        cabezas integer NOT NULL CHECK (cabezas > 0),
        peso_compra_kg numeric(10,2) CHECK (peso_compra_kg IS NULL OR peso_compra_kg >= 0),
        costo_compra numeric(12,2) NOT NULL DEFAULT 0 CHECK (costo_compra >= 0),
        proveedor varchar(120),
        estado varchar(12) NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'cerrado')),
        notas varchar(1000),
        creado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now(),
        actualizado_en timestamptz NOT NULL DEFAULT now()
      )`);
    // Camadas nacidas en la finca (origen 'camada'): fecha_compra guarda la fecha de nacimiento.
    await query(`ALTER TABLE public.cerdos_lotes
      ADD COLUMN IF NOT EXISTS origen varchar(10) NOT NULL DEFAULT 'compra' CHECK (origen IN ('compra', 'camada')),
      ADD COLUMN IF NOT EXISTS nacidos_muertos integer CHECK (nacidos_muertos IS NULL OR nacidos_muertos >= 0),
      ADD COLUMN IF NOT EXISTS madre varchar(80)`);
    await query('CREATE INDEX IF NOT EXISTS cerdos_lotes_prop_idx ON public.cerdos_lotes (id_propietario, estado)');

    await query(`
      CREATE TABLE IF NOT EXISTS public.cerdos_gastos (
        id_gasto bigserial PRIMARY KEY,
        id_lote bigint NOT NULL REFERENCES public.cerdos_lotes(id_lote) ON DELETE CASCADE,
        fecha date NOT NULL,
        tipo varchar(40) NOT NULL,
        descripcion varchar(200),
        cantidad numeric(10,2),
        unidad varchar(20),
        monto numeric(12,2) NOT NULL CHECK (monto > 0),
        proveedor varchar(120),
        creado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now()
      )`);
    await query('CREATE INDEX IF NOT EXISTS cerdos_gastos_lote_idx ON public.cerdos_gastos (id_lote, fecha DESC)');

    await query(`
      CREATE TABLE IF NOT EXISTS public.cerdos_ventas (
        id_venta bigserial PRIMARY KEY,
        id_lote bigint NOT NULL REFERENCES public.cerdos_lotes(id_lote) ON DELETE CASCADE,
        fecha date NOT NULL,
        cabezas integer NOT NULL CHECK (cabezas > 0),
        peso_kg numeric(10,2) CHECK (peso_kg IS NULL OR peso_kg >= 0),
        monto numeric(12,2) NOT NULL CHECK (monto > 0),
        comprador varchar(120),
        notas varchar(500),
        creado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now()
      )`);
    // Venta como en reses: queda en «Mis Ventas» (ventas.tipo 'cerdos') con comprador, gastos de venta y comprobante
    await query(`ALTER TABLE public.cerdos_ventas
      ADD COLUMN IF NOT EXISTS venta_id bigint REFERENCES public.ventas(id_venta) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS modalidad varchar(10),
      ADD COLUMN IF NOT EXISTS precio_kg numeric(10,4),
      ADD COLUMN IF NOT EXISTS gasto numeric(12,2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS neto numeric(12,2)`);
    await query('CREATE INDEX IF NOT EXISTS cerdos_ventas_venta_idx ON public.cerdos_ventas (venta_id)');
    await query('CREATE INDEX IF NOT EXISTS cerdos_ventas_lote_idx ON public.cerdos_ventas (id_lote, fecha DESC)');

    await query(`
      CREATE TABLE IF NOT EXISTS public.cerdos_bajas (
        id_baja bigserial PRIMARY KEY,
        id_lote bigint NOT NULL REFERENCES public.cerdos_lotes(id_lote) ON DELETE CASCADE,
        fecha date NOT NULL,
        cabezas integer NOT NULL CHECK (cabezas > 0),
        motivo varchar(20) NOT NULL DEFAULT 'muerte',
        notas varchar(500),
        creado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now()
      )`);
    await query('CREATE INDEX IF NOT EXISTS cerdos_bajas_lote_idx ON public.cerdos_bajas (id_lote, fecha DESC)');

    // Menú "Mis Cerdos" (raíz). Al crearse hereda los permisos que el rol asociado tiene en Mis Reses.
    let menu = await query('SELECT id FROM public.menus WHERE ruta = $1 ORDER BY id LIMIT 1', [MENU]);
    if (menu.rowCount === 0) {
      const orden = await query('SELECT COALESCE(MAX(orden), 0) + 1 AS orden FROM public.menus WHERE padre_id IS NULL');
      menu = await query(
        `INSERT INTO public.menus (nombre, ruta, icono, padre_id, orden, estado)
         VALUES ('Mis Cerdos', $1, '🐖', NULL, $2, true) RETURNING id`,
        [MENU, orden.rows[0].orden]
      );
      await query(
        `INSERT INTO public.rol_menu_permiso (rol_id, menu_id, permiso_id)
         SELECT DISTINCT x.rol_id, $1::bigint, x.permiso_id
         FROM public.rol_menu_permiso x
         JOIN public.menus m ON m.id = x.menu_id
         JOIN public.catalogo_rol cr ON cr.idrol = x.rol_id
         WHERE m.ruta = '/mis-reses' AND LOWER(cr.codigo) IN ('aso', 'asociado')`,
        [menu.rows[0].id]
      );
      console.log('[DB Init] ✅ Menú "Mis Cerdos" creado.');
    }
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar el módulo de cerdos:', error.message);
  }
};

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------
const auditar = (req, evento, descripcion) =>
  registrarAuditoria({ idUsuario: req.userId, evento, descripcion, ip: req.ip, userAgent: req.headers['user-agent'] }).catch(() => {});

async function tienePermiso(req, codigo) {
  if (resolverScope(req).esGlobal) return true;
  if (!req.userRolId) return false;
  const r = await query(
    `SELECT 1 FROM public.rol_menu_permiso rmp
     JOIN public.menus m ON m.id = rmp.menu_id
     JOIN public.permisos p ON p.id = rmp.permiso_id
     WHERE rmp.rol_id = $1 AND m.ruta = $2 AND LOWER(p.codigo) = LOWER($3) LIMIT 1`,
    [req.userRolId, MENU, codigo]
  );
  return r.rowCount > 0;
}

const MSJ_PERMISO = {
  ver: 'Su rol no tiene permiso para ver cerdos.',
  crear: 'Su rol no tiene permiso para registrar cerdos.',
  editar: 'Su rol no tiene permiso para editar cerdos.',
  eliminar: 'Su rol no tiene permiso para eliminar registros de cerdos.'
};

const entero = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
const texto = (v, max) => { if (v === undefined || v === null) return null; const s = String(v).trim(); return s ? s.slice(0, max) : null; };
const numOpc = (v) => (v === '' || v === undefined || v === null ? null : Number(v));
const hoyISO = () => new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10);
const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;
function fechaValida(v) {
  const f = v ? String(v).slice(0, 10) : hoyISO();
  if (!FECHA_RE.test(f) || Number.isNaN(Date.parse(f))) return { error: 'La fecha no es válida.' };
  if (f > hoyISO()) return { error: 'La fecha no puede ser futura.' };
  return { fecha: f };
}
const montoValido = (n, { cero = false } = {}) => Number.isFinite(n) && (cero ? n >= 0 : n > 0) && n <= 9999999999;

/** Lote con su resumen calculado. `donde` usa el alias l. */
const SELECT_LOTES = `
  SELECT l.*, l.fecha_compra::text AS fecha_compra, f.nombre_finca,
    TRIM(CONCAT(u.nombre, ' ', COALESCE(u.apellidos, ''))) AS propietario,
    COALESCE(g.total, 0)::float AS gastos,
    COALESCE(v.cabezas, 0)::int AS vendidas,
    COALESCE(v.kg, 0)::float AS kg_vendidos,
    COALESCE(v.total, 0)::float AS ingresos,
    COALESCE(v.gasto, 0)::float AS gastos_venta,
    COALESCE(b.muertes, 0)::int AS muertes,
    COALESCE(b.cabezas, 0)::int AS bajas,
    g.ultima::text AS ultimo_gasto
  FROM public.cerdos_lotes l
  LEFT JOIN public.fincas f ON f.id_finca = l.id_finca
  LEFT JOIN public.usuarios u ON u."idUsuario" = l.id_propietario
  LEFT JOIN LATERAL (SELECT SUM(monto) AS total, MAX(fecha) AS ultima FROM public.cerdos_gastos WHERE id_lote = l.id_lote) g ON true
  LEFT JOIN LATERAL (SELECT SUM(cabezas) AS cabezas, SUM(peso_kg) AS kg, SUM(monto) AS total, SUM(gasto) AS gasto FROM public.cerdos_ventas WHERE id_lote = l.id_lote) v ON true
  LEFT JOIN LATERAL (SELECT SUM(cabezas) AS cabezas, SUM(cabezas) FILTER (WHERE motivo = 'muerte') AS muertes FROM public.cerdos_bajas WHERE id_lote = l.id_lote) b ON true`;

const r2 = (n) => Math.round(n * 100) / 100;

/** Agrega los indicadores de la prueba de concepto. */
function conResumen(l) {
  const costoCompra = Number(l.costo_compra) || 0;
  const costoTotal = costoCompra + l.gastos;
  const actuales = l.cabezas - l.vendidas - l.bajas;
  // Los gastos de la venta (transporte, entrega, comisión…) bajan la utilidad
  const utilidad = l.ingresos - costoTotal - (l.gastos_venta || 0);
  return {
    ...l,
    id_lote: Number(l.id_lote),
    id_finca: l.id_finca == null ? null : Number(l.id_finca),
    costo_compra: costoCompra,
    origen: l.origen || 'compra',
    nacidos_muertos: l.nacidos_muertos == null ? null : Number(l.nacidos_muertos),
    peso_compra_kg: l.peso_compra_kg == null ? null : Number(l.peso_compra_kg),
    resumen: {
      cabezas_actuales: actuales,
      costo_total: r2(costoTotal),
      utilidad: r2(utilidad),
      margen_pct: l.ingresos > 0 ? r2((utilidad / l.ingresos) * 100) : null,
      costo_por_cabeza: r2(costoTotal / l.cabezas),
      costo_por_kg_vendido: l.kg_vendidos > 0 ? r2(costoTotal / l.kg_vendidos) : null,
      precio_prom_kg: l.kg_vendidos > 0 ? r2(l.ingresos / l.kg_vendidos) : null,
      precio_prom_cabeza: l.vendidas > 0 ? r2(l.ingresos / l.vendidas) : null,
      mortalidad_pct: r2((l.muertes / l.cabezas) * 100),
      // Lo que el lote todavía tiene que vender (por cabeza) para no perder
      equilibrio_por_cabeza: actuales > 0 && utilidad < 0 ? r2(-utilidad / actuales) : null
    }
  };
}

/** Lote dentro del alcance (propio, o cualquiera para el superadmin). `tx` opcional para bloquear la fila. */
async function loteAccesible(req, idLote, tx = null) {
  const id = entero(idLote);
  if (!id) return null;
  const params = [id];
  let cond = 'TRUE';
  if (!resolverScope(req).esGlobal) { params.push(req.userId); cond = `l.id_propietario = $2`; }
  const ejecutar = tx || query;
  const r = await ejecutar(`SELECT l.* FROM public.cerdos_lotes l WHERE l.id_lote = $1 AND ${cond}${tx ? ' FOR UPDATE' : ''}`, params);
  return r.rows[0] || null;
}

/** ¿La fecha es anterior a la compra del lote? */
async function anteriorACompra(tx, fecha, lote) {
  const r = await tx('SELECT $1::date < $2::date AS antes', [fecha, lote.fecha_compra]);
  return r.rows[0].antes === true;
}

/** ¿El lote tiene gastos, ventas o bajas con fecha anterior a esta? */
async function movimientosAntesDe(tx, idLote, fecha) {
  const r = await tx(
    `SELECT EXISTS (SELECT 1 FROM public.cerdos_gastos WHERE id_lote = $1 AND fecha < $2::date)
         OR EXISTS (SELECT 1 FROM public.cerdos_ventas WHERE id_lote = $1 AND fecha < $2::date)
         OR EXISTS (SELECT 1 FROM public.cerdos_bajas WHERE id_lote = $1 AND fecha < $2::date) AS hay`,
    [idLote, fecha]
  );
  return r.rows[0].hay === true;
}

/** Cabezas que quedan en el lote (dentro de la transacción). */
async function cabezasDisponibles(tx, lote) {
  const r = await tx(
    `SELECT $2::int - COALESCE((SELECT SUM(cabezas) FROM public.cerdos_ventas WHERE id_lote = $1), 0)
                    - COALESCE((SELECT SUM(cabezas) FROM public.cerdos_bajas WHERE id_lote = $1), 0) AS quedan`,
    [lote.id_lote, lote.cabezas]
  );
  return Number(r.rows[0].quedan);
}

/** Cierra el lote cuando no le quedan cabezas y lo reabre si vuelven a quedar. */
async function ajustarEstado(tx, lote) {
  const quedan = await cabezasDisponibles(tx, lote);
  await tx(
    `UPDATE public.cerdos_lotes SET estado = $2, actualizado_en = now() WHERE id_lote = $1`,
    [lote.id_lote, quedan > 0 ? 'activo' : 'cerrado']
  );
}

async function cargarLote(id) {
  const r = await query(`${SELECT_LOTES} WHERE l.id_lote = $1`, [id]);
  return r.rows[0] ? conResumen(r.rows[0]) : null;
}

// ---------------------------------------------------------------------------
// Lotes
// ---------------------------------------------------------------------------
export const getTipos = async (req, res) => {
  res.json({ gastos: TIPOS_GASTO_CERDOS, motivos_baja: MOTIVOS_BAJA });
};

export const getLotes = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'ver'))) return res.status(403).json({ message: MSJ_PERMISO.ver });
    const params = [];
    const cond = [];
    if (!resolverScope(req).esGlobal) { params.push(req.userId); cond.push(`l.id_propietario = $${params.length}`); }
    if (['activo', 'cerrado'].includes(req.query.estado)) { params.push(req.query.estado); cond.push(`l.estado = $${params.length}`); }
    const r = await query(
      `${SELECT_LOTES} ${cond.length ? 'WHERE ' + cond.join(' AND ') : ''} ORDER BY l.estado, l.fecha_compra DESC, l.id_lote DESC`,
      params
    );
    res.json(r.rows.map(conResumen));
  } catch (e) { next(e); }
};

export const getLote = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'ver'))) return res.status(403).json({ message: MSJ_PERMISO.ver });
    const lote = await loteAccesible(req, req.params.id);
    if (!lote) return res.status(404).json({ message: 'Lote no encontrado.' });
    const [datos, gastos, ventas, bajas] = await Promise.all([
      cargarLote(lote.id_lote),
      query('SELECT g.*, g.fecha::text AS fecha FROM public.cerdos_gastos g WHERE g.id_lote = $1 ORDER BY g.fecha DESC, g.id_gasto DESC', [lote.id_lote]),
      query('SELECT v.*, v.fecha::text AS fecha FROM public.cerdos_ventas v WHERE v.id_lote = $1 ORDER BY v.fecha DESC, v.id_venta DESC', [lote.id_lote]),
      query('SELECT b.*, b.fecha::text AS fecha FROM public.cerdos_bajas b WHERE b.id_lote = $1 ORDER BY b.fecha DESC, b.id_baja DESC', [lote.id_lote])
    ]);
    res.json({ ...datos, gastos_detalle: gastos.rows, ventas_detalle: ventas.rows, bajas_detalle: bajas.rows });
  } catch (e) { next(e); }
};

async function normalizarLote(req, body) {
  const origen = body.origen === 'camada' ? 'camada' : 'compra';
  const camada = origen === 'camada';
  const nombre = texto(body.nombre, 80);
  if (!nombre) return { error: camada ? 'Escriba un nombre para la camada (ej. «Camada de la Pinta»).' : 'Escriba un nombre para el lote (ej. «Lote enero»).' };
  const f = fechaValida(body.fecha_compra);
  if (f.error) return f;
  const cabezas = Number(body.cabezas);
  if (!Number.isInteger(cabezas) || cabezas <= 0 || cabezas > 100000) {
    return { error: camada ? 'Indique cuántos lechones nacieron vivos (número entero mayor que 0).' : 'Indique cuántos cerdos compró (número entero mayor que 0).' };
  }
  const peso = numOpc(body.peso_compra_kg);
  if (peso !== null && (!Number.isFinite(peso) || peso < 0 || peso > 99999999)) return { error: camada ? 'El peso al nacer no es válido.' : 'El peso de compra no es válido.' };
  const costo = camada ? 0 : Number(body.costo_compra);
  if (!montoValido(costo, { cero: true })) return { error: 'Indique el costo de la compra (0 si fueron propios).' };
  let nacidosMuertos = null;
  if (camada) {
    nacidosMuertos = numOpc(body.nacidos_muertos) ?? 0;
    if (!Number.isInteger(nacidosMuertos) || nacidosMuertos < 0 || nacidosMuertos > 1000) return { error: 'Los nacidos muertos deben ser un número entero (0 o más).' };
  }
  let idFinca = null;
  if (body.id_finca) {
    idFinca = entero(body.id_finca);
    if (!idFinca || !(await fincaAccesible(req, idFinca))) return { error: 'La finca no existe o no es suya.' };
  }
  return {
    datos: {
      origen, nombre, fecha: f.fecha, cabezas, peso, costo, idFinca, nacidosMuertos,
      madre: camada ? texto(body.madre, 80) : null,
      proveedor: camada ? null : texto(body.proveedor, 120), notas: texto(body.notas, 1000)
    }
  };
}

export const crearLote = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'crear'))) return res.status(403).json({ message: MSJ_PERMISO.crear });
    const { datos, error } = await normalizarLote(req, req.body || {});
    if (error) return res.status(400).json({ message: error });
    const r = await query(
      `INSERT INTO public.cerdos_lotes (id_propietario, id_finca, nombre, fecha_compra, cabezas, peso_compra_kg, costo_compra, proveedor, notas, creado_por, origen, nacidos_muertos, madre)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $1, $10, $11, $12) RETURNING id_lote`,
      [req.userId, datos.idFinca, datos.nombre, datos.fecha, datos.cabezas, datos.peso, datos.costo, datos.proveedor, datos.notas, datos.origen, datos.nacidosMuertos, datos.madre]
    );
    auditar(req, 'CERDOS_LOTE_CREAR', datos.origen === 'camada'
      ? `Camada de cerdos «${datos.nombre}» (${datos.cabezas} nacidos vivos)`
      : `Lote de cerdos «${datos.nombre}» (${datos.cabezas} cabezas)`);
    res.status(201).json({ message: datos.origen === 'camada' ? 'Camada registrada.' : 'Compra registrada.', lote: await cargarLote(r.rows[0].id_lote) });
  } catch (e) { next(e); }
};

export const actualizarLote = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: MSJ_PERMISO.editar });
    const { datos, error } = await normalizarLote(req, req.body || {});
    if (error) return res.status(400).json({ message: error });
    const resultado = await withTransaction(async (tx) => {
      const lote = await loteAccesible(req, req.params.id, tx);
      if (!lote) return { status: 404, message: 'Lote no encontrado.' };
      const salidas = lote.cabezas - (await cabezasDisponibles(tx, lote));
      if (await movimientosAntesDe(tx, lote.id_lote, datos.fecha)) return { status: 400, message: 'Hay gastos, ventas o bajas anteriores a esa fecha: no puede moverla después de ellos.' };
      if (datos.cabezas < salidas) return { status: 400, message: `El lote ya tiene ${salidas} cerdo(s) vendidos o dados de baja: no puede tener menos cabezas.` };
      await tx(
        `UPDATE public.cerdos_lotes SET id_finca = $2, nombre = $3, fecha_compra = $4, cabezas = $5, peso_compra_kg = $6,
           costo_compra = $7, proveedor = $8, notas = $9, origen = $10, nacidos_muertos = $11, madre = $12, actualizado_en = now() WHERE id_lote = $1`,
        [lote.id_lote, datos.idFinca, datos.nombre, datos.fecha, datos.cabezas, datos.peso, datos.costo, datos.proveedor, datos.notas, datos.origen, datos.nacidosMuertos, datos.madre]
      );
      await ajustarEstado(tx, { ...lote, cabezas: datos.cabezas });
      return { id: lote.id_lote };
    });
    if (resultado.status) return res.status(resultado.status).json({ message: resultado.message });
    res.json({ message: 'Lote actualizado.', lote: await cargarLote(resultado.id) });
  } catch (e) { next(e); }
};

export const eliminarLote = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'eliminar'))) return res.status(403).json({ message: MSJ_PERMISO.eliminar });
    const lote = await loteAccesible(req, req.params.id);
    if (!lote) return res.status(404).json({ message: 'Lote no encontrado.' });
    const uso = await query(
      `SELECT (SELECT COUNT(*) FROM public.cerdos_gastos WHERE id_lote = $1) + (SELECT COUNT(*) FROM public.cerdos_ventas WHERE id_lote = $1)
            + (SELECT COUNT(*) FROM public.cerdos_bajas WHERE id_lote = $1) AS n`,
      [lote.id_lote]
    );
    if (Number(uso.rows[0].n) > 0) return res.status(409).json({ message: 'El lote tiene gastos, ventas o bajas. Bórrelos primero.' });
    await query('DELETE FROM public.cerdos_lotes WHERE id_lote = $1', [lote.id_lote]);
    auditar(req, 'CERDOS_LOTE_ELIMINAR', `Lote de cerdos «${lote.nombre}»`);
    res.json({ message: 'Lote eliminado.' });
  } catch (e) { next(e); }
};

// ---------------------------------------------------------------------------
// Gastos
// ---------------------------------------------------------------------------
export const crearGasto = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: MSJ_PERMISO.editar });
    const lote = await loteAccesible(req, req.params.id);
    if (!lote) return res.status(404).json({ message: 'Lote no encontrado.' });
    const b = req.body || {};
    const f = fechaValida(b.fecha);
    if (f.error) return res.status(400).json({ message: f.error });
    const antes = await query('SELECT $1::date < $2::date AS antes', [f.fecha, lote.fecha_compra]);
    if (antes.rows[0].antes) {
      return res.status(400).json({ message: 'El gasto no puede ser anterior a la compra del lote.' });
    }
    const tipo = String(b.tipo || '').trim().toLowerCase();
    if (!TIPOS_GASTO_CERDOS.some(t => t.codigo === tipo)) return res.status(400).json({ message: 'Seleccione un tipo de gasto válido.' });
    const monto = Number(b.monto);
    if (!montoValido(monto)) return res.status(400).json({ message: 'Indique un monto mayor que 0.' });
    const cantidad = numOpc(b.cantidad);
    if (cantidad !== null && (!Number.isFinite(cantidad) || cantidad < 0 || cantidad > 99999999)) return res.status(400).json({ message: 'La cantidad no es válida.' });
    await query(
      `INSERT INTO public.cerdos_gastos (id_lote, fecha, tipo, descripcion, cantidad, unidad, monto, proveedor, creado_por)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [lote.id_lote, f.fecha, tipo, texto(b.descripcion, 200), cantidad, texto(b.unidad, 20), monto, texto(b.proveedor, 120), req.userId]
    );
    res.status(201).json({ message: 'Gasto registrado.' });
  } catch (e) { next(e); }
};

export const eliminarGasto = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: MSJ_PERMISO.editar });
    const lote = await loteAccesible(req, req.params.id);
    if (!lote) return res.status(404).json({ message: 'Lote no encontrado.' });
    const r = await query('DELETE FROM public.cerdos_gastos WHERE id_gasto = $1 AND id_lote = $2', [entero(req.params.idGasto), lote.id_lote]);
    if (!r.rowCount) return res.status(404).json({ message: 'Gasto no encontrado.' });
    res.json({ message: 'Gasto borrado.' });
  } catch (e) { next(e); }
};

// ---------------------------------------------------------------------------
// Ventas y bajas (bajan las cabezas del lote)
// ---------------------------------------------------------------------------
/**
 * Venta de cerdos de un lote, como la de reses: comprador, por kg o por cabeza,
 * gastos de la venta (transporte, entrega, comisión…) que bajan el neto, contado o
 * crédito y comprobante. Queda en «Mis Ventas» como venta tipo 'cerdos';
 * al anularla allí, los cerdos vuelven al lote. Por ahora solo a compradores externos.
 */
export const crearVenta = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: MSJ_PERMISO.editar });
    const b = req.body || {};
    const f = fechaValida(b.fecha);
    if (f.error) return res.status(400).json({ message: f.error });
    const cabezas = Number(b.cabezas);
    if (!Number.isInteger(cabezas) || cabezas <= 0) return res.status(400).json({ message: 'Indique cuántos cerdos vendió.' });
    const modalidad = b.modalidad === 'cabeza' ? 'cabeza' : 'kg';
    const peso = numOpc(b.peso_kg);
    if (peso !== null && (!Number.isFinite(peso) || peso < 0 || peso > 99999999)) return res.status(400).json({ message: 'El peso vendido no es válido.' });
    let bruto;
    let precioKg = null;
    if (modalidad === 'kg') {
      precioKg = Number(b.precio_kg);
      if (!(peso > 0)) return res.status(400).json({ message: 'Indique el peso total vendido (kg).' });
      if (!(precioKg > 0) || precioKg > 100000) return res.status(400).json({ message: 'Indique el precio por kg.' });
      bruto = r2(peso * precioKg);
    } else {
      const precioCabeza = Number(b.precio_cabeza);
      if (!(precioCabeza > 0) || precioCabeza > 10000000) return res.status(400).json({ message: 'Indique el precio por cerdo.' });
      bruto = r2(cabezas * precioCabeza);
    }
    if (!montoValido(bruto)) return res.status(400).json({ message: 'El total de la venta no es válido.' });
    const gastos = (Array.isArray(b.gastos) ? b.gastos : [])
      .map(g => ({ concepto: texto(g?.concepto, 80) || 'Gasto', monto: r2(Number(g?.monto) || 0) }))
      .filter(g => g.monto > 0).slice(0, 20);
    const totalGastos = r2(gastos.reduce((s, g) => s + g.monto, 0));
    if (totalGastos > bruto) return res.status(400).json({ message: 'Los gastos de la venta no pueden ser mayores que el total vendido.' });
    const neto = r2(bruto - totalGastos);
    const comprador = texto(b.comprador_nombre, 160);
    if (!comprador) return res.status(400).json({ message: 'Indique el nombre del comprador.' });
    const formaPago = b.forma_pago === 'credito' ? 'credito' : 'contado';
    let vence = null;
    if (formaPago === 'credito') {
      vence = b.fecha_vencimiento ? String(b.fecha_vencimiento).slice(0, 10) : null;
      if (!vence || !FECHA_RE.test(vence) || Number.isNaN(Date.parse(vence)) || vence < f.fecha) {
        return res.status(400).json({ message: 'Indique la fecha en que vence el crédito (igual o posterior a la venta).' });
      }
    }

    const resultado = await withTransaction(async (tx) => {
      const lote = await loteAccesible(req, req.params.id, tx);
      if (!lote) return { status: 404, message: 'Lote no encontrado.' };
      if (await anteriorACompra(tx, f.fecha, lote)) return { status: 400, message: 'La fecha no puede ser anterior a la compra del lote.' };
      const quedan = await cabezasDisponibles(tx, lote);
      if (cabezas > quedan) return { status: 400, message: `Al lote solo le quedan ${quedan} cerdo(s).` };
      const ins = await tx(
        `INSERT INTO public.ventas
           (tipo, id_finca, fecha, id_vendedor, comprador_tipo, id_comprador, comprador_nombre, comprador_documento, comprador_telefono,
            modalidad, precio_kg, total_reses, total_kg, total_bruto, gastos, total_gastos, total_neto,
            forma_pago, fecha_vencimiento, saldo, guia_movilizacion, notas, creado_por)
         VALUES ('cerdos', $1, $2, $3, 'externo', NULL, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13, $14, $15, $16, $17, $18, $19, $20)
         RETURNING id_venta`,
        [lote.id_finca, f.fecha, lote.id_propietario, comprador, texto(b.comprador_documento, 40), texto(b.comprador_telefono, 30),
         modalidad, precioKg, cabezas, peso, bruto, JSON.stringify(gastos), totalGastos, neto, formaPago, vence,
         formaPago === 'credito' ? neto : 0, texto(b.guia_movilizacion, 60), texto(b.notas, 1000), req.userId]
      );
      const idVenta = ins.rows[0].id_venta;
      await tx(
        `INSERT INTO public.cerdos_ventas (id_lote, fecha, cabezas, peso_kg, monto, comprador, notas, creado_por, venta_id, modalidad, precio_kg, gasto, neto)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [lote.id_lote, f.fecha, cabezas, peso, bruto, comprador.slice(0, 120), texto(b.notas, 500), req.userId, idVenta, modalidad, precioKg, totalGastos, neto]
      );
      await ajustarEstado(tx, lote);
      return { idVenta, quedan: quedan - cabezas, nombre: lote.nombre };
    });
    if (resultado.status) return res.status(resultado.status).json({ message: resultado.message });
    enSegundoPlano(() => avisarVenta(resultado.idVenta, req.userId));
    auditar(req, 'CERDOS_VENTA', `Venta #${resultado.idVenta}: ${cabezas} cerdo(s) del lote «${resultado.nombre}» a ${comprador} por ${neto} neto, ${formaPago}`);
    res.status(201).json({
      message: `Venta #${resultado.idVenta} registrada${resultado.quedan ? '' : '. El lote quedó vendido y se cerró'}. La verá también en «Mis Ventas».`,
      id_venta: resultado.idVenta
    });
  } catch (e) { next(e); }
};

export const crearBaja = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: MSJ_PERMISO.editar });
    const b = req.body || {};
    const f = fechaValida(b.fecha);
    if (f.error) return res.status(400).json({ message: f.error });
    const cabezas = Number(b.cabezas);
    if (!Number.isInteger(cabezas) || cabezas <= 0) return res.status(400).json({ message: 'Indique cuántos cerdos salen del lote.' });
    const motivo = MOTIVOS_BAJA.includes(b.motivo) ? b.motivo : null;
    if (!motivo) return res.status(400).json({ message: 'Seleccione el motivo de la baja.' });

    const resultado = await withTransaction(async (tx) => {
      const lote = await loteAccesible(req, req.params.id, tx);
      if (!lote) return { status: 404, message: 'Lote no encontrado.' };
      if (await anteriorACompra(tx, f.fecha, lote)) return { status: 400, message: 'La fecha no puede ser anterior a la compra del lote.' };
      const quedan = await cabezasDisponibles(tx, lote);
      if (cabezas > quedan) return { status: 400, message: `Al lote solo le quedan ${quedan} cerdo(s).` };
      await tx(
        `INSERT INTO public.cerdos_bajas (id_lote, fecha, cabezas, motivo, notas, creado_por) VALUES ($1, $2, $3, $4, $5, $6)`,
        [lote.id_lote, f.fecha, cabezas, motivo, texto(b.notas, 500), req.userId]
      );
      await ajustarEstado(tx, lote);
      return { ok: true };
    });
    if (resultado.status) return res.status(resultado.status).json({ message: resultado.message });
    res.status(201).json({ message: 'Baja registrada.' });
  } catch (e) { next(e); }
};

/** Borra una venta o una baja y devuelve las cabezas al lote (lo reabre si estaba cerrado). */
const borrarSalida = (tabla, columnaId, parametro, etiqueta) => async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: MSJ_PERMISO.editar });
    const resultado = await withTransaction(async (tx) => {
      const lote = await loteAccesible(req, req.params.id, tx);
      if (!lote) return { status: 404, message: 'Lote no encontrado.' };
      if (tabla === 'cerdos_ventas') {
        const v = await tx('SELECT venta_id FROM public.cerdos_ventas WHERE id_venta = $1 AND id_lote = $2 AND venta_id IS NOT NULL', [entero(req.params[parametro]), lote.id_lote]);
        if (v.rows[0]) return { status: 409, message: `Esta venta está en «Mis Ventas» como #${v.rows[0].venta_id}: anúlela allí y los cerdos vuelven al lote.` };
      }
      const r = await tx(`DELETE FROM public.${tabla} WHERE ${columnaId} = $1 AND id_lote = $2`, [entero(req.params[parametro]), lote.id_lote]);
      if (!r.rowCount) return { status: 404, message: `${etiqueta} no encontrada.` };
      await ajustarEstado(tx, lote);
      return { ok: true };
    });
    if (resultado.status) return res.status(resultado.status).json({ message: resultado.message });
    res.json({ message: `${etiqueta} borrada. Los cerdos vuelven al lote.` });
  } catch (e) { next(e); }
};
export const eliminarVenta = borrarSalida('cerdos_ventas', 'id_venta', 'idVenta', 'Venta');
export const eliminarBaja = borrarSalida('cerdos_bajas', 'id_baja', 'idBaja', 'Baja');
