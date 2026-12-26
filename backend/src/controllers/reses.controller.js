import { query, withTransaction } from '../db.js';
import { leerFoto } from '../helpers/fotos.helper.js';
import { sincronizarPotreros } from '../helpers/ocupacion-potreros.helper.js';
import { resolverScope } from '../security/scope.helper.js';
import { registrarAuditoria } from '../security/auditoria.service.js';
import { tipoGastoValido } from '../helpers/tipos-gasto.js';
import { MSG_RETIRO, esTipoSalud, leerDiasRetiro } from '../helpers/leche-retiro.js';
import { enfermedadValida, normalizarCasoComun } from './enfermedades.controller.js';
import { avisarEnfermedad } from '../notificaciones/avisos-enfermedades.js';
import { enSegundoPlano } from '../notificaciones/notificaciones.service.js';

/**
 * CRUD de reses (ganado bovino) del asociado. Cada res pertenece a una finca,
 * y el alcance se hereda de la finca:
 *  - SUPERADMIN: todas las reses.
 *  - ASOCIADO ('aso'): solo reses de sus fincas (propietario o propietario legal).
 *  - Otros roles: reses de fincas cuyos propietarios pertenecen a su capítulo.
 * Además, los roles no globales deben tener el permiso en la matriz para /mis-reses.
 */

export const SEXOS = ['M', 'H'];
export const CATEGORIAS = ['ternero', 'ternera', 'novillo', 'novilla', 'vaca', 'toro', 'buey'];
export const PROPOSITOS = ['carne', 'leche', 'doble', 'reproduccion'];
export const ORIGENES = ['nacida', 'comprada'];
export const ESTADOS = ['activa', 'vendida', 'muerta', 'robada', 'trasladada'];

const LIMITES = { arete: 40, nombre: 80, color: 40, hierro: 40, motivo_baja: 300, notas: 1000, foto_url: 2000 };

const SUBQUERY_PROPIETARIOS_DEL_CAPITULO = `
  SELECT ur.id_usuario FROM public.usuario_rol ur
  WHERE ur.activo = true AND ur.id_capitulo = `;

export const SELECT_RESES = `
  SELECT r.id_res, r.id_finca, r.arete, r.nombre, r.sexo, r.id_raza,
         to_char(r.fecha_nacimiento, 'YYYY-MM-DD') AS fecha_nacimiento,
         r.categoria, r.proposito, r.color, r.hierro, r.id_madre, r.id_padre,
         r.peso_actual::float AS peso_actual, r.peso_ingreso::float AS peso_ingreso, r.origen, r.precio_compra::float AS precio_compra,
         to_char(r.fecha_ingreso, 'YYYY-MM-DD') AS fecha_ingreso,
         r.estado,
         to_char(r.fecha_baja, 'YYYY-MM-DD') AS fecha_baja,
         r.motivo_baja, r.id_enfermedad, (SELECT e.nombre FROM public.enfermedades e WHERE e.id_enfermedad = r.id_enfermedad) AS enfermedad, r.foto_url, r.foto_mini, (r.foto IS NOT NULL) AS tiene_foto, r.notas, r.creado_por, r.creado_en, r.actualizado_en,
         f.nombre_finca,
         COALESCE(NULLIF(TRIM(f.id_privincia::text), ''), 'Sin provincia') AS region,
         r.id_potrero, po.nombre AS nombre_potrero,
         f.id_propietario,
         TRIM(CONCAT(u.nombre, ' ', COALESCE(u.apellidos, ''))) AS nombre_propietario,
         r.id_propietario AS id_dueno,
         TRIM(CONCAT(du.nombre, ' ', COALESCE(du.apellidos, ''))) AS nombre_dueno,
         (r.id_propietario IS DISTINCT FROM f.id_propietario) AS en_finca_ajena,
         cr.nombre AS nombre_raza,
         m.arete AS arete_madre, m.nombre AS nombre_madre,
         p.arete AS arete_padre, p.nombre AS nombre_padre,
         (SELECT COUNT(*) FROM public.reses h WHERE h.id_madre = r.id_res OR h.id_padre = r.id_res)::int AS total_crias,
         (SELECT COUNT(*) FROM public.res_gastos g WHERE g.id_res = r.id_res AND g.id_propietario IS NOT DISTINCT FROM r.id_propietario)::int AS total_gastos,
         (SELECT COALESCE(SUM(g.monto), 0) FROM public.res_gastos g WHERE g.id_res = r.id_res AND g.id_propietario IS NOT DISTINCT FROM r.id_propietario)::float AS monto_gastos
  FROM public.reses r
  JOIN public.fincas f ON f.id_finca = r.id_finca
  LEFT JOIN public.potreros po ON po.id_potrero = r.id_potrero
  LEFT JOIN public.usuarios u ON u."idUsuario" = f.id_propietario
  LEFT JOIN public.usuarios du ON du."idUsuario" = r.id_propietario
  LEFT JOIN public.cat_raza cr ON cr.id = r.id_raza
  LEFT JOIN public.reses m ON m.id_res = r.id_madre
  LEFT JOIN public.reses p ON p.id_res = r.id_padre`;

export const esAsociado = (req) => ['aso', 'asociado'].includes(String(req.userRol || '').trim().toLowerCase());

const auditar = (req, evento, descripcion) =>
  registrarAuditoria({
    idUsuario: req.userId,
    evento,
    descripcion,
    ip: req.ip,
    userAgent: req.headers['user-agent']
  }).catch(() => {});

/** ¿El rol activo tiene el permiso indicado sobre /mis-reses? (superadmin siempre). */
export async function tienePermiso(req, codigoPermiso) {
  if (resolverScope(req).esGlobal) return true;
  if (!req.userRolId) return false;
  const r = await query(
    `SELECT 1 FROM public.rol_menu_permiso rmp
     JOIN public.menus m ON m.id = rmp.menu_id
     JOIN public.permisos p ON p.id = rmp.permiso_id
     WHERE rmp.rol_id = $1 AND m.ruta = '/mis-reses' AND LOWER(p.codigo) = LOWER($2)
     LIMIT 1`,
    [req.userRolId, codigoPermiso]
  );
  return r.rowCount > 0;
}

/**
 * Condición SQL de alcance sobre la finca (alias f). Devuelve null si la
 * sesión no puede ver nada.
 */
function condicionAlcance(req, params) {
  const { esGlobal, idCapitulo } = resolverScope(req);
  if (esGlobal) return 'TRUE';
  // "Mis …" = solo datos propios: ningún rol (asociado, adm, tesorero…) ve datos ajenos.
  params.push(req.userId);
  return `(f.id_propietario = $${params.length} OR f.id_propietario_legal = $${params.length})`;
}

/**
 * Alcance sobre reses (alias r y f). Una res es visible si está en una finca
 * del alcance o si la sesión es su dueña (p. ej. pastando en finca ajena).
 * En modo 'editar' el asociado solo puede modificar las reses de las que es dueño.
 */
export function condicionRes(req, params, modo = 'ver') {
  const { esGlobal, idCapitulo } = resolverScope(req);
  if (esGlobal) return 'TRUE';
  // "Mis …" = solo datos propios: ningún rol (asociado, adm, tesorero…) ve datos ajenos.
  params.push(req.userId);
  const n = params.length;
  return modo === 'editar'
    ? `r.id_propietario = $${n}`
    : `(r.id_propietario = $${n} OR f.id_propietario = $${n} OR f.id_propietario_legal = $${n})`;
}

/** ¿La sesión puede operar sobre esta finca? Devuelve la finca o null. */
export async function fincaAccesible(req, idFinca) {
  const params = [idFinca];
  const cond = condicionAlcance(req, params);
  if (!cond) return null;
  const r = await query(
    `SELECT f.id_finca, f.id_propietario, f.nombre_finca FROM public.fincas f WHERE f.id_finca = $1 AND ${cond}`,
    params
  );
  return r.rows[0] || null;
}

/** Obtiene una res dentro del alcance de la sesión (o null). */
export async function resAccesible(req, idRes, modo = 'ver') {
  const params = [idRes];
  const cond = condicionRes(req, params, modo);
  if (!cond) return null;
  const r = await query(`${SELECT_RESES} WHERE r.id_res = $1 AND ${cond}`, params);
  return r.rows[0] || null;
}

const texto = (v, campo) => {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  if (!s) return null;
  return s.slice(0, LIMITES[campo] || 200);
};

const fecha = (v) => {
  if (!v) return null;
  const s = String(v).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) ? s : undefined;
};

const entero = (v) => {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : undefined;
};

/**
 * Normaliza y valida el cuerpo. Devuelve { datos } o { error }.
 */
function normalizar(body) {
  const datos = {
    id_finca: entero(body.id_finca),
    arete: texto(body.arete, 'arete'),
    nombre: texto(body.nombre, 'nombre'),
    sexo: String(body.sexo || '').trim().toUpperCase(),
    id_raza: entero(body.id_raza),
    fecha_nacimiento: fecha(body.fecha_nacimiento),
    categoria: texto(body.categoria, 'categoria'),
    proposito: texto(body.proposito, 'proposito'),
    color: texto(body.color, 'color'),
    hierro: texto(body.hierro, 'hierro'),
    id_madre: entero(body.id_madre),
    id_padre: entero(body.id_padre),
    peso_actual: body.peso_actual === '' || body.peso_actual == null ? null : Number(body.peso_actual),
    peso_ingreso: body.peso_ingreso === '' || body.peso_ingreso == null ? null : Number(body.peso_ingreso),
    origen: texto(body.origen, 'origen') || 'nacida',
    precio_compra: body.precio_compra === '' || body.precio_compra == null ? null : Number(body.precio_compra),
    fecha_ingreso: fecha(body.fecha_ingreso),
    estado: texto(body.estado, 'estado') || 'activa',
    fecha_baja: fecha(body.fecha_baja),
    motivo_baja: texto(body.motivo_baja, 'motivo_baja'),
    foto_url: texto(body.foto_url, 'foto_url'),
    notas: texto(body.notas, 'notas')
  };

  if (!datos.id_finca) return { error: 'Debe seleccionar la finca donde está la res.' };
  if (!SEXOS.includes(datos.sexo)) return { error: 'El sexo debe ser Macho (M) o Hembra (H).' };
  if (datos.id_raza === undefined) return { error: 'Raza inválida.' };
  if (datos.id_madre === undefined || datos.id_padre === undefined) return { error: 'Madre o padre inválido.' };
  for (const campo of ['fecha_nacimiento', 'fecha_ingreso', 'fecha_baja']) {
    if (datos[campo] === undefined) return { error: `La fecha "${campo.replace('_', ' ')}" no es válida.` };
  }
  const hoy = new Date().toISOString().slice(0, 10);
  if (datos.fecha_nacimiento && datos.fecha_nacimiento > hoy) return { error: 'La fecha de nacimiento no puede ser futura.' };
  if (datos.categoria && !CATEGORIAS.includes(datos.categoria)) return { error: 'Categoría inválida.' };
  if (datos.proposito && !PROPOSITOS.includes(datos.proposito)) return { error: 'Propósito inválido.' };
  if (!ORIGENES.includes(datos.origen)) return { error: 'Origen inválido.' };
  if (datos.origen !== 'comprada') datos.precio_compra = null;
  if (datos.precio_compra !== null && (!Number.isFinite(datos.precio_compra) || datos.precio_compra < 0 || datos.precio_compra > 9999999999)) {
    return { error: 'El precio de compra debe ser un número mayor o igual a 0.' };
  }
  if (!ESTADOS.includes(datos.estado)) return { error: 'Estado inválido.' };
  if (datos.peso_actual !== null && (!Number.isFinite(datos.peso_actual) || datos.peso_actual < 0 || datos.peso_actual > 5000)) {
    return { error: 'El peso debe ser un número entre 0 y 5000 kg.' };
  }
  if (datos.peso_ingreso !== null && (!Number.isFinite(datos.peso_ingreso) || datos.peso_ingreso <= 0 || datos.peso_ingreso > 5000)) {
    return { error: 'El peso de ingreso debe ser un número mayor que 0 y hasta 5000 kg.' };
  }
  if (datos.estado === 'activa') {
    datos.fecha_baja = null;
    datos.motivo_baja = null;
  } else if (!datos.fecha_baja) {
    datos.fecha_baja = hoy;
  }
  return { datos };
}

/**
 * Validaciones que requieren BD: arete único por propietario, padres válidos.
 */
async function validarRelaciones(req, datos, idPropietario, idResActual = null) {
  if (datos.arete) {
    const dup = await query(
      `SELECT r.id_res FROM public.reses r
       WHERE lower(r.arete) = lower($1) AND r.id_propietario = $2 AND ($3::bigint IS NULL OR r.id_res <> $3)
       LIMIT 1`,
      [datos.arete, idPropietario, idResActual]
    );
    if (dup.rowCount > 0) return `Ya existe una res con el arete "${datos.arete}" para este propietario.`;
  }

  for (const [campo, sexo, etiqueta, art, propio] of [['id_madre', 'H', 'madre', 'La', 'propia'], ['id_padre', 'M', 'padre', 'El', 'propio']]) {
    const id = datos[campo];
    if (!id) continue;
    if (idResActual && Number(id) === Number(idResActual)) return `Una res no puede ser su ${propio} ${etiqueta}.`;
    const pariente = await resAccesible(req, id);
    if (!pariente) return `${art} ${etiqueta} seleccionad${sexo === 'H' ? 'a' : 'o'} no existe o no está a su alcance.`;
    if (pariente.sexo !== sexo) return `${art} ${etiqueta} debe ser ${sexo === 'H' ? 'hembra' : 'macho'}.`;
    if (datos.fecha_nacimiento && pariente.fecha_nacimiento && pariente.fecha_nacimiento >= datos.fecha_nacimiento) {
      return `${art} ${etiqueta} debe haber nacido antes que la cría.`;
    }
  }
  return null;
}

const COLUMNAS = [
  'id_finca', 'arete', 'nombre', 'sexo', 'id_raza', 'fecha_nacimiento', 'categoria', 'proposito',
  'color', 'hierro', 'id_madre', 'id_padre', 'peso_actual', 'peso_ingreso', 'origen', 'precio_compra', 'fecha_ingreso', 'estado',
  'fecha_baja', 'motivo_baja', 'foto_url', 'notas'
];

/** GET /api/reses?finca=&estado=&sexo= */
export const getReses = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'ver'))) {
      return res.status(403).json({ message: 'Su rol no tiene permiso para ver reses.' });
    }
    const params = [];
    const cond = condicionRes(req, params, 'ver');
    if (!cond) return res.status(200).json([]);

    const filtros = [cond];
    const idFinca = entero(req.query.finca);
    if (idFinca) { params.push(idFinca); filtros.push(`r.id_finca = $${params.length}`); }
    if (ESTADOS.includes(req.query.estado)) { params.push(req.query.estado); filtros.push(`r.estado = $${params.length}`); }
    const sexo = String(req.query.sexo || '').toUpperCase();
    if (SEXOS.includes(sexo)) { params.push(sexo); filtros.push(`r.sexo = $${params.length}`); }

    const r = await query(`${SELECT_RESES} WHERE ${filtros.join(' AND ')} ORDER BY r.id_res DESC`, params);
    // soy_dueno: la sesión puede moverla/venderla. ajena_en_mi_finca: es de otro y está en mi terreno
    // (el dueño del terreno solo puede "entregarla" a una finca de su dueño).
    const global = resolverScope(req).esGlobal;
    const yo = Number(req.userId);
    return res.status(200).json(r.rows.map(x => ({
      ...x,
      soy_dueno: global || Number(x.id_dueno) === yo,
      ajena_en_mi_finca: Number(x.id_dueno) !== yo && Number(x.id_propietario) === yo
    })));
  } catch (error) {
    next(error);
  }
};

/** GET /api/reses/:id (incluye las crías) */
export const getResById = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'ver'))) {
      return res.status(403).json({ message: 'Su rol no tiene permiso para ver reses.' });
    }
    const id = entero(req.params.id);
    const r = id ? await resAccesible(req, id) : null;
    if (!r) return res.status(404).json({ message: 'Res no encontrada.' });

    const crias = await query(
      `SELECT id_res, arete, nombre, sexo, to_char(fecha_nacimiento, 'YYYY-MM-DD') AS fecha_nacimiento, estado
       FROM public.reses WHERE id_madre = $1 OR id_padre = $1 ORDER BY fecha_nacimiento NULLS LAST, id_res`,
      [id]
    );
    return res.status(200).json({ ...r, crias: crias.rows });
  } catch (error) {
    next(error);
  }
};

/** POST /api/reses */
export const crearRes = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'crear'))) {
      return res.status(403).json({ message: 'Su rol no tiene permiso para registrar reses.' });
    }
    const { datos, error } = normalizar(req.body || {});
    if (error) return res.status(400).json({ message: error });
    const enf = await enfermedadMuerte(datos.estado, req.body);
    if (enf.error) return res.status(400).json({ message: enf.error });

    const finca = await fincaAccesible(req, datos.id_finca);
    if (!finca) return res.status(403).json({ message: 'La finca seleccionada no existe o no le pertenece.' });

    // Dueño de la res: el asociado que la registra; para otros roles, el propietario de la finca.
    const idDueno = esAsociado(req) ? Number(req.userId) : Number(finca.id_propietario);

    const errorRel = await validarRelaciones(req, datos, idDueno);
    if (errorRel) return res.status(400).json({ message: errorRel });

    // Recién registrada: si no trae peso actual, pesa lo que pesó al ingresar
    if (datos.peso_actual === null && datos.peso_ingreso !== null) datos.peso_actual = datos.peso_ingreso;
    const valores = COLUMNAS.map(c => datos[c]);
    valores.push(req.userId, idDueno);
    const placeholders = valores.map((_, i) => `$${i + 1}`).join(', ');
    const ins = await query(
      `INSERT INTO public.reses (${COLUMNAS.join(', ')}, creado_por, id_propietario) VALUES (${placeholders}) RETURNING id_res`,
      valores
    );
    const idRes = ins.rows[0].id_res;
    await guardarEnfermedadMuerte(idRes, enf.idEnf, req);
    auditar(req, 'RES_CREADA', `Res #${idRes} (${datos.arete || datos.nombre || 'sin arete'}) en finca #${datos.id_finca}`);
    return res.status(201).json({ message: 'Res registrada exitosamente.', res: await resAccesible(req, idRes) });
  } catch (error) {
    next(error);
  }
};

/**
 * Enfermedad de la que murió la res. Solo cuenta si está «muerta»; si no, se limpia.
 * Si el cuerpo no trae id_enfermedad (p. ej. la app), se deja la que ya tenía (undefined).
 */
async function enfermedadMuerte(estado, body) {
  if (estado !== 'muerta') return { idEnf: null };
  if (!body || !('id_enfermedad' in body)) return { idEnf: undefined };
  if (!body.id_enfermedad) return { idEnf: null };
  if (!(await enfermedadValida(body.id_enfermedad, 'res'))) return { error: 'La enfermedad no está en el catálogo de reses.' };
  return { idEnf: Number(body.id_enfermedad) };
}
async function guardarEnfermedadMuerte(idRes, idEnf, req) {
  if (idEnf === undefined) return;
  await query('UPDATE public.reses SET id_enfermedad = $2 WHERE id_res = $1', [idRes, idEnf]);
  if (!idEnf) return;
  const r = (await query('SELECT id_finca, id_propietario FROM public.reses WHERE id_res = $1', [idRes])).rows[0];
  if (r) enSegundoPlano(() => avisarEnfermedad({ origen: 'res_muerte', idRegistro: idRes, especie: 'res', idEnfermedad: idEnf, estado: 'muerte',
    idFinca: r.id_finca, idPropietario: r.id_dueno ?? r.id_propietario, cantidad: 1, idActor: req.userId }));
}

/** PUT /api/reses/:id */
export const actualizarRes = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) {
      return res.status(403).json({ message: 'Su rol no tiene permiso para editar reses.' });
    }
    const id = entero(req.params.id);
    const actual = id ? await resAccesible(req, id, 'editar') : null;
    if (!actual) return res.status(404).json({ message: 'Res no encontrada o no es el dueño.' });

    const { datos, error } = normalizar(req.body || {});
    if (error) return res.status(400).json({ message: error });
    const enf = await enfermedadMuerte(datos.estado, req.body);
    if (enf.error) return res.status(400).json({ message: enf.error });

    // Cambiar de finca desde el formulario solo hacia fincas propias; los traslados
    // a fincas de terceros se hacen con "Mover hato".
    if (Number(datos.id_finca) !== Number(actual.id_finca)) {
      const finca = await fincaAccesible(req, datos.id_finca);
      if (!finca) return res.status(403).json({ message: 'La finca seleccionada no existe o no le pertenece. Use "Mover hato" para trasladar a otra finca.' });
    }

    const errorRel = await validarRelaciones(req, datos, actual.id_dueno, id);
    if (errorRel) return res.status(400).json({ message: errorRel });

    const sets = COLUMNAS.map((c, i) => `${c} = $${i + 1}`).join(', ');
    const valores = COLUMNAS.map(c => datos[c]);
    valores.push(id);
    await query(
      `UPDATE public.reses SET ${sets}, actualizado_en = now() WHERE id_res = $${valores.length}`,
      valores
    );
    if (Number(datos.id_finca) !== Number(actual.id_finca)) {
      await query('UPDATE public.reses SET id_potrero = NULL WHERE id_res = $1', [id]);
    }
    // El peso al nacer también queda en el parto de la madre (para estadísticas de nacimientos)
    if (datos.origen === 'nacida') {
      await query(
        `UPDATE public.res_reproduccion e SET crias = (
           SELECT jsonb_agg(CASE WHEN (c->>'id_res')::bigint = $1 THEN c || jsonb_build_object('peso', $2::float) ELSE c END ORDER BY n)
           FROM jsonb_array_elements(e.crias) WITH ORDINALITY AS t(c, n))
         WHERE e.tipo = 'parto' AND jsonb_typeof(e.crias) = 'array'
           AND EXISTS (SELECT 1 FROM jsonb_array_elements(e.crias) c WHERE (c->>'id_res')::bigint = $1)`,
        [id, datos.peso_ingreso]);
    }
    await guardarEnfermedadMuerte(id, enf.idEnf, req);
    auditar(req, 'RES_ACTUALIZADA', `Res #${id} actualizada (estado=${datos.estado})`);
    return res.status(200).json({ message: 'Res actualizada.', res: await resAccesible(req, id) });
  } catch (error) {
    next(error);
  }
};

/** DELETE /api/reses/:id — solo si no tiene crías registradas (si las tiene, dar de baja). */
export const eliminarRes = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'eliminar'))) {
      return res.status(403).json({ message: 'Su rol no tiene permiso para eliminar reses.' });
    }
    const id = entero(req.params.id);
    const actual = id ? await resAccesible(req, id, 'editar') : null;
    if (!actual) return res.status(404).json({ message: 'Res no encontrada o no es el dueño.' });

    if (actual.total_crias > 0) {
      return res.status(409).json({
        message: `No se puede eliminar: tiene ${actual.total_crias} cría(s) registradas. Márquela como vendida, muerta, etc.`
      });
    }
    // Pasto en finca ajena: borrar la res borraría sus días de pasto (lo que el dueño
    // de la finca aún no cobra) y el detalle de los cobros de alquiler ya hechos.
    const pasto = await query(
      `SELECT EXISTS (SELECT 1 FROM public.res_estadias e JOIN public.fincas f ON f.id_finca = e.id_finca
                      WHERE e.id_res = $1 AND e.id_propietario IS NOT NULL AND f.id_propietario IS DISTINCT FROM e.id_propietario) AS ajena,
              EXISTS (SELECT 1 FROM public.res_gastos g WHERE g.id_res = $1 AND g.tipo = 'alquiler') AS cobrada`,
      [id]
    );
    if (pasto.rows[0]?.ajena || pasto.rows[0]?.cobrada) {
      return res.status(409).json({
        message: 'No se puede eliminar: esta res estuvo pastando en una finca ajena y su alquiler de pasto se perdería. ' +
          'Si la vendió, murió o la entregó, márquela como vendida, muerta, etc.: desde esa fecha deja de contar para el alquiler.'
      });
    }
    await query('DELETE FROM public.reses WHERE id_res = $1', [id]);
    auditar(req, 'RES_ELIMINADA', `Res #${id} (${actual.arete || actual.nombre || 'sin arete'}) eliminada`);
    return res.status(200).json({ message: 'Res eliminada.' });
  } catch (error) {
    next(error);
  }
};

// ======================= GASTOS POR RES =======================

// Los tipos de gasto válidos viven en public.tipos_gasto (ámbito 'res'); ver helpers/tipos-gasto.js

const SELECT_GASTOS = `
  SELECT g.id_gasto, g.id_res, to_char(g.fecha, 'YYYY-MM-DD') AS fecha, g.tipo, g.descripcion,
         g.cantidad::float AS cantidad, g.unidad, g.monto::float AS monto, g.proveedor, g.notas,
         g.id_enfermedad, g.dias_retiro_leche, (SELECT e.nombre FROM public.enfermedades e WHERE e.id_enfermedad = g.id_enfermedad) AS enfermedad,
         g.creado_en, g.id_compra, gc.total_reses AS compra_total_reses, gc.monto_total::float AS compra_monto_total, gc.metodo AS compra_metodo
  FROM public.res_gastos g
  LEFT JOIN public.gastos_compartidos gc ON gc.id_compra = g.id_compra`;

const COLUMNAS_GASTO = ['fecha', 'tipo', 'descripcion', 'cantidad', 'unidad', 'monto', 'proveedor', 'notas', 'id_enfermedad', 'dias_retiro_leche'];

const textoCorto = (v, max) => {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
};

function normalizarGasto(body) {
  const hoy = new Date().toISOString().slice(0, 10);
  const datos = {
    fecha: body.fecha ? fecha(body.fecha) : hoy,
    tipo: String(body.tipo || '').trim().toLowerCase(),
    descripcion: textoCorto(body.descripcion, 200),
    cantidad: body.cantidad === '' || body.cantidad == null ? null : Number(body.cantidad),
    unidad: textoCorto(body.unidad, 20),
    monto: body.monto === '' || body.monto == null ? 0 : Number(body.monto),
    proveedor: textoCorto(body.proveedor, 120),
    notas: textoCorto(body.notas, 1000),
    id_enfermedad: entero(body.id_enfermedad) || null,
    // Lechería L8: días en que la leche de la vaca no se vende (solo gastos de salud)
    dias_retiro_leche: leerDiasRetiro(body.dias_retiro_leche)
  };
  if (!datos.fecha) return { error: 'La fecha del gasto no es válida.' };
  if (Number.isNaN(datos.dias_retiro_leche)) return { error: MSG_RETIRO };
  if (datos.fecha > hoy) return { error: 'La fecha del gasto no puede ser futura.' };
  if (!datos.tipo) return { error: 'Seleccione un tipo de gasto válido.' };
  if (!Number.isFinite(datos.monto) || datos.monto < 0 || datos.monto > 9999999999) {
    return { error: 'El monto debe ser un número mayor o igual a 0.' };
  }
  if (datos.cantidad !== null && (!Number.isFinite(datos.cantidad) || datos.cantidad < 0 || datos.cantidad > 99999999)) {
    return { error: 'La cantidad debe ser un número mayor o igual a 0.' };
  }
  return { datos };
}

/** Verifica permiso + res en alcance; si no procede responde el error y devuelve null. */
async function resParaGastos(req, res, permiso) {
  if (!(await tienePermiso(req, permiso))) {
    res.status(403).json({ message: 'Su rol no tiene permiso para esta acción sobre reses.' });
    return null;
  }
  const id = entero(req.params.id);
  const r = id ? await resAccesible(req, id, permiso === 'ver' ? 'ver' : 'editar') : null;
  if (!r) {
    res.status(404).json({ message: permiso === 'ver' ? 'Res no encontrada.' : 'Res no encontrada o no es el dueño.' });
    return null;
  }
  return r;
}

/** GET /api/reses/:id/gastos */
export const getGastos = async (req, res, next) => {
  try {
    const r = await resParaGastos(req, res, 'ver');
    if (!r) return;
    const soloPropios = esAsociado(req) && !resolverScope(req).esGlobal;
    const g = await query(
      `${SELECT_GASTOS} WHERE g.id_res = $1 ${soloPropios ? 'AND (g.id_propietario = $2 OR g.id_propietario IS NULL)' : ''}
       ORDER BY g.fecha DESC, g.id_gasto DESC`,
      soloPropios ? [r.id_res, req.userId] : [r.id_res]
    );
    return res.status(200).json(g.rows);
  } catch (error) {
    next(error);
  }
};

/** POST /api/reses/:id/gastos */
export const crearGasto = async (req, res, next) => {
  try {
    const r = await resParaGastos(req, res, 'crear');
    if (!r) return;
    const { datos, error } = normalizarGasto(req.body || {});
    if (error) return res.status(400).json({ message: error });
    if (!(await tipoGastoValido('res', datos.tipo))) return res.status(400).json({ message: 'Seleccione un tipo de gasto válido.' });
    if (datos.id_enfermedad && !(await enfermedadValida(datos.id_enfermedad, 'res'))) return res.status(400).json({ message: 'La enfermedad no está en el catálogo de reses.' });
    if (datos.dias_retiro_leche && !(await esTipoSalud(datos.tipo))) datos.dias_retiro_leche = null;

    const valores = [r.id_res, ...COLUMNAS_GASTO.map(c => datos[c]), req.userId];
    const ins = await query(
      `INSERT INTO public.res_gastos (id_res, ${COLUMNAS_GASTO.join(', ')}, creado_por)
       VALUES (${valores.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id_gasto`,
      valores
    );
    const idGasto = ins.rows[0].id_gasto;
    auditar(req, 'RES_GASTO_CREADO', `Gasto #${idGasto} (${datos.tipo}, ${datos.monto}) en res #${r.id_res}`);
    return res.status(201).json({ message: 'Gasto registrado.', id_gasto: idGasto });
  } catch (error) {
    next(error);
  }
};

/** PUT /api/reses/:id/gastos/:idGasto */
export const actualizarGasto = async (req, res, next) => {
  try {
    const r = await resParaGastos(req, res, 'editar');
    if (!r) return;
    const idGasto = entero(req.params.idGasto);
    if (!idGasto) return res.status(404).json({ message: 'Gasto no encontrado.' });
    const parte = await query('SELECT id_compra, tipo FROM public.res_gastos WHERE id_gasto = $1 AND id_res = $2', [idGasto, r.id_res]);
    if (parte.rows[0]?.id_compra) {
      return res.status(409).json({ message: `Este gasto es parte de la compra #${parte.rows[0].id_compra}. Para corregirlo, anule la compra completa en "Gastos compartidos" y regístrela de nuevo.` });
    }
    const { datos, error } = normalizarGasto(req.body || {});
    if (error) return res.status(400).json({ message: error });
    if (!(await tipoGastoValido('res', datos.tipo, parte.rows[0]?.tipo))) return res.status(400).json({ message: 'Seleccione un tipo de gasto válido.' });
    if (datos.id_enfermedad && !(await enfermedadValida(datos.id_enfermedad, 'res'))) return res.status(400).json({ message: 'La enfermedad no está en el catálogo de reses.' });
    if (datos.dias_retiro_leche && !(await esTipoSalud(datos.tipo))) datos.dias_retiro_leche = null;

    const n = COLUMNAS_GASTO.length;
    const up = await query(
      `UPDATE public.res_gastos SET ${COLUMNAS_GASTO.map((c, i) => `${c} = $${i + 1}`).join(', ')}, actualizado_en = now()
       WHERE id_gasto = $${n + 1} AND id_res = $${n + 2}`,
      [...COLUMNAS_GASTO.map(c => datos[c]), idGasto, r.id_res]
    );
    if (up.rowCount === 0) return res.status(404).json({ message: 'Gasto no encontrado.' });
    auditar(req, 'RES_GASTO_ACTUALIZADO', `Gasto #${idGasto} de res #${r.id_res} actualizado`);
    return res.status(200).json({ message: 'Gasto actualizado.' });
  } catch (error) {
    next(error);
  }
};

/** DELETE /api/reses/:id/gastos/:idGasto */
export const eliminarGasto = async (req, res, next) => {
  try {
    const r = await resParaGastos(req, res, 'eliminar');
    if (!r) return;
    const idGasto = entero(req.params.idGasto);
    if (!idGasto) return res.status(404).json({ message: 'Gasto no encontrado.' });
    const parte = await query('SELECT id_compra FROM public.res_gastos WHERE id_gasto = $1 AND id_res = $2', [idGasto, r.id_res]);
    if (parte.rows[0]?.id_compra) {
      return res.status(409).json({ message: `Este gasto es parte de la compra #${parte.rows[0].id_compra}. Para corregirlo, anule la compra completa en "Gastos compartidos" y regístrela de nuevo.` });
    }
    const del = await query('DELETE FROM public.res_gastos WHERE id_gasto = $1 AND id_res = $2', [idGasto, r.id_res]);
    if (del.rowCount === 0) return res.status(404).json({ message: 'Gasto no encontrado.' });
    auditar(req, 'RES_GASTO_ELIMINADO', `Gasto #${idGasto} de res #${r.id_res} eliminado`);
    return res.status(200).json({ message: 'Gasto eliminado.' });
  } catch (error) {
    next(error);
  }
};

/**
 * PUT /api/reses/potrero { reses:[ids], id_potrero|null } — asigna (o quita) el
 * potrero a varias reses. El potrero debe ser de la finca donde está cada res.
 */
export const asignarPotrero = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: 'Su rol no tiene permiso para editar reses.' });
    const ids = [...new Set((Array.isArray(req.body?.reses) ? req.body.reses : []).map(entero).filter(Boolean))];
    if (!ids.length) return res.status(400).json({ message: 'Seleccione al menos una res.' });
    if (ids.length > 2000) return res.status(400).json({ message: 'Demasiadas reses (máximo 2000).' });
    const idPotrero = req.body?.id_potrero == null || req.body.id_potrero === '' ? null : entero(req.body.id_potrero);
    if (idPotrero === undefined) return res.status(400).json({ message: 'Potrero inválido.' });

    let potrero = null;
    if (idPotrero) {
      const p = await query('SELECT id_potrero, id_finca, nombre FROM public.potreros WHERE id_potrero = $1', [idPotrero]);
      potrero = p.rows[0];
      if (!potrero) return res.status(404).json({ message: 'Potrero no encontrado.' });
    }
    const anteriores = [];
    for (const id of ids) {
      const r = await resAccesible(req, id, 'editar');
      if (!r) return res.status(403).json({ message: `La res #${id} no existe o usted no es su dueño.` });
      if (r.id_potrero) anteriores.push(Number(r.id_potrero));
      if (potrero && Number(r.id_finca) !== Number(potrero.id_finca)) {
        return res.status(400).json({ message: `La res ${r.arete || '#' + id} está en ${r.nombre_finca}; el potrero "${potrero.nombre}" es de otra finca.` });
      }
    }
    // La ocupación de los potreros (entrada / descanso) se actualiza sola con la fecha de hoy
    const hoy = new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10);
    await withTransaction(async (tx) => {
      await tx('UPDATE public.reses SET id_potrero = $1, actualizado_en = now() WHERE id_res = ANY($2::bigint[])', [idPotrero, ids]);
      await sincronizarPotreros(tx, [...anteriores, idPotrero], hoy, req.userId);
    });
    auditar(req, 'RES_POTRERO', `${ids.length} res(es) ${potrero ? 'al potrero #' + potrero.id_potrero + ' (' + potrero.nombre + ')' : 'sin potrero'}`);
    return res.status(200).json({ message: potrero ? `${ids.length} res(es) asignadas al potrero "${potrero.nombre}".` : `Se quitó el potrero a ${ids.length} res(es).` });
  } catch (error) {
    next(error);
  }
};

// ---------------------------------------------------------------------------
// Foto de la res (base64): la foto reducida (~800 px) y una miniatura para listas
// ---------------------------------------------------------------------------

/** GET /api/reses/:id/foto */
export const getFotoRes = async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0 || !(await tienePermiso(req, 'ver'))) return res.status(404).json({ message: 'Res no encontrada.' });
    if (!(await resAccesible(req, id, 'ver'))) return res.status(404).json({ message: 'Res no encontrada.' });
    const r = await query('SELECT foto FROM public.reses WHERE id_res = $1', [id]);
    return res.status(200).json({ foto: r.rows[0]?.foto || null });
  } catch (error) {
    next(error);
  }
};

/** PUT /api/reses/:id/foto { foto, foto_mini } — solo el dueño */
export const guardarFotoRes = async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: 'Su rol no tiene permiso para editar reses.' });
    if (!Number.isInteger(id) || id <= 0 || !(await resAccesible(req, id, 'editar'))) {
      return res.status(404).json({ message: 'La res no existe o usted no es su dueño.' });
    }
    const { foto, mini, error, status } = leerFoto(req.body);
    if (error) return res.status(status).json({ message: error });
    await query('UPDATE public.reses SET foto = $2, foto_mini = $3, actualizado_en = now() WHERE id_res = $1', [id, foto, mini]);
    return res.status(200).json({ message: 'Foto guardada.' });
  } catch (error) {
    next(error);
  }
};

/** DELETE /api/reses/:id/foto — solo el dueño */
export const borrarFotoRes = async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: 'Su rol no tiene permiso para editar reses.' });
    if (!Number.isInteger(id) || id <= 0 || !(await resAccesible(req, id, 'editar'))) {
      return res.status(404).json({ message: 'La res no existe o usted no es su dueño.' });
    }
    await query('UPDATE public.reses SET foto = NULL, foto_mini = NULL, actualizado_en = now() WHERE id_res = $1', [id]);
    return res.status(200).json({ message: 'Foto eliminada.' });
  } catch (error) {
    next(error);
  }
};

// ---------------------------------------------------------------------------
// Casos de enfermos de una res (sospecha o confirmada por veterinario)
// ---------------------------------------------------------------------------
/** GET /api/reses/:id/casos */
export const getCasos = async (req, res, next) => {
  try {
    const r = await resParaGastos(req, res, 'ver');
    if (!r) return;
    const c = await query(
      `SELECT c.id_caso, to_char(c.fecha, 'YYYY-MM-DD') AS fecha, c.id_enfermedad, e.nombre AS enfermedad, e.notificable, c.estado, c.veterinario, c.notas
       FROM public.res_casos c LEFT JOIN public.enfermedades e ON e.id_enfermedad = c.id_enfermedad
       WHERE c.id_res = $1 ORDER BY c.fecha DESC, c.id_caso DESC`, [r.id_res]);
    return res.status(200).json(c.rows);
  } catch (error) { next(error); }
};

/** POST /api/reses/:id/casos */
export const crearCaso = async (req, res, next) => {
  try {
    const r = await resParaGastos(req, res, 'crear');
    if (!r) return;
    const { d, error } = await normalizarCasoComun(req.body || {}, 'res');
    if (error) return res.status(400).json({ message: error });
    const ins = await query('INSERT INTO public.res_casos (id_res, fecha, id_enfermedad, estado, veterinario, notas, creado_por) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id_caso',
      [r.id_res, d.fecha, d.idEnf, d.estado, d.veterinario, d.notas, req.userId]);
    if (d.idEnf) enSegundoPlano(() => avisarEnfermedad({ origen: 'res_caso', idRegistro: ins.rows[0].id_caso, especie: 'res', idEnfermedad: d.idEnf, estado: d.estado,
      idFinca: r.id_finca, idPropietario: r.id_dueno ?? r.id_propietario, cantidad: 1, idActor: req.userId }));
    auditar(req, 'RES_CASO_CREADO', `Caso de enfermedad (${d.estado}) en res #${r.id_res}`);
    return res.status(201).json({ message: 'Caso registrado.' });
  } catch (error) { next(error); }
};

/** PUT /api/reses/:id/casos/:idCaso */
export const actualizarCaso = async (req, res, next) => {
  try {
    const r = await resParaGastos(req, res, 'editar');
    if (!r) return;
    const { d, error } = await normalizarCasoComun(req.body || {}, 'res');
    if (error) return res.status(400).json({ message: error });
    const up = await query(
      `UPDATE public.res_casos SET fecha = $3, id_enfermedad = $4, estado = $5, veterinario = $6, notas = $7, actualizado_en = now()
       WHERE id_caso = $1 AND id_res = $2`,
      [entero(req.params.idCaso), r.id_res, d.fecha, d.idEnf, d.estado, d.veterinario, d.notas]);
    if (!up.rowCount) return res.status(404).json({ message: 'Caso no encontrado.' });
    if (d.idEnf) enSegundoPlano(() => avisarEnfermedad({ origen: 'res_caso', idRegistro: entero(req.params.idCaso), especie: 'res', idEnfermedad: d.idEnf, estado: d.estado,
      idFinca: r.id_finca, idPropietario: r.id_dueno ?? r.id_propietario, cantidad: 1, idActor: req.userId }));
    return res.status(200).json({ message: d.estado === 'confirmada' ? 'Caso confirmado.' : 'Caso actualizado.' });
  } catch (error) { next(error); }
};

/** DELETE /api/reses/:id/casos/:idCaso */
export const eliminarCaso = async (req, res, next) => {
  try {
    const r = await resParaGastos(req, res, 'eliminar');
    if (!r) return;
    const del = await query('DELETE FROM public.res_casos WHERE id_caso = $1 AND id_res = $2', [entero(req.params.idCaso), r.id_res]);
    if (!del.rowCount) return res.status(404).json({ message: 'Caso no encontrado.' });
    return res.status(200).json({ message: 'Caso borrado.' });
  } catch (error) { next(error); }
};
