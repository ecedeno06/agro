import { query } from '../db.js';
import { resolverScope } from '../security/scope.helper.js';

/** Reglas de acceso a los datos de una finca (producción, costos…). */

const idValido = (v) => {
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

/** La sesión es la del dueño de la finca o su propietario legal (el superadmin NO cuenta). */
export async function esDuenoDeFinca(req, idFinca) {
  const id = idValido(idFinca);
  if (!id || !req.userId) return false;
  const r = await query(
    'SELECT 1 FROM public.fincas WHERE id_finca = $1 AND (id_propietario = $2 OR id_propietario_legal = $2)',
    [id, req.userId]
  );
  return r.rowCount > 0;
}

/** Puede cambiar la producción: dueño, propietario legal o superadmin. */
export async function puedeOperarFinca(req, idFinca) {
  if (!idValido(idFinca)) return false;
  return resolverScope(req).esGlobal || esDuenoDeFinca(req, idFinca);
}

/** Puede ver la producción: además, los roles administrativos del capítulo del dueño (no otros asociados). */
export async function puedeConsultarFinca(req, idFinca) {
  if (await puedeOperarFinca(req, idFinca)) return true;
  const { idCapitulo } = resolverScope(req);
  const esAsociado = ['aso', 'asociado'].includes(String(req.userRol || '').trim().toLowerCase());
  if (!idValido(idFinca) || !req.userRol || esAsociado || idCapitulo == null) return false;
  const r = await query(
    `SELECT 1 FROM public.fincas f
     JOIN public.usuario_rol ur ON ur.id_usuario = f.id_propietario AND ur.activo = true AND ur.id_capitulo = $2
     WHERE f.id_finca = $1 LIMIT 1`,
    [idFinca, idCapitulo]
  );
  return r.rowCount > 0;
}
