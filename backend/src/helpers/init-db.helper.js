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
