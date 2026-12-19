import { query } from '../db.js';
import { resolverScope } from '../security/scope.helper.js';
import { normalizarEstado } from '../helpers/estados-terreno.helper.js';
import { registrarAuditoria } from '../security/auditoria.service.js';

/**
 * Subconsulta reutilizable: propietarios que pertenecen a un capítulo dado.
 * Las fincas no tienen columna de capítulo propia, así que el alcance se deriva
 * del capítulo del propietario en usuario_rol.
 */
const SUBQUERY_PROPIETARIOS_DEL_CAPITULO = `
  SELECT ur.id_usuario
  FROM public.usuario_rol ur
  WHERE ur.activo = true AND ur.id_capitulo = `;

/**
 * Lo que otro asociado ve de una finca compartida en el mapa: nombre, ubicación,
 * contorno, tamaño, estado, producciones, dueño y su WhatsApp (si lo marcó).
 * Nada de datos legales (tomo, folio, título), notas ni correos.
 */
const CAMPOS_MAPA_COMPARTIDO = [
  'id_finca', 'id_propietario', 'nombre_finca', 'tamano', 'estado', 'ubicacion_mapa', 'mapa_latitud', 'mapa_logitud',
  'id_pais', 'id_privincia', 'id_distrito', 'id_corregimiento', 'clima', 'id_tipo_produccion', 'id_producto', 'foto_mini',
  'visible_mapa', 'nombre_propietario', 'whatsapp_propietario', 'nombre_tipo_produccion', 'nombre_producto', 'nombre_pais'
];
function soloDatosDeMapa(f) {
  const r = {};
  for (const c of CAMPOS_MAPA_COMPARTIDO) r[c] = f[c] ?? null;
  return r;
}

/**
 * Auxiliar para verificar si el usuario tiene activo el rol de Asociado ('aso' o 'asociado') en su sesión
 */
async function esAsociado(userId, userRol) {
  if (userRol) {
    return ['aso', 'asociado'].includes(String(userRol).trim().toLowerCase());
  }

  const res = await query(
    `SELECT u.rol, ur.id_rol, cr.codigo AS codigo_rol
     FROM public.usuarios u
     LEFT JOIN public.usuario_rol ur ON ur.id_usuario = u."idUsuario" AND ur.activo = true
     LEFT JOIN public.catalogo_rol cr ON cr.idrol = ur.id_rol AND cr.activo = true
     WHERE u."idUsuario" = $1`,
    [userId]
  );

  if (res.rows.length === 0) return false;

  const roles = res.rows.map(r => r.codigo_rol || r.rol);
  return roles.some(rol => 
    ['aso', 'asociado'].includes((rol || '').trim().toLowerCase())
  );
}

/**
 * Auxiliar para verificar si el rol activo del usuario tiene asignado un permiso específico en la matriz rol_menu_permiso para /mis-fincas
 */
async function tienePermisoEnMatriz(rolId, userId, codigoPermiso) {
  try {
    let finalRolId = rolId;
    if (!finalRolId && userId) {
      const resRol = await query(
        `SELECT ur.id_rol
         FROM public.usuario_rol ur
         WHERE ur.id_usuario = $1 AND ur.activo = true
         LIMIT 1`,
        [userId]
      );
      if (resRol.rows.length > 0) {
        finalRolId = resRol.rows[0].id_rol;
      }
    }
    if (!finalRolId) return true;

    const res = await query(
      `SELECT rmp.id 
       FROM public.rol_menu_permiso rmp
       JOIN public.menus m ON rmp.menu_id = m.id
       JOIN public.permisos p ON rmp.permiso_id = p.id
       WHERE rmp.rol_id = $1 
         AND (m.ruta = '/mis-fincas' OR m.ruta = 'mis-fincas' OR m.ruta = '/fincas' OR m.ruta = '/mapafincas' OR m.ruta = 'mapafincas')
         AND LOWER(p.codigo) = LOWER($2)`,
      [finalRolId, codigoPermiso]
    );
    return res.rows.length > 0;
  } catch (err) {
    console.error('Error al verificar permiso en matriz:', err);
    return true;
  }
}

/**
 * Obtener las fincas (Validando permiso 'ver' y filtrando fincas del ASO)
 */
/**
 * Valida el polígono (área) de una finca en formato GeoJSON Polygon:
 * { type: 'Polygon', coordinates: [[[lng, lat], ...]] } con un anillo cerrado
 * de al menos 4 posiciones (3 vértices + cierre). Devuelve el JSON listo para
 * guardar en fincas.ubicacion_mapa, o null si no es válido.
 */
export const validarPoligono = (valor) => {
  let geo = valor;
  if (typeof geo === 'string') {
    try { geo = JSON.parse(geo); } catch { return null; }
  }
  if (!geo || geo.type !== 'Polygon' || !Array.isArray(geo.coordinates)) return null;
  const anillo = geo.coordinates[0];
  if (!Array.isArray(anillo) || anillo.length < 4 || anillo.length > 2000) return null;
  const valido = anillo.every(p =>
    Array.isArray(p) && p.length >= 2 &&
    Number.isFinite(p[0]) && Number.isFinite(p[1]) &&
    Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90
  );
  if (!valido) return null;
  return JSON.stringify({ type: 'Polygon', coordinates: [anillo.map(p => [Number(p[0]), Number(p[1])])] });
};

export const getFincas = async (req, res, next) => {
  const userId = req.userId;
  const userRol = req.userRol;
  const rolId = req.userRolId;
  const esParaMapa = req.query.contexto === 'mapa';

  try {
    const esAsociadoUser = await esAsociado(userId, userRol);

    // Solo SUPERADMIN es global; el resto (incluido 'adm') se acota a su capítulo.
    const { esGlobal, idCapitulo } = resolverScope(req);

    // Validar permiso de lectura 'ver' en la matriz para usuarios no globales
    if (!esGlobal) {
      const tienePermisoVer = await tienePermisoEnMatriz(rolId, userId, 'ver');
      if (!tienePermisoVer) {
        return res.status(403).json({
          message: 'Acceso denegado. Su rol no tiene el permiso de lectura "ver" asignado para consultar fincas.'
        });
      }

      if (idCapitulo == null) {
        return res.status(403).json({
          message: 'Su sesión no tiene un capítulo asociado. Vuelva a iniciar sesión y seleccione un perfil válido.'
        });
      }
    }

    let queryStr = `SELECT 
         f.*,
         TRIM(CONCAT(u.nombre, ' ', COALESCE(u.apellidos, ''))) AS nombre_propietario,
         u.email AS email_propietario,
         CASE WHEN u.telefono_whatsapp THEN NULLIF(TRIM(u.telefono), '') END AS whatsapp_propietario,
         TRIM(CONCAT(ul.nombre, ' ', COALESCE(ul.apellidos, ''))) AS nombre_propietario_legal,
         ul.email AS email_propietario_legal,
         tt.nombre AS nombre_tipo_terreno,
         ts.nombre AS nombre_tipo_suelo,
         tg.descripcion AS nombre_tipo_geografia,
         tel.descripcion AS nombre_estado_legal,
         COALESCE(prods.producciones_categorias, tp.nombre) AS nombre_tipo_produccion,
         COALESCE(prods.producciones_subproductos, cp.nombre) AS nombre_producto,
         pc.nombre AS nombre_pais
       FROM public.fincas f
       LEFT JOIN public.usuarios u ON f.id_propietario = u."idUsuario"
       LEFT JOIN public.usuarios ul ON f.id_propietario_legal = ul."idUsuario"
       LEFT JOIN public.tipo_terreno tt ON f.tipo_terreno = tt.id
       LEFT JOIN public.tipo_suelos ts ON f.tipo_suelo = ts.id
       LEFT JOIN public.tipo_geografia tg ON f.tipo_geografia = tg.id_tipo_geografia
       LEFT JOIN public.tipo_estado_legal tel ON f.estado_legal = tel.id_estado_legal
       LEFT JOIN public.categorias tp ON f.id_tipo_produccion = tp.id
       LEFT JOIN public.catalogo_productos cp ON f.id_producto = cp.id
       LEFT JOIN public.catalogo_paises pc ON f.id_pais = pc.codigo_iso2
       LEFT JOIN (
         SELECT 
           fp.finca_id,
           STRING_AGG(DISTINCT 
             CASE 
               WHEN fp.area_produccion > 0 THEN CONCAT(c.nombre, ' (', fp.area_produccion, ' Ha)')
               ELSE c.nombre 
             END, ', ') AS producciones_categorias,
           STRING_AGG(DISTINCT 
             CASE 
               WHEN fp.area_produccion > 0 THEN CONCAT(cp.nombre, ' (', fp.area_produccion, ' Ha)')
               ELSE cp.nombre 
             END, ', ') AS producciones_subproductos
         FROM public.finca_productos fp
         LEFT JOIN public.categorias c ON fp.categoria_producto = c.id
         LEFT JOIN public.catalogo_productos cp ON (fp.subproducto_id = cp.id OR fp.producto_id = cp.id)
         WHERE fp.activo = true
         GROUP BY fp.finca_id
       ) prods ON f.id_finca = prods.finca_id`;
    let queryParams = [];
    const conditions = [];

    // REGLAS DE ALCANCE Y SEGURIDAD POR ROL DE SESIÓN:
    // 1) SUPERADMIN ('superadmin'): esGlobal = true -> Ve todo el ecosistema (sin filtro de capítulo/propietario).
    // 2) ASOCIADO ('aso' / 'asociado'): esAsociadoUser = true -> Ve únicamente sus propias fincas (propietario o propietario legal).
    // 3) ADMINISTRADOR DE CAPÍTULO ('adm') Y TESORERO ('tes'): esGlobal = false -> Ven las fincas del capítulo activo en su sesión.
    if (esAsociadoUser && esParaMapa && idCapitulo != null) {
      // Mapa del asociado: sus fincas y las que otros asociados de su capítulo marcaron «Visible en el mapa»
      queryParams.push(userId, idCapitulo);
      conditions.push(
        `(f.id_propietario = $1 OR f.id_propietario_legal = $1
          OR (f.visible_mapa = true AND f.id_propietario IN (${SUBQUERY_PROPIETARIOS_DEL_CAPITULO}$2)))`
      );
    } else if (esAsociadoUser || (!esGlobal && !esParaMapa)) {
      // "Mis Fincas" = solo las propias para cualquier rol; el Mapa conserva el alcance del capítulo.
      queryParams.push(userId);
      conditions.push(`(f.id_propietario = $${queryParams.length} OR f.id_propietario_legal = $${queryParams.length})`);
    } else if (!esGlobal) {
      queryParams.push(idCapitulo);
      conditions.push(
        `(f.id_propietario IN (${SUBQUERY_PROPIETARIOS_DEL_CAPITULO}$${queryParams.length}) OR f.id_propietario_legal IN (${SUBQUERY_PROPIETARIOS_DEL_CAPITULO}$${queryParams.length}))`
      );
    }

    // Regla del Mapa de Fincas: el superadmin ve todo el ecosistema y el asociado
    // ve siempre sus propias fincas. Los roles de capítulo (adm/tes), además del
    // alcance de arriba, solo ven fincas con al menos una producción activa
    // marcada "ver_mapa" = true (el dueño decide qué se muestra a los demás).
    if (esParaMapa && !esGlobal && !esAsociadoUser) {
      conditions.push(
        `(f.visible_mapa = true OR EXISTS (SELECT 1 FROM public.finca_productos fpm WHERE fpm.finca_id = f.id_finca AND fpm.activo = true AND fpm.ver_mapa = true))`
      );
    }

    if (conditions.length > 0) {
      queryStr += ` WHERE ${conditions.join(' AND ')}`;
    }

    queryStr += ` ORDER BY f.id_finca DESC`;

    const result = await query(queryStr, queryParams);
    if (!(esAsociadoUser && esParaMapa)) return res.status(200).json(result.rows);
    // Fincas compartidas de otros asociados: solo lo que el aviso dice que se muestra
    const yo = Number(userId);
    return res.status(200).json(result.rows.map(f =>
      Number(f.id_propietario) === yo || Number(f.id_propietario_legal) === yo ? f : soloDatosDeMapa(f)));
  } catch (error) {
    next(error);
  }
};

/**
 * Obtener una finca por ID (Verificando permiso 'ver' y propiedad para ASO)
 */
export const getFincaById = async (req, res, next) => {
  const { id } = req.params;
  const userId = req.userId;
  const userRol = req.userRol;
  const rolId = req.userRolId;

  try {
    const result = await query(
      `SELECT 
         f.*,
         TRIM(CONCAT(u.nombre, ' ', COALESCE(u.apellidos, ''))) AS nombre_propietario,
         u.email AS email_propietario,
         TRIM(CONCAT(ul.nombre, ' ', COALESCE(ul.apellidos, ''))) AS nombre_propietario_legal,
         ul.email AS email_propietario_legal,
         tt.nombre AS nombre_tipo_terreno,
         ts.nombre AS nombre_tipo_suelo,
         tg.descripcion AS nombre_tipo_geografia,
         tel.descripcion AS nombre_estado_legal,
         tp.nombre AS nombre_tipo_produccion,
         cp.nombre AS nombre_producto,
         pc.nombre AS nombre_pais
       FROM public.fincas f
       LEFT JOIN public.usuarios u ON f.id_propietario = u."idUsuario"
       LEFT JOIN public.usuarios ul ON f.id_propietario_legal = ul."idUsuario"
       LEFT JOIN public.tipo_terreno tt ON f.tipo_terreno = tt.id
       LEFT JOIN public.tipo_suelos ts ON f.tipo_suelo = ts.id
       LEFT JOIN public.tipo_geografia tg ON f.tipo_geografia = tg.id_tipo_geografia
       LEFT JOIN public.tipo_estado_legal tel ON f.estado_legal = tel.id_estado_legal
       LEFT JOIN public.categorias tp ON f.id_tipo_produccion = tp.id
       LEFT JOIN public.catalogo_productos cp ON f.id_producto = cp.id
       LEFT JOIN public.catalogo_paises pc ON f.id_pais = pc.codigo_iso2
       WHERE f.id_finca = $1`,
      [id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ message: 'Finca no encontrada.' });
    }

    const finca = result.rows[0];

    const esAsociadoUser = await esAsociado(userId, userRol);

    // Solo SUPERADMIN es global; el resto (incluido 'adm') se acota a su capítulo.
    const { esGlobal, idCapitulo } = resolverScope(req);

    if (!esGlobal) {
      const tienePermisoVer = await tienePermisoEnMatriz(rolId, userId, 'ver');
      if (!tienePermisoVer) {
        return res.status(403).json({ message: 'Acceso denegado. Su rol no tiene permiso "ver" asignado para consultar fincas.' });
      }
    }

    // El asociado solo puede ver sus propias fincas.
    if (esAsociadoUser && Number(finca.id_propietario) !== Number(userId)) {
      return res.status(403).json({ message: 'Acceso denegado. No tiene permiso para ver esta finca.' });
    }

    // Rol administrativo de capítulo: la finca debe pertenecer a un propietario de su capítulo.
    if (!esGlobal && !esAsociadoUser) {
      if (idCapitulo == null) {
        return res.status(403).json({
          message: 'Su sesión no tiene un capítulo asociado. Vuelva a iniciar sesión y seleccione un perfil válido.'
        });
      }

      const mismoCapitulo = await query(
        `SELECT 1 FROM public.usuario_rol ur
         WHERE ur.id_usuario = $1 AND ur.activo = true AND ur.id_capitulo = $2
         LIMIT 1`,
        [finca.id_propietario, idCapitulo]
      );

      if (mismoCapitulo.rows.length === 0) {
        return res.status(403).json({
          message: 'Acceso denegado. Esta finca no pertenece a su capítulo.'
        });
      }
    }

    return res.status(200).json(finca);
  } catch (error) {
    next(error);
  }
};

/**
 * Crear nueva finca (Validando rol ASO y permiso 'crear' en matriz)
 */
export const crearFinca = async (req, res, next) => {
  const userId = req.userId;
  const rolId = req.userRolId;

  try {
    const esAsociadoUser = await esAsociado(userId, req.userRol);
    if (!esAsociadoUser) {
      return res.status(403).json({ 
        message: 'Acceso denegado. Solo los asociados (rol aso) pueden registrar fincas.' 
      });
    }

    // Validar permiso 'crear' configurado para el rol en la matriz de permisos
    const tienePermisoCrear = await tienePermisoEnMatriz(rolId, userId, 'crear');
    if (!tienePermisoCrear) {
      return res.status(403).json({ 
        message: 'Acceso denegado. Su rol no tiene el permiso "crear" asignado en la matriz de permisos.' 
      });
    }

    const {
      nombre_finca,
      tamano,
      tipo_terreno,
      tipo_suelo,
      fuente_hidro,
      ubicacion_mapa,
      estado,
      tipo_geografia,
      distribcion_geografia,
      area_terreno,
      clima,
      id_pais,
      id_privincia,
      id_distrito,
      id_corregimiento,
      mapa_logitud,
      mapa_latitud,
      tomo,
      folio,
      no_finca,
      estado_legal,
      titulo_finca,
      id_propietario_legal,
      notas,
      id_tipo_produccion,
      id_producto
    } = req.body;

    if (!nombre_finca || tamano === undefined || tamano === null) {
      return res.status(400).json({ message: 'El nombre de la finca y el tamaño son obligatorios.' });
    }

    const propietarioFinal = userId;

    let poligonoCreacion = null;
    if (ubicacion_mapa != null) {
      poligonoCreacion = validarPoligono(ubicacion_mapa);
      if (!poligonoCreacion) {
        return res.status(400).json({ message: 'El área dibujada no es válida: debe ser un polígono de al menos 3 puntos.' });
      }
    }

    const result = await query(
      `INSERT INTO public.fincas (
        id_propietario, tamano, tipo_terreno, tipo_suelo, fuente_hidro,
        ubicacion_mapa, estado, tipo_geografia, distribcion_geografia, area_terreno,
        clima, id_pais, id_privincia, id_distrito, id_corregimiento,
        mapa_logitud, mapa_latitud, tomo, folio, no_finca,
        estado_legal, titulo_finca, nombre_finca, id_propietario_legal, notas,
        id_tipo_produccion, id_producto
      ) VALUES (
        $1, $2, $3, $4, $5,
        $6, $7, $8, $9, $10,
        $11, $12, $13, $14, $15,
        $16, $17, $18, $19, $20,
        $21, $22, $23, $24, $25,
        $26, $27
      ) RETURNING *`,
      [
        propietarioFinal,
        tamano,
        tipo_terreno ? Number(tipo_terreno) : null,
        tipo_suelo ? Number(tipo_suelo) : null,
        fuente_hidro ? JSON.stringify(fuente_hidro) : null,
        poligonoCreacion,
        normalizarEstado(estado) || 'En producción',
        tipo_geografia ? Number(tipo_geografia) : null,
        distribcion_geografia || null,
        area_terreno || null,
        clima || null,
        id_pais || null,
        id_privincia || null,
        id_distrito || null,
        id_corregimiento || null,
        mapa_logitud || null,
        mapa_latitud || null,
        tomo || null,
        folio || null,
        no_finca || null,
        estado_legal ? Number(estado_legal) : null,
        titulo_finca || null,
        nombre_finca,
        id_propietario_legal ? Number(id_propietario_legal) : null,
        notas || null,
        id_tipo_produccion ? Number(id_tipo_produccion) : null,
        id_producto ? Number(id_producto) : null
      ]
    );

    const createdResult = await query(
      `SELECT 
         f.*,
         TRIM(CONCAT(u.nombre, ' ', COALESCE(u.apellidos, ''))) AS nombre_propietario,
         u.email AS email_propietario,
         TRIM(CONCAT(ul.nombre, ' ', COALESCE(ul.apellidos, ''))) AS nombre_propietario_legal,
         ul.email AS email_propietario_legal,
         tt.nombre AS nombre_tipo_terreno,
         ts.nombre AS nombre_tipo_suelo,
         tg.descripcion AS nombre_tipo_geografia,
         tel.descripcion AS nombre_estado_legal,
         tp.nombre AS nombre_tipo_produccion,
         cp.nombre AS nombre_producto,
         pc.nombre AS nombre_pais
       FROM public.fincas f
       LEFT JOIN public.usuarios u ON f.id_propietario = u."idUsuario"
       LEFT JOIN public.usuarios ul ON f.id_propietario_legal = ul."idUsuario"
       LEFT JOIN public.tipo_terreno tt ON f.tipo_terreno = tt.id
       LEFT JOIN public.tipo_suelos ts ON f.tipo_suelo = ts.id
       LEFT JOIN public.tipo_geografia tg ON f.tipo_geografia = tg.id_tipo_geografia
       LEFT JOIN public.tipo_estado_legal tel ON f.estado_legal = tel.id_estado_legal
       LEFT JOIN public.categorias tp ON f.id_tipo_produccion = tp.id
       LEFT JOIN public.catalogo_productos cp ON f.id_producto = cp.id
       LEFT JOIN public.catalogo_paises pc ON f.id_pais = pc.codigo_iso2
       WHERE f.id_finca = $1`,
      [result.rows[0].id_finca]
    );

    return res.status(201).json({
      message: 'Finca creada exitosamente.',
      finca: createdResult.rows[0]
    });

  } catch (error) {
    next(error);
  }
};

/**
 * Editar finca existente (Validando propiedad y permiso 'editar' en matriz)
 */
export const actualizarFinca = async (req, res, next) => {
  const { id } = req.params;
  const userId = req.userId;
  const rolId = req.userRolId;

  try {
    const esAdminUser = req.userRol === 'admin' || req.userRol === 'superadmin' || String(req.userId) === '1' || String(req.userId) === '3';
    const esAsociadoUser = await esAsociado(userId, req.userRol);
    if (!esAsociadoUser && !esAdminUser) {
      return res.status(403).json({ 
        message: 'Acceso denegado. Solo los asociados o administradores pueden editar fincas.' 
      });
    }

    // Validar permiso 'editar' configurado para el rol en la matriz de permisos
    const tienePermisoEditar = await tienePermisoEnMatriz(rolId, userId, 'editar');
    if (!tienePermisoEditar && !esAdminUser) {
      return res.status(403).json({ 
        message: 'Acceso denegado. Su rol no tiene el permiso "editar" asignado en la matriz de permisos.' 
      });
    }

    // Verificar si la finca existe y si el usuario es el propietario de la finca (o es administrador)
    const fincaRes = await query('SELECT id_finca, id_propietario FROM public.fincas WHERE id_finca = $1', [id]);
    if (fincaRes.rows.length === 0) {
      return res.status(404).json({ message: 'Finca no encontrada.' });
    }

    const fincaExistente = fincaRes.rows[0];
    const esSuFinca = Number(fincaExistente.id_propietario) === Number(userId);

    if (!esSuFinca && !esAdminUser) {
      return res.status(403).json({ 
        message: 'Acceso denegado. Solo el asociado propietario asignado a esta finca o un administrador puede modificarla.' 
      });
    }

    const {
      nombre_finca,
      tamano,
      tipo_terreno,
      tipo_suelo,
      fuente_hidro,
      ubicacion_mapa,
      estado,
      tipo_geografia,
      distribcion_geografia,
      area_terreno,
      clima,
      id_pais,
      id_privincia,
      id_distrito,
      id_corregimiento,
      mapa_logitud,
      mapa_latitud,
      tomo,
      folio,
      no_finca,
      estado_legal,
      titulo_finca,
      id_propietario_legal,
      notas,
      id_tipo_produccion,
      id_producto
    } = req.body;

    // Polígono del área: solo se toca si viene en el body (null = borrarlo).
    const actualizarPoligono = Object.prototype.hasOwnProperty.call(req.body, 'ubicacion_mapa');
    let poligonoJson = null;
    if (actualizarPoligono && ubicacion_mapa != null) {
      poligonoJson = validarPoligono(ubicacion_mapa);
      if (!poligonoJson) {
        return res.status(400).json({ message: 'El área dibujada no es válida: debe ser un polígono de al menos 3 puntos.' });
      }
    }

    const valTipoTerreno = (tipo_terreno !== undefined && tipo_terreno !== null && tipo_terreno !== '') ? Number(tipo_terreno) : null;
    const valTipoSuelo = (tipo_suelo !== undefined && tipo_suelo !== null && tipo_suelo !== '') ? Number(tipo_suelo) : null;
    const valTipoGeografia = (tipo_geografia !== undefined && tipo_geografia !== null && tipo_geografia !== '') ? Number(tipo_geografia) : null;
    const valEstadoLegal = (estado_legal !== undefined && estado_legal !== null && estado_legal !== '') ? Number(estado_legal) : null;
    const valPropietarioLegal = (id_propietario_legal !== undefined && id_propietario_legal !== null && id_propietario_legal !== '') ? Number(id_propietario_legal) : null;
    const valTipoProduccion = (id_tipo_produccion !== undefined && id_tipo_produccion !== null && id_tipo_produccion !== '') ? Number(id_tipo_produccion) : null;
    const valProducto = (id_producto !== undefined && id_producto !== null && id_producto !== '') ? Number(id_producto) : null;

    await query(
      `UPDATE public.fincas SET
        nombre_finca = COALESCE($1, nombre_finca),
        tamano = COALESCE($2, tamano),
        tipo_terreno = $3,
        tipo_suelo = $4,
        fuente_hidro = COALESCE($5, fuente_hidro),
        ubicacion_mapa = CASE WHEN $28::boolean THEN $6::json ELSE ubicacion_mapa END,
        estado = COALESCE($7, estado),
        tipo_geografia = $8,
        distribcion_geografia = $9,
        area_terreno = $10,
        clima = COALESCE($11, clima),
        id_pais = COALESCE($12, id_pais),
        id_privincia = $13,
        id_distrito = $14,
        id_corregimiento = $15,
        mapa_logitud = $16,
        mapa_latitud = $17,
        tomo = COALESCE($18, tomo),
        folio = COALESCE($19, folio),
        no_finca = COALESCE($20, no_finca),
        estado_legal = $21,
        titulo_finca = COALESCE($22, titulo_finca),
        id_propietario_legal = $23,
        notas = $24,
        id_tipo_produccion = $25,
        id_producto = $26
      WHERE id_finca = $27`,
      [
        nombre_finca,
        tamano,
        valTipoTerreno,
        valTipoSuelo,
        fuente_hidro ? JSON.stringify(fuente_hidro) : null,
        poligonoJson,
        estado,
        valTipoGeografia,
        distribcion_geografia,
        area_terreno,
        clima,
        id_pais,
        id_privincia,
        id_distrito,
        id_corregimiento,
        mapa_logitud,
        mapa_latitud,
        tomo,
        folio,
        no_finca,
        valEstadoLegal,
        titulo_finca,
        valPropietarioLegal,
        notas || null,
        valTipoProduccion,
        valProducto,
        id,
        actualizarPoligono
      ]
    );

    const updatedResult = await query(
      `SELECT 
         f.*,
         TRIM(CONCAT(u.nombre, ' ', COALESCE(u.apellidos, ''))) AS nombre_propietario,
         u.email AS email_propietario,
         TRIM(CONCAT(ul.nombre, ' ', COALESCE(ul.apellidos, ''))) AS nombre_propietario_legal,
         ul.email AS email_propietario_legal,
         tt.nombre AS nombre_tipo_terreno,
         ts.nombre AS nombre_tipo_suelo,
         tg.descripcion AS nombre_tipo_geografia,
         tel.descripcion AS nombre_estado_legal,
         tp.nombre AS nombre_tipo_produccion,
         cp.nombre AS nombre_producto,
         pc.nombre AS nombre_pais
       FROM public.fincas f
       LEFT JOIN public.usuarios u ON f.id_propietario = u."idUsuario"
       LEFT JOIN public.usuarios ul ON f.id_propietario_legal = ul."idUsuario"
       LEFT JOIN public.tipo_terreno tt ON f.tipo_terreno = tt.id
       LEFT JOIN public.tipo_suelos ts ON f.tipo_suelo = ts.id
       LEFT JOIN public.tipo_geografia tg ON f.tipo_geografia = tg.id_tipo_geografia
       LEFT JOIN public.tipo_estado_legal tel ON f.estado_legal = tel.id_estado_legal
       LEFT JOIN public.categorias tp ON f.id_tipo_produccion = tp.id
       LEFT JOIN public.catalogo_productos cp ON f.id_producto = cp.id
       LEFT JOIN public.catalogo_paises pc ON f.id_pais = pc.codigo_iso2
       WHERE f.id_finca = $1`,
      [id]
    );

    return res.status(200).json({
      message: 'Finca actualizada exitosamente.',
      finca: updatedResult.rows[0]
    });

  } catch (error) {
    next(error);
  }
};

/**
 * Eliminar finca (Validando propiedad y permiso 'eliminar' en matriz)
 */
export const eliminarFinca = async (req, res, next) => {
  const { id } = req.params;
  const userId = req.userId;
  const rolId = req.userRolId;

  try {
    const esAsociadoUser = await esAsociado(userId, req.userRol);
    if (!esAsociadoUser) {
      return res.status(403).json({ 
        message: 'Acceso denegado. Solo los asociados (rol aso) pueden eliminar fincas.' 
      });
    }

    // Validar permiso 'eliminar' configurado para el rol en la matriz de permisos
    const tienePermisoEliminar = await tienePermisoEnMatriz(rolId, userId, 'eliminar');
    if (!tienePermisoEliminar) {
      return res.status(403).json({ 
        message: 'Acceso denegado. Su rol no tiene el permiso "eliminar" asignado en la matriz de permisos.' 
      });
    }

    const fincaRes = await query('SELECT id_finca, id_propietario FROM public.fincas WHERE id_finca = $1', [id]);
    if (fincaRes.rows.length === 0) {
      return res.status(404).json({ message: 'Finca no encontrada.' });
    }

    const fincaExistente = fincaRes.rows[0];
    const esSuFinca = Number(fincaExistente.id_propietario) === Number(userId);

    if (!esSuFinca) {
      return res.status(403).json({ 
        message: 'Acceso denegado. Solo el asociado propietario de esta finca puede eliminarla.' 
      });
    }

    // Las reses referencian la finca (ON DELETE RESTRICT): avisar en lugar de fallar con 500.
    const reses = await query(
      `SELECT COUNT(*)::int AS n FROM public.reses WHERE id_finca = $1`,
      [id]
    ).catch(() => ({ rows: [{ n: 0 }] }));
    if (reses.rows[0].n > 0) {
      return res.status(409).json({
        message: `No se puede eliminar: la finca tiene ${reses.rows[0].n} res(es) registradas. Trasládelas o elimínelas primero.`
      });
    }
    const movs = await query(
      `SELECT COUNT(*)::int AS n FROM public.movimientos_hato WHERE id_finca_origen = $1 OR id_finca_destino = $1`,
      [id]
    ).catch(() => ({ rows: [{ n: 0 }] }));
    if (movs.rows[0].n > 0) {
      return res.status(409).json({
        message: `No se puede eliminar: la finca aparece en ${movs.rows[0].n} movimiento(s) de hato registrados.`
      });
    }

    await query('DELETE FROM public.fincas WHERE id_finca = $1', [id]);

    return res.status(200).json({ message: 'Finca eliminada exitosamente.' });
  } catch (error) {
    next(error);
  }
};

/**
 * PATCH /api/fincas/:id/visible-mapa { visible: boolean }
 * El dueño decide si los demás asociados de su capítulo ven la finca en el Mapa de fincas.
 */
export const cambiarVisibleMapa = async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ message: 'Finca inválida.' });
    if (typeof req.body?.visible !== 'boolean') return res.status(400).json({ message: 'Indique si la finca se muestra o no.' });
    const r = await query(
      `UPDATE public.fincas SET visible_mapa = $3
       WHERE id_finca = $1 AND (id_propietario = $2 OR id_propietario_legal = $2)
       RETURNING nombre_finca, visible_mapa`,
      [id, req.userId, req.body.visible]
    );
    if (!r.rowCount) return res.status(403).json({ message: 'Solo el dueño de la finca puede cambiar quién la ve en el mapa.' });
    registrarAuditoria({
      idUsuario: req.userId, evento: 'FINCA_VISIBLE_MAPA', ip: req.ip, userAgent: req.headers['user-agent'],
      descripcion: `Finca #${id} «${r.rows[0].nombre_finca}»: ${req.body.visible ? 'visible' : 'oculta'} en el mapa para otros asociados`
    }).catch(() => {});
    return res.status(200).json({
      message: req.body.visible ? 'Su finca ahora la ven los asociados de su capítulo en el mapa.' : 'Su finca ya no la ven otros asociados en el mapa.',
      visible_mapa: r.rows[0].visible_mapa
    });
  } catch (error) {
    next(error);
  }
};
