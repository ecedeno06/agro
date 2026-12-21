import { query, withTransaction } from '../db.js';
import { resolverScope } from '../security/scope.helper.js';
import { registrarAuditoria } from '../security/auditoria.service.js';
import { fincaAccesible } from './reses.controller.js';
import { ensureAvesRazas } from './aves-razas.controller.js';
import { tiposGasto, tipoGastoValido } from '../helpers/tipos-gasto.js';
import { enfermedadValida } from './enfermedades.controller.js';
import { avisarEnfermedad } from '../notificaciones/avisos-enfermedades.js';
import { enSegundoPlano } from '../notificaciones/notificaciones.service.js';
import { avisarVenta } from '../notificaciones/eventos.js';
import { VIAS, ensureAvesSanidad, planAves, olvidarPlanAves, pesoEsperado, olvidarPesoEsperado, esperadoEnDia, calendarioAves } from '../helpers/aves-sanidad.js';
import { REFERENCIAS_AVES, ensureAvesReferencias, referenciasAves, olvidarReferenciasAves } from '../helpers/aves-referencias.js';
import { numerosDeLotes } from '../helpers/aves-numeros.js';

/**
 * Mis Aves: lotes de aves por galpón.
 *  - Tipo de lote: 'engorde' (pollos de engorde) o 'postura' (ponedoras, fases 7 a 10).
 *    Por ahora solo se crean lotes de engorde.
 *  - Galpones: cada finca tiene sus galpones (nombre y m²). Capacidad = m² × aves por m².
 *    Al vaciarse, el galpón queda en limpieza (vacío sanitario); asignarlo antes avisa y pide confirmación.
 *  - Compra: pollitos de un día (o de la edad que tengan), con raza o línea, proveedor
 *    y precio total o por pollito; peso promedio al llegar en gramos (opcional).
 * Fases siguientes: gastos y bajas, pesajes y vacunas, matanza e inventario de pelados, ventas,
 * indicadores y proyección.
 * Permisos: matriz del menú /mis-aves. Alcance: solo los lotes propios (el superadmin ve todos).
 */

const MENU = '/mis-aves';
const TIPOS_LOTE = ['engorde', 'postura'];
/** Tipos de lote que ya se pueden crear (postura llega en la fase 7). */
const TIPOS_HABILITADOS = ['engorde'];
/** Causas de una baja (opcional). */
const CAUSAS_BAJA = ['enfermedad', 'calor', 'ahogo', 'depredador', 'descarte', 'desconocida'];
/** Etapas del alimento de engorde: inicio (0-10 días), crecimiento (11-24) y final (25 a la venta). */
const ETAPAS_ALIMENTO = ['inicio', 'crecimiento', 'final'];
const etapaDeEdad = (dias) => (dias <= 10 ? 'inicio' : dias <= 24 ? 'crecimiento' : 'final');
const LB_POR_KG = 2.20462;

// ---------------------------------------------------------------------------
// Tablas y menú (idempotente; se llama al arrancar el servidor)
// ---------------------------------------------------------------------------
export const ensureAves = async () => {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS public.aves_galpones (
        id_galpon bigserial PRIMARY KEY,
        id_propietario bigint NOT NULL,
        id_finca bigint NOT NULL REFERENCES public.fincas(id_finca) ON DELETE RESTRICT,
        nombre varchar(60) NOT NULL,
        area_m2 numeric(8,2) NOT NULL CHECK (area_m2 > 0),
        notas varchar(300),
        activo boolean NOT NULL DEFAULT true,
        vaciado_en date,
        creado_en timestamptz NOT NULL DEFAULT now()
      )`);
    await query('CREATE INDEX IF NOT EXISTS aves_galpones_prop_idx ON public.aves_galpones (id_propietario, id_finca)');

    await query(`
      CREATE TABLE IF NOT EXISTS public.aves_lotes (
        id_lote bigserial PRIMARY KEY,
        id_propietario bigint NOT NULL,
        id_finca bigint REFERENCES public.fincas(id_finca) ON DELETE RESTRICT,
        id_galpon bigint REFERENCES public.aves_galpones(id_galpon) ON DELETE SET NULL,
        tipo varchar(10) NOT NULL DEFAULT 'engorde' CHECK (tipo IN ('engorde', 'postura')),
        nombre varchar(80) NOT NULL,
        fecha_ingreso date NOT NULL,
        aves integer NOT NULL CHECK (aves > 0),
        edad_ingreso_dias integer NOT NULL DEFAULT 1 CHECK (edad_ingreso_dias >= 0 AND edad_ingreso_dias <= 1000),
        peso_ingreso_g numeric(8,1) CHECK (peso_ingreso_g IS NULL OR peso_ingreso_g > 0),
        costo_compra numeric(12,2) NOT NULL DEFAULT 0 CHECK (costo_compra >= 0),
        raza varchar(60),
        proveedor varchar(120),
        estado varchar(12) NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'cerrado')),
        notas varchar(1000),
        creado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now(),
        actualizado_en timestamptz NOT NULL DEFAULT now()
      )`);
    await query('CREATE INDEX IF NOT EXISTS aves_lotes_prop_idx ON public.aves_lotes (id_propietario, estado)');

    // Gastos del lote (se anotan desde la fase 2; la tabla ya existe para el catálogo «Tipos de gasto»)
    await query(`
      CREATE TABLE IF NOT EXISTS public.aves_gastos (
        id_gasto bigserial PRIMARY KEY,
        id_lote bigint NOT NULL REFERENCES public.aves_lotes(id_lote) ON DELETE CASCADE,
        fecha date NOT NULL,
        tipo varchar(40) NOT NULL,
        descripcion varchar(200),
        cantidad numeric(10,2),
        unidad varchar(20),
        monto numeric(12,2) NOT NULL CHECK (monto > 0),
        proveedor varchar(120),
        alimento_kg numeric(10,2) CHECK (alimento_kg IS NULL OR alimento_kg > 0),
        peso_saco_lb numeric(8,2),
        etapa_alimento varchar(12),
        creado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now()
      )`);
    await query('CREATE INDEX IF NOT EXISTS aves_gastos_lote_idx ON public.aves_gastos (id_lote, fecha DESC)');

    // Bajas: aves que mueren o se descartan (se anotan el día que pasa, con la causa si se sabe)
    await query(`
      CREATE TABLE IF NOT EXISTS public.aves_bajas (
        id_baja bigserial PRIMARY KEY,
        id_lote bigint NOT NULL REFERENCES public.aves_lotes(id_lote) ON DELETE CASCADE,
        fecha date NOT NULL,
        aves integer NOT NULL CHECK (aves > 0),
        causa varchar(20) CHECK (causa IS NULL OR causa IN ('enfermedad', 'calor', 'ahogo', 'depredador', 'descarte', 'desconocida')),
        notas varchar(500),
        creado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now()
      )`);
    await query('CREATE INDEX IF NOT EXISTS aves_bajas_lote_idx ON public.aves_bajas (id_lote, fecha DESC)');
    await ensureAvesReferencias();
    await ensureAvesRazas();
    await ensureAvesSanidad();

    // Pesajes semanales de una muestra (peso total en libras)
    await query(`
      CREATE TABLE IF NOT EXISTS public.aves_pesajes (
        id_pesaje bigserial PRIMARY KEY,
        id_lote bigint NOT NULL REFERENCES public.aves_lotes(id_lote) ON DELETE CASCADE,
        fecha date NOT NULL,
        aves integer NOT NULL CHECK (aves > 0),
        peso_total_lb numeric(10,2) NOT NULL CHECK (peso_total_lb > 0),
        notas varchar(500),
        creado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now()
      )`);
    await query('CREATE INDEX IF NOT EXISTS aves_pesajes_lote_idx ON public.aves_pesajes (id_lote, fecha DESC)');
    // Vacunas y medicinas aplicadas (el costo queda como gasto del lote)
    await query(`
      CREATE TABLE IF NOT EXISTS public.aves_aplicaciones (
        id_aplicacion bigserial PRIMARY KEY,
        id_lote bigint NOT NULL REFERENCES public.aves_lotes(id_lote) ON DELETE CASCADE,
        id_plan integer REFERENCES public.aves_sanidad_plan(id_plan) ON DELETE SET NULL,
        fecha date NOT NULL,
        producto varchar(120) NOT NULL,
        dosis varchar(60),
        via varchar(12) CHECK (via IS NULL OR via IN ('agua', 'ojo', 'inyeccion', 'alimento', 'aspersion', 'otra')),
        aves integer CHECK (aves IS NULL OR aves > 0),
        dias_retiro integer NOT NULL DEFAULT 0 CHECK (dias_retiro >= 0 AND dias_retiro <= 365),
        responsable varchar(120),
        costo numeric(12,2),
        id_gasto bigint REFERENCES public.aves_gastos(id_gasto) ON DELETE SET NULL,
        notas varchar(500),
        creado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now()
      )`);
    await query('CREATE INDEX IF NOT EXISTS aves_aplicaciones_lote_idx ON public.aves_aplicaciones (id_lote, fecha DESC)');
    // Enfermedades (catálogo global): en bajas, en medicinas y en casos de enfermos
    await query('ALTER TABLE public.aves_bajas ADD COLUMN IF NOT EXISTS id_enfermedad integer REFERENCES public.enfermedades(id_enfermedad) ON DELETE SET NULL');
    await query('ALTER TABLE public.aves_aplicaciones ADD COLUMN IF NOT EXISTS id_enfermedad integer REFERENCES public.enfermedades(id_enfermedad) ON DELETE SET NULL');
    await query(`
      CREATE TABLE IF NOT EXISTS public.aves_casos (
        id_caso bigserial PRIMARY KEY,
        id_lote bigint NOT NULL REFERENCES public.aves_lotes(id_lote) ON DELETE CASCADE,
        fecha date NOT NULL,
        aves integer NOT NULL CHECK (aves > 0),
        id_enfermedad integer REFERENCES public.enfermedades(id_enfermedad) ON DELETE SET NULL,
        estado varchar(12) NOT NULL DEFAULT 'sospecha' CHECK (estado IN ('sospecha', 'confirmada')),
        veterinario varchar(120),
        notas varchar(500),
        creado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now(),
        actualizado_en timestamptz NOT NULL DEFAULT now()
      )`);
    await query('CREATE INDEX IF NOT EXISTS aves_casos_lote_idx ON public.aves_casos (id_lote, fecha DESC)');
    await query('CREATE INDEX IF NOT EXISTS aves_casos_enf_idx ON public.aves_casos (id_enfermedad, fecha)');

    // Fase 4: matanza, congelador (pelados enteros y piezas) y ventas
    await query(`
      CREATE TABLE IF NOT EXISTS public.aves_matanzas (
        id_matanza bigserial PRIMARY KEY,
        id_lote bigint NOT NULL REFERENCES public.aves_lotes(id_lote) ON DELETE CASCADE,
        fecha date NOT NULL,
        aves integer NOT NULL CHECK (aves > 0),
        peso_vivo_lb numeric(12,2) CHECK (peso_vivo_lb IS NULL OR peso_vivo_lb > 0),
        peso_pelado_lb numeric(12,2) NOT NULL CHECK (peso_pelado_lb > 0),
        notas varchar(500),
        creado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now()
      )`);
    await query('CREATE INDEX IF NOT EXISTS aves_matanzas_lote_idx ON public.aves_matanzas (id_lote, fecha DESC)');
    await query(`
      CREATE TABLE IF NOT EXISTS public.aves_despresados (
        id_despresado bigserial PRIMARY KEY,
        id_lote bigint NOT NULL REFERENCES public.aves_lotes(id_lote) ON DELETE CASCADE,
        fecha date NOT NULL,
        pollos integer NOT NULL CHECK (pollos > 0),
        lb_enteros numeric(12,2) NOT NULL,
        notas varchar(500),
        creado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now()
      )`);
    // Movimientos del congelador: + matanza y piezas al despresar; − enteros al despresar, ventas y salidas sin venta
    await query(`
      CREATE TABLE IF NOT EXISTS public.aves_congelador (
        id_mov bigserial PRIMARY KEY,
        id_lote bigint NOT NULL REFERENCES public.aves_lotes(id_lote) ON DELETE CASCADE,
        fecha date NOT NULL,
        tipo varchar(12) NOT NULL CHECK (tipo IN ('matanza', 'despresado', 'venta', 'salida')),
        producto varchar(20) NOT NULL,
        pollos integer NOT NULL DEFAULT 0,
        lb numeric(12,2) NOT NULL,
        id_matanza bigint REFERENCES public.aves_matanzas(id_matanza) ON DELETE CASCADE,
        id_despresado bigint REFERENCES public.aves_despresados(id_despresado) ON DELETE CASCADE,
        venta_id bigint,
        motivo varchar(12),
        notas varchar(500),
        creado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now()
      )`);
    await query('CREATE INDEX IF NOT EXISTS aves_congelador_lote_idx ON public.aves_congelador (id_lote, producto)');
    await query('CREATE INDEX IF NOT EXISTS aves_congelador_venta_idx ON public.aves_congelador (venta_id) WHERE venta_id IS NOT NULL');
    await query(`
      CREATE TABLE IF NOT EXISTS public.aves_ventas (
        id_venta_ave bigserial PRIMARY KEY,
        id_lote bigint NOT NULL REFERENCES public.aves_lotes(id_lote) ON DELETE CASCADE,
        venta_id bigint NOT NULL,
        fecha date NOT NULL,
        clase varchar(8) NOT NULL CHECK (clase IN ('pie', 'pelado')),
        aves integer NOT NULL DEFAULT 0,
        pollos integer NOT NULL DEFAULT 0,
        peso_lb numeric(12,2),
        aves_equiv numeric(12,2) NOT NULL DEFAULT 0,
        modalidad varchar(8),
        precio_lb numeric(10,4),
        precio_ave numeric(12,2),
        detalle jsonb NOT NULL DEFAULT '[]',
        monto numeric(12,2) NOT NULL,
        gasto numeric(12,2) NOT NULL DEFAULT 0,
        neto numeric(12,2) NOT NULL,
        comprador varchar(160),
        creado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now()
      )`);
    await query('CREATE INDEX IF NOT EXISTS aves_ventas_lote_idx ON public.aves_ventas (id_lote, fecha DESC)');
    await query('CREATE INDEX IF NOT EXISTS aves_ventas_venta_idx ON public.aves_ventas (venta_id)');
    // Fase 5: precio por libra en pie que el asociado pone para la proyección (null: la última venta)
    await query('ALTER TABLE public.aves_lotes ADD COLUMN IF NOT EXISTS precio_proy_lb numeric(10,4)');

    // Menú "Mis Aves" (raíz). Al crearse hereda los permisos que el rol asociado tiene en Mis Reses.
    let menu = await query('SELECT id FROM public.menus WHERE ruta = $1 ORDER BY id LIMIT 1', [MENU]);
    if (menu.rowCount === 0) {
      const orden = await query('SELECT COALESCE(MAX(orden), 0) + 1 AS orden FROM public.menus WHERE padre_id IS NULL');
      menu = await query(
        `INSERT INTO public.menus (nombre, ruta, icono, padre_id, orden, estado)
         VALUES ('Mis Aves', $1, '🐔', NULL, $2, true) RETURNING id`,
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
      console.log('[DB Init] ✅ Menú "Mis Aves" creado.');
    }
    // El superadmin ve «Mis Aves» como ve Mis Cerdos y Mis Reses: toma los permisos que tiene allí (una sola vez)
    await query(
      `INSERT INTO public.rol_menu_permiso (rol_id, menu_id, permiso_id)
       SELECT DISTINCT x.rol_id, $1::bigint, x.permiso_id
       FROM public.rol_menu_permiso x
       JOIN public.menus m ON m.id = x.menu_id
       JOIN public.catalogo_rol cr ON cr.idrol = x.rol_id
       WHERE m.ruta IN ('/mis-cerdos', '/mis-reses') AND LOWER(cr.codigo) = 'superadmin'
         AND NOT EXISTS (SELECT 1 FROM public.rol_menu_permiso y WHERE y.menu_id = $1::bigint AND y.rol_id = x.rol_id)`,
      [menu.rows[0].id]
    );
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar el módulo de aves:', error.message);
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
  ver: 'Su rol no tiene permiso para ver aves.',
  crear: 'Su rol no tiene permiso para registrar aves.',
  editar: 'Su rol no tiene permiso para editar aves.',
  eliminar: 'Su rol no tiene permiso para eliminar registros de aves.'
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
const r2 = (n) => Math.round(n * 100) / 100;
const diasEntre = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const sumarDias = (f, n) => new Date(Date.parse(f) + n * 86400000).toISOString().slice(0, 10);

/** Lote con su galpón y su finca. `donde` usa el alias l. */
const SELECT_LOTES = `
  SELECT l.*, l.fecha_ingreso::text AS fecha_ingreso, f.nombre_finca,
    TRIM(CONCAT(u.nombre, ' ', COALESCE(u.apellidos, ''))) AS propietario,
    COALESCE(g.total, 0)::float AS gastos,
    ga.nombre AS galpon_nombre, ga.area_m2::float AS galpon_area_m2,
    COALESCE(b.aves, 0)::int AS bajas, COALESCE(mt.aves, 0)::int AS matadas, COALESCE(mt.vivo, 0)::float AS matanza_vivo_lb, COALESCE(mt.pelado, 0)::float AS matanza_pelado_lb,
    COALESCE(mt.vivo_aves, 0)::int AS matanza_aves_con_vivo, COALESCE(mt.pelado_con_vivo, 0)::float AS matanza_pelado_con_vivo,
    COALESCE(vt.pie, 0)::int AS vendidas_pie, COALESCE(vt.ingresos, 0)::float AS ingresos, COALESCE(vt.bruto, 0)::float AS ventas_bruto, COALESCE(vt.n, 0)::int AS ventas,
    COALESCE(cg.pollos, 0)::int AS congelador_pollos, COALESCE(cg.lb, 0)::float AS congelador_lb, rt.retiro_hasta, rt.retiro_producto, COALESCE(g.alimento_kg, 0)::float AS alimento_kg, g.ultimo_alimento::text AS ultimo_alimento
  FROM public.aves_lotes l
  LEFT JOIN public.fincas f ON f.id_finca = l.id_finca
  LEFT JOIN public.aves_galpones ga ON ga.id_galpon = l.id_galpon
  LEFT JOIN public.usuarios u ON u."idUsuario" = l.id_propietario
  LEFT JOIN LATERAL (SELECT SUM(monto) AS total, SUM(alimento_kg) AS alimento_kg, MAX(fecha) FILTER (WHERE alimento_kg IS NOT NULL) AS ultimo_alimento
                     FROM public.aves_gastos WHERE id_lote = l.id_lote) g ON true
  LEFT JOIN LATERAL (SELECT SUM(aves) AS aves FROM public.aves_bajas WHERE id_lote = l.id_lote) b ON true
  LEFT JOIN LATERAL (SELECT SUM(aves) AS aves, SUM(peso_vivo_lb) AS vivo, SUM(peso_pelado_lb) AS pelado,
                            SUM(aves) FILTER (WHERE peso_vivo_lb IS NOT NULL) AS vivo_aves, SUM(peso_pelado_lb) FILTER (WHERE peso_vivo_lb IS NOT NULL) AS pelado_con_vivo
                     FROM public.aves_matanzas WHERE id_lote = l.id_lote) mt ON true
  LEFT JOIN LATERAL (SELECT SUM(aves) AS pie, SUM(neto) AS ingresos, SUM(monto) AS bruto, COUNT(*) AS n FROM public.aves_ventas WHERE id_lote = l.id_lote) vt ON true
  LEFT JOIN LATERAL (SELECT SUM(pollos) FILTER (WHERE producto = 'entero') AS pollos, SUM(lb) AS lb FROM public.aves_congelador WHERE id_lote = l.id_lote) cg ON true
  LEFT JOIN LATERAL (SELECT (a.fecha + a.dias_retiro)::text AS retiro_hasta, a.producto AS retiro_producto FROM public.aves_aplicaciones a
                     WHERE a.id_lote = l.id_lote AND a.dias_retiro > 0 AND a.fecha + a.dias_retiro > (now() - interval '5 hours')::date
                     ORDER BY a.fecha + a.dias_retiro DESC LIMIT 1) rt ON true`;

/** Resumen del lote: aves vivas, edad, costo por ave y densidad del galpón. */
function conResumen(l, ref) {
  const costoCompra = Number(l.costo_compra) || 0;
  const costoTotal = costoCompra + (l.gastos || 0);
  // Salidas de aves vivas: bajas, matanza y ventas en pie
  const bajas = Number(l.bajas) || 0;
  const matadas = Number(l.matadas) || 0, vendidasPie = Number(l.vendidas_pie) || 0;
  const actuales = Math.max(0, l.aves - bajas - matadas - vendidasPie);
  const ingresos = r2(Number(l.ingresos) || 0);
  const diasLote = Math.max(0, diasEntre(l.fecha_ingreso, hoyISO()));
  const edad = (Number(l.edad_ingreso_dias) || 0) + diasLote;
  const area = l.galpon_area_m2 || null;
  const densidad = area && actuales > 0 ? r2(actuales / area) : null;
  const activo = l.estado === 'activo' && actuales > 0;
  return {
    ...l,
    id_lote: Number(l.id_lote),
    id_finca: l.id_finca == null ? null : Number(l.id_finca),
    id_galpon: l.id_galpon == null ? null : Number(l.id_galpon),
    costo_compra: costoCompra,
    peso_ingreso_g: l.peso_ingreso_g == null ? null : Number(l.peso_ingreso_g),
    resumen: {
      aves_actuales: actuales,
      bajas,
      mortalidad_pct: r2((bajas / l.aves) * 100),
      mortalidad_alta: bajas / l.aves * 100 > ref.mortalidad_lote_pct,
      costo_total: r2(costoTotal),
      gastos: r2(l.gastos || 0),
      // Costo real por ave viva: todo lo invertido entre las que quedan
      costo_por_ave: actuales ? r2(costoTotal / actuales) : r2(costoTotal / l.aves),
      costo_por_pollito: r2(costoCompra / l.aves),
      matadas, vendidas_pie: vendidasPie,
      congelador: { pollos: Number(l.congelador_pollos) || 0, lb: r2(Number(l.congelador_lb) || 0) },
      // Rendimiento de canal: libras peladas ÷ libras vivas (solo matanzas con peso vivo)
      rendimiento_pct: Number(l.matanza_pelado_con_vivo) && Number(l.matanza_vivo_lb) ? r2((Number(l.matanza_pelado_con_vivo) / Number(l.matanza_vivo_lb)) * 100) : null,
      lb_pelado_por_pollo: matadas ? r2((Number(l.matanza_pelado_lb) || 0) / matadas) : null,
      ingresos, ventas: Number(l.ventas) || 0,
      utilidad: r2(ingresos - costoTotal),
      alimento_kg: r2(Number(l.alimento_kg) || 0),
      ultimo_alimento: l.ultimo_alimento || null,
      dias_sin_alimento: l.ultimo_alimento ? diasEntre(l.ultimo_alimento, hoyISO()) : diasLote
    },
    retiro: l.retiro_hasta ? { hasta: l.retiro_hasta, producto: l.retiro_producto } : null,
    edad: {
      dias: edad,
      semanas: Math.floor(edad / 7),
      dias_en_finca: diasLote,
      etapa: etapaDeEdad(edad),
      // Ciclo de engorde: desde qué día conviene vender
      venta_desde: l.tipo === 'engorde' ? sumarDias(l.fecha_ingreso, Math.max(0, ref.dias_venta_min - (Number(l.edad_ingreso_dias) || 0))) : null,
      listo: l.tipo === 'engorde' && activo && edad >= ref.dias_venta_min,
      pasado: l.tipo === 'engorde' && activo && edad > ref.dias_venta_max
    },
    galpon: l.id_galpon == null ? null : {
      nombre: l.galpon_nombre, area_m2: area,
      aves_por_m2: densidad,
      capacidad: area ? Math.floor(area * ref.aves_por_m2) : null,
      apretado: activo && densidad != null && densidad > ref.aves_por_m2
    }
  };
}

/** Lote dentro del alcance (propio, o cualquiera para el superadmin). `tx` opcional para bloquear la fila. */
async function loteAccesible(req, idLote, tx = null) {
  const id = entero(idLote);
  if (!id) return null;
  const params = [id];
  let cond = 'TRUE';
  if (!resolverScope(req).esGlobal) { params.push(req.userId); cond = 'l.id_propietario = $2'; }
  const ejecutar = tx || query;
  const r = await ejecutar(`SELECT l.*, l.fecha_ingreso::text AS fecha_ingreso FROM public.aves_lotes l WHERE l.id_lote = $1 AND ${cond}${tx ? ' FOR UPDATE' : ''}`, params);
  return r.rows[0] || null;
}

/** ¿El lote tiene gastos o bajas anteriores a esta fecha? (las fases siguientes suman los suyos) */
async function movimientosAntesDe(tx, idLote, fecha) {
  const r = await tx(
    `SELECT EXISTS (SELECT 1 FROM public.aves_gastos WHERE id_lote = $1 AND fecha < $2::date)
         OR EXISTS (SELECT 1 FROM public.aves_bajas WHERE id_lote = $1 AND fecha < $2::date)
         OR EXISTS (SELECT 1 FROM public.aves_pesajes WHERE id_lote = $1 AND fecha < $2::date)
         OR EXISTS (SELECT 1 FROM public.aves_aplicaciones WHERE id_lote = $1 AND fecha < $2::date)
         OR EXISTS (SELECT 1 FROM public.aves_casos WHERE id_lote = $1 AND fecha < $2::date)
         OR EXISTS (SELECT 1 FROM public.aves_matanzas WHERE id_lote = $1 AND fecha < $2::date)
         OR EXISTS (SELECT 1 FROM public.aves_ventas WHERE id_lote = $1 AND fecha < $2::date) AS hay`,
    [idLote, fecha]
  );
  return r.rows[0].hay === true;
}

/** Galpón del usuario (o cualquiera para el superadmin). */
async function galponAccesible(req, idGalpon, ejecutar = query) {
  const id = entero(idGalpon);
  if (!id) return null;
  const params = [id];
  let cond = 'TRUE';
  if (!resolverScope(req).esGlobal) { params.push(req.userId); cond = 'g.id_propietario = $2'; }
  const r = await ejecutar(`SELECT g.*, g.vaciado_en::text AS vaciado_en FROM public.aves_galpones g WHERE g.id_galpon = $1 AND ${cond}`, params);
  return r.rows[0] || null;
}

const fechaTxt = (iso) => iso.split('-').reverse().join('/');

/** Aves vivas de un lote en SQL (alias `a`): compradas − bajas − matanza − ventas en pie. Solo un lote con aves vivas ocupa su galera. */
const VIVAS = (a) => `(${a}.aves - COALESCE((SELECT SUM(b.aves) FROM public.aves_bajas b WHERE b.id_lote = ${a}.id_lote), 0)
  - COALESCE((SELECT SUM(m.aves) FROM public.aves_matanzas m WHERE m.id_lote = ${a}.id_lote), 0)
  - COALESCE((SELECT SUM(v.aves) FROM public.aves_ventas v WHERE v.id_lote = ${a}.id_lote AND v.clase = 'pie'), 0))`;

/** Avisos al asignar un galpón: otro lote activo en él, el galpón en vacío sanitario o más aves de las que caben. */
async function avisoGalpon(tx, galpon, idLote, fecha, aves) {
  const otros = await tx(
    `SELECT x.nombre FROM public.aves_lotes x WHERE x.id_galpon = $1 AND x.estado = 'activo' AND ${VIVAS('x')} > 0 AND ($2::bigint IS NULL OR x.id_lote <> $2)`,
    [galpon.id_galpon, idLote]
  );
  if (otros.rowCount) return `La galera «${galpon.nombre}» ya tiene el lote «${otros.rows.map(x => x.nombre).join('», «')}». ¿Lo asigna igual?`;
  const ref = await referenciasAves();
  if (galpon.vaciado_en) {
    const hasta = sumarDias(galpon.vaciado_en, ref.vacio_dias);
    if (fecha < hasta) return `La galera «${galpon.nombre}» está en vacío sanitario hasta el ${fechaTxt(hasta)} (limpieza y desinfección). ¿Lo asigna igual?`;
  }
  const caben = Math.floor(Number(galpon.area_m2) * ref.aves_por_m2);
  if (aves > caben) return `En la galera «${galpon.nombre}» (${Number(galpon.area_m2)} m²) caben unas ${caben} aves de engorde y usted pone ${aves}. Con poco espacio crecen menos y se enferman más. ¿Lo asigna igual?`;
  return null;
}

async function cargarLote(id) {
  const [r, ref] = await Promise.all([query(`${SELECT_LOTES} WHERE l.id_lote = $1`, [id]), referenciasAves()]);
  return r.rows[0] ? conResumen(r.rows[0], ref) : null;
}

// ---------------------------------------------------------------------------
// Referencias (las cambia el superadmin)
// ---------------------------------------------------------------------------
export const getReferencias = async (req, res, next) => {
  try {
    const valores = await referenciasAves();
    res.json(REFERENCIAS_AVES.map(r => ({ clave: r.clave, nombre: r.nombre, grupo: r.grupo, valor: valores[r.clave], inicial: r.valor })));
  } catch (e) { next(e); }
};

export const guardarReferencias = async (req, res, next) => {
  try {
    const b = req.body || {};
    const nuevos = {};
    for (const r of REFERENCIAS_AVES) {
      const v = Number(b[r.clave]);
      if (!Number.isFinite(v) || v <= 0 || v > 1000) return res.status(400).json({ message: `«${r.nombre}» debe ser un número mayor que 0.` });
      nuevos[r.clave] = v;
    }
    if (nuevos.dias_venta_min > nuevos.dias_venta_max) return res.status(400).json({ message: 'Los días a la venta: el mínimo no puede pasar del máximo.' });
    if (nuevos.ca_verde > nuevos.ca_amarilla) return res.status(400).json({ message: 'La conversión buena no puede pasar de la regular.' });
    if (nuevos.mortalidad_lote_pct > nuevos.mortalidad_regular_pct) return res.status(400).json({ message: 'La mortalidad aceptable no puede pasar de la regular.' });
    if (nuevos.iep_amarillo > nuevos.iep_verde) return res.status(400).json({ message: 'El índice regular no puede pasar del bueno.' });
    if (nuevos.peso_venta_min_pct > 100) return res.status(400).json({ message: 'El peso mínimo para vender no puede pasar de 100 %.' });
    if (nuevos.rendimiento_pct >= 100) return res.status(400).json({ message: 'El rendimiento pelado tiene que ser menor que 100 %.' });
    await withTransaction(async (tx) => {
      for (const [clave, valor] of Object.entries(nuevos)) {
        await tx(
          `INSERT INTO public.aves_referencias (clave, valor, actualizado_por, actualizado_en) VALUES ($1, $2, $3, now())
           ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor, actualizado_por = EXCLUDED.actualizado_por, actualizado_en = now()`,
          [clave, valor, req.userId]
        );
      }
    });
    olvidarReferenciasAves();
    auditar(req, 'AVES_REFERENCIAS', 'Referencias de aves actualizadas');
    res.json({ message: 'Referencias guardadas.' });
  } catch (e) { next(e); }
};

// ---------------------------------------------------------------------------
// Lotes
// ---------------------------------------------------------------------------
export const getLotes = async (req, res, next) => {
  try {
    const params = [];
    const cond = [];
    if (!resolverScope(req).esGlobal) { params.push(req.userId); cond.push(`l.id_propietario = $${params.length}`); }
    if (['activo', 'cerrado'].includes(req.query.estado)) { params.push(req.query.estado); cond.push(`l.estado = $${params.length}`); }
    const [permiso, r, ref] = await Promise.all([tienePermiso(req, 'ver'), query(
      `${SELECT_LOTES} ${cond.length ? 'WHERE ' + cond.join(' AND ') : ''} ORDER BY l.estado, l.fecha_ingreso DESC, l.id_lote DESC`,
      params
    ), referenciasAves()]);
    if (!permiso) return res.status(403).json({ message: MSJ_PERMISO.ver });
    res.json(r.rows.map(l => conResumen(l, ref)));
  } catch (e) { next(e); }
};

export const getLote = async (req, res, next) => {
  try {
    const [permiso, lote] = await Promise.all([tienePermiso(req, 'ver'), loteAccesible(req, req.params.id)]);
    if (!permiso) return res.status(403).json({ message: MSJ_PERMISO.ver });
    if (!lote) return res.status(404).json({ message: 'Lote no encontrado.' });
    res.json(await detalleLote(lote.id_lote));
  } catch (e) { next(e); }
};

async function normalizarLote(req, body, editando = null) {
  const tipo = TIPOS_LOTE.includes(body.tipo) ? body.tipo : 'engorde';
  if (!TIPOS_HABILITADOS.includes(tipo) && editando?.tipo !== tipo) return { error: 'Por ahora solo se pueden registrar lotes de engorde.' };
  const nombre = texto(body.nombre, 80);
  if (!nombre) return { error: 'Escriba un nombre para el lote (ej. «Pollos enero»).' };
  const f = fechaValida(body.fecha_ingreso);
  if (f.error) return f;
  const aves = Number(body.aves);
  if (!Number.isInteger(aves) || aves <= 0 || aves > 1000000) return { error: 'Indique cuántos pollitos compró (número entero mayor que 0).' };
  const edad = numOpc(body.edad_ingreso_dias) ?? 1;
  if (!Number.isInteger(edad) || edad < 0 || edad > 1000) return { error: 'La edad al llegar debe ser un número de días (1 si son pollitos de un día).' };
  const pesoG = numOpc(body.peso_ingreso_g);
  if (pesoG !== null && (!Number.isFinite(pesoG) || pesoG <= 0 || pesoG > 10000)) return { error: 'El peso promedio al llegar (en gramos) no es válido.' };
  const costo = Number(body.costo_compra);
  if (!montoValido(costo, { cero: true })) return { error: 'Indique el costo de la compra (0 si fueron propios).' };
  let idFinca = null;
  if (body.id_finca) {
    idFinca = entero(body.id_finca);
    if (!idFinca || !(await fincaAccesible(req, idFinca))) return { error: 'La finca no existe o no es suya.' };
  }
  let galpon = null;
  if (body.id_galpon) {
    galpon = await galponAccesible(req, body.id_galpon);
    if (!galpon || (!galpon.activo && Number(editando?.id_galpon) !== Number(galpon.id_galpon))) return { error: 'La galera no existe o no es suya.' };
    if (idFinca && Number(galpon.id_finca) !== idFinca) return { error: 'Esa galera es de otra finca.' };
    if (!idFinca) idFinca = Number(galpon.id_finca);
  }
  // El lote vive en una finca (y, dentro de ella, en una de sus galeras)
  if (!idFinca && !(editando && !editando.id_finca)) return { error: 'Elija la finca del lote.' };
  return {
    datos: {
      tipo, nombre, fecha: f.fecha, aves, edad, pesoG: pesoG === null ? null : Math.round(pesoG * 10) / 10, costo: r2(costo), idFinca, galpon,
      raza: texto(body.raza, 60), proveedor: texto(body.proveedor, 120), notas: texto(body.notas, 1000)
    }
  };
}

export const crearLote = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'crear'))) return res.status(403).json({ message: MSJ_PERMISO.crear });
    const { datos, error } = await normalizarLote(req, req.body || {});
    if (error) return res.status(400).json({ message: error });
    if (datos.galpon && req.body?.confirmar_galpon !== true) {
      const aviso = await avisoGalpon(query, datos.galpon, null, datos.fecha, datos.aves);
      if (aviso) return res.status(409).json({ message: aviso, codigo: 'galpon' });
    }
    const r = await query(
      `INSERT INTO public.aves_lotes (id_propietario, id_finca, id_galpon, tipo, nombre, fecha_ingreso, aves, edad_ingreso_dias, peso_ingreso_g,
                                      costo_compra, raza, proveedor, notas, creado_por)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $1) RETURNING id_lote`,
      [req.userId, datos.idFinca, datos.galpon?.id_galpon ?? null, datos.tipo, datos.nombre, datos.fecha, datos.aves, datos.edad, datos.pesoG,
       datos.costo, datos.raza, datos.proveedor, datos.notas]
    );
    auditar(req, 'AVES_LOTE_CREAR', `Lote de aves «${datos.nombre}» (${datos.tipo}, ${datos.aves} aves)`);
    res.status(201).json({ message: 'Compra registrada.', lote: await cargarLote(r.rows[0].id_lote) });
  } catch (e) { next(e); }
};

export const actualizarLote = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: MSJ_PERMISO.editar });
    const resultado = await withTransaction(async (tx) => {
      const lote = await loteAccesible(req, req.params.id, tx);
      if (!lote) return { status: 404, message: 'Lote no encontrado.' };
      const { datos, error } = await normalizarLote(req, req.body || {}, lote);
      if (error) return { status: 400, message: error };
      if (datos.tipo !== lote.tipo) return { status: 400, message: 'No se puede cambiar el tipo de un lote.' };
      if (await movimientosAntesDe(tx, lote.id_lote, datos.fecha)) return { status: 400, message: 'Hay gastos, bajas, pesajes o vacunas anteriores a esa fecha: no puede moverla después de ellos.' };
      const nuevo = datos.galpon?.id_galpon ? Number(datos.galpon.id_galpon) : null;
      const viejo = lote.id_galpon ? Number(lote.id_galpon) : null;
      if (nuevo && nuevo !== viejo && req.body?.confirmar_galpon !== true) {
        const aviso = await avisoGalpon(tx, datos.galpon, lote.id_lote, lote.estado === 'activo' ? hoyISO() : datos.fecha, datos.aves);
        if (aviso) return { status: 409, message: aviso, codigo: 'galpon' };
      }
      await tx(
        `UPDATE public.aves_lotes SET id_finca = $2, id_galpon = $3, nombre = $4, fecha_ingreso = $5, aves = $6, edad_ingreso_dias = $7,
           peso_ingreso_g = $8, costo_compra = $9, raza = $10, proveedor = $11, notas = $12, actualizado_en = now() WHERE id_lote = $1`,
        [lote.id_lote, datos.idFinca, nuevo, datos.nombre, datos.fecha, datos.aves, datos.edad, datos.pesoG, datos.costo, datos.raza, datos.proveedor, datos.notas]
      );
      // El lote activo se mudó: el galpón que deja queda vacío desde hoy (si no tiene otro lote)
      if (viejo && viejo !== nuevo && lote.estado === 'activo') {
        await tx(
          `UPDATE public.aves_galpones SET vaciado_en = $2::date WHERE id_galpon = $1
             AND NOT EXISTS (SELECT 1 FROM public.aves_lotes x WHERE x.id_galpon = $1 AND x.estado = 'activo' AND ${VIVAS('x')} > 0 AND x.id_lote <> $3)`,
          [viejo, hoyISO(), lote.id_lote]
        );
      }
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
    const uso = await query(`SELECT (SELECT COUNT(*) FROM public.aves_gastos WHERE id_lote = $1) + (SELECT COUNT(*) FROM public.aves_bajas WHERE id_lote = $1)
      + (SELECT COUNT(*) FROM public.aves_pesajes WHERE id_lote = $1) + (SELECT COUNT(*) FROM public.aves_aplicaciones WHERE id_lote = $1)
      + (SELECT COUNT(*) FROM public.aves_casos WHERE id_lote = $1) + (SELECT COUNT(*) FROM public.aves_matanzas WHERE id_lote = $1)
      + (SELECT COUNT(*) FROM public.aves_ventas WHERE id_lote = $1) + (SELECT COUNT(*) FROM public.aves_congelador WHERE id_lote = $1) AS n`, [lote.id_lote]);
    if (Number(uso.rows[0].n) > 0) return res.status(409).json({ message: 'El lote tiene gastos, bajas, pesajes, vacunas, casos de enfermos, matanzas o ventas. Bórrelos primero (las ventas se anulan en «Mis Ventas»).' });
    await query('DELETE FROM public.aves_lotes WHERE id_lote = $1', [lote.id_lote]);
    auditar(req, 'AVES_LOTE_ELIMINAR', `Lote de aves «${lote.nombre}»`);
    res.json({ message: 'Lote eliminado.' });
  } catch (e) { next(e); }
};

// ---------------------------------------------------------------------------
// Galpones de cada finca
// ---------------------------------------------------------------------------
/** GET /galpones — con su estado: ocupado (lotes activos), en limpieza (vacío sanitario) o libre. */
export const getGalpones = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'ver'))) return res.status(403).json({ message: MSJ_PERMISO.ver });
    const params = [];
    let cond = 'TRUE';
    if (!resolverScope(req).esGlobal) { params.push(req.userId); cond = 'g.id_propietario = $1'; }
    const [r, ref] = await Promise.all([query(
      `SELECT g.id_galpon, g.id_finca, f.nombre_finca, g.nombre, g.area_m2::float AS area_m2, g.notas, g.activo, g.vaciado_en::text AS vaciado_en,
              COALESCE(oc.lotes, '[]') AS lotes, COALESCE(oc.aves, 0)::int AS aves
       FROM public.aves_galpones g
       LEFT JOIN public.fincas f ON f.id_finca = g.id_finca
       LEFT JOIN LATERAL (
         SELECT json_agg(json_build_object('id_lote', l.id_lote, 'nombre', l.nombre)) AS lotes,
                SUM(${VIVAS('l')}) AS aves
         FROM public.aves_lotes l WHERE l.id_galpon = g.id_galpon AND l.estado = 'activo' AND ${VIVAS('l')} > 0) oc ON true
       WHERE ${cond}
       ORDER BY f.nombre_finca, g.nombre`, params), referenciasAves()]);
    const hoy = hoyISO();
    res.json(r.rows.map(g => {
      const limpiezaHasta = g.vaciado_en ? sumarDias(g.vaciado_en, ref.vacio_dias) : null;
      const estado = g.lotes.length ? 'ocupado' : limpiezaHasta && limpiezaHasta > hoy ? 'limpieza' : 'libre';
      return {
        ...g, id_galpon: Number(g.id_galpon), id_finca: Number(g.id_finca), estado,
        limpieza_hasta: estado === 'limpieza' ? limpiezaHasta : null,
        aves_por_m2: g.aves > 0 ? r2(g.aves / g.area_m2) : null,
        capacidad: Math.floor(g.area_m2 * ref.aves_por_m2)
      };
    }));
  } catch (e) { next(e); }
};

async function normalizarGalpon(req, b) {
  const nombre = texto(b.nombre, 60);
  if (!nombre) return { error: 'Escriba el nombre de la galera (ej. «Galera 1»).' };
  const area = Number(b.area_m2);
  if (!Number.isFinite(area) || area <= 0 || area > 100000) return { error: 'Indique el área de la galera en m².' };
  const idFinca = entero(b.id_finca);
  if (!idFinca || !(await fincaAccesible(req, idFinca))) return { error: 'Elija la finca de la galera.' };
  return { d: { nombre, area: r2(area), idFinca, notas: texto(b.notas, 300), activo: b.activo !== false } };
}

export const crearGalpon = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'crear'))) return res.status(403).json({ message: MSJ_PERMISO.crear });
    const { d, error } = await normalizarGalpon(req, req.body || {});
    if (error) return res.status(400).json({ message: error });
    const r = await query(
      'INSERT INTO public.aves_galpones (id_propietario, id_finca, nombre, area_m2, notas) VALUES ($1, $2, $3, $4, $5) RETURNING id_galpon',
      [req.userId, d.idFinca, d.nombre, d.area, d.notas]
    );
    res.status(201).json({ message: 'Galera creada.', id_galpon: Number(r.rows[0].id_galpon) });
  } catch (e) { next(e); }
};

export const editarGalpon = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: MSJ_PERMISO.editar });
    const galpon = await galponAccesible(req, req.params.idGalpon);
    if (!galpon) return res.status(404).json({ message: 'Galera no encontrada.' });
    const { d, error } = await normalizarGalpon(req, req.body || {});
    if (error) return res.status(400).json({ message: error });
    const usados = await query('SELECT COUNT(*)::int AS n FROM public.aves_lotes WHERE id_galpon = $1 AND estado = \'activo\'', [galpon.id_galpon]);
    if (usados.rows[0].n && Number(galpon.id_finca) !== d.idFinca) return res.status(400).json({ message: 'La galera tiene lotes activos: no puede cambiarla de finca.' });
    if (usados.rows[0].n && !d.activo) return res.status(400).json({ message: 'La galera tiene lotes activos: no puede desactivarla.' });
    await query(
      'UPDATE public.aves_galpones SET id_finca = $2, nombre = $3, area_m2 = $4, notas = $5, activo = $6 WHERE id_galpon = $1',
      [galpon.id_galpon, d.idFinca, d.nombre, d.area, d.notas, d.activo]
    );
    res.json({ message: 'Galera actualizada.' });
  } catch (e) { next(e); }
};

/** Borra el galpón si nunca tuvo lotes; si tuvo, hay que desactivarlo. */
export const eliminarGalpon = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'eliminar'))) return res.status(403).json({ message: MSJ_PERMISO.eliminar });
    const galpon = await galponAccesible(req, req.params.idGalpon);
    if (!galpon) return res.status(404).json({ message: 'Galera no encontrada.' });
    const usados = await query('SELECT COUNT(*)::int AS n FROM public.aves_lotes WHERE id_galpon = $1', [galpon.id_galpon]);
    if (usados.rows[0].n) return res.status(409).json({ message: 'La galera tiene lotes. Desactívela en vez de borrarla.' });
    await query('DELETE FROM public.aves_galpones WHERE id_galpon = $1', [galpon.id_galpon]);
    res.json({ message: 'Galera borrada.' });
  } catch (e) { next(e); }
};

// ---------------------------------------------------------------------------
// Detalle del lote: gastos, bajas, mortalidad por semana de vida y alimento por etapa
// ---------------------------------------------------------------------------
/** Semana de vida (1, 2, 3…) en una fecha, según la edad con la que llegaron. */
const semanaDeVida = (l, fecha) => Math.floor(((Number(l.edad_ingreso_dias) || 0) + Math.max(0, diasEntre(l.fecha_ingreso, fecha))) / 7) + 1;

async function detalleLote(id) {
  const [datos, gastos, bajas, ref, pesajes, aplicaciones, casos, plan, tabla] = await Promise.all([
    cargarLote(id),
    query('SELECT g.*, g.fecha::text AS fecha, g.monto::float AS monto, g.cantidad::float AS cantidad, g.alimento_kg::float AS alimento_kg, g.peso_saco_lb::float AS peso_saco_lb FROM public.aves_gastos g WHERE g.id_lote = $1 ORDER BY g.fecha DESC, g.id_gasto DESC', [id]),
    query(`SELECT b.id_baja, b.fecha::text AS fecha, b.aves, b.causa, b.notas, b.id_enfermedad, e.nombre AS enfermedad
           FROM public.aves_bajas b LEFT JOIN public.enfermedades e ON e.id_enfermedad = b.id_enfermedad
           WHERE b.id_lote = $1 ORDER BY b.fecha DESC, b.id_baja DESC`, [id]),
    referenciasAves(),
    query('SELECT p.id_pesaje, p.fecha::text AS fecha, p.aves, p.peso_total_lb::float AS peso_total_lb, p.notas FROM public.aves_pesajes p WHERE p.id_lote = $1 ORDER BY p.fecha DESC, p.id_pesaje DESC', [id]),
    query(`SELECT a.id_aplicacion, a.id_plan, a.fecha::text AS fecha, a.producto, a.dosis, a.via, a.aves, a.dias_retiro, a.responsable,
                  a.costo::float AS costo, a.id_gasto, a.notas, (a.fecha + a.dias_retiro)::text AS retiro_hasta, a.id_enfermedad, e.nombre AS enfermedad
           FROM public.aves_aplicaciones a LEFT JOIN public.enfermedades e ON e.id_enfermedad = a.id_enfermedad
           WHERE a.id_lote = $1 ORDER BY a.fecha DESC, a.id_aplicacion DESC`, [id]),
    query(`SELECT c.id_caso, c.fecha::text AS fecha, c.aves, c.id_enfermedad, e.nombre AS enfermedad, e.notificable, c.estado, c.veterinario, c.notas
           FROM public.aves_casos c LEFT JOIN public.enfermedades e ON e.id_enfermedad = c.id_enfermedad
           WHERE c.id_lote = $1 ORDER BY c.fecha DESC, c.id_caso DESC`, [id]),
    planAves(),
    pesoEsperado()
  ]);
  if (!datos) return null;
  // Crecimiento: cada pesaje con su promedio, el esperado a esa edad y la diferencia
  const edadEn = (fecha) => (Number(datos.edad_ingreso_dias) || 0) + Math.max(0, diasEntre(datos.fecha_ingreso, fecha));
  const pesajesDet = pesajes.rows.map(p => {
    const edad = edadEn(p.fecha);
    const promedio = r2(p.peso_total_lb / p.aves);
    const esperado = esperadoEnDia(tabla, edad);
    return { ...p, edad, promedio_lb: promedio, esperado_lb: esperado, dif_pct: esperado ? r2(((promedio - esperado) / esperado) * 100) : null };
  });
  const ultimo = pesajesDet[0] || null;
  const crecimiento = {
    ultimo,
    atrasado: !!(ultimo && ultimo.dif_pct !== null && ultimo.dif_pct < -ref.peso_atraso_pct),
    dias_sin_pesar: ultimo ? diasEntre(ultimo.fecha, hoyISO()) : null,
    esperado_hoy: esperadoEnDia(tabla, datos.edad.dias),
    tabla
  };
  // Calendario de vacunas
  const hechas = [...new Set(aplicaciones.rows.filter(a => a.id_plan).map(a => Number(a.id_plan)))];
  const calendario = calendarioAves(datos, plan, hechas, hoyISO());
  const prox = calendario.find(c => c.estado === 'proxima');
  const sanidad = {
    calendario,
    atrasadas: calendario.filter(c => c.estado === 'atrasada').length,
    hoy: calendario.filter(c => c.estado === 'hoy').length,
    proxima: prox ? { nombre: prox.nombre, fecha: prox.fecha } : null
  };
  // Mortalidad por semana de vida: % sobre las aves vivas al empezar esa semana
  const porSemana = new Map();
  for (const b of bajas.rows) {
    const s = semanaDeVida(datos, b.fecha);
    porSemana.set(s, (porSemana.get(s) || 0) + b.aves);
  }
  const semanaActual = semanaDeVida(datos, hoyISO());
  const primera = semanaDeVida(datos, datos.fecha_ingreso);
  const semanas = [];
  let vivas = datos.aves;
  for (let s = primera; s <= semanaActual; s++) {
    const n = porSemana.get(s) || 0;
    const pct = vivas ? r2((n / vivas) * 100) : 0;
    semanas.push({ semana: s, bajas: n, vivas_al_inicio: vivas, pct, alta: pct > ref.mortalidad_semana_pct });
    vivas -= n;
  }
  // Causas: total del lote y de los últimos 7 días
  const desde7 = sumarDias(hoyISO(), -6);
  const causas = {};
  const causas7 = {};
  for (const b of bajas.rows) {
    const c = b.causa || 'sin';
    causas[c] = (causas[c] || 0) + b.aves;
    if (b.fecha >= desde7) causas7[c] = (causas7[c] || 0) + b.aves;
  }
  const orden = (o) => Object.entries(o).map(([causa, aves]) => ({ causa, aves })).sort((a, b) => b.aves - a.aves);
  const porEtapa = {};
  for (const g of gastos.rows) if (g.alimento_kg) { const e = g.etapa_alimento || 'sin'; porEtapa[e] = r2((porEtapa[e] || 0) + g.alimento_kg); }
  return {
    ...datos,
    gastos_detalle: gastos.rows,
    bajas_detalle: bajas.rows,
    mortalidad: { semanas, semana_actual: semanaActual, causas: orden(causas), causas_7_dias: orden(causas7) },
    alimento_por_etapa: porEtapa,
    pesajes_detalle: pesajesDet,
    aplicaciones_detalle: aplicaciones.rows,
    casos_detalle: casos.rows,
    crecimiento,
    sanidad,
    numeros: (await numerosDeLotes([datos], ref, tabla)).get(datos.id_lote) || null,
    // Para avisar en pantalla si se vende o se mata antes de tiempo
    venta_minima: datos.tipo === 'engorde' ? { dias: ref.dias_venta_min, peso_lb: pesoMinimoVenta(ref, tabla) } : null,
    ...(await detalleFase4(id))
  };
}

/** GET /comparar — los lotes de engorde con sus indicadores, para compararlos. */
export const compararLotes = async (req, res, next) => {
  try {
    const params = [];
    const cond = ["l.tipo = 'engorde'"];
    if (!resolverScope(req).esGlobal) { params.push(req.userId); cond.push(`l.id_propietario = $${params.length}`); }
    const [permiso, r, ref, tabla] = await Promise.all([tienePermiso(req, 'ver'),
      query(`${SELECT_LOTES} WHERE ${cond.join(' AND ')} ORDER BY l.fecha_ingreso DESC, l.id_lote DESC LIMIT 200`, params), referenciasAves(), pesoEsperado()]);
    if (!permiso) return res.status(403).json({ message: MSJ_PERMISO.ver });
    const lotes = r.rows.map(l => conResumen(l, ref));
    const nums = await numerosDeLotes(lotes, ref, tabla);
    res.json(lotes.map(l => {
      const n = nums.get(l.id_lote);
      const esc = n?.proyeccion?.escenarios?.[0] || null;
      return {
        id_lote: l.id_lote, nombre: l.nombre, estado: l.estado, propietario: l.propietario, nombre_finca: l.nombre_finca,
        galpon: l.galpon_nombre || null, raza: l.raza, proveedor: l.proveedor, fecha_ingreso: l.fecha_ingreso, aves: l.aves,
        edad_final: n?.edad_final ?? l.edad.dias, peso_promedio_lb: n?.peso?.promedio_lb ?? null, estimado: !!n?.peso?.estimado,
        evaluado: !!n?.evaluado, indicadores: n?.indicadores || null,
        utilidad: l.resumen.utilidad, utilidad_proyectada: esc?.utilidad ?? null
      };
    }));
  } catch (e) { next(e); }
};

/** PUT /lotes/:id/precio { precio_lb } — precio por libra en pie para la proyección (null: la última venta). */
export const guardarPrecioLote = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: MSJ_PERMISO.editar });
    const v = numOpc(req.body?.precio_lb);
    if (v !== null && (!(v > 0) || v > 1000)) return res.status(400).json({ message: 'El precio por libra no es válido.' });
    const lote = await loteAccesible(req, req.params.id);
    if (!lote) return res.status(404).json({ message: 'Lote no encontrado.' });
    await query('UPDATE public.aves_lotes SET precio_proy_lb = $1, actualizado_en = now() WHERE id_lote = $2', [v === null ? null : Math.round(v * 10000) / 10000, lote.id_lote]);
    res.json({ message: v === null ? 'La proyección usa otra vez el precio de su última venta.' : 'Precio guardado.', lote: await detalleLote(lote.id_lote) });
  } catch (e) { next(e); }
};

/** GET /tipos — tipos de gasto de aves, causas de baja y etapas del alimento. */
export const getTipos = async (req, res, next) => {
  try {
    const gastos = (await tiposGasto()).filter(t => t.ambito === 'ave' && t.activo).map(t => ({ codigo: t.codigo, nombre: t.nombre, icono: t.icono, unidad: t.unidad_sugerida }));
    res.json({ gastos, causas_baja: CAUSAS_BAJA, etapas_alimento: ETAPAS_ALIMENTO, vias: VIAS, productos_pelados: PRODUCTOS_PELADOS, motivos_salida: MOTIVOS_SALIDA });
  } catch (e) { next(e); }
};

// ---------------------------------------------------------------------------
// Gastos del lote (el alimento, por sacos con su etapa, guarda los kilos)
// ---------------------------------------------------------------------------
async function normalizarGasto(b, lote, tipoActual = null) {
  const f = fechaValida(b.fecha);
  if (f.error) return { error: f.error };
  if (f.fecha < lote.fecha_ingreso) return { error: 'El gasto no puede ser anterior a la llegada de los pollitos.' };
  const tipo = String(b.tipo || '').trim().toLowerCase();
  if (!(await tipoGastoValido('ave', tipo, tipoActual))) return { error: 'Seleccione un tipo de gasto válido.' };
  const monto = Number(b.monto);
  if (!montoValido(monto)) return { error: 'Indique un monto mayor que 0.' };
  const cantidad = numOpc(b.cantidad);
  if (cantidad !== null && (!Number.isFinite(cantidad) || cantidad < 0 || cantidad > 99999999)) return { error: 'La cantidad no es válida.' };
  let unidad = texto(b.unidad, 20);
  let alimentoKg = null, pesoSaco = null, etapa = null;
  if (tipo === 'alimento') {
    // Sacos (con su peso en lb), quintales de 100 lb, libras o kg → kilos
    unidad = ['saco', 'quintal', 'lb', 'kg'].includes(unidad) ? unidad : null;
    if (!unidad || !(cantidad > 0)) return { error: 'Indique cuánto alimento (sacos, quintales, libras o kg).' };
    if (unidad === 'saco') {
      pesoSaco = Number(b.peso_saco_lb);
      if (!(pesoSaco > 0) || pesoSaco > 500) return { error: 'Indique cuántas libras pesa cada saco.' };
    }
    const lb = unidad === 'saco' ? cantidad * pesoSaco : unidad === 'quintal' ? cantidad * 100 : unidad === 'lb' ? cantidad : cantidad * LB_POR_KG;
    alimentoKg = r2(lb / LB_POR_KG);
    if (!(alimentoKg > 0) || alimentoKg > 99999999) return { error: 'La cantidad de alimento no es válida.' };
    etapa = ETAPAS_ALIMENTO.includes(b.etapa_alimento) ? b.etapa_alimento : null;
    if (!etapa) return { error: 'Elija la etapa del alimento: inicio, crecimiento o final.' };
  }
  return { d: { fecha: f.fecha, tipo, descripcion: texto(b.descripcion, 200), cantidad, unidad, monto: r2(monto), proveedor: texto(b.proveedor, 120), alimentoKg, pesoSaco, etapa } };
}

export const crearGasto = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: MSJ_PERMISO.editar });
    const lote = await loteAccesible(req, req.params.id);
    if (!lote) return res.status(404).json({ message: 'Lote no encontrado.' });
    const { d, error } = await normalizarGasto(req.body || {}, lote);
    if (error) return res.status(400).json({ message: error });
    await query(
      `INSERT INTO public.aves_gastos (id_lote, fecha, tipo, descripcion, cantidad, unidad, monto, proveedor, alimento_kg, peso_saco_lb, etapa_alimento, creado_por)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [lote.id_lote, d.fecha, d.tipo, d.descripcion, d.cantidad, d.unidad, d.monto, d.proveedor, d.alimentoKg, d.pesoSaco, d.etapa, req.userId]
    );
    res.status(201).json({ message: 'Gasto registrado.', lote: await detalleLote(lote.id_lote) });
  } catch (e) { next(e); }
};

export const editarGasto = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: MSJ_PERMISO.editar });
    const lote = await loteAccesible(req, req.params.id);
    if (!lote) return res.status(404).json({ message: 'Lote no encontrado.' });
    const actual = await query('SELECT tipo FROM public.aves_gastos WHERE id_gasto = $1 AND id_lote = $2', [entero(req.params.idGasto), lote.id_lote]);
    if (!actual.rowCount) return res.status(404).json({ message: 'Gasto no encontrado.' });
    const { d, error } = await normalizarGasto(req.body || {}, lote, actual.rows[0].tipo);
    if (error) return res.status(400).json({ message: error });
    await query(
      `UPDATE public.aves_gastos SET fecha = $3, tipo = $4, descripcion = $5, cantidad = $6, unidad = $7, monto = $8, proveedor = $9,
         alimento_kg = $10, peso_saco_lb = $11, etapa_alimento = $12 WHERE id_gasto = $1 AND id_lote = $2`,
      [entero(req.params.idGasto), lote.id_lote, d.fecha, d.tipo, d.descripcion, d.cantidad, d.unidad, d.monto, d.proveedor, d.alimentoKg, d.pesoSaco, d.etapa]
    );
    res.json({ message: 'Gasto actualizado.', lote: await detalleLote(lote.id_lote) });
  } catch (e) { next(e); }
};

export const eliminarGasto = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: MSJ_PERMISO.editar });
    const lote = await loteAccesible(req, req.params.id);
    if (!lote) return res.status(404).json({ message: 'Lote no encontrado.' });
    const r = await query('DELETE FROM public.aves_gastos WHERE id_gasto = $1 AND id_lote = $2', [entero(req.params.idGasto), lote.id_lote]);
    if (!r.rowCount) return res.status(404).json({ message: 'Gasto no encontrado.' });
    res.json({ message: 'Gasto borrado.', lote: await detalleLote(lote.id_lote) });
  } catch (e) { next(e); }
};

// ---------------------------------------------------------------------------
// Bajas (bajan las aves vivas; sin aves, el lote se cierra y la galera entra en limpieza)
// ---------------------------------------------------------------------------
async function avesDisponibles(tx, lote) {
  const r = await tx(
    `SELECT $2::int - COALESCE((SELECT SUM(aves) FROM public.aves_bajas WHERE id_lote = $1), 0)
                    - COALESCE((SELECT SUM(aves) FROM public.aves_matanzas WHERE id_lote = $1), 0)
                    - COALESCE((SELECT SUM(aves) FROM public.aves_ventas WHERE id_lote = $1 AND clase = 'pie'), 0) AS quedan`,
    [lote.id_lote, lote.aves]);
  return Number(r.rows[0].quedan);
}

/** Existencia del congelador por producto: { entero: { pollos, lb }, pechuga: { pollos: 0, lb }, … } */
async function existencias(tx, idLote) {
  const r = await tx('SELECT producto, COALESCE(SUM(pollos), 0)::int AS pollos, COALESCE(SUM(lb), 0)::float AS lb FROM public.aves_congelador WHERE id_lote = $1 GROUP BY producto', [idLote]);
  const e = {};
  for (const x of r.rows) e[x.producto] = { pollos: x.pollos, lb: r2(x.lb) };
  return e;
}

/**
 * Cierra el lote cuando no le quedan aves vivas ni nada en el congelador, y lo reabre si vuelven a quedar.
 * Sin aves vivas, la galera entra en limpieza (aunque queden pelados en el congelador).
 */
async function ajustarEstado(tx, lote) {
  const quedan = await avesDisponibles(tx, lote);
  const ex = await existencias(tx, lote.id_lote);
  const hayCongelador = Object.values(ex).some(x => x.pollos > 0 || x.lb > 0.005);
  await tx('UPDATE public.aves_lotes SET estado = $2, actualizado_en = now() WHERE id_lote = $1', [lote.id_lote, quedan > 0 || hayCongelador ? 'activo' : 'cerrado']);
  if (quedan <= 0 && lote.id_galpon) {
    await tx(
      `UPDATE public.aves_galpones SET vaciado_en = (SELECT MAX(f) FROM (SELECT MAX(fecha) AS f FROM public.aves_bajas WHERE id_lote = $2
          UNION ALL SELECT MAX(fecha) FROM public.aves_matanzas WHERE id_lote = $2 UNION ALL SELECT MAX(fecha) FROM public.aves_ventas WHERE id_lote = $2 AND clase = 'pie') x) WHERE id_galpon = $1
         AND NOT EXISTS (SELECT 1 FROM public.aves_lotes x WHERE x.id_galpon = $1 AND x.estado = 'activo' AND ${VIVAS('x')} > 0 AND x.id_lote <> $2)`,
      [lote.id_galpon, lote.id_lote]
    );
  }
}

export const crearBaja = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: MSJ_PERMISO.editar });
    const b = req.body || {};
    const f = fechaValida(b.fecha);
    if (f.error) return res.status(400).json({ message: f.error });
    const aves = Number(b.aves);
    if (!Number.isInteger(aves) || aves <= 0) return res.status(400).json({ message: 'Indique cuántas aves murieron o salieron.' });
    const causa = b.causa ? (CAUSAS_BAJA.includes(b.causa) ? b.causa : undefined) : null;
    if (causa === undefined) return res.status(400).json({ message: 'La causa no es válida.' });
    let idEnf = null;
    if (causa === 'enfermedad' && b.id_enfermedad) {
      if (!(await enfermedadValida(b.id_enfermedad, 'ave'))) return res.status(400).json({ message: 'La enfermedad no está en el catálogo de aves.' });
      idEnf = Number(b.id_enfermedad);
    }
    const resultado = await withTransaction(async (tx) => {
      const lote = await loteAccesible(req, req.params.id, tx);
      if (!lote) return { status: 404, message: 'Lote no encontrado.' };
      if (f.fecha < lote.fecha_ingreso) return { status: 400, message: 'La fecha no puede ser anterior a la llegada de los pollitos.' };
      const quedan = await avesDisponibles(tx, lote);
      if (aves > quedan) return { status: 400, message: `Al lote solo le quedan ${quedan} ave${quedan === 1 ? '' : 's'}.` };
      const ins = await tx('INSERT INTO public.aves_bajas (id_lote, fecha, aves, causa, notas, creado_por, id_enfermedad) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id_baja',
        [lote.id_lote, f.fecha, aves, causa, texto(b.notas, 500), req.userId, idEnf]);
      await ajustarEstado(tx, lote);
      return { id: lote.id_lote, idBaja: ins.rows[0].id_baja, lote };
    });
    if (resultado.status) return res.status(resultado.status).json({ message: resultado.message });
    if (idEnf) enSegundoPlano(() => avisarEnfermedad({ origen: 'ave_baja', idRegistro: resultado.idBaja, especie: 'ave', idEnfermedad: idEnf, estado: 'muerte',
      idFinca: resultado.lote.id_finca, idPropietario: resultado.lote.id_propietario, cantidad: aves, idActor: req.userId }));
    res.status(201).json({ message: 'Baja registrada.', lote: await detalleLote(resultado.id) });
  } catch (e) { next(e); }
};

export const eliminarBaja = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: MSJ_PERMISO.editar });
    const resultado = await withTransaction(async (tx) => {
      const lote = await loteAccesible(req, req.params.id, tx);
      if (!lote) return { status: 404, message: 'Lote no encontrado.' };
      const r = await tx('DELETE FROM public.aves_bajas WHERE id_baja = $1 AND id_lote = $2', [entero(req.params.idBaja), lote.id_lote]);
      if (!r.rowCount) return { status: 404, message: 'Baja no encontrada.' };
      await ajustarEstado(tx, lote);
      return { id: lote.id_lote };
    });
    if (resultado.status) return res.status(resultado.status).json({ message: resultado.message });
    res.json({ message: 'Baja borrada. Las aves vuelven al lote.', lote: await detalleLote(resultado.id) });
  } catch (e) { next(e); }
};

// ---------------------------------------------------------------------------
// Pesajes: una muestra cada semana (cuántas aves y su peso total en libras)
// ---------------------------------------------------------------------------
export const crearPesaje = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: MSJ_PERMISO.editar });
    const b = req.body || {};
    const f = fechaValida(b.fecha);
    if (f.error) return res.status(400).json({ message: f.error });
    const aves = Number(b.aves);
    if (!Number.isInteger(aves) || aves <= 0) return res.status(400).json({ message: 'Indique cuántos pollos pesó.' });
    const peso = Number(b.peso_total_lb);
    if (!Number.isFinite(peso) || peso <= 0 || peso > 9999999) return res.status(400).json({ message: 'Indique cuántas libras pesaron en total.' });
    if (peso / aves > 25) return res.status(400).json({ message: 'El promedio pasa de 25 lb por pollo: revise el peso total.' });
    const lote = await loteAccesible(req, req.params.id);
    if (!lote) return res.status(404).json({ message: 'Lote no encontrado.' });
    if (f.fecha < lote.fecha_ingreso) return res.status(400).json({ message: 'La fecha no puede ser anterior a la llegada de los pollitos.' });
    if (aves > lote.aves) return res.status(400).json({ message: `El lote tuvo ${lote.aves} aves: no pudo pesar más.` });
    await query('INSERT INTO public.aves_pesajes (id_lote, fecha, aves, peso_total_lb, notas, creado_por) VALUES ($1, $2, $3, $4, $5, $6)',
      [lote.id_lote, f.fecha, aves, r2(peso), texto(b.notas, 500), req.userId]);
    res.status(201).json({ message: 'Pesaje registrado.', lote: await detalleLote(lote.id_lote) });
  } catch (e) { next(e); }
};

export const eliminarPesaje = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: MSJ_PERMISO.editar });
    const lote = await loteAccesible(req, req.params.id);
    if (!lote) return res.status(404).json({ message: 'Lote no encontrado.' });
    const r = await query('DELETE FROM public.aves_pesajes WHERE id_pesaje = $1 AND id_lote = $2', [entero(req.params.idPesaje), lote.id_lote]);
    if (!r.rowCount) return res.status(404).json({ message: 'Pesaje no encontrado.' });
    res.json({ message: 'Pesaje borrado.', lote: await detalleLote(lote.id_lote) });
  } catch (e) { next(e); }
};

// ---------------------------------------------------------------------------
// Vacunas y medicinas del lote (el costo queda como gasto «Vacunas y medicinas»)
// ---------------------------------------------------------------------------
export const crearAplicacion = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: MSJ_PERMISO.editar });
    const b = req.body || {};
    const f = fechaValida(b.fecha);
    if (f.error) return res.status(400).json({ message: f.error });
    const producto = texto(b.producto, 120);
    if (!producto) return res.status(400).json({ message: 'Escriba la vacuna o la medicina que aplicó.' });
    const aves = numOpc(b.aves);
    if (aves !== null && (!Number.isInteger(aves) || aves <= 0)) return res.status(400).json({ message: 'Las aves tratadas deben ser un número entero.' });
    const via = b.via ? (VIAS.includes(b.via) ? b.via : undefined) : null;
    if (via === undefined) return res.status(400).json({ message: 'Elija cómo se aplicó.' });
    const retiro = numOpc(b.dias_retiro) ?? 0;
    if (!Number.isInteger(retiro) || retiro < 0 || retiro > 365) return res.status(400).json({ message: 'Los días de retiro deben ser un número entero entre 0 y 365.' });
    const costo = numOpc(b.costo);
    if (costo !== null && costo !== 0 && !montoValido(costo)) return res.status(400).json({ message: 'El costo no es válido.' });
    let idPlan = null;
    if (b.id_plan) {
      idPlan = entero(b.id_plan);
      if (!idPlan || !(await planAves()).some(p => p.id_plan === idPlan)) return res.status(400).json({ message: 'La vacuna del calendario no existe.' });
    }
    let idEnf = null;
    if (b.id_enfermedad) {
      if (!(await enfermedadValida(b.id_enfermedad, 'ave'))) return res.status(400).json({ message: 'La enfermedad no está en el catálogo de aves.' });
      idEnf = Number(b.id_enfermedad);
    }
    let tipoGasto = null;
    if (costo > 0) {
      for (const t of ['medicina', 'veterinario', 'otro']) if (await tipoGastoValido('ave', t)) { tipoGasto = t; break; }
      if (!tipoGasto) return res.status(400).json({ message: 'No hay un tipo de gasto para medicinas: pida que lo agreguen.' });
    }
    const resultado = await withTransaction(async (tx) => {
      const lote = await loteAccesible(req, req.params.id, tx);
      if (!lote) return { status: 404, message: 'Lote no encontrado.' };
      if (f.fecha < lote.fecha_ingreso) return { status: 400, message: 'La fecha no puede ser anterior a la llegada de los pollitos.' };
      if (aves !== null && aves > lote.aves) return { status: 400, message: `El lote tuvo ${lote.aves} aves: no pudo tratar más.` };
      let idGasto = null;
      if (costo > 0) {
        const g = await tx(
          `INSERT INTO public.aves_gastos (id_lote, fecha, tipo, descripcion, cantidad, unidad, monto, creado_por)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id_gasto`,
          [lote.id_lote, f.fecha, tipoGasto, `Aplicación: ${producto}`.slice(0, 200), aves, aves ? 'aves' : null, r2(costo), req.userId]
        );
        idGasto = g.rows[0].id_gasto;
      }
      await tx(
        `INSERT INTO public.aves_aplicaciones (id_lote, id_plan, fecha, producto, dosis, via, aves, dias_retiro, responsable, costo, id_gasto, notas, creado_por, id_enfermedad)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
        [lote.id_lote, idPlan, f.fecha, producto, texto(b.dosis, 60), via, aves, retiro, texto(b.responsable, 120), costo || null, idGasto, texto(b.notas, 500), req.userId, idEnf]
      );
      return { id: lote.id_lote };
    });
    if (resultado.status) return res.status(resultado.status).json({ message: resultado.message });
    res.status(201).json({ message: costo > 0 ? 'Aplicación registrada. Su costo quedó en los gastos del lote.' : 'Aplicación registrada.', lote: await detalleLote(resultado.id) });
  } catch (e) { next(e); }
};

/** Borra la aplicación y, si tenía costo, también su gasto. */
export const eliminarAplicacion = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: MSJ_PERMISO.editar });
    const resultado = await withTransaction(async (tx) => {
      const lote = await loteAccesible(req, req.params.id, tx);
      if (!lote) return { status: 404, message: 'Lote no encontrado.' };
      const r = await tx('DELETE FROM public.aves_aplicaciones WHERE id_aplicacion = $1 AND id_lote = $2 RETURNING id_gasto', [entero(req.params.idAplicacion), lote.id_lote]);
      if (!r.rowCount) return { status: 404, message: 'Aplicación no encontrada.' };
      if (r.rows[0].id_gasto) await tx('DELETE FROM public.aves_gastos WHERE id_gasto = $1 AND id_lote = $2', [r.rows[0].id_gasto, lote.id_lote]);
      return { id: lote.id_lote, conGasto: !!r.rows[0].id_gasto };
    });
    if (resultado.status) return res.status(resultado.status).json({ message: resultado.message });
    res.json({ message: resultado.conGasto ? 'Aplicación borrada, con su gasto.' : 'Aplicación borrada.', lote: await detalleLote(resultado.id) });
  } catch (e) { next(e); }
};

// ---------------------------------------------------------------------------
// Plan de vacunas y peso esperado (globales; los cambia solo el superadmin, ver la ruta)
// ---------------------------------------------------------------------------
export const getPlanVacunas = async (req, res, next) => {
  try {
    const [plan, usos] = await Promise.all([planAves(), query('SELECT id_plan, COUNT(*)::int AS n FROM public.aves_aplicaciones WHERE id_plan IS NOT NULL GROUP BY id_plan')]);
    const n = new Map(usos.rows.map(u => [Number(u.id_plan), u.n]));
    res.json(plan.map(p => ({ ...p, usos: n.get(p.id_plan) || 0 })));
  } catch (e) { next(e); }
};

function normalizarPlanVacuna(b) {
  const nombre = texto(b.nombre, 100);
  if (!nombre) return { error: 'Escriba el nombre de la vacuna.' };
  const dia = Number(b.dia);
  if (!Number.isInteger(dia) || dia < 0 || dia > 600) return { error: 'El día de vida debe ser un número entero entre 0 y 600.' };
  const via = VIAS.includes(b.via) ? b.via : null;
  if (!via) return { error: 'Elija cómo se aplica.' };
  return { d: { nombre, dia, via, descripcion: texto(b.descripcion, 200), activo: b.activo !== false } };
}

export const crearPlanVacuna = async (req, res, next) => {
  try {
    const { d, error } = normalizarPlanVacuna(req.body || {});
    if (error) return res.status(400).json({ message: error });
    await query('INSERT INTO public.aves_sanidad_plan (nombre, dia, via, descripcion, activo, actualizado_por) VALUES ($1, $2, $3, $4, $5, $6)',
      [d.nombre, d.dia, d.via, d.descripcion, d.activo, req.userId]);
    olvidarPlanAves();
    auditar(req, 'AVES_PLAN_VACUNAS', `Nueva vacuna: ${d.nombre} (día ${d.dia})`);
    res.status(201).json({ message: 'Vacuna agregada al calendario.' });
  } catch (e) { next(e); }
};

export const editarPlanVacuna = async (req, res, next) => {
  try {
    const { d, error } = normalizarPlanVacuna(req.body || {});
    if (error) return res.status(400).json({ message: error });
    const r = await query(
      `UPDATE public.aves_sanidad_plan SET nombre = $2, dia = $3, via = $4, descripcion = $5, activo = $6, actualizado_por = $7, actualizado_en = now()
       WHERE id_plan = $1`,
      [entero(req.params.idPlan), d.nombre, d.dia, d.via, d.descripcion, d.activo, req.userId]
    );
    if (!r.rowCount) return res.status(404).json({ message: 'Vacuna no encontrada.' });
    olvidarPlanAves();
    auditar(req, 'AVES_PLAN_VACUNAS', `Calendario: ${d.nombre} (día ${d.dia}${d.activo ? '' : ', desactivada'})`);
    res.json({ message: 'Calendario actualizado.' });
  } catch (e) { next(e); }
};

/** Quita una vacuna del calendario; si ya se anotó en algún lote, hay que desactivarla. */
export const eliminarPlanVacuna = async (req, res, next) => {
  try {
    const id = entero(req.params.idPlan);
    if (!id) return res.status(404).json({ message: 'Vacuna no encontrada.' });
    const usos = await query('SELECT COUNT(*)::int AS n FROM public.aves_aplicaciones WHERE id_plan = $1', [id]);
    if (usos.rows[0].n) return res.status(409).json({ message: 'Esa vacuna ya se anotó en lotes. Desactívela en vez de quitarla.' });
    const r = await query('DELETE FROM public.aves_sanidad_plan WHERE id_plan = $1 RETURNING nombre', [id]);
    if (!r.rowCount) return res.status(404).json({ message: 'Vacuna no encontrada.' });
    olvidarPlanAves();
    auditar(req, 'AVES_PLAN_VACUNAS', `Vacuna quitada: ${r.rows[0].nombre}`);
    res.json({ message: 'Vacuna quitada del calendario.' });
  } catch (e) { next(e); }
};

export const getPesoEsperado = async (req, res, next) => {
  try { res.json(await pesoEsperado()); } catch (e) { next(e); }
};

/** PUT /peso-esperado — la tabla completa: [{ semana, peso_lb }], semanas seguidas desde la 1 y pesos que suben. */
export const guardarPesoEsperado = async (req, res, next) => {
  try {
    const filas = Array.isArray(req.body) ? req.body : req.body?.semanas;
    if (!Array.isArray(filas) || !filas.length || filas.length > 30) return res.status(400).json({ message: 'Indique el peso de al menos una semana (hasta 30).' });
    const limpias = [];
    for (let i = 0; i < filas.length; i++) {
      const lb = Number(filas[i]?.peso_lb);
      if (!Number.isFinite(lb) || lb <= 0 || lb > 50) return res.status(400).json({ message: `El peso de la semana ${i + 1} no es válido.` });
      if (i && lb <= limpias[i - 1].lb) return res.status(400).json({ message: `El peso de la semana ${i + 1} debe ser mayor que el de la semana ${i}.` });
      limpias.push({ semana: i + 1, lb: r2(lb) });
    }
    await withTransaction(async (tx) => {
      await tx('DELETE FROM public.aves_peso_esperado');
      for (const f of limpias) await tx('INSERT INTO public.aves_peso_esperado (semana, peso_lb, actualizado_por) VALUES ($1, $2, $3)', [f.semana, f.lb, req.userId]);
    });
    olvidarPesoEsperado();
    auditar(req, 'AVES_PESO_ESPERADO', `Peso esperado de aves: ${limpias.length} semanas`);
    res.json({ message: 'Peso esperado guardado.' });
  } catch (e) { next(e); }
};

// ---------------------------------------------------------------------------
// Casos de enfermos: aves enfermas que aún no mueren (sospecha o confirmada por veterinario)
// ---------------------------------------------------------------------------
async function normalizarCaso(b, lote) {
  const f = fechaValida(b.fecha);
  if (f.error) return { error: f.error };
  if (f.fecha < lote.fecha_ingreso) return { error: 'La fecha no puede ser anterior a la llegada de los pollitos.' };
  const aves = Number(b.aves);
  if (!Number.isInteger(aves) || aves <= 0) return { error: 'Indique cuántas aves están enfermas.' };
  if (aves > lote.aves) return { error: `El lote tuvo ${lote.aves} aves: no pueden estar enfermas más.` };
  let idEnf = null;
  if (b.id_enfermedad) {
    if (!(await enfermedadValida(b.id_enfermedad, 'ave'))) return { error: 'La enfermedad no está en el catálogo de aves.' };
    idEnf = Number(b.id_enfermedad);
  }
  const estado = b.estado === 'confirmada' ? 'confirmada' : 'sospecha';
  if (estado === 'confirmada' && !idEnf) return { error: 'Para confirmar, elija la enfermedad.' };
  return { d: { fecha: f.fecha, aves, idEnf, estado, veterinario: texto(b.veterinario, 120), notas: texto(b.notas, 500) } };
}

export const crearCaso = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: MSJ_PERMISO.editar });
    const lote = await loteAccesible(req, req.params.id);
    if (!lote) return res.status(404).json({ message: 'Lote no encontrado.' });
    const { d, error } = await normalizarCaso(req.body || {}, lote);
    if (error) return res.status(400).json({ message: error });
    const ins = await query('INSERT INTO public.aves_casos (id_lote, fecha, aves, id_enfermedad, estado, veterinario, notas, creado_por) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id_caso',
      [lote.id_lote, d.fecha, d.aves, d.idEnf, d.estado, d.veterinario, d.notas, req.userId]);
    if (d.idEnf) enSegundoPlano(() => avisarEnfermedad({ origen: 'ave_caso', idRegistro: ins.rows[0].id_caso, especie: 'ave', idEnfermedad: d.idEnf, estado: d.estado,
      idFinca: lote.id_finca, idPropietario: lote.id_propietario, cantidad: d.aves, idActor: req.userId }));
    res.status(201).json({ message: 'Caso de enfermos registrado.', lote: await detalleLote(lote.id_lote) });
  } catch (e) { next(e); }
};

/** PUT — corregir el caso o confirmarlo (con la enfermedad y el veterinario). */
export const editarCaso = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: MSJ_PERMISO.editar });
    const lote = await loteAccesible(req, req.params.id);
    if (!lote) return res.status(404).json({ message: 'Lote no encontrado.' });
    const { d, error } = await normalizarCaso(req.body || {}, lote);
    if (error) return res.status(400).json({ message: error });
    const r = await query(
      `UPDATE public.aves_casos SET fecha = $3, aves = $4, id_enfermedad = $5, estado = $6, veterinario = $7, notas = $8, actualizado_en = now()
       WHERE id_caso = $1 AND id_lote = $2`,
      [entero(req.params.idCaso), lote.id_lote, d.fecha, d.aves, d.idEnf, d.estado, d.veterinario, d.notas]
    );
    if (!r.rowCount) return res.status(404).json({ message: 'Caso no encontrado.' });
    if (d.idEnf) enSegundoPlano(() => avisarEnfermedad({ origen: 'ave_caso', idRegistro: entero(req.params.idCaso), especie: 'ave', idEnfermedad: d.idEnf, estado: d.estado,
      idFinca: lote.id_finca, idPropietario: lote.id_propietario, cantidad: d.aves, idActor: req.userId }));
    res.json({ message: d.estado === 'confirmada' ? 'Caso confirmado.' : 'Caso actualizado.', lote: await detalleLote(lote.id_lote) });
  } catch (e) { next(e); }
};

export const eliminarCaso = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: MSJ_PERMISO.editar });
    const lote = await loteAccesible(req, req.params.id);
    if (!lote) return res.status(404).json({ message: 'Lote no encontrado.' });
    const r = await query('DELETE FROM public.aves_casos WHERE id_caso = $1 AND id_lote = $2', [entero(req.params.idCaso), lote.id_lote]);
    if (!r.rowCount) return res.status(404).json({ message: 'Caso no encontrado.' });
    res.json({ message: 'Caso borrado.', lote: await detalleLote(lote.id_lote) });
  } catch (e) { next(e); }
};

// ---------------------------------------------------------------------------
// Fase 4: matanza, congelador (enteros y piezas), salidas sin venta y ventas
// ---------------------------------------------------------------------------
/** Productos del congelador: el pollo entero y las piezas al despresar (por libra). */
export const PRODUCTOS_PELADOS = [
  { codigo: 'entero', nombre: 'Pollo entero' },
  { codigo: 'pechuga', nombre: 'Pechuga' },
  { codigo: 'muslo', nombre: 'Muslo y encuentro' },
  { codigo: 'ala', nombre: 'Alas' },
  { codigo: 'menudo', nombre: 'Menudo (hígado, molleja, corazón)' },
  { codigo: 'pata', nombre: 'Patas' },
  { codigo: 'cuello', nombre: 'Cuello y rabadilla' },
  { codigo: 'carcasa', nombre: 'Carcasa (para sopa)' },
];
const PIEZAS = PRODUCTOS_PELADOS.filter(p => p.codigo !== 'entero').map(p => p.codigo);
const nombreProducto = (c) => PRODUCTOS_PELADOS.find(p => p.codigo === c)?.nombre || c;
const MOTIVOS_SALIDA = ['consumo', 'regalo', 'danado', 'otro'];

/** Matanza y venta en pie: si hay días de retiro vigentes en esa fecha, pide confirmar (no bloquea). */
async function retiroEn(tx, idLote, fecha) {
  const rt = await tx(
    `SELECT producto, (fecha + dias_retiro)::text AS hasta FROM public.aves_aplicaciones
     WHERE id_lote = $1 AND dias_retiro > 0 AND fecha + dias_retiro > $2::date ORDER BY fecha + dias_retiro DESC LIMIT 1`, [idLote, fecha]);
  return rt.rows[0] || null;
}

/** Peso mínimo por ave para vender o matar: el % de referencia del peso esperado al día de venta. */
function pesoMinimoVenta(ref, tabla) {
  const e = esperadoEnDia(tabla, ref.dias_venta_min);
  return e ? r2(e * (ref.peso_venta_min_pct || 80) / 100) : null;
}

/**
 * Venta en pie o matanza antes de tiempo: si las aves pesan menos del mínimo (o, sin peso,
 * si les falta más de una semana para el día de venta), pide confirmar (no bloquea).
 */
async function avisoTemprano(lote, fecha, aves, pesoVivoLb, verbo) {
  const [ref, tabla] = await Promise.all([referenciasAves(), pesoEsperado()]);
  if (lote.tipo !== 'engorde' || !aves) return null;
  const edad = (Number(lote.edad_ingreso_dias) || 0) + Math.max(0, diasEntre(lote.fecha_ingreso, fecha));
  const minimo = pesoMinimoVenta(ref, tabla);
  const prom = pesoVivoLb > 0 ? r2(pesoVivoLb / aves) : null;
  const liviano = prom != null && minimo != null && prom < minimo;
  const joven = prom == null && edad < ref.dias_venta_min - 7;
  if (!liviano && !joven) return null;
  return `Las aves tienen ${edad} día${edad === 1 ? '' : 's'}${prom != null ? ` y pesan ${prom} lb en promedio` : ''}. ` +
    `Lo normal es ${verbo} desde el día ${ref.dias_venta_min}${minimo ? `, con ${minimo} lb o más por ave` : ''}. ¿Quiere ${verbo} de todos modos?`;
}

/** Datos de la fase 4 para el detalle del lote. */
async function detalleFase4(id) {
  const [mat, mov, ven, ex, desp] = await Promise.all([
    query(`SELECT id_matanza, fecha::text AS fecha, aves, peso_vivo_lb::float AS peso_vivo_lb, peso_pelado_lb::float AS peso_pelado_lb, notas
           FROM public.aves_matanzas WHERE id_lote = $1 ORDER BY fecha DESC, id_matanza DESC`, [id]),
    query(`SELECT id_mov, fecha::text AS fecha, tipo, producto, pollos, lb::float AS lb, id_matanza, id_despresado, venta_id, motivo, notas
           FROM public.aves_congelador WHERE id_lote = $1 AND tipo IN ('salida') ORDER BY fecha DESC, id_mov DESC`, [id]),
    query(`SELECT av.id_venta_ave, av.venta_id, av.fecha::text AS fecha, av.clase, av.aves, av.pollos, av.peso_lb::float AS peso_lb, av.modalidad,
                  av.precio_lb::float AS precio_lb, av.precio_ave::float AS precio_ave, av.detalle, av.monto::float AS monto, av.gasto::float AS gasto,
                  av.neto::float AS neto, av.comprador, v.forma_pago, v.saldo::float AS saldo
           FROM public.aves_ventas av LEFT JOIN public.ventas v ON v.id_venta = av.venta_id
           WHERE av.id_lote = $1 ORDER BY av.fecha DESC, av.id_venta_ave DESC`, [id]),
    existencias(query, id),
    query(`SELECT d.id_despresado, d.fecha::text AS fecha, d.pollos, d.lb_enteros::float AS lb_enteros, d.notas,
                  COALESCE((SELECT json_agg(json_build_object('producto', c.producto, 'lb', c.lb::float) ORDER BY c.id_mov)
                            FROM public.aves_congelador c WHERE c.id_despresado = d.id_despresado AND c.lb > 0), '[]') AS piezas
           FROM public.aves_despresados d WHERE d.id_lote = $1 ORDER BY d.fecha DESC, d.id_despresado DESC`, [id]),
  ]);
  const congelador = PRODUCTOS_PELADOS
    .map(p => ({ producto: p.codigo, nombre: p.nombre, pollos: ex[p.codigo]?.pollos || 0, lb: ex[p.codigo]?.lb || 0 }))
    .filter(p => p.pollos > 0 || p.lb > 0.005);
  return { matanzas_detalle: mat.rows, salidas_detalle: mov.rows, ventas_detalle: ven.rows, despresados_detalle: desp.rows, congelador };
}

/** POST /lotes/:id/matanzas — pasa aves vivas a pollos enteros pelados en el congelador. */
export const crearMatanza = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: MSJ_PERMISO.editar });
    const b = req.body || {};
    const f = fechaValida(b.fecha);
    if (f.error) return res.status(400).json({ message: f.error });
    const aves = Number(b.aves);
    if (!Number.isInteger(aves) || aves <= 0) return res.status(400).json({ message: 'Indique cuántos pollos mató.' });
    const pelado = Number(b.peso_pelado_lb);
    if (!(pelado > 0) || pelado > 9999999) return res.status(400).json({ message: 'Indique cuántas libras dieron pelados.' });
    const vivo = numOpc(b.peso_vivo_lb);
    if (vivo !== null && (!(vivo > 0) || vivo > 9999999)) return res.status(400).json({ message: 'El peso vivo no es válido.' });
    if (vivo !== null && pelado >= vivo) return res.status(400).json({ message: 'El peso pelado tiene que ser menor que el peso vivo.' });
    const resultado = await withTransaction(async (tx) => {
      const lote = await loteAccesible(req, req.params.id, tx);
      if (!lote) return { status: 404, message: 'Lote no encontrado.' };
      if (f.fecha < lote.fecha_ingreso) return { status: 400, message: 'La fecha no puede ser anterior a la llegada de los pollitos.' };
      const quedan = await avesDisponibles(tx, lote);
      if (aves > quedan) return { status: 400, message: `Al lote solo le quedan ${quedan} ave${quedan === 1 ? '' : 's'} vivas.` };
      if (b.confirmar_retiro !== true) {
        const rt = await retiroEn(tx, lote.id_lote, f.fecha);
        if (rt) return { status: 409, codigo: 'retiro', message: `El lote está en retiro por «${rt.producto}» hasta el ${fechaTxt(rt.hasta)}. No mate para consumo aves tratadas antes de esa fecha. ¿Las aves que mata no fueron tratadas?` };
      }
      if (b.confirmar_temprano !== true) {
        const ref = await referenciasAves();
        const t = await avisoTemprano(lote, f.fecha, aves, vivo ?? pelado / ((ref.rendimiento_pct || 75) / 100), 'matar');
        if (t) return { status: 409, codigo: 'temprano', message: t };
      }
      const m = await tx(
        'INSERT INTO public.aves_matanzas (id_lote, fecha, aves, peso_vivo_lb, peso_pelado_lb, notas, creado_por) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id_matanza',
        [lote.id_lote, f.fecha, aves, vivo === null ? null : r2(vivo), r2(pelado), texto(b.notas, 500), req.userId]);
      await tx(
        `INSERT INTO public.aves_congelador (id_lote, fecha, tipo, producto, pollos, lb, id_matanza, creado_por) VALUES ($1, $2, 'matanza', 'entero', $3, $4, $5, $6)`,
        [lote.id_lote, f.fecha, aves, r2(pelado), m.rows[0].id_matanza, req.userId]);
      await ajustarEstado(tx, lote);
      return { id: lote.id_lote };
    });
    if (resultado.status) return res.status(resultado.status).json({ message: resultado.message, codigo: resultado.codigo });
    res.status(201).json({ message: 'Matanza registrada: los pollos pelados quedaron en el congelador.', lote: await detalleLote(resultado.id) });
  } catch (e) { next(e); }
};

/** DELETE /lotes/:id/matanzas/:idMatanza — solo si sus pollos siguen en el congelador. */
export const eliminarMatanza = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: MSJ_PERMISO.editar });
    const resultado = await withTransaction(async (tx) => {
      const lote = await loteAccesible(req, req.params.id, tx);
      if (!lote) return { status: 404, message: 'Lote no encontrado.' };
      const m = (await tx('SELECT aves, peso_pelado_lb::float AS lb FROM public.aves_matanzas WHERE id_matanza = $1 AND id_lote = $2', [entero(req.params.idMatanza), lote.id_lote])).rows[0];
      if (!m) return { status: 404, message: 'Matanza no encontrada.' };
      const ex = (await existencias(tx, lote.id_lote)).entero || { pollos: 0, lb: 0 };
      if (ex.pollos < m.aves || ex.lb < m.lb - 0.005) return { status: 409, message: 'Parte de estos pollos ya se vendió, se despresó o salió del congelador. Anule o borre eso primero.' };
      await tx('DELETE FROM public.aves_matanzas WHERE id_matanza = $1', [entero(req.params.idMatanza)]);
      await ajustarEstado(tx, lote);
      return { id: lote.id_lote };
    });
    if (resultado.status) return res.status(resultado.status).json({ message: resultado.message });
    res.json({ message: 'Matanza borrada: las aves volvieron a estar vivas en el lote.', lote: await detalleLote(resultado.id) });
  } catch (e) { next(e); }
};

/** POST /lotes/:id/despresados { pollos, piezas: [{ producto, lb }] } — pollos enteros pasan a piezas por libra. */
export const crearDespresado = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: MSJ_PERMISO.editar });
    const b = req.body || {};
    const f = fechaValida(b.fecha);
    if (f.error) return res.status(400).json({ message: f.error });
    const pollos = Number(b.pollos);
    if (!Number.isInteger(pollos) || pollos <= 0) return res.status(400).json({ message: 'Indique cuántos pollos enteros despresó.' });
    const piezas = new Map();
    for (const p of Array.isArray(b.piezas) ? b.piezas : []) {
      const lb = Number(p?.lb);
      if (!PIEZAS.includes(p?.producto) || !(lb > 0)) continue;
      piezas.set(p.producto, r2((piezas.get(p.producto) || 0) + lb));
    }
    if (!piezas.size) return res.status(400).json({ message: 'Anote las libras de al menos una pieza.' });
    const totalPiezas = r2([...piezas.values()].reduce((a, x) => a + x, 0));
    const resultado = await withTransaction(async (tx) => {
      const lote = await loteAccesible(req, req.params.id, tx);
      if (!lote) return { status: 404, message: 'Lote no encontrado.' };
      const ex = (await existencias(tx, lote.id_lote)).entero || { pollos: 0, lb: 0 };
      if (pollos > ex.pollos) return { status: 400, message: `En el congelador solo hay ${ex.pollos} pollo(s) entero(s).` };
      // Libras que salen de los enteros: el promedio de los que hay (o todas, si se despresan todos)
      const lbEnteros = pollos === ex.pollos ? ex.lb : r2((ex.lb / ex.pollos) * pollos);
      if (totalPiezas > lbEnteros * 1.02) return { status: 400, message: `Las piezas suman ${totalPiezas} lb y esos pollos pesaban ${lbEnteros} lb. Revise las libras.` };
      const d = await tx('INSERT INTO public.aves_despresados (id_lote, fecha, pollos, lb_enteros, notas, creado_por) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id_despresado',
        [lote.id_lote, f.fecha, pollos, lbEnteros, texto(b.notas, 500), req.userId]);
      const idD = d.rows[0].id_despresado;
      await tx(`INSERT INTO public.aves_congelador (id_lote, fecha, tipo, producto, pollos, lb, id_despresado, creado_por) VALUES ($1, $2, 'despresado', 'entero', $3, $4, $5, $6)`,
        [lote.id_lote, f.fecha, -pollos, -lbEnteros, idD, req.userId]);
      for (const [producto, lb] of piezas) {
        await tx(`INSERT INTO public.aves_congelador (id_lote, fecha, tipo, producto, pollos, lb, id_despresado, creado_por) VALUES ($1, $2, 'despresado', $3, 0, $4, $5, $6)`,
          [lote.id_lote, f.fecha, producto, lb, idD, req.userId]);
      }
      await ajustarEstado(tx, lote);
      return { id: lote.id_lote, merma: r2(lbEnteros - totalPiezas) };
    });
    if (resultado.status) return res.status(resultado.status).json({ message: resultado.message });
    res.status(201).json({ message: `Despresado registrado${resultado.merma > 0 ? ` (${resultado.merma} lb de merma)` : ''}.`, lote: await detalleLote(resultado.id) });
  } catch (e) { next(e); }
};

/** DELETE /lotes/:id/despresados/:idDespresado — solo si sus piezas siguen en el congelador. */
export const eliminarDespresado = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: MSJ_PERMISO.editar });
    const resultado = await withTransaction(async (tx) => {
      const lote = await loteAccesible(req, req.params.id, tx);
      if (!lote) return { status: 404, message: 'Lote no encontrado.' };
      const idD = entero(req.params.idDespresado);
      const piezas = (await tx("SELECT producto, lb::float AS lb FROM public.aves_congelador c JOIN public.aves_despresados d USING (id_despresado) WHERE c.id_despresado = $1 AND d.id_lote = $2 AND c.lb > 0", [idD, lote.id_lote])).rows;
      if (!piezas.length) return { status: 404, message: 'Despresado no encontrado.' };
      const ex = await existencias(tx, lote.id_lote);
      for (const p of piezas) if ((ex[p.producto]?.lb || 0) < p.lb - 0.005) return { status: 409, message: `Parte de «${nombreProducto(p.producto)}» ya se vendió o salió del congelador. Anule o borre eso primero.` };
      await tx('DELETE FROM public.aves_despresados WHERE id_despresado = $1', [idD]);
      await ajustarEstado(tx, lote);
      return { id: lote.id_lote };
    });
    if (resultado.status) return res.status(resultado.status).json({ message: resultado.message });
    res.json({ message: 'Despresado borrado: los pollos volvieron a estar enteros.', lote: await detalleLote(resultado.id) });
  } catch (e) { next(e); }
};

/** Valida líneas del congelador [{ producto, pollos, lb }] contra la existencia. Devuelve { lineas } o { error }. */
function validarLineas(lineas, ex, { conPrecio = false } = {}) {
  const out = [];
  const usado = {};
  for (const x of Array.isArray(lineas) ? lineas : []) {
    const producto = PRODUCTOS_PELADOS.some(p => p.codigo === x?.producto) ? x.producto : null;
    if (!producto) continue;
    const lb = r2(Number(x.lb) || 0);
    const pollos = producto === 'entero' ? Number(x.pollos) || 0 : 0;
    if (producto === 'entero' && (!Number.isInteger(pollos) || pollos <= 0)) return { error: 'Indique cuántos pollos enteros.' };
    if (!(lb > 0)) return { error: `Indique las libras de «${nombreProducto(producto)}».` };
    let modalidad = 'lb', precio = null, total = null;
    if (conPrecio) {
      modalidad = producto === 'entero' && x.modalidad === 'pollo' ? 'pollo' : 'lb';
      precio = Number(x.precio);
      if (!(precio > 0) || precio > 100000) return { error: `Indique el precio de «${nombreProducto(producto)}» ${modalidad === 'pollo' ? 'por pollo' : 'por libra'}.` };
      total = r2(modalidad === 'pollo' ? pollos * precio : lb * precio);
    }
    usado[producto] = { pollos: (usado[producto]?.pollos || 0) + pollos, lb: r2((usado[producto]?.lb || 0) + lb) };
    out.push({ producto, nombre: nombreProducto(producto), pollos, lb, modalidad, precio, total });
  }
  if (!out.length) return { error: 'Agregue al menos un producto.' };
  for (const [p, u] of Object.entries(usado)) {
    const hay = ex[p] || { pollos: 0, lb: 0 };
    if (u.pollos > hay.pollos) return { error: `En el congelador solo hay ${hay.pollos} pollo(s) entero(s).` };
    if (u.lb > hay.lb + 0.005) return { error: `En el congelador solo hay ${hay.lb} lb de «${nombreProducto(p)}».` };
    // Si salen todos los pollos enteros, salen también todas sus libras (evita restos de centavos)
    if (p === 'entero' && u.pollos === hay.pollos && Math.abs(u.lb - hay.lb) > 0.005) return { error: `Son los últimos ${hay.pollos} pollos enteros: pesan ${hay.lb} lb en total.` };
  }
  return { lineas: out };
}

/** POST /lotes/:id/salidas — salida del congelador sin venta (consumo propio, regalo, dañado, otro). */
export const crearSalida = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: MSJ_PERMISO.editar });
    const b = req.body || {};
    const f = fechaValida(b.fecha);
    if (f.error) return res.status(400).json({ message: f.error });
    const motivo = MOTIVOS_SALIDA.includes(b.motivo) ? b.motivo : null;
    if (!motivo) return res.status(400).json({ message: 'Elija el motivo de la salida.' });
    const resultado = await withTransaction(async (tx) => {
      const lote = await loteAccesible(req, req.params.id, tx);
      if (!lote) return { status: 404, message: 'Lote no encontrado.' };
      const v = validarLineas([{ producto: b.producto, pollos: b.pollos, lb: b.lb }], await existencias(tx, lote.id_lote));
      if (v.error) return { status: 400, message: v.error };
      const l = v.lineas[0];
      await tx(`INSERT INTO public.aves_congelador (id_lote, fecha, tipo, producto, pollos, lb, motivo, notas, creado_por) VALUES ($1, $2, 'salida', $3, $4, $5, $6, $7, $8)`,
        [lote.id_lote, f.fecha, l.producto, -l.pollos, -l.lb, motivo, texto(b.notas, 500), req.userId]);
      await ajustarEstado(tx, lote);
      return { id: lote.id_lote };
    });
    if (resultado.status) return res.status(resultado.status).json({ message: resultado.message });
    res.status(201).json({ message: 'Salida registrada.', lote: await detalleLote(resultado.id) });
  } catch (e) { next(e); }
};

export const eliminarSalida = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: MSJ_PERMISO.editar });
    const resultado = await withTransaction(async (tx) => {
      const lote = await loteAccesible(req, req.params.id, tx);
      if (!lote) return { status: 404, message: 'Lote no encontrado.' };
      const r = await tx("DELETE FROM public.aves_congelador WHERE id_mov = $1 AND id_lote = $2 AND tipo = 'salida'", [entero(req.params.idSalida), lote.id_lote]);
      if (!r.rowCount) return { status: 404, message: 'Salida no encontrada.' };
      await ajustarEstado(tx, lote);
      return { id: lote.id_lote };
    });
    if (resultado.status) return res.status(resultado.status).json({ message: resultado.message });
    res.json({ message: 'Salida borrada: volvió al congelador.', lote: await detalleLote(resultado.id) });
  } catch (e) { next(e); }
};

/**
 * POST /lotes/:id/ventas — venta de aves que queda en «Mis Ventas» con su comprobante.
 *  - clase 'pie': aves vivas (lote completo o parte), por libra en pie o por ave.
 *  - clase 'pelado': líneas del congelador (pollos enteros por libra o por pollo; piezas por libra).
 */
export const crearVentaAves = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: MSJ_PERMISO.editar });
    const b = req.body || {};
    const f = fechaValida(b.fecha);
    if (f.error) return res.status(400).json({ message: f.error });
    const clase = b.clase === 'pelado' ? 'pelado' : 'pie';
    const comprador = texto(b.comprador_nombre, 160);
    if (!comprador) return res.status(400).json({ message: 'Indique el nombre del comprador.' });
    const formaPago = b.forma_pago === 'credito' ? 'credito' : 'contado';
    let vence = null;
    if (formaPago === 'credito') {
      vence = b.fecha_vencimiento ? String(b.fecha_vencimiento).slice(0, 10) : null;
      if (!vence || !FECHA_RE.test(vence) || Number.isNaN(Date.parse(vence)) || vence < f.fecha) return res.status(400).json({ message: 'Indique la fecha en que vence el crédito (igual o posterior a la venta).' });
    }
    const gastos = (Array.isArray(b.gastos) ? b.gastos : [])
      .map(g => ({ concepto: texto(g?.concepto, 80) || 'Gasto', monto: r2(Number(g?.monto) || 0) })).filter(g => g.monto > 0).slice(0, 20);
    const totalGastos = r2(gastos.reduce((s, g) => s + g.monto, 0));

    const resultado = await withTransaction(async (tx) => {
      const lote = await loteAccesible(req, req.params.id, tx);
      if (!lote) return { status: 404, message: 'Lote no encontrado.' };
      if (f.fecha < lote.fecha_ingreso) return { status: 400, message: 'La fecha no puede ser anterior a la llegada de los pollitos.' };
      let aves = 0, pollos = 0, pesoLb = null, avesEquiv = 0, modalidad = null, precioLb = null, precioAve = null, bruto, detalle = [], lineas = [];
      if (clase === 'pie') {
        aves = Number(b.aves);
        if (!Number.isInteger(aves) || aves <= 0) return { status: 400, message: 'Indique cuántas aves vende.' };
        const quedan = await avesDisponibles(tx, lote);
        if (aves > quedan) return { status: 400, message: `Al lote solo le quedan ${quedan} ave${quedan === 1 ? '' : 's'} vivas.` };
        modalidad = b.modalidad === 'ave' ? 'ave' : 'lb';
        pesoLb = numOpc(b.peso_lb);
        if (pesoLb !== null && (!(pesoLb > 0) || pesoLb > 9999999)) return { status: 400, message: 'El peso no es válido.' };
        if (modalidad === 'lb') {
          precioLb = Number(b.precio_lb);
          if (!(pesoLb > 0)) return { status: 400, message: 'Indique el peso en pie (lb).' };
          if (!(precioLb > 0) || precioLb > 100000) return { status: 400, message: 'Indique el precio por libra.' };
          bruto = r2(pesoLb * precioLb);
        } else {
          precioAve = Number(b.precio_ave);
          if (!(precioAve > 0) || precioAve > 1000000) return { status: 400, message: 'Indique el precio por ave.' };
          bruto = r2(aves * precioAve);
        }
        avesEquiv = aves;
        detalle = [{ producto: 'en_pie', nombre: 'Aves en pie', aves, lb: pesoLb, modalidad, precio: modalidad === 'lb' ? precioLb : precioAve, total: bruto }];
        if (b.confirmar_retiro !== true) {
          const rt = await retiroEn(tx, lote.id_lote, f.fecha);
          if (rt) return { status: 409, codigo: 'retiro', message: `El lote está en retiro por «${rt.producto}» hasta el ${fechaTxt(rt.hasta)}. No venda para carne aves tratadas antes de esa fecha. ¿Las aves que vende no fueron tratadas?` };
        }
        if (b.confirmar_temprano !== true) {
          const t = await avisoTemprano(lote, f.fecha, aves, pesoLb, 'vender');
          if (t) return { status: 409, codigo: 'temprano', message: t };
        }
      } else {
        const v = validarLineas(b.lineas, await existencias(tx, lote.id_lote), { conPrecio: true });
        if (v.error) return { status: 400, message: v.error };
        lineas = v.lineas;
        detalle = lineas.map(l => ({ producto: l.producto, nombre: l.nombre, pollos: l.pollos, lb: l.lb, modalidad: l.modalidad, precio: l.precio, total: l.total }));
        bruto = r2(lineas.reduce((a, l) => a + l.total, 0));
        pollos = lineas.reduce((a, l) => a + l.pollos, 0);
        pesoLb = r2(lineas.reduce((a, l) => a + l.lb, 0));
        // Aves equivalentes (para el costo de lo vendido): libras vendidas ÷ libras peladas por pollo del lote
        const m = (await tx('SELECT COALESCE(SUM(aves), 0)::float AS aves, COALESCE(SUM(peso_pelado_lb), 0)::float AS lb FROM public.aves_matanzas WHERE id_lote = $1', [lote.id_lote])).rows[0];
        avesEquiv = m.lb > 0 ? r2(pesoLb / (m.lb / m.aves)) : pollos;
        modalidad = lineas.every(l => l.modalidad === 'pollo') ? 'pollo' : lineas.some(l => l.modalidad === 'pollo') ? 'mixto' : 'lb';
      }
      if (!montoValido(bruto)) return { status: 400, message: 'El total de la venta no es válido.' };
      if (totalGastos > bruto) return { status: 400, message: 'Los gastos de la venta no pueden ser mayores que el total vendido.' };
      const neto = r2(bruto - totalGastos);
      const kg = pesoLb ? r2(pesoLb / LB_POR_KG) : null;
      const ins = await tx(
        `INSERT INTO public.ventas
           (tipo, id_finca, fecha, id_vendedor, comprador_tipo, id_comprador, comprador_nombre, comprador_documento, comprador_telefono,
            modalidad, precio_kg, total_reses, total_kg, total_bruto, gastos, total_gastos, total_neto,
            forma_pago, fecha_vencimiento, saldo, guia_movilizacion, notas, creado_por)
         VALUES ('aves', $1, $2, $3, 'externo', NULL, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13, $14, $15, $16, $17, NULL, $18, $19)
         RETURNING id_venta`,
        [lote.id_finca, f.fecha, lote.id_propietario, comprador, texto(b.comprador_documento, 40), texto(b.comprador_telefono, 30),
         clase === 'pie' && modalidad === 'lb' ? 'kg' : clase === 'pie' ? 'cabeza' : 'unidad', precioLb ? Math.round(precioLb * LB_POR_KG * 10000) / 10000 : null,
         clase === 'pie' ? aves : pollos, kg, bruto, JSON.stringify(gastos), totalGastos, neto, formaPago, vence,
         formaPago === 'credito' ? neto : 0, texto(b.notas, 1000), req.userId]);
      const idVenta = ins.rows[0].id_venta;
      await tx(
        `INSERT INTO public.aves_ventas (id_lote, venta_id, fecha, clase, aves, pollos, peso_lb, aves_equiv, modalidad, precio_lb, precio_ave, detalle, monto, gasto, neto, comprador, creado_por)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13, $14, $15, $16, $17)`,
        [lote.id_lote, idVenta, f.fecha, clase, aves, pollos, pesoLb, avesEquiv, modalidad, precioLb, precioAve, JSON.stringify(detalle), bruto, totalGastos, neto, comprador, req.userId]);
      for (const l of lineas) {
        await tx(`INSERT INTO public.aves_congelador (id_lote, fecha, tipo, producto, pollos, lb, venta_id, creado_por) VALUES ($1, $2, 'venta', $3, $4, $5, $6, $7)`,
          [lote.id_lote, f.fecha, l.producto, -l.pollos, -l.lb, idVenta, req.userId]);
      }
      await ajustarEstado(tx, lote);
      return { id: lote.id_lote, idVenta, nombre: lote.nombre, neto };
    });
    if (resultado.status) return res.status(resultado.status).json({ message: resultado.message, codigo: resultado.codigo });
    enSegundoPlano(() => avisarVenta(resultado.idVenta, req.userId));
    auditar(req, 'AVES_VENTA', `Venta #${resultado.idVenta} (${clase}) del lote de aves «${resultado.nombre}» a ${comprador} por ${resultado.neto} neto, ${formaPago}`);
    res.status(201).json({ message: `Venta #${resultado.idVenta} registrada. La verá también en «Mis Ventas».`, id_venta: resultado.idVenta, lote: await detalleLote(resultado.id) });
  } catch (e) { next(e); }
};
