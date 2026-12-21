import { query, withTransaction } from '../db.js';
import { resolverScope } from '../security/scope.helper.js';
import { registrarAuditoria } from '../security/auditoria.service.js';
import { fincaAccesible } from './reses.controller.js';
import { enSegundoPlano } from '../notificaciones/notificaciones.service.js';
import { avisarVenta } from '../notificaciones/eventos.js';
import { tiposGasto, tipoGastoValido } from '../helpers/tipos-gasto.js';
import { enfermedadValida, normalizarCasoComun } from './enfermedades.controller.js';
import { avisarEnfermedad } from '../notificaciones/avisos-enfermedades.js';
import { APLICA, ensureCerdosSanidad, planSanitario, olvidarPlanSanitario, calendarioLote } from '../helpers/cerdos-sanidad.js';
import { REFERENCIAS, ETAPAS, LB_POR_KG, ensureCerdosReferencias, referenciasCerdos, olvidarReferenciasCerdos, etapaDe } from '../helpers/cerdos-referencias.js';

/**
 * Mis Cerdos (prueba de concepto): cría y engorde de cerdos POR LOTE.
 *  - Compra: el lote nace con la compra (cabezas, kg y costo).
 *  - Camada: o nace en la finca (fecha de nacimiento, nacidos vivos, nacidos
 *    muertos y la cerda madre), sin costo de compra. Los nacidos muertos son
 *    un dato de la camada: no cuentan en las cabezas ni en la mortalidad.
 *  - Gastos: alimento, medicinas, veterinario... se anotan al lote.
 *  - Bajas: muertes u otras salidas sin venta (bajan las cabezas).
 *  - Ventas: por cabezas y kg; el lote se cierra solo al quedar en 0.
 *  - Pesajes: cuántos cerdos se pesaron y cuánto pesaron (kg). Con ellos se
 *    calcula la etapa (pre-inicio, inicio, crecimiento, engorde), la ganancia
 *    diaria y la fecha estimada de venta, según las referencias del superadmin.
 *  - Alimento: el gasto «alimento» guarda los kilos (sacos con su peso, quintales,
 *    libras o kg) y la etapa del alimento. Con ellos sale la conversión alimenticia
 *    (kg de alimento ÷ kg ganados) y el consumo por cerdo.
 *  - Corrales: cada finca tiene sus corrales (nombre y m²); cada lote va a uno.
 *    Densidad (m² por cerdo) y vacío sanitario: al vaciarse, el corral queda en
 *    limpieza unos días; asignarlo antes avisa y pide confirmación.
 *  - Ingreso: machos, hembras y edad al ingreso.
 *  - Indicadores (semáforos), presupuesto por cerdo según los rangos del superadmin
 *    y proyección del lote (precio por libra de la última venta, o el del lote).
 *  - Sanidad: aplicaciones (producto, dosis, cerdos, costo → gasto, responsable y
 *    días de retiro) y el calendario sugerido del superadmin. Al vender un lote en
 *    retiro se avisa y se pide confirmación (no se bloquea).
 * El resumen da costo total, ingresos, utilidad, costo por cabeza y por kg.
 * Permisos: matriz del menú /mis-cerdos. Alcance: solo los lotes propios
 * (el superadmin ve todos).
 */

const MENU = '/mis-cerdos';
// Los tipos de gasto válidos viven en public.tipos_gasto (ámbito 'cerdo'); ver helpers/tipos-gasto.js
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
    // Alimento en kilos (para la conversión alimenticia) y su etapa
    await query(`ALTER TABLE public.cerdos_gastos
      ADD COLUMN IF NOT EXISTS alimento_kg numeric(10,2) CHECK (alimento_kg IS NULL OR alimento_kg > 0),
      ADD COLUMN IF NOT EXISTS peso_saco_lb numeric(8,2),
      ADD COLUMN IF NOT EXISTS etapa_alimento varchar(12)`);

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
    // Venta en libras: en pie o en canal (con rendimiento) y merma por transporte
    await query(`ALTER TABLE public.cerdos_ventas
      ADD COLUMN IF NOT EXISTS precio_lb numeric(10,4),
      ADD COLUMN IF NOT EXISTS peso_canal_kg numeric(10,2) CHECK (peso_canal_kg IS NULL OR peso_canal_kg > 0),
      ADD COLUMN IF NOT EXISTS peso_salida_kg numeric(10,2) CHECK (peso_salida_kg IS NULL OR peso_salida_kg > 0)`);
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

    await query(`
      CREATE TABLE IF NOT EXISTS public.cerdos_pesajes (
        id_pesaje bigserial PRIMARY KEY,
        id_lote bigint NOT NULL REFERENCES public.cerdos_lotes(id_lote) ON DELETE CASCADE,
        fecha date NOT NULL,
        cerdos integer NOT NULL CHECK (cerdos > 0),
        peso_total_kg numeric(10,2) NOT NULL CHECK (peso_total_kg > 0),
        notas varchar(500),
        creado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now()
      )`);
    await query('CREATE INDEX IF NOT EXISTS cerdos_pesajes_lote_idx ON public.cerdos_pesajes (id_lote, fecha DESC)');
    await query(`
      CREATE TABLE IF NOT EXISTS public.cerdos_corrales (
        id_corral bigserial PRIMARY KEY,
        id_propietario bigint NOT NULL,
        id_finca bigint NOT NULL REFERENCES public.fincas(id_finca) ON DELETE RESTRICT,
        nombre varchar(60) NOT NULL,
        area_m2 numeric(8,2) NOT NULL CHECK (area_m2 > 0),
        notas varchar(300),
        activo boolean NOT NULL DEFAULT true,
        vaciado_en date,
        creado_en timestamptz NOT NULL DEFAULT now()
      )`);
    await query('CREATE INDEX IF NOT EXISTS cerdos_corrales_prop_idx ON public.cerdos_corrales (id_propietario, id_finca)');
    await query(`ALTER TABLE public.cerdos_lotes
      ADD COLUMN IF NOT EXISTS id_corral bigint REFERENCES public.cerdos_corrales(id_corral) ON DELETE SET NULL,
      ADD COLUMN IF NOT EXISTS machos integer CHECK (machos IS NULL OR machos >= 0),
      ADD COLUMN IF NOT EXISTS hembras integer CHECK (hembras IS NULL OR hembras >= 0),
      ADD COLUMN IF NOT EXISTS edad_ingreso_dias integer CHECK (edad_ingreso_dias IS NULL OR edad_ingreso_dias >= 0),
      ADD COLUMN IF NOT EXISTS precio_proy_lb numeric(10,4) CHECK (precio_proy_lb IS NULL OR precio_proy_lb > 0)`);
    await ensureCerdosSanidad();
    await ensureCerdosReferencias();

    await query(`
      CREATE TABLE IF NOT EXISTS public.cerdos_aplicaciones (
        id_aplicacion bigserial PRIMARY KEY,
        id_lote bigint NOT NULL REFERENCES public.cerdos_lotes(id_lote) ON DELETE CASCADE,
        id_plan integer REFERENCES public.cerdos_sanidad_plan(id_plan) ON DELETE SET NULL,
        fecha date NOT NULL,
        producto varchar(120) NOT NULL,
        dosis varchar(60),
        cerdos integer CHECK (cerdos IS NULL OR cerdos > 0),
        dias_retiro integer NOT NULL DEFAULT 0 CHECK (dias_retiro >= 0 AND dias_retiro <= 365),
        responsable varchar(120),
        costo numeric(12,2),
        id_gasto bigint REFERENCES public.cerdos_gastos(id_gasto) ON DELETE SET NULL,
        notas varchar(500),
        creado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now()
      )`);
    await query('CREATE INDEX IF NOT EXISTS cerdos_aplicaciones_lote_idx ON public.cerdos_aplicaciones (id_lote, fecha DESC)');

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

const permisosCache = new Map();
async function tienePermiso(req, codigo) {
  if (resolverScope(req).esGlobal) return true;
  if (!req.userRolId) return false;
  const clave = `${req.userRolId}|${codigo}`;
  const guardado = permisosCache.get(clave);
  if (guardado && guardado.hasta > Date.now()) return guardado.ok;
  const r = await query(
    `SELECT 1 FROM public.rol_menu_permiso rmp
     JOIN public.menus m ON m.id = rmp.menu_id
     JOIN public.permisos p ON p.id = rmp.permiso_id
     WHERE rmp.rol_id = $1 AND m.ruta = $2 AND LOWER(p.codigo) = LOWER($3) LIMIT 1`,
    [req.userRolId, MENU, codigo]
  );
  permisosCache.set(clave, { ok: r.rowCount > 0, hasta: Date.now() + 60 * 1000 });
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
    COALESCE(g.alimento_kg, 0)::float AS alimento_kg,
    COALESCE(g.alimento_sin_kg, 0)::int AS alimento_sin_kg,
    COALESCE(v.cabezas, 0)::int AS vendidas,
    COALESCE(v.kg, 0)::float AS kg_vendidos,
    COALESCE(v.total, 0)::float AS ingresos,
    COALESCE(v.gasto, 0)::float AS gastos_venta,
    COALESCE(b.muertes, 0)::int AS muertes,
    COALESCE(b.cabezas, 0)::int AS bajas,
    g.ultima::text AS ultimo_gasto,
    pz.fecha::text AS pesaje_fecha, pz.promedio::float AS pesaje_prom_kg, pz.n::int AS pesajes,
    p0.fecha::text AS pesaje0_fecha, p0.promedio::float AS pesaje0_prom_kg,
    v.ultima::text AS ultima_venta,
    rt.hasta AS retiro_hasta, rt.producto AS retiro_producto,
    co.nombre AS corral_nombre, co.area_m2::float AS corral_area_m2
  FROM public.cerdos_lotes l
  LEFT JOIN public.fincas f ON f.id_finca = l.id_finca
  LEFT JOIN public.cerdos_corrales co ON co.id_corral = l.id_corral
  LEFT JOIN public.usuarios u ON u."idUsuario" = l.id_propietario
  LEFT JOIN LATERAL (SELECT SUM(monto) AS total, MAX(fecha) AS ultima, SUM(alimento_kg) AS alimento_kg,
                            COUNT(*) FILTER (WHERE tipo = 'alimento' AND alimento_kg IS NULL) AS alimento_sin_kg
                     FROM public.cerdos_gastos WHERE id_lote = l.id_lote) g ON true
  LEFT JOIN LATERAL (SELECT SUM(cabezas) AS cabezas, SUM(peso_kg) AS kg, SUM(monto) AS total, SUM(gasto) AS gasto, MAX(fecha) AS ultima FROM public.cerdos_ventas WHERE id_lote = l.id_lote) v ON true
  LEFT JOIN LATERAL (SELECT fecha, peso_total_kg / cerdos AS promedio, COUNT(*) OVER () AS n FROM public.cerdos_pesajes WHERE id_lote = l.id_lote ORDER BY fecha DESC, id_pesaje DESC LIMIT 1) pz ON true
  LEFT JOIN LATERAL (SELECT fecha, peso_total_kg / cerdos AS promedio FROM public.cerdos_pesajes WHERE id_lote = l.id_lote ORDER BY fecha, id_pesaje LIMIT 1) p0 ON true
  LEFT JOIN LATERAL (SELECT producto, (fecha + dias_retiro)::text AS hasta FROM public.cerdos_aplicaciones
                     WHERE id_lote = l.id_lote AND dias_retiro > 0 AND fecha + dias_retiro > (now() AT TIME ZONE 'America/Panama')::date
                     ORDER BY fecha + dias_retiro DESC LIMIT 1) rt ON true
  LEFT JOIN LATERAL (SELECT SUM(cabezas) AS cabezas, SUM(cabezas) FILTER (WHERE motivo = 'muerte') AS muertes FROM public.cerdos_bajas WHERE id_lote = l.id_lote) b ON true`;

const r2 = (n) => Math.round(n * 100) / 100;

const diasEntre = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const sumarDias = (f, n) => new Date(Date.parse(f) + n * 86400000).toISOString().slice(0, 10);

/**
 * Crecimiento del lote según sus pesajes y las referencias:
 * peso promedio actual, etapa, días en la porqueriza, ganancia diaria (kg/día)
 * desde el ingreso (o el primer pesaje) y fecha estimada para llegar al peso de venta.
 */
function crecimiento(l, actuales, ref) {
  const fin = l.estado === 'cerrado' && l.ultima_venta ? l.ultima_venta : hoyISO();
  const dias = Math.max(0, diasEntre(l.fecha_compra, fin));
  const pesoIngreso = l.peso_compra_kg > 0 ? Number(l.peso_compra_kg) / l.cabezas : null;
  const prom = l.pesaje_prom_kg ?? null;
  // Punto de partida: el ingreso si tiene peso; si no, el primer pesaje
  let desde = null;
  if (pesoIngreso) desde = { fecha: l.fecha_compra, kg: pesoIngreso };
  else if (l.pesaje0_fecha && l.pesaje0_fecha !== l.pesaje_fecha) desde = { fecha: l.pesaje0_fecha, kg: l.pesaje0_prom_kg };
  let gdp = null;
  if (prom && desde) {
    const d = diasEntre(desde.fecha, l.pesaje_fecha);
    if (d > 0) gdp = Math.round(((prom - desde.kg) / d) * 1000) / 1000;
  }
  let estimada = null;
  if (prom && gdp > 0 && prom < ref.venta_min_kg) {
    estimada = sumarDias(l.pesaje_fecha, Math.ceil((ref.venta_min_kg - prom) / gdp));
  }
  const pesoListo = prom != null && prom >= ref.venta_min_kg;
  const diasListo = (l.origen || 'compra') === 'compra' && dias >= ref.dias_min;
  return {
    dias,
    peso_ingreso_kg: pesoIngreso == null ? null : r2(pesoIngreso),
    peso_prom_kg: prom == null ? null : r2(prom),
    ultimo_pesaje: l.pesaje_fecha || null,
    pesajes: l.pesajes || 0,
    etapa: etapaDe(prom ?? pesoIngreso, ref),
    ganancia_diaria_kg: gdp,
    fecha_estimada_venta: estimada,
    // Aviso de «listo para vender»: por peso, o por días si fue comprado
    listo: l.estado === 'activo' && actuales > 0 && (pesoListo || diasListo),
    listo_por: pesoListo ? 'peso' : diasListo ? 'dias' : null,
    pasado: l.estado === 'activo' && actuales > 0 && prom != null && prom > ref.venta_max_kg
  };
}

/**
 * Alimento y conversión alimenticia (CA = kg de alimento ÷ kg ganados).
 * Kg ganados = (kg vendidos + cerdos en pie × peso promedio del último pesaje) − kg al ingreso.
 * Kg al ingreso: el peso de la compra o de la camada; si no lo tiene, el primer pesaje × cerdos.
 */
function alimento(l, actuales, crec, ref) {
  const kg = l.alimento_kg || 0;
  const vivos = l.cabezas - l.muertes;
  let inicial = Number(l.peso_compra_kg) > 0 ? Number(l.peso_compra_kg) : null;
  if (inicial == null && l.pesaje0_prom_kg) inicial = l.pesaje0_prom_kg * l.cabezas;
  let final = null;
  if (actuales <= 0) final = l.kg_vendidos > 0 ? l.kg_vendidos : null;
  else if (crec?.peso_prom_kg) final = (l.kg_vendidos || 0) + actuales * crec.peso_prom_kg;
  const ganados = inicial != null && final != null && final - inicial > 0 ? final - inicial : null;
  const ca = kg > 0 && ganados ? Math.round((kg / ganados) * 100) / 100 : null;
  const semaforo = ca == null ? null : ca <= ref.ca_max ? 'verde' : ca <= ref.ca_max + 0.3 ? 'amarillo' : 'rojo';
  return {
    kg: r2(kg),
    sin_kg: l.alimento_sin_kg || 0,
    kg_ganados: ganados == null ? null : r2(ganados),
    ca,
    semaforo,
    por_cerdo_kg: kg > 0 && vivos > 0 ? r2(kg / vivos) : null
  };
}

/** Agrega los indicadores de la prueba de concepto. */
function conResumen(l, ref) {
  const base = resumenBase(l, ref);
  if (ref) base.alimento = alimento(l, base.resumen.cabezas_actuales, base.crecimiento, ref);
  // Poco espacio: menos m² por cerdo que la referencia, con el lote en engorde
  if (ref && base.corral) base.corral.apretado = base.estado === 'activo' && base.corral.m2_por_cerdo != null
    && base.corral.m2_por_cerdo < ref.m2_por_cerdo && base.crecimiento?.etapa === 'engorde';
  return base;
}

function resumenBase(l, ref) {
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
    },
    crecimiento: ref ? crecimiento(l, actuales, ref) : null,
    alimento: null,
    id_corral: l.id_corral == null ? null : Number(l.id_corral),
    corral: l.id_corral == null ? null : {
      nombre: l.corral_nombre, area_m2: l.corral_area_m2,
      m2_por_cerdo: actuales > 0 && l.corral_area_m2 ? r2(l.corral_area_m2 / actuales) : null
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
         OR EXISTS (SELECT 1 FROM public.cerdos_bajas WHERE id_lote = $1 AND fecha < $2::date)
         OR EXISTS (SELECT 1 FROM public.cerdos_pesajes WHERE id_lote = $1 AND fecha < $2::date)
         OR EXISTS (SELECT 1 FROM public.cerdos_aplicaciones WHERE id_lote = $1 AND fecha < $2::date)
         OR EXISTS (SELECT 1 FROM public.cerdos_casos WHERE id_lote = $1 AND fecha < $2::date) AS hay`,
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
  // Lote vendido o dado de baja por completo: el corral queda vacío desde la última salida
  if (quedan <= 0 && lote.id_corral) {
    await tx(
      `UPDATE public.cerdos_corrales SET vaciado_en = GREATEST(
         (SELECT MAX(fecha) FROM public.cerdos_ventas WHERE id_lote = $2),
         (SELECT MAX(fecha) FROM public.cerdos_bajas WHERE id_lote = $2))
       WHERE id_corral = $1`,
      [lote.id_corral, lote.id_lote]
    );
  }
}

/** Corral del usuario (o cualquiera para el superadmin). */
async function corralAccesible(req, idCorral, ejecutar = query) {
  const id = entero(idCorral);
  if (!id) return null;
  const params = [id];
  let cond = 'TRUE';
  if (!resolverScope(req).esGlobal) { params.push(req.userId); cond = 'c.id_propietario = $2'; }
  const r = await ejecutar(`SELECT c.*, c.vaciado_en::text AS vaciado_en FROM public.cerdos_corrales c WHERE c.id_corral = $1 AND ${cond}`, params);
  return r.rows[0] || null;
}

/**
 * Avisos al asignar un corral a un lote que entra el `fecha`:
 * otro lote activo en el corral, o el corral en vacío sanitario.
 */
async function avisoCorral(tx, corral, idLote, fecha) {
  const otros = await tx(
    `SELECT nombre FROM public.cerdos_lotes WHERE id_corral = $1 AND estado = 'activo' AND ($2::bigint IS NULL OR id_lote <> $2)`,
    [corral.id_corral, idLote]
  );
  if (otros.rowCount) return `El corral «${corral.nombre}» ya tiene el lote «${otros.rows.map(x => x.nombre).join('», «')}». ¿Lo asigna igual?`;
  if (corral.vaciado_en) {
    const ref = await referenciasCerdos();
    const hasta = new Date(Date.parse(corral.vaciado_en) + ref.vacio_dias * 86400000).toISOString().slice(0, 10);
    if (fecha < hasta) {
      const [y, m, d] = hasta.split('-');
      return `El corral «${corral.nombre}» está en vacío sanitario hasta el ${d}/${m}/${y} (limpieza y desinfección). ¿Lo asigna igual?`;
    }
  }
  return null;
}

/** Ids del plan ya anotados por lote. */
async function planHecho(ids) {
  if (!ids.length) return new Map();
  const r = await query(
    'SELECT id_lote, array_agg(DISTINCT id_plan) AS ids FROM public.cerdos_aplicaciones WHERE id_lote = ANY($1::bigint[]) AND id_plan IS NOT NULL GROUP BY id_lote',
    [ids]
  );
  return new Map(r.rows.map(x => [Number(x.id_lote), x.ids.map(Number)]));
}

/** Agrega a cada lote su sanidad: retiro vigente y aplicaciones del calendario atrasadas, de hoy y la próxima. */
async function conSanidad(lotes, { calendario = false, hechas: yaHechas = null } = {}) {
  const [plan, hechas] = await Promise.all([planSanitario(), yaHechas || planHecho(lotes.map(l => l.id_lote))]);
  const hoy = hoyISO();
  return lotes.map(l => {
    const cal = calendarioLote(l, plan, hechas.get(l.id_lote) || [], hoy);
    const prox = cal.find(c => c.estado === 'proxima');
    return {
      ...l,
      sanidad: {
        retiro_hasta: l.retiro_hasta || null,
        retiro_producto: l.retiro_producto || null,
        atrasadas: cal.filter(c => c.estado === 'atrasada').length,
        hoy: cal.filter(c => c.estado === 'hoy').length,
        proxima: prox ? { nombre: prox.nombre, fecha: prox.fecha } : null,
        ...(calendario ? { calendario: cal } : {})
      }
    };
  });
}

/** Rubros del presupuesto (tabla del PDF) y los tipos de gasto que caen en cada uno. */
const RUBROS = [
  { clave: 'alimento', nombre: 'Alimento concentrado', icono: '🌽', tipos: ['alimento'] },
  { clave: 'lechon', nombre: 'Compra del lechón', icono: '🐖', tipos: [] },
  { clave: 'sanidad', nombre: 'Sanidad', icono: '💉', tipos: ['medicina', 'veterinario'] },
  { clave: 'servicios', nombre: 'Servicios y mantenimiento', icono: '🔧', tipos: ['servicios', 'instalaciones'] },
  { clave: 'mano_obra', nombre: 'Mano de obra y flete', icono: '👷', tipos: ['mano_obra', 'transporte'] },
  { clave: 'imprevistos', nombre: 'Mortalidad e imprevistos', icono: '📦', tipos: null } // el resto
];
const semaforoMax = (v, max) => v <= max ? 'verde' : v <= max * 1.15 ? 'amarillo' : 'rojo';

/** Precio por libra en pie de la última venta de cerdos del dueño (en pie o por kg). */
async function ultimoPrecioLb(idPropietario) {
  const r = await query(
    `SELECT COALESCE(cv.precio_lb, cv.precio_kg / $2)::float AS precio, cv.fecha::text AS fecha
     FROM public.cerdos_ventas cv JOIN public.cerdos_lotes l ON l.id_lote = cv.id_lote
     WHERE l.id_propietario = $1 AND cv.modalidad IN ('lb_pie', 'kg') AND COALESCE(cv.precio_lb, cv.precio_kg) > 0
     ORDER BY cv.fecha DESC, cv.id_venta DESC LIMIT 1`,
    [idPropietario, LB_POR_KG]
  );
  return r.rows[0] || null;
}

/** Precio por kg del alimento de crecimiento y engorde que el dueño ha comprado en el último año. */
async function precioAlimentoEngorde(idPropietario) {
  const r = await query(
    `SELECT (SUM(g.monto) / NULLIF(SUM(g.alimento_kg), 0))::float AS precio
     FROM public.cerdos_gastos g JOIN public.cerdos_lotes l ON l.id_lote = g.id_lote
     WHERE l.id_propietario = $1 AND g.tipo = 'alimento' AND g.alimento_kg > 0
       AND g.etapa_alimento IN ('crecimiento', 'engorde') AND g.fecha >= CURRENT_DATE - 365`,
    [idPropietario]
  );
  return r.rows[0]?.precio ?? null;
}

/**
 * Semáforos (mortalidad, conversión, alimento en el costo), presupuesto por cerdo
 * contra los rangos del superadmin, y proyección del lote si sigue activo.
 */
async function analizarLote(l, gastos, ventas, precios = {}) {
  const ref = await referenciasCerdos();
  const porTipo = new Map();
  for (const g of gastos) porTipo.set(g.tipo, (porTipo.get(g.tipo) || 0) + Number(g.monto));
  const conocidos = new Set(RUBROS.flatMap(r => r.tipos || []));
  const cerdos = l.cabezas || 1;
  const presupuesto = RUBROS
    .filter(r => r.clave !== 'lechon' || l.origen !== 'camada')
    .map(r => {
      const monto = r.clave === 'lechon' ? l.costo_compra
        : r.tipos ? r.tipos.reduce((s, t) => s + (porTipo.get(t) || 0), 0)
        : [...porTipo.entries()].filter(([t]) => !conocidos.has(t)).reduce((s, [, m]) => s + m, 0);
      const porCerdo = r2(monto / cerdos);
      const min = ref[`pres_${r.clave}_min`], max = ref[`pres_${r.clave}_max`];
      return { clave: r.clave, nombre: r.nombre, icono: r.icono, monto: r2(monto), por_cerdo: porCerdo, min, max, semaforo: semaforoMax(porCerdo, max) };
    });
  const totalMin = presupuesto.reduce((s, p) => s + p.min, 0), totalMax = presupuesto.reduce((s, p) => s + p.max, 0);
  const costoPorCerdo = r2(l.resumen.costo_total / cerdos);

  const mort = l.resumen.mortalidad_pct;
  const alimentoMonto = porTipo.get('alimento') || 0;
  const alimentoPct = l.resumen.costo_total > 0 ? r2((alimentoMonto / l.resumen.costo_total) * 100) : null;
  const indicadores = {
    mortalidad: { valor: mort, semaforo: mort <= ref.mortalidad_max_pct ? 'verde' : mort <= ref.mortalidad_alerta_pct ? 'amarillo' : 'rojo' },
    conversion: { valor: l.alimento?.ca ?? null, semaforo: l.alimento?.semaforo ?? null },
    alimento_pct: {
      valor: alimentoPct,
      // Al principio pesa mucho la compra del lechón: se evalúa en engorde o con el lote cerrado
      semaforo: alimentoPct == null || (l.estado !== 'cerrado' && l.crecimiento?.etapa !== 'engorde') ? null
        : alimentoPct >= ref.alimento_pct_min && alimentoPct <= ref.alimento_pct_max ? 'verde'
        : alimentoPct >= ref.alimento_pct_min - 8 && alimentoPct <= ref.alimento_pct_max + 5 ? 'amarillo' : 'rojo'
    }
  };

  // Proyección: lo que queda en pie, llevado al peso de venta y vendido al precio por libra
  let proyeccion = null;
  const actuales = l.resumen.cabezas_actuales;
  if (l.estado === 'activo' && actuales > 0) {
    const ultima = precios.ultima !== undefined ? precios.ultima : await ultimoPrecioLb(l.id_propietario);
    const precioLb = l.precio_proy_lb ? Number(l.precio_proy_lb) : ultima?.precio ?? null;
    const pesoVentaKg = (ref.venta_min_kg + ref.venta_max_kg) / 2;
    const pesoActualKg = l.crecimiento?.peso_prom_kg ?? l.crecimiento?.peso_ingreso_kg ?? null;
    const ca = l.alimento?.ca ?? (ref.ca_min + ref.ca_max) / 2;
    // Lo que falta es casi todo alimento de crecimiento y engorde: su precio por kg en los lotes del dueño;
    // si no lo hay, el promedio de este lote (en una camada joven, el pre-inicio es mucho más caro)
    const precioAlimentoKg = (precios.alimentoKg !== undefined ? precios.alimentoKg : await precioAlimentoEngorde(l.id_propietario)) ?? (l.alimento?.kg > 0 ? alimentoMonto / l.alimento.kg : null);
    let faltaAlimento = null;
    if (pesoActualKg != null && precioAlimentoKg) {
      const kgPorGanar = Math.max(0, pesoVentaKg - pesoActualKg) * actuales;
      faltaAlimento = r2(kgPorGanar * ca * precioAlimentoKg);
    }
    const ingresosFuturos = precioLb ? r2(actuales * pesoVentaKg * LB_POR_KG * precioLb) : null;
    const costoFinal = faltaAlimento != null ? r2(l.resumen.costo_total + faltaAlimento) : null;
    const ingresosFinal = ingresosFuturos != null ? r2(l.ingresos + ingresosFuturos) : null;
    proyeccion = {
      precio_lb: precioLb,
      precio_origen: l.precio_proy_lb ? 'lote' : ultima ? 'ultima_venta' : null,
      ultima_venta: ultima?.fecha || null,
      peso_venta_lb: Math.round(pesoVentaKg * LB_POR_KG),
      cerdos: actuales,
      falta_alimento: faltaAlimento,
      falta: [pesoActualKg == null ? 'peso' : null, !precioAlimentoKg ? 'alimento' : null, !precioLb ? 'precio' : null].filter(Boolean),
      costo_final: costoFinal,
      ingresos_final: ingresosFinal,
      utilidad_final: costoFinal != null && ingresosFinal != null ? r2(ingresosFinal - costoFinal - (l.gastos_venta || 0)) : null
    };
  }
  return {
    indicadores,
    presupuesto: { rubros: presupuesto, total_min: r2(totalMin), total_max: r2(totalMax), costo_por_cerdo: costoPorCerdo, completo: l.estado === 'cerrado' },
    proyeccion
  };
}

/** PUT /lotes/:id/proyeccion { precio_lb } — precio por libra para la proyección del lote (null: usar la última venta). */
export const guardarProyeccion = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: MSJ_PERMISO.editar });
    const lote = await loteAccesible(req, req.params.id);
    if (!lote) return res.status(404).json({ message: 'Lote no encontrado.' });
    const p = numOpc(req.body?.precio_lb);
    if (p !== null && (!Number.isFinite(p) || p <= 0 || p > 1000)) return res.status(400).json({ message: 'El precio por libra no es válido.' });
    await query('UPDATE public.cerdos_lotes SET precio_proy_lb = $2 WHERE id_lote = $1', [lote.id_lote, p]);
    res.json({ message: p === null ? 'La proyección usa el precio de su última venta.' : 'Precio de la proyección guardado.' });
  } catch (e) { next(e); }
};

async function cargarLote(id) {
  const [r, ref] = await Promise.all([query(`${SELECT_LOTES} WHERE l.id_lote = $1`, [id]), referenciasCerdos()]);
  return r.rows[0] ? conResumen(r.rows[0], ref) : null;
}

/** Kilos de alimento por etapa del alimento. */
async function alimentoPorEtapa(idLote) {
  const r = await query(
    `SELECT COALESCE(etapa_alimento, 'sin') AS etapa, SUM(alimento_kg)::float AS kg
     FROM public.cerdos_gastos WHERE id_lote = $1 AND alimento_kg IS NOT NULL GROUP BY 1`,
    [idLote]
  );
  return r.rows;
}

// ---------------------------------------------------------------------------
// Lotes
// ---------------------------------------------------------------------------
export const getTipos = async (req, res, next) => {
  try {
    const gastos = (await tiposGasto()).filter(t => t.ambito === 'cerdo' && t.activo).map(t => ({ codigo: t.codigo, nombre: t.nombre, icono: t.icono }));
    res.json({ gastos, motivos_baja: MOTIVOS_BAJA, referencias: await referenciasCerdos() });
  } catch (error) { next(error); }
};

export const getLotes = async (req, res, next) => {
  try {
    const params = [];
    const cond = [];
    if (!resolverScope(req).esGlobal) { params.push(req.userId); cond.push(`l.id_propietario = $${params.length}`); }
    if (['activo', 'cerrado'].includes(req.query.estado)) { params.push(req.query.estado); cond.push(`l.estado = $${params.length}`); }
    const [permiso, r, ref] = await Promise.all([tienePermiso(req, 'ver'), query(
      `${SELECT_LOTES} ${cond.length ? 'WHERE ' + cond.join(' AND ') : ''} ORDER BY l.estado, l.fecha_compra DESC, l.id_lote DESC`,
      params
    ), referenciasCerdos()]);
    if (!permiso) return res.status(403).json({ message: MSJ_PERMISO.ver });
    const lotes = r.rows.map(l => conResumen(l, ref));
    res.json(await conSanidad(lotes));
  } catch (e) { next(e); }
};

export const getLote = async (req, res, next) => {
  try {
    // Todo en dos rondas: permiso y lote, y después todo lo del lote a la vez
    const [permiso, lote] = await Promise.all([tienePermiso(req, 'ver'), loteAccesible(req, req.params.id)]);
    if (!permiso) return res.status(403).json({ message: MSJ_PERMISO.ver });
    if (!lote) return res.status(404).json({ message: 'Lote no encontrado.' });
    const [datos, gastos, ventas, bajas, pesajes, porEtapa, aplicaciones, casos, hechas, ultima, alimentoKg] = await Promise.all([
      cargarLote(lote.id_lote),
      query('SELECT g.*, g.fecha::text AS fecha FROM public.cerdos_gastos g WHERE g.id_lote = $1 ORDER BY g.fecha DESC, g.id_gasto DESC', [lote.id_lote]),
      query('SELECT v.*, v.fecha::text AS fecha FROM public.cerdos_ventas v WHERE v.id_lote = $1 ORDER BY v.fecha DESC, v.id_venta DESC', [lote.id_lote]),
      query('SELECT b.*, b.fecha::text AS fecha, e.nombre AS enfermedad FROM public.cerdos_bajas b LEFT JOIN public.enfermedades e ON e.id_enfermedad = b.id_enfermedad WHERE b.id_lote = $1 ORDER BY b.fecha DESC, b.id_baja DESC', [lote.id_lote]),
      query(`SELECT p.id_pesaje, p.fecha::text AS fecha, p.cerdos, p.peso_total_kg::float AS peso_total_kg,
                    (p.peso_total_kg / p.cerdos)::float AS promedio_kg, p.notas
             FROM public.cerdos_pesajes p WHERE p.id_lote = $1 ORDER BY p.fecha DESC, p.id_pesaje DESC`, [lote.id_lote]),
      alimentoPorEtapa(lote.id_lote),
      query(`SELECT a.id_aplicacion, a.id_plan, a.fecha::text AS fecha, a.producto, a.dosis, a.cerdos, a.dias_retiro, a.responsable,
                    a.costo::float AS costo, a.id_gasto, a.notas, (a.fecha + a.dias_retiro)::text AS retiro_hasta, a.id_enfermedad, e.nombre AS enfermedad
             FROM public.cerdos_aplicaciones a LEFT JOIN public.enfermedades e ON e.id_enfermedad = a.id_enfermedad
             WHERE a.id_lote = $1 ORDER BY a.fecha DESC, a.id_aplicacion DESC`, [lote.id_lote]),
      query(`SELECT c.id_caso, c.fecha::text AS fecha, c.cerdos, c.id_enfermedad, e.nombre AS enfermedad, e.notificable, c.estado, c.veterinario, c.notas
             FROM public.cerdos_casos c LEFT JOIN public.enfermedades e ON e.id_enfermedad = c.id_enfermedad
             WHERE c.id_lote = $1 ORDER BY c.fecha DESC, c.id_caso DESC`, [lote.id_lote]),
      planHecho([lote.id_lote]),
      ultimoPrecioLb(lote.id_propietario),
      precioAlimentoEngorde(lote.id_propietario)
    ]);
    const [conSan] = await conSanidad([datos], { calendario: true, hechas });
    const analisis = await analizarLote(conSan, gastos.rows, ventas.rows, { ultima, alimentoKg });
    res.json({
      ...conSan, ...analisis, aplicaciones_detalle: aplicaciones.rows, alimento: datos.alimento ? { ...datos.alimento, por_etapa: porEtapa } : null,
      gastos_detalle: gastos.rows, ventas_detalle: ventas.rows, bajas_detalle: bajas.rows, pesajes_detalle: pesajes.rows, casos_detalle: casos.rows
    });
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
  let corral = null;
  if (body.id_corral) {
    corral = await corralAccesible(req, body.id_corral);
    if (!corral || !corral.activo) return { error: 'El corral no existe o no es suyo.' };
    if (idFinca && Number(corral.id_finca) !== idFinca) return { error: 'Ese corral es de otra finca.' };
    if (!idFinca) idFinca = Number(corral.id_finca);
  }
  const machos = numOpc(body.machos), hembras = numOpc(body.hembras);
  for (const n of [machos, hembras]) if (n !== null && (!Number.isInteger(n) || n < 0)) return { error: 'Machos y hembras deben ser números enteros.' };
  if ((machos || 0) + (hembras || 0) > cabezas) return { error: `Machos y hembras suman más de ${cabezas}.` };
  const edad = camada ? null : numOpc(body.edad_ingreso_dias);
  if (edad !== null && (!Number.isInteger(edad) || edad < 0 || edad > 1000)) return { error: 'La edad al ingreso debe ser un número de días.' };
  return {
    datos: {
      origen, nombre, fecha: f.fecha, cabezas, peso, costo, idFinca, nacidosMuertos, corral, machos, hembras, edad,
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
    if (datos.corral && req.body?.confirmar_corral !== true) {
      const aviso = await avisoCorral(query, datos.corral, null, datos.fecha);
      if (aviso) return res.status(409).json({ message: aviso, codigo: 'corral' });
    }
    const r = await query(
      `INSERT INTO public.cerdos_lotes (id_propietario, id_finca, nombre, fecha_compra, cabezas, peso_compra_kg, costo_compra, proveedor, notas, creado_por, origen, nacidos_muertos, madre,
                                        id_corral, machos, hembras, edad_ingreso_dias)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $1, $10, $11, $12, $13, $14, $15, $16) RETURNING id_lote`,
      [req.userId, datos.idFinca, datos.nombre, datos.fecha, datos.cabezas, datos.peso, datos.costo, datos.proveedor, datos.notas, datos.origen, datos.nacidosMuertos, datos.madre,
       datos.corral?.id_corral ?? null, datos.machos, datos.hembras, datos.edad]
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
      if (await movimientosAntesDe(tx, lote.id_lote, datos.fecha)) return { status: 400, message: 'Hay gastos, ventas, bajas, pesajes o aplicaciones anteriores a esa fecha: no puede moverla después de ellos.' };
      if (datos.cabezas < salidas) return { status: 400, message: `El lote ya tiene ${salidas} cerdo(s) vendidos o dados de baja: no puede tener menos cabezas.` };
      const corralNuevo = datos.corral?.id_corral ? Number(datos.corral.id_corral) : null;
      const corralViejo = lote.id_corral ? Number(lote.id_corral) : null;
      if (corralNuevo && corralNuevo !== corralViejo && req.body?.confirmar_corral !== true) {
        const aviso = await avisoCorral(tx, datos.corral, lote.id_lote, lote.estado === 'activo' ? hoyISO() : datos.fecha);
        if (aviso) return { status: 409, message: aviso, codigo: 'corral' };
      }
      await tx(
        `UPDATE public.cerdos_lotes SET id_finca = $2, nombre = $3, fecha_compra = $4, cabezas = $5, peso_compra_kg = $6,
           costo_compra = $7, proveedor = $8, notas = $9, origen = $10, nacidos_muertos = $11, madre = $12,
           id_corral = $13, machos = $14, hembras = $15, edad_ingreso_dias = $16, actualizado_en = now() WHERE id_lote = $1`,
        [lote.id_lote, datos.idFinca, datos.nombre, datos.fecha, datos.cabezas, datos.peso, datos.costo, datos.proveedor, datos.notas, datos.origen, datos.nacidosMuertos, datos.madre,
         corralNuevo, datos.machos, datos.hembras, datos.edad]
      );
      // El lote activo se mudó: el corral que deja queda vacío desde hoy (si no tiene otro lote)
      if (corralViejo && corralViejo !== corralNuevo && lote.estado === 'activo') {
        await tx(
          `UPDATE public.cerdos_corrales SET vaciado_en = $2::date WHERE id_corral = $1
             AND NOT EXISTS (SELECT 1 FROM public.cerdos_lotes WHERE id_corral = $1 AND estado = 'activo' AND id_lote <> $3)`,
          [corralViejo, hoyISO(), lote.id_lote]
        );
      }
      await ajustarEstado(tx, { ...lote, cabezas: datos.cabezas, id_corral: corralNuevo });
      return { id: lote.id_lote };
    });
    if (resultado.status) return res.status(resultado.status).json({ message: resultado.message, codigo: resultado.codigo });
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
            + (SELECT COUNT(*) FROM public.cerdos_bajas WHERE id_lote = $1) + (SELECT COUNT(*) FROM public.cerdos_pesajes WHERE id_lote = $1)
            + (SELECT COUNT(*) FROM public.cerdos_aplicaciones WHERE id_lote = $1)
            + (SELECT COUNT(*) FROM public.cerdos_casos WHERE id_lote = $1) AS n`,
      [lote.id_lote]
    );
    if (Number(uso.rows[0].n) > 0) return res.status(409).json({ message: 'El lote tiene gastos, ventas, bajas, pesajes, aplicaciones o casos de enfermos. Bórrelos primero.' });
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
    if (!(await tipoGastoValido('cerdo', tipo))) return res.status(400).json({ message: 'Seleccione un tipo de gasto válido.' });
    const monto = Number(b.monto);
    if (!montoValido(monto)) return res.status(400).json({ message: 'Indique un monto mayor que 0.' });
    const cantidad = numOpc(b.cantidad);
    if (cantidad !== null && (!Number.isFinite(cantidad) || cantidad < 0 || cantidad > 99999999)) return res.status(400).json({ message: 'La cantidad no es válida.' });
    let unidad = texto(b.unidad, 20);
    let alimentoKg = null, pesoSaco = null, etapaAlimento = null;
    if (tipo === 'alimento') {
      // Sacos (con su peso en lb), quintales de 100 lb, libras o kg → kilos
      unidad = ['saco', 'quintal', 'lb', 'kg'].includes(unidad) ? unidad : null;
      if (!unidad || !(cantidad > 0)) return res.status(400).json({ message: 'Indique la cantidad de alimento y su unidad (saco, quintal, libras o kg).' });
      if (unidad === 'saco') {
        pesoSaco = Number(b.peso_saco_lb);
        if (!(pesoSaco > 0) || pesoSaco > 500) return res.status(400).json({ message: 'Indique cuántas libras pesa cada saco.' });
      }
      const lb = unidad === 'saco' ? cantidad * pesoSaco : unidad === 'quintal' ? cantidad * 100 : unidad === 'lb' ? cantidad : cantidad * LB_POR_KG;
      alimentoKg = r2(lb / LB_POR_KG);
      if (!(alimentoKg > 0) || alimentoKg > 99999999) return res.status(400).json({ message: 'La cantidad de alimento no es válida.' });
      etapaAlimento = ETAPAS.includes(b.etapa_alimento) ? b.etapa_alimento : null;
    }
    await query(
      `INSERT INTO public.cerdos_gastos (id_lote, fecha, tipo, descripcion, cantidad, unidad, monto, proveedor, creado_por, alimento_kg, peso_saco_lb, etapa_alimento)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [lote.id_lote, f.fecha, tipo, texto(b.descripcion, 200), cantidad, unidad, monto, texto(b.proveedor, 120), req.userId, alimentoKg, pesoSaco, etapaAlimento]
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
    const modalidad = ['lb_pie', 'lb_canal', 'cabeza', 'kg'].includes(b.modalidad) ? b.modalidad : 'kg';
    const pesoOpc = (v, nombre) => {
      const n = numOpc(v);
      if (n !== null && (!Number.isFinite(n) || n <= 0 || n > 99999999)) return { error: `El ${nombre} no es válido.` };
      return { n };
    };
    // Pesos en libras (las versiones anteriores de la app mandan peso_kg)
    const pie = b.peso_lb !== undefined ? pesoOpc(b.peso_lb, 'peso en pie') : pesoOpc(b.peso_kg != null && b.peso_kg !== '' ? Number(b.peso_kg) * LB_POR_KG : null, 'peso vendido');
    const canal = pesoOpc(b.peso_canal_lb, 'peso en canal');
    const salida = pesoOpc(b.peso_salida_lb, 'peso al salir');
    for (const x of [pie, canal, salida]) if (x.error) return res.status(400).json({ message: x.error });
    const lbPie = pie.n, lbCanal = canal.n, lbSalida = salida.n;
    if (lbCanal && lbPie && lbCanal >= lbPie) return res.status(400).json({ message: 'El peso en canal tiene que ser menor que el peso en pie.' });
    let bruto;
    let precioKg = null, precioLb = null, kgCobrados = null;
    if (modalidad === 'lb_pie' || modalidad === 'lb_canal') {
      precioLb = Number(b.precio_lb);
      if (!(precioLb > 0) || precioLb > 100000) return res.status(400).json({ message: 'Indique el precio por libra.' });
      const lbCobradas = modalidad === 'lb_pie' ? lbPie : lbCanal;
      if (!(lbCobradas > 0)) return res.status(400).json({ message: modalidad === 'lb_pie' ? 'Indique el peso en pie (lb).' : 'Indique el peso en canal (lb).' });
      bruto = r2(lbCobradas * precioLb);
      precioKg = Math.round(precioLb * LB_POR_KG * 10000) / 10000;
      kgCobrados = r2(lbCobradas / LB_POR_KG);
    } else if (modalidad === 'kg') {
      precioKg = Number(b.precio_kg);
      if (!(lbPie > 0)) return res.status(400).json({ message: 'Indique el peso total vendido (kg).' });
      if (!(precioKg > 0) || precioKg > 100000) return res.status(400).json({ message: 'Indique el precio por kg.' });
      kgCobrados = r2(lbPie / LB_POR_KG);
      bruto = r2(kgCobrados * precioKg);
    } else {
      const precioCabeza = Number(b.precio_cabeza);
      if (!(precioCabeza > 0) || precioCabeza > 10000000) return res.status(400).json({ message: 'Indique el precio por cerdo.' });
      bruto = r2(cabezas * precioCabeza);
    }
    const peso = lbPie ? r2(lbPie / LB_POR_KG) : null;
    const pesoCanal = lbCanal ? r2(lbCanal / LB_POR_KG) : null;
    const pesoSalida = lbSalida ? r2(lbSalida / LB_POR_KG) : null;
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
      // Días de retiro: se avisa y se pide confirmación (no se bloquea)
      if (b.confirmar_retiro !== true) {
        const rt = await tx(
          `SELECT producto, (fecha + dias_retiro)::text AS hasta FROM public.cerdos_aplicaciones
           WHERE id_lote = $1 AND dias_retiro > 0 AND fecha + dias_retiro > $2::date ORDER BY fecha + dias_retiro DESC LIMIT 1`,
          [lote.id_lote, f.fecha]
        );
        if (rt.rows[0]) {
          const [y, m, d] = rt.rows[0].hasta.split('-');
          return {
            status: 409, codigo: 'retiro',
            message: `Este lote está en retiro por «${rt.rows[0].producto}» hasta el ${d}/${m}/${y}. No venda para carne cerdos tratados antes de esa fecha. ¿Los cerdos que vende no fueron tratados?`
          };
        }
      }
      const ins = await tx(
        `INSERT INTO public.ventas
           (tipo, id_finca, fecha, id_vendedor, comprador_tipo, id_comprador, comprador_nombre, comprador_documento, comprador_telefono,
            modalidad, precio_kg, total_reses, total_kg, total_bruto, gastos, total_gastos, total_neto,
            forma_pago, fecha_vencimiento, saldo, guia_movilizacion, notas, creado_por)
         VALUES ('cerdos', $1, $2, $3, 'externo', NULL, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13, $14, $15, $16, $17, $18, $19, $20)
         RETURNING id_venta`,
        // En «Mis Ventas» queda como por kg (precio equivalente) o por cabeza; el detalle en libras va en cerdos_ventas
        [lote.id_finca, f.fecha, lote.id_propietario, comprador, texto(b.comprador_documento, 40), texto(b.comprador_telefono, 30),
         modalidad === 'cabeza' ? 'cabeza' : 'kg', precioKg, cabezas, modalidad === 'cabeza' ? peso : kgCobrados, bruto, JSON.stringify(gastos), totalGastos, neto, formaPago, vence,
         formaPago === 'credito' ? neto : 0, texto(b.guia_movilizacion, 60), texto(b.notas, 1000), req.userId]
      );
      const idVenta = ins.rows[0].id_venta;
      await tx(
        `INSERT INTO public.cerdos_ventas (id_lote, fecha, cabezas, peso_kg, monto, comprador, notas, creado_por, venta_id, modalidad, precio_kg, gasto, neto,
                                           precio_lb, peso_canal_kg, peso_salida_kg)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
        [lote.id_lote, f.fecha, cabezas, peso, bruto, comprador.slice(0, 120), texto(b.notas, 500), req.userId, idVenta, modalidad, precioKg, totalGastos, neto,
         precioLb, pesoCanal, pesoSalida]
      );
      await ajustarEstado(tx, lote);
      return { idVenta, quedan: quedan - cabezas, nombre: lote.nombre };
    });
    if (resultado.status) return res.status(resultado.status).json({ message: resultado.message, codigo: resultado.codigo });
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
    let idEnf = null;
    if (motivo === 'muerte' && b.id_enfermedad) {
      if (!(await enfermedadValida(b.id_enfermedad, 'cerdo'))) return res.status(400).json({ message: 'La enfermedad no está en el catálogo de cerdos.' });
      idEnf = Number(b.id_enfermedad);
    }

    const resultado = await withTransaction(async (tx) => {
      const lote = await loteAccesible(req, req.params.id, tx);
      if (!lote) return { status: 404, message: 'Lote no encontrado.' };
      if (await anteriorACompra(tx, f.fecha, lote)) return { status: 400, message: 'La fecha no puede ser anterior a la compra del lote.' };
      const quedan = await cabezasDisponibles(tx, lote);
      if (cabezas > quedan) return { status: 400, message: `Al lote solo le quedan ${quedan} cerdo(s).` };
      const ins = await tx(
        `INSERT INTO public.cerdos_bajas (id_lote, fecha, cabezas, motivo, notas, creado_por, id_enfermedad) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id_baja`,
        [lote.id_lote, f.fecha, cabezas, motivo, texto(b.notas, 500), req.userId, idEnf]
      );
      await ajustarEstado(tx, lote);
      return { ok: true, idBaja: ins.rows[0].id_baja, lote };
    });
    if (resultado.status) return res.status(resultado.status).json({ message: resultado.message });
    if (idEnf) enSegundoPlano(() => avisarEnfermedad({ origen: 'cerdo_baja', idRegistro: resultado.idBaja, especie: 'cerdo', idEnfermedad: idEnf, estado: 'muerte',
      idFinca: resultado.lote.id_finca, idPropietario: resultado.lote.id_propietario, cantidad: cabezas, idActor: req.userId }));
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

// ---------------------------------------------------------------------------
// Pesajes (peso en kg; la pantalla lo pide en libras y lo convierte)
// ---------------------------------------------------------------------------
export const crearPesaje = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: MSJ_PERMISO.editar });
    const b = req.body || {};
    const f = fechaValida(b.fecha);
    if (f.error) return res.status(400).json({ message: f.error });
    const cerdos = Number(b.cerdos);
    if (!Number.isInteger(cerdos) || cerdos <= 0) return res.status(400).json({ message: 'Indique cuántos cerdos pesó.' });
    const peso = Number(b.peso_total_kg);
    if (!Number.isFinite(peso) || peso <= 0 || peso > 99999999) return res.status(400).json({ message: 'Indique cuánto pesaron en total.' });
    const prom = peso / cerdos;
    if (prom > 400) return res.status(400).json({ message: 'El peso promedio pasa de 880 lb por cerdo: revise el peso total.' });

    const resultado = await withTransaction(async (tx) => {
      const lote = await loteAccesible(req, req.params.id, tx);
      if (!lote) return { status: 404, message: 'Lote no encontrado.' };
      if (await anteriorACompra(tx, f.fecha, lote)) return { status: 400, message: 'La fecha no puede ser anterior al ingreso del lote.' };
      if (cerdos > lote.cabezas) return { status: 400, message: `El lote tuvo ${lote.cabezas} cerdo(s): no pudo pesar más.` };
      await tx(
        'INSERT INTO public.cerdos_pesajes (id_lote, fecha, cerdos, peso_total_kg, notas, creado_por) VALUES ($1, $2, $3, $4, $5, $6)',
        [lote.id_lote, f.fecha, cerdos, r2(peso), texto(b.notas, 500), req.userId]
      );
      return { ok: true };
    });
    if (resultado.status) return res.status(resultado.status).json({ message: resultado.message });
    res.status(201).json({ message: 'Pesaje registrado.' });
  } catch (e) { next(e); }
};

export const eliminarPesaje = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: MSJ_PERMISO.editar });
    const lote = await loteAccesible(req, req.params.id);
    if (!lote) return res.status(404).json({ message: 'Lote no encontrado.' });
    const r = await query('DELETE FROM public.cerdos_pesajes WHERE id_pesaje = $1 AND id_lote = $2', [entero(req.params.idPesaje), lote.id_lote]);
    if (!r.rowCount) return res.status(404).json({ message: 'Pesaje no encontrado.' });
    res.json({ message: 'Pesaje borrado.' });
  } catch (e) { next(e); }
};

// ---------------------------------------------------------------------------
// Referencias (globales; las cambia solo el superadmin, ver la ruta)
// ---------------------------------------------------------------------------
export const getReferencias = async (req, res, next) => {
  try {
    const valores = await referenciasCerdos();
    res.json(REFERENCIAS.map(r => ({ ...r, inicial: r.valor, valor: valores[r.clave] })));
  } catch (e) { next(e); }
};

export const guardarReferencias = async (req, res, next) => {
  try {
    const b = req.body || {};
    const v = {};
    for (const r of REFERENCIAS) {
      const n = Number(b[r.clave]);
      if (!Number.isFinite(n) || n <= 0 || n > 9999) return res.status(400).json({ message: `«${r.nombre}» debe ser un número mayor que 0.` });
      v[r.clave] = Math.round(n * 100) / 100;
    }
    if (!(v.etapa_inicio_kg < v.etapa_crecimiento_kg && v.etapa_crecimiento_kg < v.etapa_engorde_kg && v.etapa_engorde_kg < v.venta_min_kg)) {
      return res.status(400).json({ message: 'Los pesos deben ir de menor a mayor: inicio, crecimiento, engorde y peso de venta.' });
    }
    if (v.venta_min_kg > v.venta_max_kg) return res.status(400).json({ message: 'El peso de venta mínimo no puede pasar del máximo.' });
    if (v.dias_min > v.dias_max) return res.status(400).json({ message: 'Los días mínimos no pueden pasar de los máximos.' });
    if (!Number.isInteger(v.vacio_dias) || v.vacio_dias > 60) return res.status(400).json({ message: 'Los días de vacío sanitario deben ser un número entero entre 1 y 60.' });
    if (v.rendimiento_min > v.rendimiento_max || v.rendimiento_max > 100) return res.status(400).json({ message: 'El rendimiento en canal va de menor a mayor y no pasa de 100 %.' });
    if (v.merma_max_pct > 50) return res.status(400).json({ message: 'La merma aceptable no puede pasar de 50 %.' });
    for (const r of ['alimento', 'lechon', 'sanidad', 'servicios', 'mano_obra', 'imprevistos']) {
      if (v[`pres_${r}_min`] > v[`pres_${r}_max`]) return res.status(400).json({ message: 'En el presupuesto, cada «desde» tiene que ser menor o igual que su «hasta».' });
    }
    if (v.mortalidad_max_pct > v.mortalidad_alerta_pct) return res.status(400).json({ message: 'La mortalidad sana no puede pasar de la de alerta.' });
    if (v.alimento_pct_min > v.alimento_pct_max || v.alimento_pct_max > 100) return res.status(400).json({ message: 'El alimento en el costo va de menor a mayor y no pasa de 100 %.' });
    if (v.ca_min > v.ca_max) return res.status(400).json({ message: 'La conversión «desde» no puede pasar de «hasta».' });
    if (v.consumo_min_kg > v.consumo_max_kg) return res.status(400).json({ message: 'El alimento mínimo por cerdo no puede pasar del máximo.' });
    await withTransaction(async (tx) => {
      for (const [clave, valor] of Object.entries(v)) {
        await tx(
          `INSERT INTO public.cerdos_referencias (clave, valor, actualizado_por, actualizado_en) VALUES ($1, $2, $3, now())
           ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor, actualizado_por = EXCLUDED.actualizado_por, actualizado_en = now()`,
          [clave, valor, req.userId]
        );
      }
    });
    olvidarReferenciasCerdos();
    auditar(req, 'CERDOS_REFERENCIAS', `Referencias de cerdos: ${JSON.stringify(v)}`);
    res.json({ message: 'Referencias guardadas.' });
  } catch (e) { next(e); }
};

// ---------------------------------------------------------------------------
// Sanidad: aplicaciones del lote (el costo queda como gasto del lote)
// ---------------------------------------------------------------------------
export const crearAplicacion = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: MSJ_PERMISO.editar });
    const b = req.body || {};
    const f = fechaValida(b.fecha);
    if (f.error) return res.status(400).json({ message: f.error });
    const producto = texto(b.producto, 120);
    if (!producto) return res.status(400).json({ message: 'Escriba el producto o la vacuna que aplicó.' });
    const cerdos = numOpc(b.cerdos);
    if (cerdos !== null && (!Number.isInteger(cerdos) || cerdos <= 0)) return res.status(400).json({ message: 'Los cerdos tratados deben ser un número entero.' });
    const retiro = numOpc(b.dias_retiro) ?? 0;
    if (!Number.isInteger(retiro) || retiro < 0 || retiro > 365) return res.status(400).json({ message: 'Los días de retiro deben ser un número entero entre 0 y 365.' });
    const costo = numOpc(b.costo);
    if (costo !== null && costo !== 0 && !montoValido(costo)) return res.status(400).json({ message: 'El costo no es válido.' });
    let idPlan = null;
    if (b.id_plan) {
      idPlan = entero(b.id_plan);
      if (!idPlan || !(await planSanitario()).some(p => p.id_plan === idPlan)) return res.status(400).json({ message: 'La aplicación del calendario no existe.' });
    }
    let idEnf = null;
    if (b.id_enfermedad) {
      if (!(await enfermedadValida(b.id_enfermedad, 'cerdo'))) return res.status(400).json({ message: 'La enfermedad no está en el catálogo de cerdos.' });
      idEnf = Number(b.id_enfermedad);
    }
    // El costo va a los gastos del lote, con el primer tipo válido del catálogo
    let tipoGasto = null;
    if (costo > 0) {
      for (const t of ['medicina', 'veterinario', 'otro']) if (await tipoGastoValido('cerdo', t)) { tipoGasto = t; break; }
      if (!tipoGasto) return res.status(400).json({ message: 'No hay un tipo de gasto para medicinas: pida que lo agreguen.' });
    }

    const resultado = await withTransaction(async (tx) => {
      const lote = await loteAccesible(req, req.params.id, tx);
      if (!lote) return { status: 404, message: 'Lote no encontrado.' };
      if (await anteriorACompra(tx, f.fecha, lote)) return { status: 400, message: 'La fecha no puede ser anterior al inicio del lote.' };
      if (cerdos !== null && cerdos > lote.cabezas) return { status: 400, message: `El lote tuvo ${lote.cabezas} cerdo(s): no pudo tratar más.` };
      let idGasto = null;
      if (costo > 0) {
        const g = await tx(
          `INSERT INTO public.cerdos_gastos (id_lote, fecha, tipo, descripcion, cantidad, unidad, monto, creado_por)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id_gasto`,
          [lote.id_lote, f.fecha, tipoGasto, `Aplicación: ${producto}`.slice(0, 200), cerdos, cerdos ? 'cerdos' : null, costo, req.userId]
        );
        idGasto = g.rows[0].id_gasto;
      }
      await tx(
        `INSERT INTO public.cerdos_aplicaciones (id_lote, id_plan, fecha, producto, dosis, cerdos, dias_retiro, responsable, costo, id_gasto, notas, creado_por, id_enfermedad)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [lote.id_lote, idPlan, f.fecha, producto, texto(b.dosis, 60), cerdos, retiro, texto(b.responsable, 120), costo || null, idGasto, texto(b.notas, 500), req.userId, idEnf]
      );
      return { ok: true };
    });
    if (resultado.status) return res.status(resultado.status).json({ message: resultado.message });
    res.status(201).json({ message: costo > 0 ? 'Aplicación registrada. Su costo quedó en los gastos del lote.' : 'Aplicación registrada.' });
  } catch (e) { next(e); }
};

/** Borra la aplicación y, si tenía costo, también su gasto. */
export const eliminarAplicacion = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: MSJ_PERMISO.editar });
    const resultado = await withTransaction(async (tx) => {
      const lote = await loteAccesible(req, req.params.id, tx);
      if (!lote) return { status: 404, message: 'Lote no encontrado.' };
      const r = await tx('DELETE FROM public.cerdos_aplicaciones WHERE id_aplicacion = $1 AND id_lote = $2 RETURNING id_gasto', [entero(req.params.idAplicacion), lote.id_lote]);
      if (!r.rowCount) return { status: 404, message: 'Aplicación no encontrada.' };
      if (r.rows[0].id_gasto) await tx('DELETE FROM public.cerdos_gastos WHERE id_gasto = $1 AND id_lote = $2', [r.rows[0].id_gasto, lote.id_lote]);
      return { conGasto: !!r.rows[0].id_gasto };
    });
    if (resultado.status) return res.status(resultado.status).json({ message: resultado.message });
    res.json({ message: resultado.conGasto ? 'Aplicación borrada, con su gasto.' : 'Aplicación borrada.' });
  } catch (e) { next(e); }
};

// ---------------------------------------------------------------------------
// Calendario sanitario (global; lo cambia solo el superadmin, ver la ruta)
// ---------------------------------------------------------------------------
export const getPlanSanitario = async (req, res, next) => {
  try { res.json(await planSanitario()); } catch (e) { next(e); }
};

function normalizarPlan(b) {
  const nombre = texto(b.nombre, 100);
  if (!nombre) return { error: 'Escriba el nombre de la aplicación.' };
  const dia = Number(b.dia);
  if (!Number.isInteger(dia) || dia < 0 || dia > 400) return { error: 'El día debe ser un número entero entre 0 y 400.' };
  const aplica = APLICA.includes(b.aplica) ? b.aplica : null;
  if (!aplica) return { error: 'Indique si aplica a camadas, a compras o a ambas.' };
  return { d: { nombre, dia, aplica, descripcion: texto(b.descripcion, 200), activo: b.activo !== false } };
}

export const crearPlanSanitario = async (req, res, next) => {
  try {
    const { d, error } = normalizarPlan(req.body || {});
    if (error) return res.status(400).json({ message: error });
    await query(
      'INSERT INTO public.cerdos_sanidad_plan (nombre, dia, aplica, descripcion, activo, actualizado_por) VALUES ($1, $2, $3, $4, $5, $6)',
      [d.nombre, d.dia, d.aplica, d.descripcion, d.activo, req.userId]
    );
    olvidarPlanSanitario();
    auditar(req, 'CERDOS_PLAN_SANITARIO', `Nueva aplicación del calendario: ${d.nombre} (día ${d.dia}, ${d.aplica})`);
    res.status(201).json({ message: 'Aplicación agregada al calendario.' });
  } catch (e) { next(e); }
};

export const editarPlanSanitario = async (req, res, next) => {
  try {
    const { d, error } = normalizarPlan(req.body || {});
    if (error) return res.status(400).json({ message: error });
    const r = await query(
      `UPDATE public.cerdos_sanidad_plan SET nombre = $2, dia = $3, aplica = $4, descripcion = $5, activo = $6, actualizado_por = $7, actualizado_en = now()
       WHERE id_plan = $1`,
      [entero(req.params.idPlan), d.nombre, d.dia, d.aplica, d.descripcion, d.activo, req.userId]
    );
    if (!r.rowCount) return res.status(404).json({ message: 'Aplicación no encontrada.' });
    olvidarPlanSanitario();
    auditar(req, 'CERDOS_PLAN_SANITARIO', `Calendario: ${d.nombre} (día ${d.dia}, ${d.aplica}${d.activo ? '' : ', desactivada'})`);
    res.json({ message: 'Calendario actualizado.' });
  } catch (e) { next(e); }
};

// ---------------------------------------------------------------------------
// Corrales de cada finca
// ---------------------------------------------------------------------------
/** GET /corrales — con su estado: ocupado (lotes activos), en limpieza (vacío sanitario) o libre. */
export const getCorrales = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'ver'))) return res.status(403).json({ message: MSJ_PERMISO.ver });
    const params = [];
    let cond = 'TRUE';
    if (!resolverScope(req).esGlobal) { params.push(req.userId); cond = 'c.id_propietario = $1'; }
    const [r, ref] = await Promise.all([query(
      `SELECT c.id_corral, c.id_finca, f.nombre_finca, c.nombre, c.area_m2::float AS area_m2, c.notas, c.activo, c.vaciado_en::text AS vaciado_en,
              COALESCE(oc.lotes, '[]') AS lotes, COALESCE(oc.cerdos, 0)::int AS cerdos
       FROM public.cerdos_corrales c
       LEFT JOIN public.fincas f ON f.id_finca = c.id_finca
       LEFT JOIN LATERAL (
         SELECT json_agg(json_build_object('id_lote', l.id_lote, 'nombre', l.nombre)) AS lotes,
                SUM(l.cabezas - COALESCE((SELECT SUM(cabezas) FROM public.cerdos_ventas WHERE id_lote = l.id_lote), 0)
                              - COALESCE((SELECT SUM(cabezas) FROM public.cerdos_bajas WHERE id_lote = l.id_lote), 0)) AS cerdos
         FROM public.cerdos_lotes l WHERE l.id_corral = c.id_corral AND l.estado = 'activo') oc ON true
       WHERE ${cond}
       ORDER BY f.nombre_finca, c.nombre`, params), referenciasCerdos()]);
    const hoy = hoyISO();
    res.json(r.rows.map(c => {
      const limpiezaHasta = c.vaciado_en ? new Date(Date.parse(c.vaciado_en) + ref.vacio_dias * 86400000).toISOString().slice(0, 10) : null;
      const estado = c.lotes.length ? 'ocupado' : limpiezaHasta && limpiezaHasta > hoy ? 'limpieza' : 'libre';
      return {
        ...c, id_corral: Number(c.id_corral), id_finca: Number(c.id_finca), estado,
        limpieza_hasta: estado === 'limpieza' ? limpiezaHasta : null,
        m2_por_cerdo: c.cerdos > 0 ? r2(c.area_m2 / c.cerdos) : null,
        capacidad: Math.floor(c.area_m2 / ref.m2_por_cerdo)
      };
    }));
  } catch (e) { next(e); }
};

async function normalizarCorral(req, b) {
  const nombre = texto(b.nombre, 60);
  if (!nombre) return { error: 'Escriba el nombre del corral (ej. «Corral 1»).' };
  const area = Number(b.area_m2);
  if (!Number.isFinite(area) || area <= 0 || area > 100000) return { error: 'Indique el área del corral en m².' };
  const idFinca = entero(b.id_finca);
  if (!idFinca || !(await fincaAccesible(req, idFinca))) return { error: 'Elija la finca del corral.' };
  return { d: { nombre, area: r2(area), idFinca, notas: texto(b.notas, 300), activo: b.activo !== false } };
}

export const crearCorral = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'crear'))) return res.status(403).json({ message: MSJ_PERMISO.crear });
    const { d, error } = await normalizarCorral(req, req.body || {});
    if (error) return res.status(400).json({ message: error });
    const r = await query(
      'INSERT INTO public.cerdos_corrales (id_propietario, id_finca, nombre, area_m2, notas) VALUES ($1, $2, $3, $4, $5) RETURNING id_corral',
      [req.userId, d.idFinca, d.nombre, d.area, d.notas]
    );
    res.status(201).json({ message: 'Corral creado.', id_corral: Number(r.rows[0].id_corral) });
  } catch (e) { next(e); }
};

export const editarCorral = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: MSJ_PERMISO.editar });
    const corral = await corralAccesible(req, req.params.idCorral);
    if (!corral) return res.status(404).json({ message: 'Corral no encontrado.' });
    const { d, error } = await normalizarCorral(req, req.body || {});
    if (error) return res.status(400).json({ message: error });
    const usados = await query('SELECT COUNT(*)::int AS n FROM public.cerdos_lotes WHERE id_corral = $1 AND estado = \'activo\'', [corral.id_corral]);
    if (usados.rows[0].n && Number(corral.id_finca) !== d.idFinca) return res.status(400).json({ message: 'El corral tiene lotes activos: no puede cambiarlo de finca.' });
    if (usados.rows[0].n && !d.activo) return res.status(400).json({ message: 'El corral tiene lotes activos: no puede desactivarlo.' });
    await query(
      'UPDATE public.cerdos_corrales SET id_finca = $2, nombre = $3, area_m2 = $4, notas = $5, activo = $6 WHERE id_corral = $1',
      [corral.id_corral, d.idFinca, d.nombre, d.area, d.notas, d.activo]
    );
    res.json({ message: 'Corral actualizado.' });
  } catch (e) { next(e); }
};

/** Borra el corral si nunca tuvo lotes; si tuvo, hay que desactivarlo. */
export const eliminarCorral = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'eliminar'))) return res.status(403).json({ message: MSJ_PERMISO.eliminar });
    const corral = await corralAccesible(req, req.params.idCorral);
    if (!corral) return res.status(404).json({ message: 'Corral no encontrado.' });
    const usados = await query('SELECT COUNT(*)::int AS n FROM public.cerdos_lotes WHERE id_corral = $1', [corral.id_corral]);
    if (usados.rows[0].n) return res.status(409).json({ message: 'El corral tiene lotes. Desactívelo en vez de borrarlo.' });
    await query('DELETE FROM public.cerdos_corrales WHERE id_corral = $1', [corral.id_corral]);
    res.json({ message: 'Corral borrado.' });
  } catch (e) { next(e); }
};

// ---------------------------------------------------------------------------
// Casos de enfermos (cerdos enfermos que aún no mueren: sospecha o confirmada)
// ---------------------------------------------------------------------------
async function datosCaso(req, res) {
  if (!(await tienePermiso(req, 'editar'))) { res.status(403).json({ message: MSJ_PERMISO.editar }); return null; }
  const lote = await loteAccesible(req, req.params.id);
  if (!lote) { res.status(404).json({ message: 'Lote no encontrado.' }); return null; }
  return lote;
}

export const crearCaso = async (req, res, next) => {
  try {
    const lote = await datosCaso(req, res);
    if (!lote) return;
    const b = req.body || {};
    const { d, error } = await normalizarCasoComun({ ...b, cantidad: b.cerdos }, 'cerdo', { fechaMin: lote.fecha_compra, maxCantidad: lote.cabezas, etiqueta: 'cerdos' });
    if (error) return res.status(400).json({ message: error });
    const ins = await query('INSERT INTO public.cerdos_casos (id_lote, fecha, cerdos, id_enfermedad, estado, veterinario, notas, creado_por) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id_caso',
      [lote.id_lote, d.fecha, d.cantidad, d.idEnf, d.estado, d.veterinario, d.notas, req.userId]);
    if (d.idEnf) enSegundoPlano(() => avisarEnfermedad({ origen: 'cerdo_caso', idRegistro: ins.rows[0].id_caso, especie: 'cerdo', idEnfermedad: d.idEnf, estado: d.estado,
      idFinca: lote.id_finca, idPropietario: lote.id_propietario, cantidad: d.cantidad, idActor: req.userId }));
    res.status(201).json({ message: 'Caso de enfermos registrado.' });
  } catch (e) { next(e); }
};

export const editarCaso = async (req, res, next) => {
  try {
    const lote = await datosCaso(req, res);
    if (!lote) return;
    const b = req.body || {};
    const { d, error } = await normalizarCasoComun({ ...b, cantidad: b.cerdos }, 'cerdo', { fechaMin: lote.fecha_compra, maxCantidad: lote.cabezas, etiqueta: 'cerdos' });
    if (error) return res.status(400).json({ message: error });
    const r = await query(
      `UPDATE public.cerdos_casos SET fecha = $3, cerdos = $4, id_enfermedad = $5, estado = $6, veterinario = $7, notas = $8, actualizado_en = now()
       WHERE id_caso = $1 AND id_lote = $2`,
      [entero(req.params.idCaso), lote.id_lote, d.fecha, d.cantidad, d.idEnf, d.estado, d.veterinario, d.notas]
    );
    if (!r.rowCount) return res.status(404).json({ message: 'Caso no encontrado.' });
    if (d.idEnf) enSegundoPlano(() => avisarEnfermedad({ origen: 'cerdo_caso', idRegistro: entero(req.params.idCaso), especie: 'cerdo', idEnfermedad: d.idEnf, estado: d.estado,
      idFinca: lote.id_finca, idPropietario: lote.id_propietario, cantidad: d.cantidad, idActor: req.userId }));
    res.json({ message: d.estado === 'confirmada' ? 'Caso confirmado.' : 'Caso actualizado.' });
  } catch (e) { next(e); }
};

export const eliminarCaso = async (req, res, next) => {
  try {
    const lote = await datosCaso(req, res);
    if (!lote) return;
    const r = await query('DELETE FROM public.cerdos_casos WHERE id_caso = $1 AND id_lote = $2', [entero(req.params.idCaso), lote.id_lote]);
    if (!r.rowCount) return res.status(404).json({ message: 'Caso no encontrado.' });
    res.json({ message: 'Caso borrado.' });
  } catch (e) { next(e); }
};
