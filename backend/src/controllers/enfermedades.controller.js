import { query } from '../db.js';
import { resolverScope } from '../security/scope.helper.js';
import { registrarAuditoria } from '../security/auditoria.service.js';

/**
 * Catálogo de enfermedades (global; lo administra el superadmin en Configuración › Enfermedades).
 *  - especies: a qué animales afecta ('ave', 'cerdo', 'res').
 *  - notificable: de notificación obligatoria (se reporta al MIDA). Los avisos llegan en la fase E3.
 *  - Se usa en bajas (o muerte de la res), medicinas y casos de enfermos de aves, cerdos y reses.
 *    Las columnas y tablas de cerdos y reses se crean aquí; las de aves, en aves.controller.js.
 *  - Una enfermedad usada no se borra: se desactiva.
 * La lista inicial es un punto de partida para que el superadmin la revise y corrija.
 */
export const ESPECIES = ['ave', 'cerdo', 'res'];

const INICIALES = [
  // Aves
  { nombre: 'Newcastle', especies: ['ave'], notificable: true, sintomas: 'Dificultad para respirar, diarrea verde, cuello torcido, baja de postura y muertes de repente.' },
  { nombre: 'Influenza aviar', especies: ['ave'], notificable: true, sintomas: 'Muertes de repente y en cantidad, cresta morada, hinchazón de la cabeza.' },
  { nombre: 'Bronquitis infecciosa', especies: ['ave'], notificable: false, sintomas: 'Estornudos, ronquidos, ojos llorosos; en ponedoras, huevos deformes.' },
  { nombre: 'Gumboro', especies: ['ave'], notificable: false, sintomas: 'Aves decaídas, plumas erizadas, diarrea blanca; afecta sobre todo de 3 a 6 semanas.' },
  { nombre: 'Marek', especies: ['ave'], notificable: false, sintomas: 'Parálisis de patas o alas, aves que no se levantan.' },
  { nombre: 'Coccidiosis', especies: ['ave'], notificable: false, sintomas: 'Diarrea con sangre, aves decaídas, crecen poco. Común con cama húmeda.' },
  { nombre: 'Coriza infecciosa', especies: ['ave'], notificable: false, sintomas: 'Cara hinchada, mal olor, secreción por la nariz.' },
  { nombre: 'Viruela aviar', especies: ['ave'], notificable: false, sintomas: 'Costras en la cresta, la cara y las patas.' },
  { nombre: 'Enfermedad respiratoria crónica (Mycoplasma)', especies: ['ave'], notificable: false, sintomas: 'Ronquidos, tos, crecimiento lento.' },
  { nombre: 'Colibacilosis', especies: ['ave', 'cerdo'], notificable: false, sintomas: 'Diarrea, aves o lechones decaídos, muertes en los primeros días.' },
  { nombre: 'Ascitis', especies: ['ave'], notificable: false, sintomas: 'Barriga hinchada con líquido, dificultad para respirar. Pollos de crecimiento rápido.' },
  // Cerdos
  { nombre: 'Peste porcina clásica', especies: ['cerdo'], notificable: true, sintomas: 'Fiebre alta, manchas moradas en la piel, no comen, muertes.' },
  { nombre: 'Peste porcina africana', especies: ['cerdo'], notificable: true, sintomas: 'Fiebre alta, manchas rojas o moradas, muertes rápidas en muchos cerdos.' },
  { nombre: 'Circovirus (PCV2)', especies: ['cerdo'], notificable: false, sintomas: 'Cerdos flacos que no crecen, diarrea, problemas para respirar.' },
  { nombre: 'Neumonía por Mycoplasma', especies: ['cerdo'], notificable: false, sintomas: 'Tos seca, crecen menos.' },
  { nombre: 'Erisipela porcina', especies: ['cerdo'], notificable: false, sintomas: 'Fiebre y manchas en forma de rombo en la piel.' },
  // Reses
  { nombre: 'Brucelosis', especies: ['res', 'cerdo'], notificable: true, sintomas: 'Abortos, retención de placenta, baja fertilidad.' },
  { nombre: 'Tuberculosis bovina', especies: ['res'], notificable: true, sintomas: 'Pérdida de peso, tos, decaimiento.' },
  { nombre: 'Rabia paralítica', especies: ['res', 'cerdo'], notificable: true, sintomas: 'Parálisis de las patas traseras, babeo, comportamiento extraño. Mordidas de murciélago.' },
  { nombre: 'Anaplasmosis', especies: ['res'], notificable: false, sintomas: 'Fiebre, anemia (mucosas pálidas o amarillas), debilidad. La transmiten garrapatas y moscas.' },
  { nombre: 'Babesiosis (piroplasmosis)', especies: ['res'], notificable: false, sintomas: 'Fiebre, orina oscura, anemia. La transmiten las garrapatas.' },
  { nombre: 'Mastitis', especies: ['res'], notificable: false, sintomas: 'Ubre hinchada, caliente o dura; leche con grumos o sangre.' },
  { nombre: 'Carbón sintomático (pierna negra)', especies: ['res'], notificable: false, sintomas: 'Cojera, hinchazón que cruje al tocarla, muerte rápida en animales jóvenes.' },
  // Varias especies
  { nombre: 'Fiebre aftosa', especies: ['res', 'cerdo'], notificable: true, sintomas: 'Ampollas en la boca, las patas y las ubres; babeo y cojera.' },
  { nombre: 'Estomatitis vesicular', especies: ['res', 'cerdo'], notificable: true, sintomas: 'Ampollas en la boca y las patas, babeo (se parece a la fiebre aftosa).' },
  { nombre: 'Leptospirosis', especies: ['res', 'cerdo'], notificable: false, sintomas: 'Abortos, fiebre, orina con sangre.' },
  { nombre: 'Parásitos internos', especies: ['ave', 'cerdo', 'res'], notificable: false, sintomas: 'Animales flacos, pelo o plumas sin brillo, diarrea, crecen poco.' },
  { nombre: 'Parásitos externos (garrapatas, ácaros, piojos)', especies: ['ave', 'cerdo', 'res'], notificable: false, sintomas: 'Picazón, pérdida de pelo o plumas, anemia.' }
];

const MENU = '/enfermedades';

export const ensureEnfermedades = async () => {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS public.enfermedades (
        id_enfermedad serial PRIMARY KEY,
        nombre varchar(100) NOT NULL,
        especies varchar(10)[] NOT NULL DEFAULT '{}',
        sintomas varchar(400),
        notificable boolean NOT NULL DEFAULT false,
        activo boolean NOT NULL DEFAULT true,
        actualizado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now(),
        actualizado_en timestamptz NOT NULL DEFAULT now()
      )`);
    await query('CREATE UNIQUE INDEX IF NOT EXISTS enfermedades_nombre_uq ON public.enfermedades (LOWER(nombre))');
    const hay = await query('SELECT 1 FROM public.enfermedades LIMIT 1');
    if (hay.rowCount === 0) {
      for (const e of INICIALES) {
        await query('INSERT INTO public.enfermedades (nombre, especies, sintomas, notificable) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
          [e.nombre, e.especies, e.sintomas, e.notificable]);
      }
    }
    // Cerdos y reses: la enfermedad en la baja (o la muerte), en la medicina y en los casos de enfermos
    await query('ALTER TABLE public.cerdos_bajas ADD COLUMN IF NOT EXISTS id_enfermedad integer REFERENCES public.enfermedades(id_enfermedad) ON DELETE SET NULL');
    await query('ALTER TABLE public.cerdos_aplicaciones ADD COLUMN IF NOT EXISTS id_enfermedad integer REFERENCES public.enfermedades(id_enfermedad) ON DELETE SET NULL');
    await query(`
      CREATE TABLE IF NOT EXISTS public.cerdos_casos (
        id_caso bigserial PRIMARY KEY,
        id_lote bigint NOT NULL REFERENCES public.cerdos_lotes(id_lote) ON DELETE CASCADE,
        fecha date NOT NULL,
        cerdos integer NOT NULL CHECK (cerdos > 0),
        id_enfermedad integer REFERENCES public.enfermedades(id_enfermedad) ON DELETE SET NULL,
        estado varchar(12) NOT NULL DEFAULT 'sospecha' CHECK (estado IN ('sospecha', 'confirmada')),
        veterinario varchar(120),
        notas varchar(500),
        creado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now(),
        actualizado_en timestamptz NOT NULL DEFAULT now()
      )`);
    await query('CREATE INDEX IF NOT EXISTS cerdos_casos_lote_idx ON public.cerdos_casos (id_lote, fecha DESC)');
    await query('CREATE INDEX IF NOT EXISTS cerdos_casos_enf_idx ON public.cerdos_casos (id_enfermedad, fecha)');
    await query('ALTER TABLE public.reses ADD COLUMN IF NOT EXISTS id_enfermedad integer REFERENCES public.enfermedades(id_enfermedad) ON DELETE SET NULL');
    await query('ALTER TABLE public.res_gastos ADD COLUMN IF NOT EXISTS id_enfermedad integer REFERENCES public.enfermedades(id_enfermedad) ON DELETE SET NULL');
    await query(`
      CREATE TABLE IF NOT EXISTS public.res_casos (
        id_caso bigserial PRIMARY KEY,
        id_res bigint NOT NULL REFERENCES public.reses(id_res) ON DELETE CASCADE,
        fecha date NOT NULL,
        id_enfermedad integer REFERENCES public.enfermedades(id_enfermedad) ON DELETE SET NULL,
        estado varchar(12) NOT NULL DEFAULT 'sospecha' CHECK (estado IN ('sospecha', 'confirmada')),
        veterinario varchar(120),
        notas varchar(500),
        creado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now(),
        actualizado_en timestamptz NOT NULL DEFAULT now()
      )`);
    await query('CREATE INDEX IF NOT EXISTS res_casos_res_idx ON public.res_casos (id_res, fecha DESC)');
    await query('CREATE INDEX IF NOT EXISTS res_casos_enf_idx ON public.res_casos (id_enfermedad, fecha)');

    // Menú «Configuración › Enfermedades» (solo superadmin)
    const padre = await query("SELECT id FROM public.menus WHERE ruta = '/configuracion' AND padre_id IS NULL ORDER BY id LIMIT 1");
    const existe = await query('SELECT id FROM public.menus WHERE ruta = $1 LIMIT 1', [MENU]);
    if (padre.rowCount && !existe.rowCount) {
      const orden = await query('SELECT COALESCE(MAX(orden), 0) + 1 AS orden FROM public.menus WHERE padre_id = $1', [padre.rows[0].id]);
      const menu = await query(
        "INSERT INTO public.menus (nombre, ruta, icono, padre_id, orden, estado) VALUES ('Enfermedades', $1, '🦠', $2, $3, true) RETURNING id",
        [MENU, padre.rows[0].id, orden.rows[0].orden]
      );
      await query(
        `INSERT INTO public.rol_menu_permiso (rol_id, menu_id, permiso_id)
         SELECT cr.idrol, $1::bigint, p.id FROM public.catalogo_rol cr
         JOIN public.permisos p ON true
         WHERE LOWER(cr.codigo) = 'superadmin'`,
        [menu.rows[0].id]
      );
      console.log('[DB Init] ✅ Menú "Enfermedades" creado.');
    }
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar el catálogo de enfermedades:', error.message);
  }
};

/** Usos de cada enfermedad en los registros de aves, cerdos y reses (para no borrar las que ya se usaron). */
const USOS_SQL = `
  SELECT id_enfermedad, COUNT(*)::int AS n FROM (
    SELECT id_enfermedad FROM public.aves_bajas WHERE id_enfermedad IS NOT NULL
    UNION ALL SELECT id_enfermedad FROM public.aves_aplicaciones WHERE id_enfermedad IS NOT NULL
    UNION ALL SELECT id_enfermedad FROM public.aves_casos WHERE id_enfermedad IS NOT NULL
    UNION ALL SELECT id_enfermedad FROM public.cerdos_bajas WHERE id_enfermedad IS NOT NULL
    UNION ALL SELECT id_enfermedad FROM public.cerdos_aplicaciones WHERE id_enfermedad IS NOT NULL
    UNION ALL SELECT id_enfermedad FROM public.cerdos_casos WHERE id_enfermedad IS NOT NULL
    UNION ALL SELECT id_enfermedad FROM public.reses WHERE id_enfermedad IS NOT NULL
    UNION ALL SELECT id_enfermedad FROM public.res_gastos WHERE id_enfermedad IS NOT NULL
    UNION ALL SELECT id_enfermedad FROM public.res_casos WHERE id_enfermedad IS NOT NULL
  ) u GROUP BY id_enfermedad`;

const auditar = (req, evento, descripcion) =>
  registrarAuditoria({ idUsuario: req.userId, evento, descripcion, ip: req.ip, userAgent: req.headers['user-agent'] }).catch(() => {});
const texto = (v, max) => { if (v === undefined || v === null) return null; const s = String(v).trim().replace(/\s+/g, ' '); return s ? s.slice(0, max) : null; };
const idValido = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };

/** Valida un caso de enfermos (común a aves, cerdos y reses). `cantidad`: null para una res. */
export async function normalizarCasoComun(b, especie, { fechaMin, maxCantidad = null, etiqueta = 'animales' } = {}) {
  const hoy = new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10);
  const fecha = b.fecha ? String(b.fecha).slice(0, 10) : hoy;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || Number.isNaN(Date.parse(fecha))) return { error: 'La fecha no es válida.' };
  if (fecha > hoy) return { error: 'La fecha no puede ser futura.' };
  if (fechaMin instanceof Date) fechaMin = `${fechaMin.getFullYear()}-${String(fechaMin.getMonth() + 1).padStart(2, '0')}-${String(fechaMin.getDate()).padStart(2, '0')}`;
  if (fechaMin && fecha < String(fechaMin).slice(0, 10)) return { error: 'La fecha no puede ser anterior al ingreso.' };
  let cantidad = null;
  if (maxCantidad !== null) {
    cantidad = Number(b.cantidad);
    if (!Number.isInteger(cantidad) || cantidad <= 0) return { error: `Indique cuántos ${etiqueta} están enfermos.` };
    if (cantidad > maxCantidad) return { error: `El lote tuvo ${maxCantidad} ${etiqueta}: no pueden estar enfermos más.` };
  }
  let idEnf = null;
  if (b.id_enfermedad) {
    if (!(await enfermedadValida(b.id_enfermedad, especie))) return { error: 'La enfermedad no está en el catálogo de esta especie.' };
    idEnf = Number(b.id_enfermedad);
  }
  const estado = b.estado === 'confirmada' ? 'confirmada' : 'sospecha';
  if (estado === 'confirmada' && !idEnf) return { error: 'Para confirmar, elija la enfermedad.' };
  return { d: { fecha, cantidad, idEnf, estado, veterinario: texto(b.veterinario, 120), notas: texto(b.notas, 500) } };
}

/** ¿La enfermedad existe, está activa y afecta a esa especie? (para validar registros) */
export async function enfermedadValida(id, especie) {
  const n = idValido(id);
  if (!n) return false;
  const r = await query('SELECT 1 FROM public.enfermedades WHERE id_enfermedad = $1 AND activo AND $2 = ANY(especies)', [n, especie]);
  return r.rowCount > 0;
}

/** GET /enfermedades?especie=ave — el superadmin ve todas con sus usos; los demás, solo las activas. */
export const getEnfermedades = async (req, res, next) => {
  try {
    const todas = resolverScope(req).esGlobal;
    const especie = ESPECIES.includes(req.query.especie) ? req.query.especie : null;
    const cond = [];
    const params = [];
    if (!todas) cond.push('e.activo');
    if (especie) { params.push(especie); cond.push(`$${params.length} = ANY(e.especies)`); }
    const r = await query(
      `SELECT e.id_enfermedad, e.nombre, e.especies, e.sintomas, e.notificable, e.activo
       FROM public.enfermedades e ${cond.length ? 'WHERE ' + cond.join(' AND ') : ''} ORDER BY e.nombre`, params);
    let usos = new Map();
    if (todas) {
      try { usos = new Map((await query(USOS_SQL)).rows.map(u => [u.id_enfermedad, u.n])); } catch { /* tablas aún no creadas */ }
    }
    res.json(r.rows.map(e => ({ ...e, ...(todas ? { usos: usos.get(e.id_enfermedad) || 0 } : {}) })));
  } catch (e) { next(e); }
};

function normalizar(b) {
  const nombre = texto(b.nombre, 100);
  if (!nombre) return { error: 'Escriba el nombre de la enfermedad.' };
  const especies = Array.isArray(b.especies) ? [...new Set(b.especies.filter(x => ESPECIES.includes(x)))] : [];
  if (!especies.length) return { error: 'Marque al menos una especie: aves, cerdos o reses.' };
  return { d: { nombre, especies, sintomas: texto(b.sintomas, 400), notificable: b.notificable === true, activo: b.activo !== false } };
}
const MSJ_REPETIDA = 'Ya existe una enfermedad con ese nombre.';

export const crearEnfermedad = async (req, res, next) => {
  try {
    const { d, error } = normalizar(req.body || {});
    if (error) return res.status(400).json({ message: error });
    await query('INSERT INTO public.enfermedades (nombre, especies, sintomas, notificable, activo, actualizado_por) VALUES ($1, $2, $3, $4, $5, $6)',
      [d.nombre, d.especies, d.sintomas, d.notificable, d.activo, req.userId]);
    auditar(req, 'ENFERMEDAD_CREAR', `Enfermedad «${d.nombre}»`);
    res.status(201).json({ message: 'Enfermedad agregada.' });
  } catch (e) {
    if (e?.code === '23505') return res.status(409).json({ message: MSJ_REPETIDA });
    next(e);
  }
};

export const editarEnfermedad = async (req, res, next) => {
  try {
    const id = idValido(req.params.id);
    if (!id) return res.status(404).json({ message: 'Enfermedad no encontrada.' });
    const { d, error } = normalizar(req.body || {});
    if (error) return res.status(400).json({ message: error });
    const r = await query(
      `UPDATE public.enfermedades SET nombre = $2, especies = $3, sintomas = $4, notificable = $5, activo = $6, actualizado_por = $7, actualizado_en = now()
       WHERE id_enfermedad = $1`,
      [id, d.nombre, d.especies, d.sintomas, d.notificable, d.activo, req.userId]
    );
    if (!r.rowCount) return res.status(404).json({ message: 'Enfermedad no encontrada.' });
    auditar(req, 'ENFERMEDAD_EDITAR', `Enfermedad «${d.nombre}»${d.activo ? '' : ' (desactivada)'}`);
    res.json({ message: 'Enfermedad actualizada.' });
  } catch (e) {
    if (e?.code === '23505') return res.status(409).json({ message: MSJ_REPETIDA });
    next(e);
  }
};

/** DELETE — solo si ningún registro la usa; si no, hay que desactivarla. */
export const eliminarEnfermedad = async (req, res, next) => {
  try {
    const id = idValido(req.params.id);
    if (!id) return res.status(404).json({ message: 'Enfermedad no encontrada.' });
    const usos = await query(`SELECT COALESCE(SUM(n), 0)::int AS n FROM (${USOS_SQL}) u WHERE id_enfermedad = $1`, [id]);
    if (usos.rows[0].n) return res.status(409).json({ message: `La enfermedad está en ${usos.rows[0].n} registro(s). Desactívela en vez de borrarla.` });
    const r = await query('DELETE FROM public.enfermedades WHERE id_enfermedad = $1 RETURNING nombre', [id]);
    if (!r.rowCount) return res.status(404).json({ message: 'Enfermedad no encontrada.' });
    auditar(req, 'ENFERMEDAD_BORRAR', `Enfermedad «${r.rows[0].nombre}»`);
    res.json({ message: 'Enfermedad borrada.' });
  } catch (e) { next(e); }
};
