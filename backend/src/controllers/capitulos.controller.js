import { query, withTransaction } from '../db.js';
import { registrarAuditoria } from '../security/auditoria.service.js';
import { PARAMETROS_CAPITULO, parametrosDeCapitulo, guardarParametroCapitulo } from '../helpers/parametros.helper.js';

/**
 * CRUD de capítulos (public.capitulo). Exclusivo de SUPERADMIN: las rutas
 * lo protegen con rol activo superadmin + identidad firmada.
 *
 * Nota: id_capitulo no tiene secuencia en la BD, así que el siguiente id se
 * calcula dentro de una transacción con bloqueo de tabla para evitar choques.
 */

const CAMPOS_TEXTO = [
  'nombre_capitulo',
  'direccion',
  'pagina_web',
  'dominio',
  'telefono_oficina',
  'aviso_opracion',
  'notas'
];

const LIMITES = {
  nombre_capitulo: 150,
  direccion: 300,
  pagina_web: 200,
  dominio: 150,
  telefono_oficina: 50,
  aviso_opracion: 100,
  notas: 1000
};

/** El país debe existir en el catálogo. Un capítulo que ya lo tenía puede conservarlo aunque se haya desactivado. */
const validarPais = async (run, idPais, idCapitulo = null) => {
  const r = await run(
    `SELECT 1 FROM public.catalogo_paises p
      WHERE p.id = $1
        AND (p.activo IS NOT FALSE
             OR EXISTS (SELECT 1 FROM public.capitulo c WHERE c.id_capitulo = $2 AND c.id_pais = p.id))`,
    [idPais, idCapitulo]
  );
  return r.rowCount > 0;
};

/** Limpia y valida el body. Devuelve { datos } o { error }. */
const leerDatos = (body = {}) => {
  const datos = {};
  for (const campo of CAMPOS_TEXTO) {
    const v = body[campo];
    datos[campo] = (v === undefined || v === null || String(v).trim() === '') ? null : String(v).trim();
    if (datos[campo] && datos[campo].length > LIMITES[campo]) {
      return { error: `El campo "${campo}" supera los ${LIMITES[campo]} caracteres.` };
    }
  }
  if (!datos.nombre_capitulo) {
    return { error: 'El nombre del capítulo es obligatorio.' };
  }

  const fecha = body.fecha_aviso_operacion;
  if (fecha === undefined || fecha === null || String(fecha).trim() === '') {
    datos.fecha_aviso_operacion = null;
  } else if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fecha).slice(0, 10)) || Number.isNaN(Date.parse(String(fecha).slice(0, 10)))) {
    return { error: 'La fecha del aviso de operación no es válida (use AAAA-MM-DD).' };
  } else {
    datos.fecha_aviso_operacion = String(fecha).slice(0, 10);
  }

  const idPais = Number(body.id_pais);
  if (!Number.isSafeInteger(idPais) || idPais <= 0) {
    return { error: 'Seleccione el país del capítulo.' };
  }
  datos.id_pais = idPais;

  datos.activo = body.activo === undefined ? true : body.activo === true || body.activo === 'true';
  return { datos };
};

const SELECT_CAPITULOS = `
  SELECT c.id_capitulo, c.nombre_capitulo, c.fecha_registro, c.activo,
         c.direccion, c.pagina_web, c.dominio, c.telefono_oficina,
         c.aviso_opracion, c.fecha_aviso_operacion, c.notas,
         c.id_pais, p.nombre AS pais_nombre, p.codigo_iso2 AS pais_iso2,
         (SELECT COUNT(DISTINCT ur.id_usuario) FROM public.usuario_rol ur
           WHERE ur.id_capitulo = c.id_capitulo AND ur.activo = true)::int AS total_usuarios
  FROM public.capitulo c
  LEFT JOIN public.catalogo_paises p ON p.id = c.id_pais`;

const auditar = (req, evento, descripcion) =>
  registrarAuditoria({
    idUsuario: req.userId,
    evento,
    descripcion,
    ip: req.ip,
    userAgent: req.headers['user-agent']
  }).catch(() => {});

export const getCapitulos = async (req, res, next) => {
  try {
    const result = await query(`${SELECT_CAPITULOS} ORDER BY c.id_capitulo ASC`);
    return res.status(200).json(result.rows);
  } catch (error) {
    next(error);
  }
};

export const crearCapitulo = async (req, res, next) => {
  const { datos, error } = leerDatos(req.body);
  if (error) return res.status(400).json({ message: error });

  try {
    const creado = await withTransaction(async (tx) => {
      const dup = await tx(
        'SELECT 1 FROM public.capitulo WHERE LOWER(TRIM(nombre_capitulo)) = LOWER($1) LIMIT 1',
        [datos.nombre_capitulo]
      );
      if (dup.rowCount > 0) {
        const e = new Error('Ya existe un capítulo con ese nombre.');
        e.status = 409;
        throw e;
      }
      if (!await validarPais(tx, datos.id_pais)) {
        const e = new Error('El país seleccionado no existe o está inactivo.');
        e.status = 400;
        throw e;
      }

      // Sin secuencia en id_capitulo: bloquear y tomar el siguiente id.
      await tx('LOCK TABLE public.capitulo IN SHARE ROW EXCLUSIVE MODE');
      const next = await tx('SELECT COALESCE(MAX(id_capitulo), 0) + 1 AS id FROM public.capitulo');
      const id = Number(next.rows[0].id);

      await tx(
        `INSERT INTO public.capitulo
           (id_capitulo, nombre_capitulo, fecha_registro, activo, direccion, pagina_web,
            dominio, telefono_oficina, aviso_opracion, fecha_aviso_operacion, notas, id_pais)
         VALUES ($1, $2, to_char(CURRENT_DATE, 'YYYY-MM-DD'), $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          id, datos.nombre_capitulo, datos.activo, datos.direccion, datos.pagina_web,
          datos.dominio, datos.telefono_oficina, datos.aviso_opracion,
          datos.fecha_aviso_operacion, datos.notas, datos.id_pais
        ]
      );
      return id;
    });

    auditar(req, 'CAPITULO_CREADO', `Capítulo #${creado} "${datos.nombre_capitulo}" creado`);
    const result = await query(`${SELECT_CAPITULOS} WHERE c.id_capitulo = $1`, [creado]);
    return res.status(201).json({ message: 'Capítulo creado exitosamente.', capitulo: result.rows[0] });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    next(error);
  }
};

export const actualizarCapitulo = async (req, res, next) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) {
    return res.status(400).json({ message: 'Id de capítulo inválido.' });
  }
  const { datos, error } = leerDatos(req.body);
  if (error) return res.status(400).json({ message: error });

  try {
    const dup = await query(
      'SELECT 1 FROM public.capitulo WHERE LOWER(TRIM(nombre_capitulo)) = LOWER($1) AND id_capitulo <> $2 LIMIT 1',
      [datos.nombre_capitulo, id]
    );
    if (dup.rowCount > 0) {
      return res.status(409).json({ message: 'Ya existe otro capítulo con ese nombre.' });
    }
    if (!await validarPais(query, datos.id_pais, id)) {
      return res.status(400).json({ message: 'El país seleccionado no existe o está inactivo.' });
    }

    const upd = await query(
      `UPDATE public.capitulo SET
         nombre_capitulo = $1, activo = $2, direccion = $3, pagina_web = $4, dominio = $5,
         telefono_oficina = $6, aviso_opracion = $7, fecha_aviso_operacion = $8, notas = $9,
         id_pais = $11
       WHERE id_capitulo = $10`,
      [
        datos.nombre_capitulo, datos.activo, datos.direccion, datos.pagina_web, datos.dominio,
        datos.telefono_oficina, datos.aviso_opracion, datos.fecha_aviso_operacion, datos.notas, id, datos.id_pais
      ]
    );
    if (upd.rowCount === 0) return res.status(404).json({ message: 'Capítulo no encontrado.' });

    auditar(req, 'CAPITULO_ACTUALIZADO', `Capítulo #${id} "${datos.nombre_capitulo}" actualizado (activo=${datos.activo})`);
    const result = await query(`${SELECT_CAPITULOS} WHERE c.id_capitulo = $1`, [id]);
    return res.status(200).json({ message: 'Capítulo actualizado exitosamente.', capitulo: result.rows[0] });
  } catch (error) {
    next(error);
  }
};

/** Solo elimina si nadie lo usa; si tiene datos asociados, se debe desactivar. */
export const eliminarCapitulo = async (req, res, next) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) {
    return res.status(400).json({ message: 'Id de capítulo inválido.' });
  }

  try {
    const uso = await query(
      `SELECT
         (SELECT COUNT(*) FROM public.usuario_rol WHERE id_capitulo = $1)::int AS roles_usuario,
         (SELECT COUNT(*) FROM public.catalogo_rol WHERE id_capitulo = $1)::int AS roles,
         (SELECT COUNT(*) FROM public.cuotas_asociados WHERE id_capitulo = $1)::int AS cuotas,
         (SELECT COUNT(*) FROM public.sesiones WHERE id_capitulo = $1)::int AS sesiones`,
      [id]
    );
    const u = uso.rows[0];
    if (u.roles_usuario + u.roles + u.cuotas + u.sesiones > 0) {
      return res.status(409).json({
        message: 'Este capítulo tiene usuarios, roles, cuotas o sesiones asociadas. No se puede eliminar; desactívelo en su lugar.'
      });
    }

    const del = await query('DELETE FROM public.capitulo WHERE id_capitulo = $1 RETURNING nombre_capitulo', [id]);
    if (del.rowCount === 0) return res.status(404).json({ message: 'Capítulo no encontrado.' });

    auditar(req, 'CAPITULO_ELIMINADO', `Capítulo #${id} "${del.rows[0].nombre_capitulo}" eliminado`);
    return res.status(200).json({ message: 'Capítulo eliminado.' });
  } catch (error) {
    next(error);
  }
};

// ---------------------------------------------------------------------------
// Parámetros del capítulo (superadmin): ver helpers/parametros.helper.js
// ---------------------------------------------------------------------------

/** GET /api/capitulos/:id/parametros */
export const getParametros = async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: 'Capítulo no válido.' });
    return res.status(200).json(await parametrosDeCapitulo(id));
  } catch (error) {
    next(error);
  }
};

/** PUT /api/capitulos/:id/parametros/:clave { valor } */
export const guardarParametro = async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: 'Capítulo no válido.' });
    const existe = await query('SELECT nombre_capitulo FROM public.capitulo WHERE id_capitulo = $1', [id]);
    if (!existe.rowCount) return res.status(404).json({ message: 'El capítulo no existe.' });
    const valor = await guardarParametroCapitulo(id, req.params.clave, req.body?.valor, req.userId);
    const def = PARAMETROS_CAPITULO[req.params.clave];
    registrarAuditoria({
      idUsuario: req.userId, evento: 'CAPITULO_PARAMETRO',
      descripcion: `${existe.rows[0].nombre_capitulo}: «${def.titulo}» = ${def.tipo === 'boolean' ? (valor ? 'sí' : 'no') : valor}`,
      ip: req.ip, userAgent: req.headers['user-agent']
    }).catch(() => {});
    return res.status(200).json({ message: 'Parámetro guardado.', parametros: await parametrosDeCapitulo(id) });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    next(error);
  }
};
