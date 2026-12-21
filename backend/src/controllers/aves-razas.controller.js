import { query, withTransaction } from '../db.js';
import { resolverScope } from '../security/scope.helper.js';
import { registrarAuditoria } from '../security/auditoria.service.js';

/**
 * Catálogo de razas o líneas de aves (global; lo administra el superadmin).
 *  - tipo: 'engorde', 'postura' o 'ambos' (doble propósito).
 *  - El lote guarda el nombre de la raza (texto): el asociado elige del catálogo u «Otra».
 *  - Renombrar una raza también corrige los lotes que la usan.
 *  - Una raza usada en lotes no se borra: se desactiva (deja de ofrecerse).
 */
const TIPOS = ['engorde', 'postura', 'ambos'];
const INICIALES = [
  ['Cobb 500', 'engorde'], ['Ross 308', 'engorde'], ['Hubbard', 'engorde'], ['Arbor Acres', 'engorde'],
  ['Hy-Line Brown', 'postura'], ['Lohmann Brown', 'postura'], ['ISA Brown', 'postura'], ['Criolla', 'ambos']
];

export const ensureAvesRazas = async () => {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS public.aves_razas (
        id_raza bigserial PRIMARY KEY,
        nombre varchar(60) NOT NULL,
        tipo varchar(10) NOT NULL DEFAULT 'engorde' CHECK (tipo IN ('engorde', 'postura', 'ambos')),
        descripcion varchar(200),
        activo boolean NOT NULL DEFAULT true,
        creado_en timestamptz NOT NULL DEFAULT now(),
        actualizado_en timestamptz NOT NULL DEFAULT now()
      )`);
    await query('CREATE UNIQUE INDEX IF NOT EXISTS aves_razas_nombre_uq ON public.aves_razas (LOWER(nombre))');
    const hay = await query('SELECT 1 FROM public.aves_razas LIMIT 1');
    if (hay.rowCount === 0) {
      for (const [nombre, tipo] of INICIALES) {
        await query('INSERT INTO public.aves_razas (nombre, tipo) VALUES ($1, $2) ON CONFLICT DO NOTHING', [nombre, tipo]);
      }
    }
    // Menú «Configuración › Razas de aves» (solo superadmin), junto a «Razas» de reses
    const padre = await query("SELECT id FROM public.menus WHERE ruta = '/configuracion' AND padre_id IS NULL ORDER BY id LIMIT 1");
    const existe = await query("SELECT id FROM public.menus WHERE ruta = '/razas-aves' LIMIT 1");
    if (padre.rowCount && !existe.rowCount) {
      const orden = await query('SELECT COALESCE(MAX(orden), 0) + 1 AS orden FROM public.menus WHERE padre_id = $1', [padre.rows[0].id]);
      const menu = await query(
        "INSERT INTO public.menus (nombre, ruta, icono, padre_id, orden, estado) VALUES ('Razas de aves', '/razas-aves', '🐔', $1, $2, true) RETURNING id",
        [padre.rows[0].id, orden.rows[0].orden]
      );
      await query(
        `INSERT INTO public.rol_menu_permiso (rol_id, menu_id, permiso_id)
         SELECT cr.idrol, $1::bigint, p.id FROM public.catalogo_rol cr
         JOIN public.permisos p ON true
         WHERE LOWER(cr.codigo) = 'superadmin'`,
        [menu.rows[0].id]
      );
      console.log('[DB Init] ✅ Menú "Razas de aves" creado.');
    }
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar las razas de aves:', error.message);
  }
};

const auditar = (req, evento, descripcion) =>
  registrarAuditoria({ idUsuario: req.userId, evento, descripcion, ip: req.ip, userAgent: req.headers['user-agent'] }).catch(() => {});
const texto = (v, max) => { if (v === undefined || v === null) return null; const s = String(v).trim().replace(/\s+/g, ' '); return s ? s.slice(0, max) : null; };

/** GET /razas — el superadmin ve todas con cuántos lotes las usan; los demás, solo las activas. */
export const getRazas = async (req, res, next) => {
  try {
    const todas = resolverScope(req).esGlobal;
    const r = await query(
      `SELECT r.id_raza, r.nombre, r.tipo, r.descripcion, r.activo
              ${todas ? ', (SELECT COUNT(*) FROM public.aves_lotes l WHERE LOWER(l.raza) = LOWER(r.nombre))::int AS lotes' : ''}
       FROM public.aves_razas r ${todas ? '' : 'WHERE r.activo'}
       ORDER BY CASE r.tipo WHEN 'engorde' THEN 1 WHEN 'ambos' THEN 2 ELSE 3 END, r.nombre`);
    res.json(r.rows.map(x => ({ ...x, id_raza: Number(x.id_raza) })));
  } catch (e) { next(e); }
};

function normalizar(b) {
  const nombre = texto(b.nombre, 60);
  if (!nombre) return { error: 'Escriba el nombre de la raza o línea (ej. «Cobb 500»).' };
  const tipo = TIPOS.includes(b.tipo) ? b.tipo : null;
  if (!tipo) return { error: 'Elija para qué es la raza: engorde, postura o ambos.' };
  return { d: { nombre, tipo, descripcion: texto(b.descripcion, 200), activo: b.activo !== false } };
}

const idValido = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
const repetida = (e) => e?.code === '23505';
const MSJ_REPETIDA = 'Ya existe una raza con ese nombre.';

export const crearRaza = async (req, res, next) => {
  try {
    const { d, error } = normalizar(req.body || {});
    if (error) return res.status(400).json({ message: error });
    const r = await query(
      'INSERT INTO public.aves_razas (nombre, tipo, descripcion, activo) VALUES ($1, $2, $3, $4) RETURNING id_raza',
      [d.nombre, d.tipo, d.descripcion, d.activo]
    );
    auditar(req, 'AVES_RAZA_CREAR', `Raza de aves «${d.nombre}»`);
    res.status(201).json({ message: 'Raza creada.', id_raza: Number(r.rows[0].id_raza) });
  } catch (e) {
    if (repetida(e)) return res.status(409).json({ message: MSJ_REPETIDA });
    next(e);
  }
};

/** PUT /razas/:id — si cambia el nombre, los lotes que la usan toman el nombre nuevo. */
export const editarRaza = async (req, res, next) => {
  try {
    const id = idValido(req.params.id);
    if (!id) return res.status(404).json({ message: 'Raza no encontrada.' });
    const { d, error } = normalizar(req.body || {});
    if (error) return res.status(400).json({ message: error });
    const lotes = await withTransaction(async (tx) => {
      const actual = await tx('SELECT nombre FROM public.aves_razas WHERE id_raza = $1 FOR UPDATE', [id]);
      if (!actual.rowCount) return null;
      await tx(
        'UPDATE public.aves_razas SET nombre = $2, tipo = $3, descripcion = $4, activo = $5, actualizado_en = now() WHERE id_raza = $1',
        [id, d.nombre, d.tipo, d.descripcion, d.activo]
      );
      if (actual.rows[0].nombre === d.nombre) return 0;
      const u = await tx('UPDATE public.aves_lotes SET raza = $2 WHERE LOWER(raza) = LOWER($1)', [actual.rows[0].nombre, d.nombre]);
      return u.rowCount;
    });
    if (lotes === null) return res.status(404).json({ message: 'Raza no encontrada.' });
    auditar(req, 'AVES_RAZA_EDITAR', `Raza de aves «${d.nombre}»`);
    res.json({ message: lotes ? `Raza actualizada. ${lotes} lote${lotes === 1 ? '' : 's'} con el nombre nuevo.` : 'Raza actualizada.' });
  } catch (e) {
    if (repetida(e)) return res.status(409).json({ message: MSJ_REPETIDA });
    next(e);
  }
};

/** DELETE /razas/:id — solo si ningún lote la usa; si no, hay que desactivarla. */
export const eliminarRaza = async (req, res, next) => {
  try {
    const id = idValido(req.params.id);
    if (!id) return res.status(404).json({ message: 'Raza no encontrada.' });
    const r = await query('SELECT nombre FROM public.aves_razas WHERE id_raza = $1', [id]);
    if (!r.rowCount) return res.status(404).json({ message: 'Raza no encontrada.' });
    const usados = await query('SELECT COUNT(*)::int AS n FROM public.aves_lotes WHERE LOWER(raza) = LOWER($1)', [r.rows[0].nombre]);
    if (usados.rows[0].n) return res.status(409).json({ message: `La raza está en ${usados.rows[0].n} lote${usados.rows[0].n === 1 ? '' : 's'}. Desactívela en vez de borrarla.` });
    await query('DELETE FROM public.aves_razas WHERE id_raza = $1', [id]);
    auditar(req, 'AVES_RAZA_BORRAR', `Raza de aves «${r.rows[0].nombre}»`);
    res.json({ message: 'Raza borrada.' });
  } catch (e) { next(e); }
};
