import { query } from '../db.js';
import { enviarPush, iniciarPush, enviarSilencioso } from './push.helper.js';
import { avisarCambio, emitirCapitulo } from './tiempo-real.js';

/**
 * Campana de avisos + push. Un solo punto de envío: crearNotificaciones(filas)
 * guarda cada aviso en la campana del usuario y manda el push a sus teléfonos.
 *
 * Privacidad: el aviso lleva título, mensaje corto y enlace; sin montos ni cédulas.
 */
export const TIPOS = ['anuncio', 'cuota', 'venta', 'ganado', 'sistema'];
const MAX_DISPOSITIVOS = 10;
const DIAS_RETENCION = 180;

/** filas: [{ idUsuario, tipo, titulo, mensaje, enlace }]. Nunca lanza error. */
export async function crearNotificaciones(filas) {
  try {
    const validas = (filas ?? [])
      .filter((f) => f && Number(f.idUsuario) > 0 && f.titulo)
      .map((f) => ({
        idUsuario: Number(f.idUsuario),
        tipo: TIPOS.includes(f.tipo) ? f.tipo : 'sistema',
        titulo: String(f.titulo).slice(0, 150),
        mensaje: f.mensaje ? String(f.mensaje).slice(0, 500) : null,
        enlace: f.enlace ? String(f.enlace).slice(0, 300) : null,
      }));
    if (!validas.length) return 0;
    await query(
      `INSERT INTO public.notificaciones (id_usuario, tipo, titulo, mensaje, enlace)
       SELECT * FROM unnest($1::bigint[], $2::text[], $3::text[], $4::text[], $5::text[])`,
      [validas.map((f) => f.idUsuario), validas.map((f) => f.tipo), validas.map((f) => f.titulo),
       validas.map((f) => f.mensaje), validas.map((f) => f.enlace)]
    );
    enviarPush(validas);
    // Las pestañas abiertas de la web se actualizan al instante (los teléfonos ya reciben el push visible).
    for (const id of new Set(validas.map((f) => f.idUsuario))) avisarCambio(id);
    return validas.length;
  } catch (error) {
    console.error('[Notificaciones] No se pudieron crear:', error.message);
    return 0;
  }
}

/** Usuarios activos con algún rol activo en el capítulo (opcional: solo ciertos roles). */
export async function usuariosDelCapitulo(idCapitulo, { roles = null, excluir = [] } = {}) {
  if (idCapitulo == null) return [];
  const r = await query(
    `SELECT DISTINCT u."idUsuario" AS id
     FROM public.usuario_rol ur
     JOIN public.catalogo_rol cr ON cr.idrol = ur.id_rol
     JOIN public.usuarios u ON u."idUsuario" = ur.id_usuario
     WHERE ur.id_capitulo = $1 AND ur.activo = true AND u.activo = true
       AND ($2::text[] IS NULL OR LOWER(cr.codigo) = ANY($2::text[]))
       AND NOT (u."idUsuario" = ANY($3::bigint[]))`,
    [idCapitulo, roles, excluir.map(Number).filter(Boolean)]
  );
  return r.rows.map((x) => Number(x.id));
}

/** Para avisar sin esperar: corre en segundo plano y registra el error si falla. */
export function enSegundoPlano(fn) {
  setImmediate(() => { Promise.resolve().then(fn).catch((e) => console.error('[Notificaciones]', e.message)); });
}

/** La cinta de anuncios del capítulo cambió (publicado, editado, desactivado o empezó uno programado): web y teléfonos la recargan. */
export async function avisarAnuncios(idCapitulo) {
  try {
    emitirCapitulo(idCapitulo, 'anuncios');
    enviarSilencioso(await usuariosDelCapitulo(idCapitulo), { accion: 'anuncios' });
  } catch (e) { console.error('[Notificaciones] Cinta de anuncios:', e.message); }
}

// ---------------------------------------------------------------------------
// Anuncios: se avisa cuando empiezan (los programados, al llegar su día).
// ---------------------------------------------------------------------------
const ETIQUETA_ANUNCIO = { urgente: '🚨 Anuncio urgente', aviso: '⚠️ Aviso del capítulo', celebracion: '🎉 Anuncio del capítulo', info: '📢 Anuncio del capítulo', votacion: '🗳️ Nueva votación: toque el anuncio para votar' };

export async function notificarAnunciosPendientes() {
  // Se "toman" de forma atómica para que dos procesos no avisen dos veces.
  const r = await query(
    `UPDATE public.anuncios SET notificado_en = now()
     WHERE id IN (SELECT id FROM public.anuncios
                  WHERE notificado_en IS NULL AND desactivado_en IS NULL AND inicio <= now() AND fin > now()
                  ORDER BY id LIMIT 20)
       AND notificado_en IS NULL
     RETURNING id, id_capitulo, mensaje, tipo, creado_por`
  );
  for (const cap of new Set(r.rows.map((a) => a.id_capitulo))) await avisarAnuncios(cap);
  for (const a of r.rows) {
    const destinatarios = await usuariosDelCapitulo(a.id_capitulo, { excluir: [a.creado_por] });
    await crearNotificaciones(destinatarios.map((id) => ({
      idUsuario: id, tipo: 'anuncio', titulo: ETIQUETA_ANUNCIO[a.tipo] || ETIQUETA_ANUNCIO.info,
      mensaje: a.mensaje, enlace: '/dashboard/anuncios',
    })));
  }
  return r.rowCount;
}

// ---------------------------------------------------------------------------
// Tablas y tareas periódicas
// ---------------------------------------------------------------------------
let tarea = null;
let vueltas = 0;

export async function ensureNotificaciones() {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS public.notificaciones (
        id bigserial PRIMARY KEY,
        id_usuario bigint NOT NULL,
        tipo varchar(20) NOT NULL DEFAULT 'sistema',
        titulo varchar(150) NOT NULL,
        mensaje varchar(500),
        enlace varchar(300),
        leida_en timestamptz,
        creado_en timestamptz NOT NULL DEFAULT now()
      )`);
    await query('CREATE INDEX IF NOT EXISTS idx_notificaciones_usuario ON public.notificaciones (id_usuario, creado_en DESC)');
    await query(`CREATE INDEX IF NOT EXISTS idx_notificaciones_no_leidas ON public.notificaciones (id_usuario) WHERE leida_en IS NULL`);
    await query(`
      CREATE TABLE IF NOT EXISTS public.dispositivos_push (
        id bigserial PRIMARY KEY,
        token text NOT NULL UNIQUE,
        id_usuario bigint NOT NULL,
        plataforma varchar(20),
        dispositivo varchar(120),
        creado_en timestamptz NOT NULL DEFAULT now(),
        ultimo_uso_en timestamptz NOT NULL DEFAULT now()
      )`);
    await query('CREATE INDEX IF NOT EXISTS idx_dispositivos_push_usuario ON public.dispositivos_push (id_usuario)');
    // Versión de la app (1.3.1+ la envía): solo esas reciben el push silencioso de sincronización.
    await query('ALTER TABLE public.dispositivos_push ADD COLUMN IF NOT EXISTS app_version varchar(20)');
    // Anuncios: marca de aviso enviado. Al crearla, los anuncios existentes quedan como ya avisados.
    const col = await query(
      `SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'anuncios' AND column_name = 'notificado_en'`);
    if (!col.rowCount) {
      await query('ALTER TABLE public.anuncios ADD COLUMN IF NOT EXISTS notificado_en timestamptz');
      await query('UPDATE public.anuncios SET notificado_en = now() WHERE notificado_en IS NULL');
    }
    iniciarPush();
    if (!tarea) {
      tarea = setInterval(async () => {
        try {
          await notificarAnunciosPendientes();
          if (vueltas++ % 720 === 0) { // ~1 vez al día
            await query(`DELETE FROM public.notificaciones WHERE creado_en < now() - make_interval(days => ${DIAS_RETENCION})`);
          }
        } catch (e) { console.error('[Notificaciones] Tarea periódica:', e.message); }
      }, 2 * 60 * 1000);
      tarea.unref();
    }
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar las notificaciones:', error.message);
  }
}

// ---------------------------------------------------------------------------
// Campana y dispositivos (para las rutas)
// ---------------------------------------------------------------------------
export async function listar(idUsuario, { limite = 30, soloNoLeidas = false } = {}) {
  const r = await query(
    `SELECT id, tipo, titulo, mensaje, enlace, leida_en, creado_en
     FROM public.notificaciones
     WHERE id_usuario = $1 ${soloNoLeidas ? 'AND leida_en IS NULL' : ''}
     ORDER BY creado_en DESC, id DESC LIMIT $2`,
    [idUsuario, Math.min(Math.max(Number(limite) || 30, 1), 100)]
  );
  return r.rows;
}

export async function contarNoLeidas(idUsuario) {
  const r = await query('SELECT COUNT(*)::int AS n FROM public.notificaciones WHERE id_usuario = $1 AND leida_en IS NULL', [idUsuario]);
  return r.rows[0].n;
}

export async function marcarLeida(idUsuario, id) {
  const r = await query('UPDATE public.notificaciones SET leida_en = COALESCE(leida_en, now()) WHERE id = $1 AND id_usuario = $2', [id, idUsuario]);
  return r.rowCount > 0;
}

export async function marcarTodas(idUsuario) {
  const r = await query('UPDATE public.notificaciones SET leida_en = now() WHERE id_usuario = $1 AND leida_en IS NULL', [idUsuario]);
  return r.rowCount;
}

/** Borra los avisos ya leídos del usuario (los no leídos se quedan). */
export async function borrarLeidas(idUsuario) {
  const r = await query('DELETE FROM public.notificaciones WHERE id_usuario = $1 AND leida_en IS NOT NULL', [idUsuario]);
  return r.rowCount;
}

/** Borra un aviso del usuario. */
export async function borrarUna(idUsuario, id) {
  const r = await query('DELETE FROM public.notificaciones WHERE id = $1 AND id_usuario = $2', [id, idUsuario]);
  return r.rowCount > 0;
}

/** Registra (o reasigna) el token de un teléfono. Máximo 10 por usuario: se borran los más viejos. */
export async function registrarDispositivo(idUsuario, { token, plataforma, dispositivo, version = null }) {
  await query(
    `INSERT INTO public.dispositivos_push (token, id_usuario, plataforma, dispositivo, app_version)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (token) DO UPDATE SET id_usuario = EXCLUDED.id_usuario, plataforma = EXCLUDED.plataforma,
       dispositivo = EXCLUDED.dispositivo, app_version = EXCLUDED.app_version, ultimo_uso_en = now()`,
    [token, idUsuario, plataforma, dispositivo, version]
  );
  await query(
    `DELETE FROM public.dispositivos_push WHERE id_usuario = $1 AND id NOT IN (
       SELECT id FROM public.dispositivos_push WHERE id_usuario = $1 ORDER BY ultimo_uso_en DESC LIMIT ${MAX_DISPOSITIVOS})`,
    [idUsuario]
  );
}

export async function quitarDispositivo(idUsuario, token) {
  const r = await query('DELETE FROM public.dispositivos_push WHERE token = $1 AND id_usuario = $2', [token, idUsuario]);
  return r.rowCount > 0;
}
