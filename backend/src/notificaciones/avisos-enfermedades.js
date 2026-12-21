import { query } from '../db.js';
import { crearNotificaciones, usuariosDelCapitulo } from './notificaciones.service.js';

/**
 * Avisos de enfermedades (fase E3). Se llaman en segundo plano DESPUÉS de guardar.
 *
 *  1. Enfermedad de notificación obligatoria (aunque sea sospecha): aviso inmediato a los superadmin,
 *     con el asociado, la finca y la zona (el superadmin lo ve todo).
 *  2. Posible brote: la misma enfermedad en BROTE_FINCAS fincas distintas del mismo distrito
 *     en los últimos BROTE_DIAS días (casos o muertes de aves, cerdos y reses). Avisa a los
 *     superadmin y a la administración de los capítulos de esas fincas, SIN nombres.
 *
 * La tabla avisos_enfermedades evita repetir: un aviso por registro y estado, y un aviso de brote
 * por enfermedad y distrito cada BROTE_DIAS días.
 */
export const BROTE_FINCAS = 3;
export const BROTE_DIAS = 14;

const ESPECIE = { ave: ['ave', 'aves'], cerdo: ['cerdo', 'cerdos'], res: ['res', 'reses'] };
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const QUE = { sospecha: 'sospecha', confirmada: 'confirmada por veterinario', muerte: 'muerte' };

/** Casos y muertes con enfermedad, con su finca y fecha (aves, cerdos y reses). */
export const SQL_EVENTOS = `
  SELECT b.id_enfermedad, b.fecha, l.id_finca FROM public.aves_bajas b JOIN public.aves_lotes l ON l.id_lote = b.id_lote WHERE b.id_enfermedad IS NOT NULL
  UNION ALL SELECT c.id_enfermedad, c.fecha, l.id_finca FROM public.aves_casos c JOIN public.aves_lotes l ON l.id_lote = c.id_lote WHERE c.id_enfermedad IS NOT NULL
  UNION ALL SELECT b.id_enfermedad, b.fecha, l.id_finca FROM public.cerdos_bajas b JOIN public.cerdos_lotes l ON l.id_lote = b.id_lote WHERE b.id_enfermedad IS NOT NULL
  UNION ALL SELECT c.id_enfermedad, c.fecha, l.id_finca FROM public.cerdos_casos c JOIN public.cerdos_lotes l ON l.id_lote = c.id_lote WHERE c.id_enfermedad IS NOT NULL
  UNION ALL SELECT r.id_enfermedad, r.fecha_baja, r.id_finca FROM public.reses r WHERE r.id_enfermedad IS NOT NULL AND r.estado = 'muerta'
  UNION ALL SELECT c.id_enfermedad, c.fecha, r.id_finca FROM public.res_casos c JOIN public.reses r ON r.id_res = c.id_res WHERE c.id_enfermedad IS NOT NULL`;

/** Fincas del mismo distrito con la enfermedad en los últimos días ($1 enfermedad, $2 provincia, $3 distrito). */
export const SQL_BROTE = `
  SELECT DISTINCT e.id_finca, f.id_propietario
  FROM (${SQL_EVENTOS}) e
  JOIN public.fincas f ON f.id_finca = e.id_finca
  WHERE e.id_enfermedad = $1
    AND e.fecha >= (now() AT TIME ZONE 'America/Panama')::date - ${BROTE_DIAS}
    AND LOWER(TRIM(COALESCE(f.id_privincia::text, ''))) = LOWER(TRIM($2))
    AND LOWER(TRIM(COALESCE(f.id_distrito::text, ''))) = LOWER(TRIM($3))`;

async function superadmins(excluir = []) {
  const r = await query(
    `SELECT DISTINCT u."idUsuario" AS id
     FROM public.usuario_rol ur
     JOIN public.catalogo_rol cr ON cr.idrol = ur.id_rol
     JOIN public.usuarios u ON u."idUsuario" = ur.id_usuario
     WHERE LOWER(cr.codigo) = 'superadmin' AND ur.activo = true AND u.activo = true`);
  const fuera = new Set(excluir.map(Number));
  return r.rows.map(x => Number(x.id)).filter(id => !fuera.has(id));
}

/** Reserva la clave del aviso. Si `renovarDias`, se puede volver a avisar pasado ese tiempo. */
async function reservar(clave, renovarDias = null) {
  const r = renovarDias
    ? await query(
      `INSERT INTO public.avisos_enfermedades (clave) VALUES ($1)
       ON CONFLICT (clave) DO UPDATE SET creado_en = now()
         WHERE public.avisos_enfermedades.creado_en < now() - make_interval(days => ${Number(renovarDias)})
       RETURNING clave`, [clave])
    : await query('INSERT INTO public.avisos_enfermedades (clave) VALUES ($1) ON CONFLICT DO NOTHING RETURNING clave', [clave]);
  return r.rowCount > 0;
}

/**
 * Se anotó (o confirmó) una enfermedad.
 * @param {object} a { origen: 'ave_baja'|'ave_caso'|'cerdo_baja'|'cerdo_caso'|'res_muerte'|'res_caso',
 *   idRegistro, especie: 'ave'|'cerdo'|'res', idEnfermedad, estado: 'sospecha'|'confirmada'|'muerte',
 *   idFinca, idPropietario, cantidad, idActor }
 */
export async function avisarEnfermedad(a) {
  if (!a?.idEnfermedad) return;
  const enf = (await query('SELECT id_enfermedad, nombre, notificable FROM public.enfermedades WHERE id_enfermedad = $1', [a.idEnfermedad])).rows[0];
  if (!enf) return;
  const finca = a.idFinca
    ? (await query(
      `SELECT f.id_finca, f.nombre_finca, NULLIF(TRIM(f.id_privincia::text), '') AS provincia, NULLIF(TRIM(f.id_distrito::text), '') AS distrito,
              NULLIF(TRIM(f.id_corregimiento::text), '') AS corregimiento
       FROM public.fincas f WHERE f.id_finca = $1`, [a.idFinca])).rows[0] || null
    : null;
  const zona = finca ? [finca.corregimiento, finca.distrito, finca.provincia].filter(Boolean).join(', ') : '';
  const [uno, varios] = ESPECIE[a.especie] || ['animal', 'animales'];
  const n = Number(a.cantidad) || 1;

  // 1. Notificación obligatoria → superadmin, al instante
  if (enf.notificable && await reservar(`notif:${a.origen}:${a.idRegistro}:${a.estado}:${enf.id_enfermedad}`)) {
    const dueno = (await query(`SELECT TRIM(CONCAT(nombre, ' ', COALESCE(apellidos, ''))) AS nombre FROM public.usuarios WHERE "idUsuario" = $1`, [a.idPropietario])).rows[0];
    const donde = finca ? `finca ${finca.nombre_finca || '#' + finca.id_finca}${zona ? ' (' + zona + ')' : ''}` : 'sin finca anotada';
    await crearNotificaciones((await superadmins([a.idActor])).map(id => ({
      idUsuario: id, tipo: 'ganado',
      titulo: `⚠️ ${enf.nombre}: enfermedad de notificación obligatoria`,
      mensaje: `${cap(QUE[a.estado] || a.estado)} en ${n} ${n === 1 ? uno : varios} · ${donde} · asociado ${dueno?.nombre || '#' + a.idPropietario}. Corresponde avisar al MIDA.`,
      enlace: '/dashboard/enfermedades-estadisticas',
    })));
  }

  // 2. Posible brote en el distrito (cualquier enfermedad del catálogo), sin nombres
  if (!finca?.distrito || !finca?.provincia) return;
  const fincas = (await query(SQL_BROTE, [enf.id_enfermedad, finca.provincia, finca.distrito])).rows;
  if (fincas.length < BROTE_FINCAS) return;
  if (!(await reservar(`brote:${enf.id_enfermedad}:${finca.provincia.toLowerCase()}:${finca.distrito.toLowerCase()}`, BROTE_DIAS))) return;
  const aviso = {
    tipo: 'ganado',
    titulo: `🚨 Posible brote de ${enf.nombre}`,
    mensaje: `${fincas.length} fincas del distrito de ${finca.distrito} (${finca.provincia}) anotaron casos o muertes por ${enf.nombre} en los últimos ${BROTE_DIAS} días.${enf.notificable ? ' Es de notificación obligatoria: corresponde avisar al MIDA.' : ''}`,
  };
  const duenos = [...new Set(fincas.map(f => Number(f.id_propietario)).filter(Boolean))];
  const caps = duenos.length
    ? (await query('SELECT DISTINCT id_capitulo FROM public.usuario_rol WHERE id_usuario = ANY($1::bigint[]) AND activo = true AND id_capitulo IS NOT NULL', [duenos])).rows.map(x => x.id_capitulo)
    : [];
  const admins = new Set();
  for (const c of caps) for (const id of await usuariosDelCapitulo(c, { roles: ['adm', 'admin'] })) admins.add(id);
  const supers = new Set(await superadmins());
  await crearNotificaciones([
    ...[...supers].map(id => ({ ...aviso, idUsuario: id, enlace: '/dashboard/enfermedades-estadisticas' })),
    ...[...admins].filter(id => !supers.has(id)).map(id => ({ ...aviso, idUsuario: id, enlace: '/dashboard/enfermedades-estadisticas' })),
  ]);
}

export async function ensureAvisosEnfermedades() {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS public.avisos_enfermedades (
        clave varchar(200) PRIMARY KEY,
        creado_en timestamptz NOT NULL DEFAULT now()
      )`);
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar los avisos de enfermedades:', error.message);
  }
}
