import bcrypt from 'bcrypt';
import { query } from '../db.js';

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

    // Gastos por res: vacunas, vitaminas, veterinario, medicamentos, etc.
    await query(`
      CREATE TABLE IF NOT EXISTS public.res_gastos (
        id_gasto bigserial PRIMARY KEY,
        id_res bigint NOT NULL REFERENCES public.reses(id_res) ON DELETE CASCADE,
        fecha date NOT NULL DEFAULT CURRENT_DATE,
        tipo varchar(30) NOT NULL,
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
