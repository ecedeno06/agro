import bcrypt from 'bcrypt';
import { query } from '../db.js';
import { terminosBase } from '../security/terminos.js';

export const ensureSuperadminExists = async () => {
  const email = process.env.SUPERADMIN_EMAIL || 'superadmin@agro.com';
  const nombre = process.env.SUPERADMIN_NAME || 'Super Administrador';
  const plainPassword = process.env.SUPERADMIN_PASSWORD || '123456';
  const rol = 'superadmin';
  const telefono = process.env.SUPERADMIN_PHONE || '999999999';

  try {
    const checkUser = await query('SELECT "idUsuario" FROM usuarios WHERE email = $1', [email]);

    let idUsuario;
    if (checkUser.rows.length === 0) {
      const hashedPassword = await bcrypt.hash(plainPassword, 10);
      const resUser = await query(
        `INSERT INTO usuarios (nombre, email, password, telefono, rol, activo)
         VALUES ($1, $2, $3, $4, $5, true)
         RETURNING "idUsuario"`,
        [nombre, email, hashedPassword, telefono, rol]
      );
      idUsuario = resUser.rows[0].idUsuario;
      console.log(`[DB Init] ✅ Usuario superadmin (${email}) creado exitosamente.`);
    } else {
      idUsuario = checkUser.rows[0].idUsuario;
      console.log(`[DB Init] ℹ️ Usuario superadmin (${email}) ya existe en la base de datos.`);
    }

    // Verificar si existe el rol 'adm'/'ADMIN' en catalogo_rol y asignarlo en usuario_rol si falta
    const checkRol = await query(
      `SELECT idrol FROM public.catalogo_rol WHERE codigo IN ('SUPERADMIN', 'adm', 'ADMIN') LIMIT 1`
    );

    if (checkRol.rows.length > 0) {
      const idRol = checkRol.rows[0].idrol;
      const checkMapping = await query(
        `SELECT id_registro FROM public.usuario_rol WHERE id_usuario = $1 AND id_rol = $2`,
        [idUsuario, idRol]
      );

      if (checkMapping.rows.length === 0) {
        await query(
          `INSERT INTO public.usuario_rol (id_capitulo, id_usuario, id_rol, fecha_creacion, expira, activo)
           VALUES (1, $1, $2, CURRENT_DATE, false, true)`,
          [idUsuario, idRol]
        );
        console.log(`[DB Init] ✅ Rol de administrador asignado al superadmin en usuario_rol.`);
      }
    }
  } catch (error) {
    console.error('[DB Init] ❌ Error al verificar/crear usuario superadmin:', error.message);
  }
};

/**
 * Asegura la entrada de menú "Capítulos" bajo Configuración, visible solo
 * para el rol superadmin (con permisos ver/crear/editar/eliminar).
 * Idempotente: si ya existe no duplica nada. No toca otros roles.
 */
/**
 * País de cada capítulo (catalogo_paises). Los capítulos que aún no tienen país
 * quedan en Panamá, si Panamá está en el catálogo. Idempotente.
 */
export const ensureCapituloPais = async () => {
  try {
    await query(`ALTER TABLE public.capitulo ADD COLUMN IF NOT EXISTS id_pais integer REFERENCES public.catalogo_paises(id)`);
    await query(
      `UPDATE public.capitulo SET id_pais = (
         SELECT id FROM public.catalogo_paises
          WHERE UPPER(codigo_iso2) = 'PA' OR LOWER(nombre) IN ('panamá', 'panama')
          ORDER BY id LIMIT 1)
        WHERE id_pais IS NULL`
    );
  } catch (error) {
    console.error('[DB Init] ❌ No se pudo agregar el país a los capítulos:', error.message);
  }
};

export const ensureMenuCapitulos = async () => {
  try {
    const padre = await query(
      `SELECT id FROM public.menus WHERE ruta = '/configuracion' AND padre_id IS NULL ORDER BY id LIMIT 1`
    );
    if (padre.rowCount === 0) {
      console.warn('[DB Init] ⚠️ No existe el menú "/configuracion"; no se creó "Capítulos".');
      return;
    }
    const padreId = padre.rows[0].id;

    let menu = await query(`SELECT id FROM public.menus WHERE ruta = '/capitulos' ORDER BY id LIMIT 1`);
    if (menu.rowCount === 0) {
      const orden = await query(
        'SELECT COALESCE(MAX(orden), 0) + 1 AS orden FROM public.menus WHERE padre_id = $1',
        [padreId]
      );
      menu = await query(
        `INSERT INTO public.menus (nombre, ruta, icono, padre_id, orden, estado)
         VALUES ('Capítulos', '/capitulos', '🏛️', $1, $2, true) RETURNING id`,
        [padreId, orden.rows[0].orden]
      );
      console.log('[DB Init] ✅ Menú "Capítulos" creado bajo Configuración.');
    }
    const menuId = menu.rows[0].id;

    const rol = await query(`SELECT idrol FROM public.catalogo_rol WHERE LOWER(codigo) = 'superadmin' LIMIT 1`);
    if (rol.rowCount === 0) return;
    const rolId = rol.rows[0].idrol;

    // Permisos del superadmin sobre Capítulos (y sobre el padre Configuración para que se vea)
    await query(
      `INSERT INTO public.rol_menu_permiso (rol_id, menu_id, permiso_id)
       SELECT $1, m.menu_id, p.id
       FROM (VALUES ($2::bigint), ($3::bigint)) AS m(menu_id)
       CROSS JOIN public.permisos p
       WHERE (m.menu_id = $2 OR p.codigo = 'ver')
         AND NOT EXISTS (
           SELECT 1 FROM public.rol_menu_permiso x
           WHERE x.rol_id = $1 AND x.menu_id = m.menu_id AND x.permiso_id = p.id
         )`,
      [rolId, menuId, padreId]
    );
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar el menú de Capítulos:', error.message);
  }
};

/** Razas bovinas iniciales del catálogo (solo se insertan si la tabla está vacía). */
const RAZAS_INICIALES = [
  'Brahman', 'Nelore', 'Gyr', 'Guzerat', 'Senepol', 'Simmental', 'Angus',
  'Holstein', 'Pardo Suizo', 'Jersey', 'Girolando', 'Brangus', 'Mestizo', 'Criollo'
];

/**
 * Crea (si no existen) las tablas del módulo de reses: public.cat_raza y
 * public.reses. Idempotente: se puede ejecutar en cada arranque.
 */
export const ensureTablasReses = async () => {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS public.cat_raza (
        id serial PRIMARY KEY,
        nombre varchar(80) NOT NULL UNIQUE,
        activo boolean NOT NULL DEFAULT true,
        creado_en timestamptz NOT NULL DEFAULT now()
      )`);

    const hayRazas = await query('SELECT 1 FROM public.cat_raza LIMIT 1');
    if (hayRazas.rowCount === 0) {
      await query(
        `INSERT INTO public.cat_raza (nombre)
         SELECT unnest($1::varchar[]) ON CONFLICT (nombre) DO NOTHING`,
        [RAZAS_INICIALES]
      );
    }

    await query(`
      CREATE TABLE IF NOT EXISTS public.reses (
        id_res bigserial PRIMARY KEY,
        id_finca bigint NOT NULL REFERENCES public.fincas(id_finca) ON DELETE RESTRICT,
        arete varchar(40),
        nombre varchar(80),
        sexo char(1) NOT NULL CHECK (sexo IN ('M', 'H')),
        id_raza integer REFERENCES public.cat_raza(id) ON DELETE SET NULL,
        fecha_nacimiento date,
        categoria varchar(20),
        proposito varchar(20),
        color varchar(40),
        hierro varchar(40),
        id_madre bigint REFERENCES public.reses(id_res) ON DELETE SET NULL,
        id_padre bigint REFERENCES public.reses(id_res) ON DELETE SET NULL,
        peso_actual numeric(8,2) CHECK (peso_actual IS NULL OR peso_actual >= 0),
        origen varchar(20) NOT NULL DEFAULT 'nacida',
        fecha_ingreso date,
        estado varchar(20) NOT NULL DEFAULT 'activa',
        fecha_baja date,
        motivo_baja varchar(300),
        foto_url text,
        notas varchar(1000),
        creado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now(),
        actualizado_en timestamptz NOT NULL DEFAULT now()
      )`);
    await query('CREATE INDEX IF NOT EXISTS reses_id_finca_idx ON public.reses (id_finca)');
    await query('CREATE INDEX IF NOT EXISTS reses_arete_idx ON public.reses (lower(arete))');

    // Dueño de la res (puede pastar en finca ajena, p. ej. alquiler de pasto)
    await query('ALTER TABLE public.reses ADD COLUMN IF NOT EXISTS id_propietario bigint');
    await query(`
      UPDATE public.reses r SET id_propietario = f.id_propietario
      FROM public.fincas f
      WHERE f.id_finca = r.id_finca AND r.id_propietario IS NULL`);
    await query('CREATE INDEX IF NOT EXISTS reses_id_propietario_idx ON public.reses (id_propietario)');

    // Gastos por res: vacunas, vitaminas, veterinario, medicamentos, etc.
    await query(`
      CREATE TABLE IF NOT EXISTS public.res_gastos (
        id_gasto bigserial PRIMARY KEY,
        id_res bigint NOT NULL REFERENCES public.reses(id_res) ON DELETE CASCADE,
        fecha date NOT NULL DEFAULT CURRENT_DATE,
        tipo varchar(40) NOT NULL,
        descripcion varchar(200),
        cantidad numeric(10,2),
        unidad varchar(20),
        monto numeric(12,2) NOT NULL DEFAULT 0 CHECK (monto >= 0),
        proveedor varchar(120),
        notas varchar(1000),
        creado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now(),
        actualizado_en timestamptz NOT NULL DEFAULT now()
      )`);
    await query('CREATE INDEX IF NOT EXISTS res_gastos_id_res_idx ON public.res_gastos (id_res, fecha DESC)');
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar las tablas de reses:', error.message);
  }
};

/**
 * Inserta un menú (si no existe por ruta) y devuelve su id.
 */
const asegurarMenu = async ({ nombre, ruta, icono, padreId }) => {
  const existente = await query('SELECT id FROM public.menus WHERE ruta = $1 ORDER BY id LIMIT 1', [ruta]);
  if (existente.rowCount > 0) return { id: existente.rows[0].id, nuevo: false };

  const orden = await query(
    `SELECT COALESCE(MAX(orden), 0) + 1 AS orden FROM public.menus
     WHERE padre_id IS NOT DISTINCT FROM $1`,
    [padreId]
  );
  const creado = await query(
    `INSERT INTO public.menus (nombre, ruta, icono, padre_id, orden, estado)
     VALUES ($1, $2, $3, $4, $5, true) RETURNING id`,
    [nombre, ruta, icono, padreId, orden.rows[0].orden]
  );
  console.log(`[DB Init] ✅ Menú "${nombre}" creado.`);
  return { id: creado.rows[0].id, nuevo: true };
};

/**
 * Menús del módulo de reses:
 *  - "Mis Reses" (raíz): al crearse hereda los mismos permisos que "Mis Fincas".
 *  - "Razas" (bajo Configuración): CRUD del catálogo, solo superadmin.
 */
export const ensureMenusReses = async () => {
  try {
    const misReses = await asegurarMenu({ nombre: 'Mis Reses', ruta: '/mis-reses', icono: '🐄', padreId: null });
    // Solo si el menú aún no tiene ningún permiso (no pisa lo que luego se ajuste en Roles y Permisos)
    await query(
      `INSERT INTO public.rol_menu_permiso (rol_id, menu_id, permiso_id)
       SELECT DISTINCT x.rol_id, $1::bigint, x.permiso_id
       FROM public.rol_menu_permiso x
       JOIN public.menus m ON m.id = x.menu_id
       WHERE m.ruta = '/mis-fincas'
         AND NOT EXISTS (SELECT 1 FROM public.rol_menu_permiso y WHERE y.menu_id = $1::bigint)`,
      [misReses.id]
    );

    const padre = await query(
      `SELECT id FROM public.menus WHERE ruta = '/configuracion' AND padre_id IS NULL ORDER BY id LIMIT 1`
    );
    if (padre.rowCount === 0) return;
    const razas = await asegurarMenu({ nombre: 'Razas', ruta: '/razas', icono: '🐂', padreId: padre.rows[0].id });

    const rol = await query(`SELECT idrol FROM public.catalogo_rol WHERE LOWER(codigo) = 'superadmin' LIMIT 1`);
    if (rol.rowCount === 0) return;
    await query(
      `INSERT INTO public.rol_menu_permiso (rol_id, menu_id, permiso_id)
       SELECT $1, $2, p.id FROM public.permisos p
       WHERE NOT EXISTS (
         SELECT 1 FROM public.rol_menu_permiso x
         WHERE x.rol_id = $1 AND x.menu_id = $2 AND x.permiso_id = p.id
       )`,
      [rol.rows[0].idrol, razas.id]
    );
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar los menús de reses:', error.message);
  }
};

/**
 * Pastos de uso común en Panamá con valores de referencia (editables desde
 * Configuración > Pastos): carga animal (UA/ha), días de descanso y calidad (1-3).
 */
const PASTOS_INICIALES = [
  // nombre, carga_ua_ha, dias_descanso, calidad, apto_leche
  ['Brachiaria decumbens', 2.0, 28, 2, false],
  ['Brachiaria brizantha (Marandú)', 2.5, 30, 2, true],
  ['Brachiaria humidicola', 1.8, 30, 1, false],
  ['Mombasa', 3.0, 35, 3, true],
  ['Tanzania', 3.0, 35, 3, true],
  ['Estrella africana', 2.5, 25, 3, true],
  ['Swazi (Digitaria)', 2.0, 25, 2, false],
  ['Transvala (Digitaria)', 2.2, 25, 2, true],
  ['Ratana (Ischaemum)', 1.5, 28, 1, false],
  ['Faragua (Hyparrhenia)', 1.0, 40, 1, false],
  ['Pasto natural / grama', 0.8, 30, 1, false]
];

/**
 * Tablas del manejo de hatos: catálogo de pastos, pastos y fuentes hídricas por
 * finca, descanso de la finca y movimientos de hato. Idempotente.
 */
export const ensureTablasManejoHato = async () => {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS public.cat_pasto (
        id serial PRIMARY KEY,
        nombre varchar(80) NOT NULL UNIQUE,
        carga_ua_ha numeric(5,2) NOT NULL DEFAULT 1 CHECK (carga_ua_ha > 0),
        dias_descanso integer NOT NULL DEFAULT 30 CHECK (dias_descanso >= 0),
        calidad smallint NOT NULL DEFAULT 2 CHECK (calidad BETWEEN 1 AND 3),
        apto_leche boolean NOT NULL DEFAULT false,
        activo boolean NOT NULL DEFAULT true,
        creado_en timestamptz NOT NULL DEFAULT now()
      )`);
    const hay = await query('SELECT 1 FROM public.cat_pasto LIMIT 1');
    if (hay.rowCount === 0) {
      for (const [nombre, carga, dias, calidad, leche] of PASTOS_INICIALES) {
        await query(
          `INSERT INTO public.cat_pasto (nombre, carga_ua_ha, dias_descanso, calidad, apto_leche)
           VALUES ($1, $2, $3, $4, $5) ON CONFLICT (nombre) DO NOTHING`,
          [nombre, carga, dias, calidad, leche]
        );
      }
    }

    await query(`
      CREATE TABLE IF NOT EXISTS public.finca_pastos (
        id bigserial PRIMARY KEY,
        id_finca bigint NOT NULL REFERENCES public.fincas(id_finca) ON DELETE CASCADE,
        id_pasto integer NOT NULL REFERENCES public.cat_pasto(id) ON DELETE RESTRICT,
        hectareas numeric(10,2) NOT NULL CHECK (hectareas > 0),
        UNIQUE (id_finca, id_pasto)
      )`);

    await query(`
      CREATE TABLE IF NOT EXISTS public.finca_fuentes_hidricas (
        id bigserial PRIMARY KEY,
        id_finca bigint NOT NULL REFERENCES public.fincas(id_finca) ON DELETE CASCADE,
        tipo varchar(20) NOT NULL,
        nombre varchar(120),
        permanente boolean NOT NULL DEFAULT true,
        latitud numeric(10,6),
        longitud numeric(10,6)
      )`);
    await query('CREATE INDEX IF NOT EXISTS finca_fuentes_id_finca_idx ON public.finca_fuentes_hidricas (id_finca)');

    // Desde cuándo la finca no tiene ganado (descanso de potreros)
    await query('ALTER TABLE public.fincas ADD COLUMN IF NOT EXISTS descanso_desde date');

    await query(`
      CREATE TABLE IF NOT EXISTS public.movimientos_hato (
        id_movimiento bigserial PRIMARY KEY,
        id_finca_origen bigint NOT NULL REFERENCES public.fincas(id_finca) ON DELETE RESTRICT,
        id_finca_destino bigint NOT NULL REFERENCES public.fincas(id_finca) ON DELETE RESTRICT,
        fecha date NOT NULL DEFAULT CURRENT_DATE,
        medio varchar(10) NOT NULL,
        epoca varchar(10) NOT NULL,
        total_reses integer NOT NULL,
        total_ua numeric(10,2) NOT NULL,
        distancia_recta_km numeric(10,2) NOT NULL,
        distancia_km numeric(10,2) NOT NULL,
        horas numeric(10,2) NOT NULL,
        jornadas integer,
        viajes integer,
        puntaje numeric(5,1),
        costo_transporte numeric(12,2),
        notas varchar(1000),
        creado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now()
      )`);
    await query(`
      CREATE TABLE IF NOT EXISTS public.movimiento_reses (
        id_movimiento bigint NOT NULL REFERENCES public.movimientos_hato(id_movimiento) ON DELETE CASCADE,
        id_res bigint NOT NULL REFERENCES public.reses(id_res) ON DELETE CASCADE,
        peso numeric(8,2),
        PRIMARY KEY (id_movimiento, id_res)
      )`);
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar las tablas de manejo de hato:', error.message);
  }
};

/** Menú "Pastos" bajo Configuración (catálogo, solo superadmin). */
export const ensureMenuPastos = async () => {
  try {
    const padre = await query(
      `SELECT id FROM public.menus WHERE ruta = '/configuracion' AND padre_id IS NULL ORDER BY id LIMIT 1`
    );
    if (padre.rowCount === 0) return;
    const menu = await asegurarMenu({ nombre: 'Pastos', ruta: '/pastos', icono: '🌿', padreId: padre.rows[0].id });
    const rol = await query(`SELECT idrol FROM public.catalogo_rol WHERE LOWER(codigo) = 'superadmin' LIMIT 1`);
    if (rol.rowCount === 0) return;
    await query(
      `INSERT INTO public.rol_menu_permiso (rol_id, menu_id, permiso_id)
       SELECT $1, $2::bigint, p.id FROM public.permisos p
       WHERE NOT EXISTS (
         SELECT 1 FROM public.rol_menu_permiso x
         WHERE x.rol_id = $1 AND x.menu_id = $2::bigint AND x.permiso_id = p.id
       )`,
      [rol.rows[0].idrol, menu.id]
    );
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar el menú de Pastos:', error.message);
  }
};

/**
 * Cuotas (v2): configuración por capítulo con vigencia y pagos como abonos.
 * Migra una sola vez los pagos de public.cuotas_asociados (id_cuota_legacy).
 */
export const ensureTablasCuotas = async () => {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS public.cuota_config (
        id serial PRIMARY KEY,
        id_capitulo bigint NOT NULL REFERENCES public.capitulo(id_capitulo) ON DELETE RESTRICT,
        vigente_desde date NOT NULL,
        monto_mensual numeric(10,2) NOT NULL CHECK (monto_mensual > 0),
        dia_vencimiento smallint NOT NULL DEFAULT 10 CHECK (dia_vencimiento BETWEEN 1 AND 28),
        mora_tipo varchar(12) NOT NULL DEFAULT 'ninguno' CHECK (mora_tipo IN ('ninguno', 'fijo', 'porcentaje')),
        mora_valor numeric(10,2) NOT NULL DEFAULT 0 CHECK (mora_valor >= 0),
        dias_gracia integer NOT NULL DEFAULT 0 CHECK (dias_gracia BETWEEN 0 AND 90),
        creado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now(),
        UNIQUE (id_capitulo, vigente_desde)
      )`);

    await query(`
      CREATE TABLE IF NOT EXISTS public.cuota_pagos (
        id_pago bigserial PRIMARY KEY,
        id_usuario bigint NOT NULL REFERENCES public.usuarios("idUsuario") ON DELETE RESTRICT,
        id_capitulo bigint NOT NULL REFERENCES public.capitulo(id_capitulo) ON DELETE RESTRICT,
        monto numeric(12,2) NOT NULL CHECK (monto > 0),
        fecha_pago date NOT NULL DEFAULT CURRENT_DATE,
        metodo varchar(30) NOT NULL,
        referencia varchar(100),
        comprobante text,
        comprobante_tipo varchar(60),
        canal varchar(12) NOT NULL DEFAULT 'manual' CHECK (canal IN ('manual', 'tesoreria', 'pasarela')),
        estado varchar(15) NOT NULL DEFAULT 'por_verificar' CHECK (estado IN ('por_verificar', 'aprobado', 'rechazado', 'anulado')),
        motivo_rechazo varchar(300),
        observaciones varchar(1000),
        creado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now(),
        revisado_por bigint,
        revisado_en timestamptz,
        id_cuota_legacy bigint UNIQUE
      )`);
    await query('CREATE INDEX IF NOT EXISTS cuota_pagos_usuario_idx ON public.cuota_pagos (id_usuario, id_capitulo, estado)');
    await query('CREATE INDEX IF NOT EXISTS cuota_pagos_estado_idx ON public.cuota_pagos (id_capitulo, estado)');
    // Monto que reportó el asociado cuando el tesorero lo corrige al aprobar (null = sin corrección)
    await query('ALTER TABLE public.cuota_pagos ADD COLUMN IF NOT EXISTS monto_reportado numeric(12,2)');
    // Años futuros que ve el asociado en sus cuotas (0 = solo el año en curso)
    await query('ALTER TABLE public.cuota_config ADD COLUMN IF NOT EXISTS anios_visibles smallint NOT NULL DEFAULT 1');

    // Migración única de los pagos del esquema anterior (un registro por mes)
    const legacy = await query(`SELECT to_regclass('public.cuotas_asociados') AS t`);
    if (legacy.rows[0].t) {
      const mig = await query(`
        INSERT INTO public.cuota_pagos
          (id_usuario, id_capitulo, monto, fecha_pago, metodo, referencia, canal, estado,
           observaciones, creado_por, creado_en, revisado_en, id_cuota_legacy)
        SELECT ca.id_usuario, ca.id_capitulo, ca.monto, ca.fecha_pago, ca.metodo_pago, ca.referencia_pago, 'manual',
               CASE WHEN ca.estado = 'anulado' THEN 'anulado' WHEN ca.estado = 'pendiente' THEN 'por_verificar' ELSE 'aprobado' END,
               CONCAT_WS(' · ', NULLIF(ca.observaciones, ''), 'Migrado: período ' || ca.mes_periodo || '/' || ca.anio_periodo),
               ca.creado_por, ca.fecha_creacion, ca.fecha_creacion, ca.id_cuota
        FROM public.cuotas_asociados ca
        WHERE ca.monto > 0
          AND NOT EXISTS (SELECT 1 FROM public.cuota_pagos p WHERE p.id_cuota_legacy = ca.id_cuota)`);
      if (mig.rowCount > 0) console.log(`[DB Init] ✅ ${mig.rowCount} pago(s) de cuotas migrados al nuevo esquema.`);
    }
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar las tablas de cuotas:', error.message);
  }
};

/**
 * Menús de cuotas:
 *  - "Mis Cuotas" (raíz): asociado (ver, crear) y superadmin.
 *  - "Tesorería" (raíz): tesorero y superadmin (todos los permisos).
 */
export const ensureMenusCuotas = async () => {
  try {
    const permisos = await query('SELECT id, LOWER(codigo) AS codigo FROM public.permisos');
    const idPermiso = Object.fromEntries(permisos.rows.map(p => [p.codigo, p.id]));
    const roles = await query('SELECT idrol, LOWER(codigo) AS codigo FROM public.catalogo_rol');
    const idRol = Object.fromEntries(roles.rows.map(r => [r.codigo, r.idrol]));

    const otorgar = async (menuId, codigoRol, codigosPermiso) => {
      const rolId = idRol[codigoRol];
      if (!rolId) return;
      for (const cp of codigosPermiso) {
        if (!idPermiso[cp]) continue;
        await query(
          `INSERT INTO public.rol_menu_permiso (rol_id, menu_id, permiso_id)
           SELECT $1, $2::bigint, $3
           WHERE NOT EXISTS (SELECT 1 FROM public.rol_menu_permiso WHERE rol_id = $1 AND menu_id = $2::bigint AND permiso_id = $3)`,
          [rolId, menuId, idPermiso[cp]]
        );
      }
    };

    const misCuotas = await asegurarMenu({ nombre: 'Mis Cuotas', ruta: '/mis-cuotas', icono: '💳', padreId: null });
    if (misCuotas.nuevo) {
      await otorgar(misCuotas.id, 'aso', ['ver', 'crear']);
    }
    // Las cuotas solo se aplican a los asociados: el menú "Mis Cuotas" es solo del rol asociado
    // (los demás roles —superadmin, tesorero, administrador— gestionan cuotas desde Tesorería).
    await query(
      `DELETE FROM public.rol_menu_permiso rmp
       USING public.catalogo_rol cr
       WHERE rmp.rol_id = cr.idrol AND rmp.menu_id = $1::bigint AND LOWER(cr.codigo) NOT IN ('aso', 'asociado')`,
      [misCuotas.id]
    );
    const tesoreria = await asegurarMenu({ nombre: 'Tesorería', ruta: '/tesoreria', icono: '🏦', padreId: null });
    if (tesoreria.nuevo) {
      await otorgar(tesoreria.id, 'tes', ['ver', 'crear', 'editar', 'eliminar']);
      await otorgar(tesoreria.id, 'superadmin', ['ver', 'crear', 'editar', 'eliminar']);
    }
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar los menús de cuotas:', error.message);
  }
};

/**
 * Registro de consentimientos (Ley 81): cada aceptación del aviso de privacidad
 * con su versión, fecha, IP y navegador; y su revocación.
 */
export const ensureTablaConsentimientos = async () => {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS public.consentimientos (
        id bigserial PRIMARY KEY,
        id_usuario bigint NOT NULL REFERENCES public.usuarios("idUsuario") ON DELETE CASCADE,
        tipo varchar(30) NOT NULL DEFAULT 'privacidad',
        version varchar(20) NOT NULL,
        aceptado_en timestamptz NOT NULL DEFAULT now(),
        ip varchar(64),
        user_agent varchar(300),
        revocado_en timestamptz
      )`);
    await query('CREATE INDEX IF NOT EXISTS consentimientos_usuario_idx ON public.consentimientos (id_usuario, tipo, version)');
    // Aviso + términos de uso: versión combinada («2026-12-v2+t1») y firma (nombre completo escrito por el usuario)
    await query('ALTER TABLE public.consentimientos ALTER COLUMN version TYPE varchar(40)');
    await query('ALTER TABLE public.consentimientos ADD COLUMN IF NOT EXISTS firma varchar(150)');
    // Quién anuló una aceptación (null = la revocó el propio usuario) y por qué
    await query('ALTER TABLE public.consentimientos ADD COLUMN IF NOT EXISTS anulado_por bigint');
    await query('ALTER TABLE public.consentimientos ADD COLUMN IF NOT EXISTS motivo_anulacion varchar(200)');
    // Términos y condiciones de uso: versiones editables (borrador → publicada → archivada)
    await query(`
      CREATE TABLE IF NOT EXISTS public.terminos_versiones (
        id serial PRIMARY KEY,
        version varchar(20) NOT NULL UNIQUE,
        titulo varchar(150) NOT NULL,
        introduccion text NOT NULL,
        secciones jsonb NOT NULL,
        estado varchar(12) NOT NULL DEFAULT 'borrador' CHECK (estado IN ('borrador', 'publicada', 'archivada')),
        creado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now(),
        editado_en timestamptz,
        publicado_por bigint,
        publicado_en timestamptz
      )`);
    // Primera vez: el texto del código como t1 publicada (mismo número: nadie vuelve a aceptar por esto)
    const hayTerminos = await query('SELECT 1 FROM public.terminos_versiones LIMIT 1');
    if (!hayTerminos.rowCount) {
      const t = terminosBase();
      await query(
        `INSERT INTO public.terminos_versiones (version, titulo, introduccion, secciones, estado, publicado_en)
         VALUES ($1, $2, $3, $4::jsonb, 'publicada', $5::date)`,
        [t.version, t.titulo, t.introduccion, JSON.stringify(t.secciones), t.fecha]);
    }
    // Parámetros por capítulo (clave → valor); se declaran en helpers/parametros.helper.js
    await query(`
      CREATE TABLE IF NOT EXISTS public.capitulo_parametros (
        id_capitulo bigint NOT NULL,
        clave varchar(60) NOT NULL,
        valor text NOT NULL,
        actualizado_por bigint,
        actualizado_en timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (id_capitulo, clave)
      )`);
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar la tabla de consentimientos:', error.message);
  }
};

/**
 * fincas.id_corregimiento se guarda por NOMBRE (como provincia y distrito):
 * no hay catálogo de corregimientos y la geocodificación devuelve nombres.
 * Función aparte para que un fallo no salte otras inicializaciones.
 */
export const ensureCorregimientoTexto = async () => {
  try {
    const r = await query(
      `SELECT data_type FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'fincas' AND column_name = 'id_corregimiento'`
    );
    const tipo = r.rows[0]?.data_type;
    if (!tipo || tipo === 'text') return;
    await query('ALTER TABLE public.fincas ALTER COLUMN id_corregimiento TYPE TEXT USING id_corregimiento::TEXT');
    console.log(`[DB Init] ✅ fincas.id_corregimiento convertido de ${tipo} a text.`);
  } catch (error) {
    console.error('[DB Init] ❌ No se pudo convertir fincas.id_corregimiento a texto:', error.message);
  }
};

/** Recibo PDF (base64) de cada pago aprobado, para el historial del asociado. */
export const ensureReciboPagos = async () => {
  try {
    await query('ALTER TABLE public.cuota_pagos ADD COLUMN IF NOT EXISTS recibo TEXT');
    await query('ALTER TABLE public.cuota_pagos ADD COLUMN IF NOT EXISTS recibo_generado_en TIMESTAMPTZ');
  } catch (error) {
    console.error('[DB Init] ❌ No se pudo agregar el recibo a cuota_pagos:', error.message);
  }
};

/**
 * Potreros: divisiones de la finca, cada uno con un tipo de pasto, sus
 * hectáreas y (opcional) su polígono dibujado dentro de la finca.
 * finca_pastos queda como el resumen por tipo de pasto (lo usa "Mover hato").
 * Migración: las fincas que tenían pastos y aún no tienen potreros reciben
 * un potrero por cada tipo de pasto.
 */
export const ensurePotreros = async () => {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS public.potreros (
        id_potrero bigserial PRIMARY KEY,
        id_finca bigint NOT NULL REFERENCES public.fincas(id_finca) ON DELETE CASCADE,
        nombre varchar(80) NOT NULL,
        id_pasto integer NOT NULL REFERENCES public.cat_pasto(id) ON DELETE RESTRICT,
        hectareas numeric(10,2) NOT NULL CHECK (hectareas > 0),
        poligono json,
        creado_en timestamptz NOT NULL DEFAULT now(),
        actualizado_en timestamptz NOT NULL DEFAULT now()
      )`);
    await query('CREATE INDEX IF NOT EXISTS potreros_id_finca_idx ON public.potreros (id_finca)');
    // Color de resalte en los mapas (#rrggbb); null = color automático
    await query('ALTER TABLE public.potreros ADD COLUMN IF NOT EXISTS color varchar(7)');
    await query('CREATE UNIQUE INDEX IF NOT EXISTS potreros_finca_nombre_uq ON public.potreros (id_finca, lower(nombre))');
    const r = await query(`
      INSERT INTO public.potreros (id_finca, nombre, id_pasto, hectareas)
      SELECT fp.id_finca, left('Potrero ' || cp.nombre, 80), fp.id_pasto, fp.hectareas
      FROM public.finca_pastos fp
      JOIN public.cat_pasto cp ON cp.id = fp.id_pasto
      WHERE NOT EXISTS (SELECT 1 FROM public.potreros p WHERE p.id_finca = fp.id_finca)`);
    if (r.rowCount) console.log(`[DB Init] ✅ ${r.rowCount} potrero(s) creados a partir de los pastos de las fincas.`);
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar la tabla de potreros:', error.message);
  }
};

/**
 * Historial de ocupación de cada potrero (entradas y salidas de ganado).
 * Un potrero tiene a lo sumo una ocupación abierta (fecha_salida NULL);
 * el descanso cuenta desde la última fecha de salida.
 */
export const ensureOcupacionesPotrero = async () => {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS public.potrero_ocupaciones (
        id bigserial PRIMARY KEY,
        id_potrero bigint NOT NULL REFERENCES public.potreros(id_potrero) ON DELETE CASCADE,
        fecha_entrada date NOT NULL,
        fecha_salida date,
        reses integer CHECK (reses IS NULL OR reses > 0),
        creado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now(),
        CHECK (fecha_salida IS NULL OR fecha_salida >= fecha_entrada)
      )`);
    await query('CREATE INDEX IF NOT EXISTS potrero_ocupaciones_potrero_idx ON public.potrero_ocupaciones (id_potrero, fecha_entrada DESC)');
    await query('CREATE UNIQUE INDEX IF NOT EXISTS potrero_ocupaciones_abierta_uq ON public.potrero_ocupaciones (id_potrero) WHERE fecha_salida IS NULL');
    // Movimientos entre potreros: potrero de origen (si todas salieron del mismo) y de destino
    await query('ALTER TABLE public.movimientos_hato ADD COLUMN IF NOT EXISTS id_potrero_origen bigint REFERENCES public.potreros(id_potrero) ON DELETE SET NULL');
    await query('ALTER TABLE public.movimientos_hato ADD COLUMN IF NOT EXISTS id_potrero_destino bigint REFERENCES public.potreros(id_potrero) ON DELETE SET NULL');
    await query('ALTER TABLE public.movimiento_reses ADD COLUMN IF NOT EXISTS id_potrero_origen bigint REFERENCES public.potreros(id_potrero) ON DELETE SET NULL');
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar el historial de potreros:', error.message);
  }
};

/**
 * Gastos compartidos: una compra (alimento, vacuna, transporte...) repartida
 * entre varias reses. Cada parte queda en res_gastos enlazada por id_compra;
 * anular la compra borra todas sus partes de una vez.
 * También: potrero de cada res (opcional, dentro de su finca).
 */
export const ensureGastosCompartidos = async () => {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS public.gastos_compartidos (
        id_compra bigserial PRIMARY KEY,
        fecha date NOT NULL,
        tipo varchar(40) NOT NULL,
        descripcion varchar(200),
        cantidad numeric(12,2),
        unidad varchar(20),
        monto_total numeric(12,2) NOT NULL CHECK (monto_total > 0),
        proveedor varchar(120),
        notas varchar(1000),
        metodo varchar(10) NOT NULL CHECK (metodo IN ('iguales', 'peso', 'ua')),
        total_reses integer NOT NULL,
        origen varchar(20) NOT NULL DEFAULT 'manual',
        id_movimiento bigint REFERENCES public.movimientos_hato(id_movimiento) ON DELETE SET NULL,
        estado varchar(10) NOT NULL DEFAULT 'activa' CHECK (estado IN ('activa', 'anulada')),
        motivo_anulacion varchar(300),
        anulado_por bigint,
        anulado_en timestamptz,
        creado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now()
      )`);
    await query('CREATE INDEX IF NOT EXISTS gastos_compartidos_creado_por_idx ON public.gastos_compartidos (creado_por, fecha DESC)');
    await query('ALTER TABLE public.res_gastos ADD COLUMN IF NOT EXISTS id_compra bigint REFERENCES public.gastos_compartidos(id_compra) ON DELETE SET NULL');
    await query('CREATE INDEX IF NOT EXISTS res_gastos_id_compra_idx ON public.res_gastos (id_compra)');
    await query('ALTER TABLE public.reses ADD COLUMN IF NOT EXISTS id_potrero bigint REFERENCES public.potreros(id_potrero) ON DELETE SET NULL');
    await query('CREATE INDEX IF NOT EXISTS reses_id_potrero_idx ON public.reses (id_potrero)');
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar los gastos compartidos:', error.message);
  }
};

/**
 * Ventas de reses: documento de venta (comprador externo o asociado), con
 * detalle por res. A un asociado la res se le transfiere (pasa a ser su dueño);
 * a un externo la res queda "vendida". También:
 *  - reses.precio_compra (reses que llegaron compradas, para la ganancia);
 *  - res_gastos.id_propietario: dueño al momento del gasto, para que el
 *    comprador no vea los costos del vendedor (se llena solo con un trigger).
 */
export const ensureVentas = async () => {
  try {
    await query('ALTER TABLE public.reses ADD COLUMN IF NOT EXISTS precio_compra numeric(12,2) CHECK (precio_compra IS NULL OR precio_compra >= 0)');

    await query('ALTER TABLE public.res_gastos ADD COLUMN IF NOT EXISTS id_propietario bigint');
    await query(`UPDATE public.res_gastos g SET id_propietario = r.id_propietario
                 FROM public.reses r WHERE r.id_res = g.id_res AND g.id_propietario IS NULL`);
    await query(`
      CREATE OR REPLACE FUNCTION public.res_gastos_dueno() RETURNS trigger AS $$
      BEGIN
        IF NEW.id_propietario IS NULL THEN
          SELECT id_propietario INTO NEW.id_propietario FROM public.reses WHERE id_res = NEW.id_res;
        END IF;
        RETURN NEW;
      END $$ LANGUAGE plpgsql`);
    await query('DROP TRIGGER IF EXISTS res_gastos_dueno_trg ON public.res_gastos');
    await query('CREATE TRIGGER res_gastos_dueno_trg BEFORE INSERT ON public.res_gastos FOR EACH ROW EXECUTE FUNCTION public.res_gastos_dueno()');

    await query(`
      CREATE TABLE IF NOT EXISTS public.ventas (
        id_venta bigserial PRIMARY KEY,
        fecha date NOT NULL,
        id_vendedor bigint NOT NULL,
        comprador_tipo varchar(10) NOT NULL CHECK (comprador_tipo IN ('externo', 'asociado')),
        id_comprador bigint,
        comprador_nombre varchar(160) NOT NULL,
        comprador_documento varchar(40),
        comprador_telefono varchar(30),
        modalidad varchar(10) NOT NULL CHECK (modalidad IN ('kg', 'cabeza')),
        precio_kg numeric(10,4),
        total_reses integer NOT NULL,
        total_kg numeric(12,2),
        total_bruto numeric(12,2) NOT NULL,
        gastos jsonb NOT NULL DEFAULT '[]',
        total_gastos numeric(12,2) NOT NULL DEFAULT 0,
        total_neto numeric(12,2) NOT NULL,
        forma_pago varchar(10) NOT NULL CHECK (forma_pago IN ('contado', 'credito')),
        fecha_vencimiento date,
        saldo numeric(12,2) NOT NULL DEFAULT 0,
        guia_movilizacion varchar(60),
        notas varchar(1000),
        estado varchar(10) NOT NULL DEFAULT 'activa' CHECK (estado IN ('activa', 'anulada')),
        motivo_anulacion varchar(300),
        anulado_por bigint,
        anulado_en timestamptz,
        creado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now()
      )`);
    await query('CREATE INDEX IF NOT EXISTS ventas_vendedor_idx ON public.ventas (id_vendedor, fecha DESC)');
    await query('CREATE INDEX IF NOT EXISTS ventas_comprador_idx ON public.ventas (id_comprador)');
    await query(`
      CREATE TABLE IF NOT EXISTS public.venta_reses (
        id_venta bigint NOT NULL REFERENCES public.ventas(id_venta) ON DELETE CASCADE,
        id_res bigint NOT NULL REFERENCES public.reses(id_res) ON DELETE CASCADE,
        peso_venta numeric(8,2),
        precio numeric(12,2) NOT NULL,
        gasto numeric(12,2) NOT NULL DEFAULT 0,
        neto numeric(12,2) NOT NULL,
        estado_anterior varchar(20) NOT NULL,
        id_propietario_anterior bigint,
        fecha_baja_anterior date,
        motivo_baja_anterior varchar(300),
        PRIMARY KEY (id_venta, id_res)
      )`);
    await query('CREATE INDEX IF NOT EXISTS venta_reses_res_idx ON public.venta_reses (id_res)');
    // Costo de la res al venderla (para la ganancia): precio de compra y gastos acumulados del vendedor
    await query('ALTER TABLE public.venta_reses ADD COLUMN IF NOT EXISTS precio_compra numeric(12,2)');
    await query('ALTER TABLE public.venta_reses ADD COLUMN IF NOT EXISTS gastos_previos numeric(12,2) NOT NULL DEFAULT 0');
    // Datos de la res antes de transferirla (para restaurarlos al anular)
    await query('ALTER TABLE public.venta_reses ADD COLUMN IF NOT EXISTS origen_anterior varchar(20)');
    await query('ALTER TABLE public.venta_reses ADD COLUMN IF NOT EXISTS fecha_ingreso_anterior date');
    // Reses ya transferidas antes de este cambio: para el comprador son "compradas" al precio de la venta
    await query(`
      UPDATE public.reses r SET origen = 'comprada', precio_compra = vr.precio, fecha_ingreso = v.fecha
      FROM public.venta_reses vr JOIN public.ventas v ON v.id_venta = vr.id_venta
      WHERE vr.id_res = r.id_res AND v.estado = 'activa' AND v.comprador_tipo = 'asociado'
        AND r.id_propietario = v.id_comprador AND vr.origen_anterior IS NULL
        AND (r.origen IS DISTINCT FROM 'comprada' OR r.precio_compra IS DISTINCT FROM vr.precio)`);
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar las ventas:', error.message);
  }
};

/**
 * Producción y venta de productos de la finca (huevos, leche, cosechas):
 *  - produccion_registros: lo producido (suma a finca_productos.stock).
 *  - ventas.tipo 'productos' con detalle en venta_productos (descuenta stock).
 */
export const ensureVentaProductos = async () => {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS public.produccion_registros (
        id bigserial PRIMARY KEY,
        id_finca_producto integer NOT NULL REFERENCES public.finca_productos(id) ON DELETE CASCADE,
        fecha date NOT NULL,
        cantidad numeric(12,2) NOT NULL CHECK (cantidad > 0),
        notas varchar(500),
        creado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now()
      )`);
    await query('CREATE INDEX IF NOT EXISTS produccion_registros_fp_idx ON public.produccion_registros (id_finca_producto, fecha DESC)');
    // Datos de prueba (generados desde el reporte): no suman a la existencia y se borran en bloque
    await query('ALTER TABLE public.produccion_registros ADD COLUMN IF NOT EXISTS demo boolean NOT NULL DEFAULT false');
    // Reses de prueba (generadas desde el reporte de ganadería), para borrarlas en bloque
    await query('ALTER TABLE public.reses ADD COLUMN IF NOT EXISTS demo boolean NOT NULL DEFAULT false');

    await query("ALTER TABLE public.ventas ADD COLUMN IF NOT EXISTS tipo varchar(10) NOT NULL DEFAULT 'reses'");
    await query('ALTER TABLE public.ventas ADD COLUMN IF NOT EXISTS id_finca bigint');
    await query('ALTER TABLE public.ventas DROP CONSTRAINT IF EXISTS ventas_modalidad_check');
    await query("ALTER TABLE public.ventas ADD CONSTRAINT ventas_modalidad_check CHECK (modalidad IN ('kg', 'cabeza', 'unidad'))");
    await query(`
      CREATE TABLE IF NOT EXISTS public.venta_productos (
        id_venta bigint NOT NULL REFERENCES public.ventas(id_venta) ON DELETE CASCADE,
        id_finca_producto integer NOT NULL REFERENCES public.finca_productos(id) ON DELETE RESTRICT,
        producto varchar(160) NOT NULL,
        unidad varchar(30),
        cantidad numeric(12,2) NOT NULL CHECK (cantidad > 0),
        precio_unitario numeric(12,4) NOT NULL,
        total numeric(12,2) NOT NULL,
        gasto numeric(12,2) NOT NULL DEFAULT 0,
        neto numeric(12,2) NOT NULL,
        PRIMARY KEY (id_venta, id_finca_producto)
      )`);
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar la venta de productos:', error.message);
  }
};

/**
 * Ordeño por turno y salidas sin venta de lo producido (terneros o animales, casa,
 * pérdida). Las salidas descuentan la existencia igual que una venta.
 */
export const ensureProduccionSalidas = async () => {
  try {
    await query("ALTER TABLE public.produccion_registros ADD COLUMN IF NOT EXISTS turno varchar(6) CHECK (turno IN ('manana', 'tarde'))");
    await query(`
      CREATE TABLE IF NOT EXISTS public.produccion_salidas (
        id bigserial PRIMARY KEY,
        id_finca_producto integer NOT NULL REFERENCES public.finca_productos(id) ON DELETE CASCADE,
        fecha date NOT NULL,
        destino varchar(10) NOT NULL CHECK (destino IN ('animales', 'casa', 'perdida', 'otro')),
        cantidad numeric(12,2) NOT NULL CHECK (cantidad > 0),
        notas varchar(500),
        creado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now()
      )`);
    await query('CREATE INDEX IF NOT EXISTS produccion_salidas_fp_idx ON public.produccion_salidas (id_finca_producto, fecha DESC)');
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar las salidas de producción:', error.message);
  }
};

/**
 * Entregas de leche a una planta o quesera, que paga después.
 *  - Al entregar, la leche sale de la existencia (id_venta NULL = por cobrar).
 *  - Al llegar el pago, las entregas del período quedan unidas a una sola venta;
 *    ventas.liquidacion guarda el período y lo entregado frente a lo pagado.
 */
export const ensureProduccionEntregas = async () => {
  try {
    await query('ALTER TABLE public.ventas ADD COLUMN IF NOT EXISTS liquidacion jsonb');
    await query(`
      CREATE TABLE IF NOT EXISTS public.produccion_entregas (
        id bigserial PRIMARY KEY,
        id_finca_producto integer NOT NULL REFERENCES public.finca_productos(id) ON DELETE CASCADE,
        fecha date NOT NULL,
        comprador varchar(160) NOT NULL,
        cantidad numeric(12,2) NOT NULL CHECK (cantidad > 0),
        notas varchar(500),
        id_venta bigint REFERENCES public.ventas(id_venta) ON DELETE SET NULL,
        creado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now()
      )`);
    await query('CREATE INDEX IF NOT EXISTS produccion_entregas_fp_idx ON public.produccion_entregas (id_finca_producto, fecha DESC)');
    await query('CREATE INDEX IF NOT EXISTS produccion_entregas_venta_idx ON public.produccion_entregas (id_venta) WHERE id_venta IS NOT NULL');
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar las entregas de producción:', error.message);
  }
};

/**
 * Gastos de producción por ciclo (siembra o período) de cada producto de la finca.
 *  - produccion_ciclos: un solo ciclo abierto por producto.
 *  - produccion_gastos: los gastos del ciclo; "grupo" une las partes de un gasto
 *    repartido entre varios productos; "anios" es entre cuántas cosechas (ciclos) se
 *    reparte el costo, para la siembra de cultivos de varios años.
 */
export const ensureProduccionGastos = async () => {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS public.produccion_ciclos (
        id_ciclo bigserial PRIMARY KEY,
        id_finca_producto integer NOT NULL REFERENCES public.finca_productos(id) ON DELETE CASCADE,
        nombre varchar(80),
        desde date NOT NULL,
        hasta date,
        estado varchar(10) NOT NULL DEFAULT 'abierto' CHECK (estado IN ('abierto', 'cerrado')),
        cerrado_en timestamptz,
        creado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now(),
        CHECK (hasta IS NULL OR hasta >= desde)
      )`);
    // Cuánto espera cosechar: evita un costo por unidad exagerado al empezar la cosecha
    await query('ALTER TABLE public.produccion_ciclos ADD COLUMN IF NOT EXISTS cosecha_esperada numeric(12,2) CHECK (cosecha_esperada IS NULL OR cosecha_esperada > 0)');
    // Al cerrar un ciclo, su cosecha queda marcada: otro ciclo abierto el mismo día no se la lleva
    await query('ALTER TABLE public.produccion_registros ADD COLUMN IF NOT EXISTS id_ciclo bigint REFERENCES public.produccion_ciclos(id_ciclo) ON DELETE SET NULL');
    await query('CREATE INDEX IF NOT EXISTS produccion_ciclos_fp_idx ON public.produccion_ciclos (id_finca_producto)');
    await query("CREATE UNIQUE INDEX IF NOT EXISTS produccion_ciclos_abierto_idx ON public.produccion_ciclos (id_finca_producto) WHERE estado = 'abierto'");
    await query(`
      CREATE TABLE IF NOT EXISTS public.produccion_gastos (
        id_gasto bigserial PRIMARY KEY,
        id_ciclo bigint NOT NULL REFERENCES public.produccion_ciclos(id_ciclo) ON DELETE CASCADE,
        fecha date NOT NULL,
        tipo varchar(40) NOT NULL,
        descripcion varchar(200),
        cantidad numeric(12,2),
        unidad varchar(20),
        monto numeric(12,2) NOT NULL CHECK (monto > 0),
        proveedor varchar(120),
        notas varchar(1000),
        trabajo_propio boolean NOT NULL DEFAULT false,
        anios smallint NOT NULL DEFAULT 1 CHECK (anios BETWEEN 1 AND 30),
        grupo uuid,
        monto_total numeric(12,2),
        creado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now(),
        actualizado_en timestamptz NOT NULL DEFAULT now()
      )`);
    await query('CREATE INDEX IF NOT EXISTS produccion_gastos_ciclo_idx ON public.produccion_gastos (id_ciclo, fecha DESC)');
    await query('CREATE INDEX IF NOT EXISTS produccion_gastos_grupo_idx ON public.produccion_gastos (grupo) WHERE grupo IS NOT NULL');
    // Hectáreas a las que se aplicó el gasto (opcional)
    await query('ALTER TABLE public.produccion_gastos ADD COLUMN IF NOT EXISTS hectareas numeric(10,2) CHECK (hectareas IS NULL OR hectareas > 0)');
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar los gastos de producción:', error.message);
  }
};

/**
 * Menús "Mis Ventas" y "Mis Compras": muestran solo los datos propios del
 * asociado, así que son exclusivos del rol asociado (con los permisos que ese
 * rol tiene en Mis Reses). A cualquier otro rol se le quitan.
 */
export const ensureMenuVentas = async () => {
  try {
    const menuVentas = await asegurarMenu({ nombre: 'Mis Ventas', ruta: '/mis-ventas', icono: '💰', padreId: null });
    const menuCompras = await asegurarMenu({ nombre: 'Mis Compras', ruta: '/mis-compras', icono: '🛒', padreId: null });
    for (const menu of [menuVentas, menuCompras]) {
      await query(
        `INSERT INTO public.rol_menu_permiso (rol_id, menu_id, permiso_id)
         SELECT DISTINCT x.rol_id, $1::bigint, x.permiso_id
         FROM public.rol_menu_permiso x
         JOIN public.menus m ON m.id = x.menu_id
         JOIN public.catalogo_rol cr ON cr.idrol = x.rol_id
         WHERE m.ruta = '/mis-reses' AND LOWER(cr.codigo) IN ('aso', 'asociado')
           AND NOT EXISTS (SELECT 1 FROM public.rol_menu_permiso y WHERE y.menu_id = $1::bigint AND y.rol_id = x.rol_id AND y.permiso_id = x.permiso_id)`,
        [menu.id]
      );
      await query(
        `DELETE FROM public.rol_menu_permiso rmp
         USING public.catalogo_rol cr
         WHERE rmp.rol_id = cr.idrol AND rmp.menu_id = $1::bigint AND LOWER(cr.codigo) NOT IN ('aso', 'asociado')`,
        [menu.id]
      );
    }
    // Ventas de reses ya registradas: su finca de origen (para filtrar por región)
    await query(`
      UPDATE public.ventas v SET id_finca = (
        SELECT COALESCE(
          (SELECT m.id_finca_origen FROM public.movimiento_reses mr JOIN public.movimientos_hato m ON m.id_movimiento = mr.id_movimiento
           WHERE mr.id_res = vr.id_res AND m.creado_en > v.creado_en ORDER BY m.creado_en ASC LIMIT 1),
          r.id_finca)
        FROM public.venta_reses vr JOIN public.reses r ON r.id_res = vr.id_res
        WHERE vr.id_venta = v.id_venta LIMIT 1)
      WHERE v.tipo = 'reses' AND v.id_finca IS NULL`);
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar el menú de ventas:', error.message);
  }
};

/**
 * Sección "Reportes" (raíz) con "Producción" como primer reporte.
 * El acceso se gobierna desde Roles y Permisos (matriz rol_menu_permiso).
 * Al crearse se otorga 'ver' a administrador, tesorero y superadmin.
 * Si luego se asigna a un asociado, el reporte le muestra solo sus datos.
 */
export const ensureMenuReportes = async () => {
  try {
    const padre = await asegurarMenu({ nombre: 'Reportes', ruta: '/reportes', icono: '📈', padreId: null });
    const produccion = await asegurarMenu({ nombre: 'Producción', ruta: '/reporte-produccion', icono: '🌾', padreId: padre.id });
    if (padre.nuevo || produccion.nuevo) {
      await query(
        `INSERT INTO public.rol_menu_permiso (rol_id, menu_id, permiso_id)
         SELECT cr.idrol, m.id, p.id
         FROM public.catalogo_rol cr
         CROSS JOIN (VALUES ($1::bigint), ($2::bigint)) AS m(id)
         JOIN public.permisos p ON LOWER(p.codigo) = 'ver'
         WHERE LOWER(cr.codigo) IN ('adm', 'admin', 'tes', 'superadmin')
           AND NOT EXISTS (SELECT 1 FROM public.rol_menu_permiso x WHERE x.rol_id = cr.idrol AND x.menu_id = m.id AND x.permiso_id = p.id)`,
        [padre.id, produccion.id]
      );
    }
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar el menú de reportes:', error.message);
  }
};

/**
 * Menú Reportes > Mis Potreros (/reporte-potreros). Al crearlo se da 'ver' a
 * asociado (solo sus potreros), administrador y tesorero (los de su capítulo)
 * y superadmin (todos).
 * También se da 'ver' del menú padre Reportes a esos roles.
 */
export const ensureMenuReportePotreros = async () => {
  try {
    const padre = await asegurarMenu({ nombre: 'Reportes', ruta: '/reportes', icono: '📈', padreId: null });
    const potreros = await asegurarMenu({ nombre: 'Mis Potreros', ruta: '/reporte-potreros', icono: '🌱', padreId: padre.id });
    if (potreros.nuevo) {
      await query(
        `INSERT INTO public.rol_menu_permiso (rol_id, menu_id, permiso_id)
         SELECT cr.idrol, m.id, p.id
         FROM public.catalogo_rol cr
         CROSS JOIN (VALUES ($1::bigint), ($2::bigint)) AS m(id)
         JOIN public.permisos p ON LOWER(p.codigo) = 'ver'
         WHERE LOWER(cr.codigo) IN ('aso', 'asociado', 'adm', 'admin', 'tes', 'superadmin')
           AND NOT EXISTS (SELECT 1 FROM public.rol_menu_permiso x WHERE x.rol_id = cr.idrol AND x.menu_id = m.id AND x.permiso_id = p.id)`,
        [padre.id, potreros.id]
      );
    }
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar el menú de Mis Potreros:', error.message);
  }
};

/**
 * Menú Reportes > Producción vs gastos (/reporte-balance). Al crearlo se da 'ver'
 * a asociado (solo lo suyo, con detalle), administrador y tesorero (totales de su
 * capítulo) y superadmin (todos).
 */
export const ensureMenuReporteBalance = async () => {
  try {
    const padre = await asegurarMenu({ nombre: 'Reportes', ruta: '/reportes', icono: '📈', padreId: null });
    const balance = await asegurarMenu({ nombre: 'Producción vs gastos', ruta: '/reporte-balance', icono: '💹', padreId: padre.id });
    if (balance.nuevo) {
      await query(
        `INSERT INTO public.rol_menu_permiso (rol_id, menu_id, permiso_id)
         SELECT cr.idrol, m.id, p.id
         FROM public.catalogo_rol cr
         CROSS JOIN (VALUES ($1::bigint), ($2::bigint)) AS m(id)
         JOIN public.permisos p ON LOWER(p.codigo) = 'ver'
         WHERE LOWER(cr.codigo) IN ('aso', 'asociado', 'adm', 'admin', 'tes', 'superadmin')
           AND NOT EXISTS (SELECT 1 FROM public.rol_menu_permiso x WHERE x.rol_id = cr.idrol AND x.menu_id = m.id AND x.permiso_id = p.id)`,
        [padre.id, balance.id]
      );
    }
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar el menú de Producción vs gastos:', error.message);
  }
};

/**
 * Menú Reportes > Lechería (/reporte-lecheria): fincas y potreros con pasto apto
 * para lechería y su estado. Lo ven todos los usuarios del capítulo: al crearlo
 * se da 'ver' (y 'ver' del menú padre Reportes) a todos los roles activos.
 */
export const ensureMenuReporteLecheria = async () => {
  try {
    const padre = await asegurarMenu({ nombre: 'Reportes', ruta: '/reportes', icono: '📈', padreId: null });
    const lecheria = await asegurarMenu({ nombre: 'Lechería', ruta: '/reporte-lecheria', icono: '🥛', padreId: padre.id });
    if (lecheria.nuevo) {
      await query(
        `INSERT INTO public.rol_menu_permiso (rol_id, menu_id, permiso_id)
         SELECT cr.idrol, m.id, p.id
         FROM public.catalogo_rol cr
         CROSS JOIN (VALUES ($1::bigint), ($2::bigint)) AS m(id)
         JOIN public.permisos p ON LOWER(p.codigo) = 'ver'
         WHERE cr.activo = true
           AND NOT EXISTS (SELECT 1 FROM public.rol_menu_permiso x WHERE x.rol_id = cr.idrol AND x.menu_id = m.id AND x.permiso_id = p.id)`,
        [padre.id, lecheria.id]
      );
    }
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar el menú de Lechería:', error.message);
  }
};

/**
 * Anuncios (cinta del dashboard): tabla de anuncios por capítulo, anuncios
 * ocultados por cada usuario y menú "Anuncios" (/anuncios). Al crear el menú
 * se da 'ver' y 'crear' a asociado, administrador, tesorero y superadmin.
 */
export const ensureAnuncios = async () => {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS public.anuncios (
        id bigserial PRIMARY KEY,
        id_capitulo bigint,
        mensaje varchar(200) NOT NULL,
        tipo varchar(12) NOT NULL DEFAULT 'info' CHECK (tipo IN ('info', 'aviso', 'urgente', 'celebracion', 'votacion')),
        enlace varchar(300),
        inicio timestamptz NOT NULL DEFAULT now(),
        fin timestamptz NOT NULL,
        creado_por bigint NOT NULL,
        rol_codigo varchar(30),
        creado_en timestamptz NOT NULL DEFAULT now(),
        desactivado_en timestamptz,
        desactivado_por bigint,
        CHECK (fin > inicio)
      )`);
    await query('CREATE INDEX IF NOT EXISTS anuncios_capitulo_vigentes_idx ON public.anuncios (id_capitulo, fin) WHERE desactivado_en IS NULL');
    await query('CREATE INDEX IF NOT EXISTS anuncios_creado_por_idx ON public.anuncios (creado_por, creado_en DESC)');
    await query('ALTER TABLE public.anuncios ADD COLUMN IF NOT EXISTS editado_en timestamptz');
    // Votaciones: tipo 'votacion' con sus opciones (arreglo de textos) y un voto por asociado (secreto: nunca se muestra quién votó qué)
    const chk = await query(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'anuncios_tipo_check'`);
    if (!chk.rowCount || !chk.rows[0].def.includes('votacion')) {
      await query('ALTER TABLE public.anuncios DROP CONSTRAINT IF EXISTS anuncios_tipo_check');
      await query(`ALTER TABLE public.anuncios ADD CONSTRAINT anuncios_tipo_check CHECK (tipo IN ('info', 'aviso', 'urgente', 'celebracion', 'votacion'))`);
    }
    await query('ALTER TABLE public.anuncios ADD COLUMN IF NOT EXISTS opciones jsonb');
    // Quórum de la votación: % mínimo de usuarios del capítulo que deben votar para que sea válida
    await query('ALTER TABLE public.anuncios ADD COLUMN IF NOT EXISTS quorum smallint');
    await query(`
      CREATE TABLE IF NOT EXISTS public.anuncio_votos (
        id_anuncio bigint NOT NULL REFERENCES public.anuncios(id) ON DELETE CASCADE,
        id_usuario bigint NOT NULL,
        opcion smallint NOT NULL,
        votado_en timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (id_anuncio, id_usuario)
      )`);
    await query(`
      CREATE TABLE IF NOT EXISTS public.anuncio_ocultos (
        id_anuncio bigint NOT NULL REFERENCES public.anuncios(id) ON DELETE CASCADE,
        id_usuario bigint NOT NULL,
        creado_en timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (id_anuncio, id_usuario)
      )`);
    const menu = await asegurarMenu({ nombre: 'Anuncios', ruta: '/anuncios', icono: '📢', padreId: null });
    if (menu.nuevo) {
      await query(
        `INSERT INTO public.rol_menu_permiso (rol_id, menu_id, permiso_id)
         SELECT cr.idrol, $1, p.id
         FROM public.catalogo_rol cr
         JOIN public.permisos p ON LOWER(p.codigo) IN ('ver', 'crear')
         WHERE LOWER(cr.codigo) IN ('aso', 'asociado', 'adm', 'admin', 'tes', 'superadmin')
           AND NOT EXISTS (SELECT 1 FROM public.rol_menu_permiso x WHERE x.rol_id = cr.idrol AND x.menu_id = $1 AND x.permiso_id = p.id)`,
        [menu.id]
      );
    }
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar los anuncios:', error.message);
  }
};

/**
 * Doble factor (2FA): frase de recuperación y 2FA obligatorio por usuario o por rol.
 * Al crear catalogo_rol.exige_2fa por primera vez, quedan obligatorios administración,
 * tesorería y superadmin (decisión 2026-12-06); luego se cambia por rol en Roles y Permisos.
 */
export const ensureDosFactor = async () => {
  try {
    await query('ALTER TABLE public.usuarios ADD COLUMN IF NOT EXISTS two_factor_frase_hash text');
    await query('ALTER TABLE public.usuarios ADD COLUMN IF NOT EXISTS exige_2fa boolean NOT NULL DEFAULT false');
    const existia = await query(
      `SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'catalogo_rol' AND column_name = 'exige_2fa'`
    );
    if (existia.rowCount === 0) {
      await query('ALTER TABLE public.catalogo_rol ADD COLUMN IF NOT EXISTS exige_2fa boolean NOT NULL DEFAULT false');
      await query(`UPDATE public.catalogo_rol SET exige_2fa = true WHERE LOWER(codigo) IN ('adm', 'admin', 'tes', 'superadmin')`);
      console.log('[DB Init] ✅ 2FA obligatorio marcado para administración, tesorería y superadmin.');
    }
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar el doble factor:', error.message);
  }
};

/** Menú "Política de contraseñas" bajo Configuración (solo superadmin, como Pastos). */
export const ensureMenuPoliticaPassword = async () => {
  try {
    const padre = await query(`SELECT id FROM public.menus WHERE ruta = '/configuracion' AND padre_id IS NULL ORDER BY id LIMIT 1`);
    if (padre.rowCount === 0) return;
    const menu = await asegurarMenu({ nombre: 'Política de contraseñas', ruta: '/politica-password', icono: '🛡️', padreId: padre.rows[0].id });
    if (!menu.nuevo) return;
    await query(
      `INSERT INTO public.rol_menu_permiso (rol_id, menu_id, permiso_id)
       SELECT cr.idrol, $1::bigint, p.id FROM public.catalogo_rol cr
       JOIN public.permisos p ON LOWER(p.codigo) IN ('ver', 'editar', 'actualizar')
       WHERE LOWER(cr.codigo) = 'superadmin'
         AND NOT EXISTS (SELECT 1 FROM public.rol_menu_permiso x WHERE x.rol_id = cr.idrol AND x.menu_id = $1::bigint AND x.permiso_id = p.id)`,
      [menu.id]
    );
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar el menú de la política de contraseñas:', error.message);
  }
};

/**
 * Menú "Términos y aceptaciones" bajo Configuración: versiones de los términos
 * (superadmin), aceptaciones y pendientes (superadmin y administración del capítulo).
 */
export const ensureMenuTerminos = async () => {
  try {
    const padre = await query(`SELECT id FROM public.menus WHERE ruta = '/configuracion' AND padre_id IS NULL ORDER BY id LIMIT 1`);
    if (padre.rowCount === 0) return;
    const menu = await asegurarMenu({ nombre: 'Términos y aceptaciones', ruta: '/terminos-aceptaciones', icono: '📜', padreId: padre.rows[0].id });
    if (!menu.nuevo) return;
    await query(
      `INSERT INTO public.rol_menu_permiso (rol_id, menu_id, permiso_id)
       SELECT cr.idrol, $1::bigint, p.id FROM public.catalogo_rol cr
       JOIN public.permisos p ON LOWER(p.codigo) IN ('ver', 'editar', 'actualizar')
       WHERE LOWER(cr.codigo) IN ('superadmin', 'adm', 'admin')
         AND NOT EXISTS (SELECT 1 FROM public.rol_menu_permiso x WHERE x.rol_id = cr.idrol AND x.menu_id = $1::bigint AND x.permiso_id = p.id)`,
      [menu.id]
    );
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar el menú de términos y aceptaciones:', error.message);
  }
};

/** Menú "Guía del asociado" (raíz): paso a paso para el primer ingreso; lo ven todos los roles de trabajo. */
export const ensureMenuGuia = async () => {
  try {
    const menu = await asegurarMenu({ nombre: 'Guía del asociado', ruta: '/guia', icono: '🧭', padreId: null });
    if (menu.nuevo) {
      await query(
        `INSERT INTO public.rol_menu_permiso (rol_id, menu_id, permiso_id)
         SELECT cr.idrol, $1, p.id
         FROM public.catalogo_rol cr
         JOIN public.permisos p ON LOWER(p.codigo) = 'ver'
         WHERE LOWER(cr.codigo) IN ('aso', 'asociado', 'adm', 'admin', 'tes', 'superadmin')
           AND NOT EXISTS (SELECT 1 FROM public.rol_menu_permiso x WHERE x.rol_id = cr.idrol AND x.menu_id = $1 AND x.permiso_id = p.id)`,
        [menu.id]
      );
    }
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar el menú de la guía:', error.message);
  }
};

/**
 * Alquiler de pasto: el dueño de una finca cobra a los asociados cuyas reses
 * pastan en ella.
 *  - res_estadias: dónde estuvo cada res y desde/hasta cuándo (finca, potrero y
 *    dueño). La llena sola un trigger al crear, mover, vender o dar de baja reses;
 *    el día "hasta" no cuenta (la res pasa ese día en su nuevo lugar).
 *  - alquiler_tarifas: forma de cobro y precio de cada finca; potreros.precio_alquiler
 *    permite un precio distinto por potrero (según su pasto o agua).
 *  - alquiler_cobros: cada cobro por período; su parte por res queda en
 *    res_gastos (tipo 'alquiler') enlazada por id_cobro_alquiler.
 *  - Menú "Alquiler de pasto" (/alquiler-pasto) con 'ver' para asociado,
 *    administrador, tesorero y superadmin.
 */
export const ensureAlquilerPasto = async () => {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS public.res_estadias (
        id bigserial PRIMARY KEY,
        id_res bigint NOT NULL REFERENCES public.reses(id_res) ON DELETE CASCADE,
        id_finca bigint NOT NULL REFERENCES public.fincas(id_finca) ON DELETE CASCADE,
        id_potrero bigint REFERENCES public.potreros(id_potrero) ON DELETE SET NULL,
        id_propietario bigint,
        desde date NOT NULL,
        hasta date,
        CHECK (hasta IS NULL OR hasta >= desde)
      )`);
    await query('CREATE INDEX IF NOT EXISTS res_estadias_finca_idx ON public.res_estadias (id_finca, desde)');
    await query('CREATE UNIQUE INDEX IF NOT EXISTS res_estadias_abierta_uq ON public.res_estadias (id_res) WHERE hasta IS NULL');

    await query(`
      CREATE OR REPLACE FUNCTION public.res_estadia_trg() RETURNS trigger AS $$
      DECLARE
        hoy date := (now() AT TIME ZONE 'America/Panama')::date;
        f date;
        h date;
      BEGIN
        IF TG_OP = 'UPDATE'
           AND NEW.id_finca IS NOT DISTINCT FROM OLD.id_finca
           AND NEW.id_potrero IS NOT DISTINCT FROM OLD.id_potrero
           AND NEW.id_propietario IS NOT DISTINCT FROM OLD.id_propietario
           AND NEW.estado IS NOT DISTINCT FROM OLD.estado THEN
          RETURN NEW;
        END IF;
        f := COALESCE(NULLIF(current_setting('agro.fecha_mov', true), '')::date,
                      CASE WHEN NEW.estado <> 'activa' THEN NEW.fecha_baja END,
                      CASE WHEN TG_OP = 'INSERT' THEN NEW.fecha_ingreso END,
                      hoy);
        IF f > hoy THEN f := hoy; END IF;
        UPDATE public.res_estadias SET hasta = GREATEST(desde, f)
          WHERE id_res = NEW.id_res AND hasta IS NULL
          RETURNING hasta INTO h;
        IF NEW.estado = 'activa' AND NEW.id_finca IS NOT NULL THEN
          INSERT INTO public.res_estadias (id_res, id_finca, id_potrero, id_propietario, desde)
          VALUES (NEW.id_res, NEW.id_finca, NEW.id_potrero, NEW.id_propietario, GREATEST(f, COALESCE(h, f)));
        END IF;
        RETURN NEW;
      END $$ LANGUAGE plpgsql`);
    await query('DROP TRIGGER IF EXISTS res_estadia_ins_trg ON public.reses');
    await query('CREATE TRIGGER res_estadia_ins_trg AFTER INSERT ON public.reses FOR EACH ROW EXECUTE FUNCTION public.res_estadia_trg()');
    await query('DROP TRIGGER IF EXISTS res_estadia_upd_trg ON public.reses');
    await query(`CREATE TRIGGER res_estadia_upd_trg AFTER UPDATE OF id_finca, id_potrero, id_propietario, estado ON public.reses
                 FOR EACH ROW EXECUTE FUNCTION public.res_estadia_trg()`);

    // Reses activas sin estadía abierta (las que ya existían): desde su último
    // traslado a la finca actual, su fecha de ingreso o su registro.
    await query(`
      INSERT INTO public.res_estadias (id_res, id_finca, id_potrero, id_propietario, desde)
      SELECT r.id_res, r.id_finca, r.id_potrero, r.id_propietario,
             LEAST(COALESCE(
               (SELECT MAX(m.fecha) FROM public.movimiento_reses mr
                JOIN public.movimientos_hato m ON m.id_movimiento = mr.id_movimiento
                WHERE mr.id_res = r.id_res AND m.id_finca_destino = r.id_finca),
               r.fecha_ingreso, r.creado_en::date), CURRENT_DATE)
      FROM public.reses r
      WHERE r.estado = 'activa'
        AND NOT EXISTS (SELECT 1 FROM public.res_estadias e WHERE e.id_res = r.id_res AND e.hasta IS NULL)`);

    await query(`
      CREATE TABLE IF NOT EXISTS public.alquiler_tarifas (
        id_finca bigint PRIMARY KEY REFERENCES public.fincas(id_finca) ON DELETE CASCADE,
        activo boolean NOT NULL DEFAULT true,
        modalidad varchar(15) NOT NULL CHECK (modalidad IN ('cabeza_mes', 'cabeza_dia', 'hectarea_mes', 'fijo_mes')),
        precio numeric(12,2) NOT NULL CHECK (precio >= 0),
        notas varchar(500),
        actualizado_por bigint,
        actualizado_en timestamptz NOT NULL DEFAULT now()
      )`);
    await query('ALTER TABLE public.potreros ADD COLUMN IF NOT EXISTS precio_alquiler numeric(12,2) CHECK (precio_alquiler IS NULL OR precio_alquiler >= 0)');

    await query(`
      CREATE TABLE IF NOT EXISTS public.alquiler_cobros (
        id_cobro bigserial PRIMARY KEY,
        id_finca bigint NOT NULL REFERENCES public.fincas(id_finca) ON DELETE RESTRICT,
        id_arrendador bigint NOT NULL,
        id_arrendatario bigint NOT NULL,
        desde date NOT NULL,
        hasta date NOT NULL,
        modalidad varchar(15) NOT NULL,
        precio numeric(12,2) NOT NULL,
        total_reses integer NOT NULL,
        dias_res integer NOT NULL,
        total numeric(12,2) NOT NULL CHECK (total >= 0),
        detalle jsonb NOT NULL DEFAULT '[]',
        estado varchar(10) NOT NULL DEFAULT 'pendiente' CHECK (estado IN ('pendiente', 'pagado', 'anulado')),
        notas varchar(500),
        pagado_en timestamptz,
        motivo_anulacion varchar(300),
        anulado_en timestamptz,
        creado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now(),
        CHECK (hasta >= desde)
      )`);
    await query('CREATE INDEX IF NOT EXISTS alquiler_cobros_arrendador_idx ON public.alquiler_cobros (id_arrendador, creado_en DESC)');
    await query('CREATE INDEX IF NOT EXISTS alquiler_cobros_arrendatario_idx ON public.alquiler_cobros (id_arrendatario, creado_en DESC)');
    await query('ALTER TABLE public.res_gastos ADD COLUMN IF NOT EXISTS id_cobro_alquiler bigint REFERENCES public.alquiler_cobros(id_cobro) ON DELETE SET NULL');
    await query('CREATE INDEX IF NOT EXISTS res_gastos_id_cobro_alquiler_idx ON public.res_gastos (id_cobro_alquiler)');

    const menu = await asegurarMenu({ nombre: 'Alquiler de pasto', ruta: '/alquiler-pasto', icono: '🏷️', padreId: null });
    if (menu.nuevo) {
      await query(
        `INSERT INTO public.rol_menu_permiso (rol_id, menu_id, permiso_id)
         SELECT cr.idrol, $1::bigint, p.id
         FROM public.catalogo_rol cr
         JOIN public.permisos p ON LOWER(p.codigo) = 'ver'
         WHERE LOWER(cr.codigo) IN ('aso', 'asociado', 'adm', 'admin', 'tes', 'superadmin')
           AND NOT EXISTS (SELECT 1 FROM public.rol_menu_permiso x WHERE x.rol_id = cr.idrol AND x.menu_id = $1 AND x.permiso_id = p.id)`,
        [menu.id]
      );
    }
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar el alquiler de pasto:', error.message);
  }
};

/**
 * Estados de finca y potrero (lista fija: En producción, En alquiler, En
 * descanso, En venta, Inutilizada) y foto de cada res en base64 (la foto
 * reducida ~800 px y una miniatura para las listas).
 */
export const ensureEstadosYFotos = async () => {
  try {
    await query("ALTER TABLE public.potreros ADD COLUMN IF NOT EXISTS estado varchar(20) NOT NULL DEFAULT 'En producción'");
    await query("UPDATE public.fincas SET estado = 'En producción' WHERE estado IS NULL OR TRIM(estado) = ''");
    await query("UPDATE public.fincas SET estado = 'Inutilizada' WHERE LOWER(TRIM(estado)) IN ('inactiva', 'inactivo')");
    await query('ALTER TABLE public.reses ADD COLUMN IF NOT EXISTS foto text');
    await query('ALTER TABLE public.reses ADD COLUMN IF NOT EXISTS foto_mini text');
    // Peso al nacer o al comprarla (kg)
    await query('ALTER TABLE public.reses ADD COLUMN IF NOT EXISTS peso_ingreso numeric(8,2) CHECK (peso_ingreso IS NULL OR peso_ingreso > 0)');
    // Finca: la miniatura va en fincas (las listas usan f.*); la foto completa, aparte
    await query('ALTER TABLE public.fincas ADD COLUMN IF NOT EXISTS foto_mini text');
    await query(`
      CREATE TABLE IF NOT EXISTS public.finca_fotos (
        id_finca bigint PRIMARY KEY REFERENCES public.fincas(id_finca) ON DELETE CASCADE,
        foto text NOT NULL,
        actualizado_en timestamptz NOT NULL DEFAULT now()
      )`);
    await query('ALTER TABLE public.potreros ADD COLUMN IF NOT EXISTS foto text');
    await query('ALTER TABLE public.potreros ADD COLUMN IF NOT EXISTS foto_mini text');
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar estados y fotos:', error.message);
  }
};

/**
 * Registro de moderación de los anuncios: los rechazados por la lista de
 * palabras o la IA, y los que se publicaron sin revisión de la IA (no respondió).
 * Lo ven el superadmin (todo) y la administración del capítulo (su capítulo).
 * Se borra solo a los 90 días (Ley 81: no se guardan datos más de lo necesario).
 */
export const ensureModeracion = async () => {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS public.moderacion_registros (
        id bigserial PRIMARY KEY,
        origen varchar(20) NOT NULL DEFAULT 'anuncio',
        accion varchar(20) NOT NULL,
        resultado varchar(20) NOT NULL CHECK (resultado IN ('rechazado', 'sin_ia')),
        fuente varchar(10),
        motivo text,
        texto text NOT NULL,
        id_usuario bigint,
        id_capitulo bigint,
        id_anuncio bigint,
        creado_en timestamptz NOT NULL DEFAULT now()
      )`);
    await query('CREATE INDEX IF NOT EXISTS moderacion_registros_cap_idx ON public.moderacion_registros (id_capitulo, creado_en DESC)');
    await query('CREATE INDEX IF NOT EXISTS moderacion_registros_usr_idx ON public.moderacion_registros (id_usuario, creado_en DESC)');
    // Bloqueos para publicar anuncios (lenguaje ofensivo). id_capitulo NULL = todos los capítulos; hasta NULL = indefinido.
    await query(`
      CREATE TABLE IF NOT EXISTS public.anuncio_bloqueos (
        id bigserial PRIMARY KEY,
        id_usuario bigint NOT NULL,
        id_capitulo bigint,
        motivo varchar(300) NOT NULL,
        hasta timestamptz,
        automatico boolean NOT NULL DEFAULT false,
        creado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now(),
        levantado_por bigint,
        levantado_en timestamptz
      )`);
    await query('CREATE INDEX IF NOT EXISTS anuncio_bloqueos_usr_idx ON public.anuncio_bloqueos (id_usuario) WHERE levantado_en IS NULL');
    await query("DELETE FROM public.moderacion_registros WHERE creado_en < now() - interval '90 days'");
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar el registro de moderación:', error.message);
  }
};

/**
 * Uso de la IA generativa (asistente de la guía, resúmenes, recomendaciones):
 * una fila por consulta, para el límite diario por usuario y el control de costo.
 */
export const ensureIA = async () => {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS public.ia_uso (
        id bigserial PRIMARY KEY,
        id_usuario bigint NOT NULL,
        funcion varchar(30) NOT NULL,
        modelo varchar(80),
        tokens_entrada integer NOT NULL DEFAULT 0,
        tokens_salida integer NOT NULL DEFAULT 0,
        creado_en timestamptz NOT NULL DEFAULT now()
      )`);
    await query('CREATE INDEX IF NOT EXISTS ia_uso_usuario_idx ON public.ia_uso (id_usuario, creado_en DESC)');
    // Tokens que OpenAI tomó de su caché (más baratos) y consultas que fallaron (no cuentan para el límite)
    await query('ALTER TABLE public.ia_uso ADD COLUMN IF NOT EXISTS tokens_cache integer NOT NULL DEFAULT 0');
    await query('ALTER TABLE public.ia_uso ADD COLUMN IF NOT EXISTS ok boolean NOT NULL DEFAULT true');
    await query('ALTER TABLE public.ia_uso ADD COLUMN IF NOT EXISTS error varchar(120)');
    // Precio por modelo (USD por millón de tokens), lo pone el superadmin: para el gasto estimado
    await query(`
      CREATE TABLE IF NOT EXISTS public.ia_precios (
        modelo varchar(80) PRIMARY KEY,
        entrada numeric(10,4) NOT NULL DEFAULT 0,
        entrada_cache numeric(10,4) NOT NULL DEFAULT 0,
        salida numeric(10,4) NOT NULL DEFAULT 0,
        actualizado_por bigint,
        actualizado_en timestamptz NOT NULL DEFAULT now()
      )`);
    await query("DELETE FROM public.ia_uso WHERE creado_en < now() - interval '365 days'");
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar la tabla de uso de IA:', error.message);
  }
};

/** Fincas: el dueño decide si otros asociados de su capítulo la ven en el Mapa de fincas (apagado por defecto). */
export const ensureFincaVisibleMapa = async () => {
  try {
    await query('ALTER TABLE public.fincas ADD COLUMN IF NOT EXISTS visible_mapa boolean NOT NULL DEFAULT false');
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar fincas.visible_mapa:', error.message);
  }
};

/** Catálogo global de tipos de gasto (reses, producción y cerdos). Lo administra el superadmin. */
export const ensureTiposGasto = async () => {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS public.tipos_gasto (
        id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        ambito varchar(12) NOT NULL CONSTRAINT tipos_gasto_ambito_check CHECK (ambito IN ('res', 'produccion', 'cerdo', 'ave')),
        codigo varchar(40) NOT NULL CHECK (codigo ~ '^[a-z0-9_]+$'),
        nombre varchar(80) NOT NULL,
        icono varchar(16),
        grupo varchar(20) NOT NULL DEFAULT 'otro' CHECK (grupo IN ('alimento', 'salud', 'transporte', 'labores', 'insumos', 'otro')),
        unidad_sugerida varchar(20),
        reparto_sugerido varchar(10) CHECK (reparto_sugerido IS NULL OR reparto_sugerido IN ('iguales', 'peso', 'ua')),
        usa_jornales boolean NOT NULL DEFAULT false,
        sistema boolean NOT NULL DEFAULT false,
        orden integer NOT NULL DEFAULT 0,
        activo boolean NOT NULL DEFAULT true,
        creado_en timestamptz NOT NULL DEFAULT now(),
        creado_por integer,
        editado_en timestamptz,
        editado_por integer,
        UNIQUE (ambito, codigo)
      )`);
    // Los ámbitos 'cerdo' y 'ave' llegaron después: se cambia la regla de la columna si todavía no lo acepta.
    const reglas = await query(
      `SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint
       WHERE conrelid = 'public.tipos_gasto'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%ambito%'`
    );
    if (!reglas.rows.some(r => r.def.includes("'ave'"))) {
      for (const r of reglas.rows) await query(`ALTER TABLE public.tipos_gasto DROP CONSTRAINT "${r.conname}"`);
      await query(`ALTER TABLE public.tipos_gasto ADD CONSTRAINT tipos_gasto_ambito_check CHECK (ambito IN ('res', 'produccion', 'cerdo', 'ave'))`);
      console.log('[DB Init] public.tipos_gasto acepta los ámbitos cerdo y ave');
    }
    // Carga inicial: los tipos que estaban escritos en el código. No pisa cambios del superadmin.
    const { TIPOS_INICIALES } = await import('./tipos-gasto.js');
    const porAmbito = {};
    for (const t of TIPOS_INICIALES) {
      porAmbito[t.ambito] = (porAmbito[t.ambito] || 0) + 10;
      await query(
        `INSERT INTO public.tipos_gasto (ambito, codigo, nombre, icono, grupo, unidad_sugerida, reparto_sugerido, usa_jornales, sistema, orden)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (ambito, codigo) DO NOTHING`,
        [t.ambito, t.codigo, t.nombre, t.icono, t.grupo, t.unidad || null, t.reparto || null, !!t.jornales, !!t.sistema, porAmbito[t.ambito]]
      );
    }
    // Los gastos guardan el código del tipo (hasta 40 letras): las columnas eran de 30 y 20.
    // Solo se cambia si hace falta (ampliar un varchar no reescribe la tabla).
    const cortas = await query(
      `SELECT table_name FROM information_schema.columns
       WHERE table_schema = 'public' AND column_name = 'tipo'
         AND table_name IN ('res_gastos', 'gastos_compartidos', 'produccion_gastos')
         AND character_maximum_length < 40`
    );
    for (const { table_name } of cortas.rows) {
      await query(`ALTER TABLE public.${table_name} ALTER COLUMN tipo TYPE varchar(40)`);
      console.log(`[DB Init] public.${table_name}.tipo ampliada a 40`);
    }
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar public.tipos_gasto:', error.message);
  }
};

/** Menú "Configuración › Tipos de gasto": catálogo global, solo superadmin. */
export const ensureMenuTiposGasto = async () => {
  try {
    const padre = await query(`SELECT id FROM public.menus WHERE ruta = '/configuracion' AND padre_id IS NULL ORDER BY id LIMIT 1`);
    if (padre.rowCount === 0) return;
    const menu = await asegurarMenu({ nombre: 'Tipos de gasto', ruta: '/tipos-gasto', icono: '🧾', padreId: padre.rows[0].id });
    if (!menu.nuevo) return;
    await query(
      `INSERT INTO public.rol_menu_permiso (rol_id, menu_id, permiso_id)
       SELECT cr.idrol, $1::bigint, p.id FROM public.catalogo_rol cr
       JOIN public.permisos p ON LOWER(p.codigo) IN ('ver', 'editar', 'actualizar')
       WHERE LOWER(cr.codigo) = 'superadmin'
         AND NOT EXISTS (SELECT 1 FROM public.rol_menu_permiso x WHERE x.rol_id = cr.idrol AND x.menu_id = $1::bigint AND x.permiso_id = p.id)`,
      [menu.id]
    );
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar el menú de tipos de gasto:', error.message);
  }
};
