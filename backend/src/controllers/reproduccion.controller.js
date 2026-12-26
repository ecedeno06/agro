import { query, withTransaction } from '../db.js';
import { registrarAuditoria } from '../security/auditoria.service.js';
import { esRolGlobal, resolverScope } from '../security/scope.helper.js';
import { SELECT_RESES, condicionRes, resAccesible, tienePermiso } from './reses.controller.js';
import { retirosEn, retirosQueTerminan } from '../helpers/leche-retiro.js';
import { REFERENCIAS_REPRO, REFS_INICIALES, leerReferenciasRepro, olvidarReferenciasRepro, referenciasRepro } from '../helpers/repro-referencias.js';

/**
 * Reproducción de las hembras (lechería L6): celo, servicio (monta o inseminación),
 * diagnóstico de preñez, aborto, secado y parto. Solo el dueño de la res anota;
 * quien ve la res ve su historia. El parto crea las crías vivas en «Mis Reses».
 * Gestación, secado y avisos con las referencias globales (helpers/repro-referencias.js, L7).
 */
export const TIPOS = ['celo', 'servicio', 'diagnostico', 'aborto', 'secado', 'parto'];
const RECIEN_PARIDA_DIAS = 60;
const DESTETE_DIAS = 240;

/** Metas del hato (tabla del plan de lechería). */
export const METAS = {
  intervalo_partos: { min: 365, max: 400 },
  dias_abiertos: { max: 120 },
  servicios_prenez: { max: 2 },
  tasa_prenez: { min: 50 },
  edad_primer_parto: { min: 24, max: 30 },
  dias_secas: { min: 45, max: 60 }
};

const auditar = (req, evento, descripcion) =>
  registrarAuditoria({ idUsuario: req.userId, evento, descripcion, ip: req.ip, userAgent: req.headers?.['user-agent'] }).catch(() => {});

const hoyISO = () => new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10);
const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;
const sumarDias = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dias = (a, b) => Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / 86400000);
const texto = (v, max) => { const s = String(v ?? '').trim(); return s ? s.slice(0, max) : null; };
const entero = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };

export async function ensureReproduccion() {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS public.res_reproduccion (
        id serial PRIMARY KEY,
        id_res integer NOT NULL REFERENCES public.reses(id_res) ON DELETE CASCADE,
        tipo varchar(15) NOT NULL CHECK (tipo IN ('celo', 'servicio', 'diagnostico', 'aborto', 'secado', 'parto')),
        fecha date NOT NULL,
        metodo varchar(15),
        resultado varchar(10),
        id_toro integer REFERENCES public.reses(id_res) ON DELETE SET NULL,
        toro_texto varchar(120),
        crias jsonb,
        notas varchar(500),
        creado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now()
      )`);
    await query('CREATE INDEX IF NOT EXISTS res_reproduccion_res_idx ON public.res_reproduccion (id_res, fecha)');
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar la reproducción de las reses:', error.message);
  }
}

// ---------------------------------------------------------------------------
// Estado de una vaca a partir de sus eventos (orden por fecha y por id)
// ---------------------------------------------------------------------------

/**
 * Recorre los eventos y devuelve el estado actual y los datos de su historia:
 * estado (vacia, servida, prenada, seca, parida), fechas probables, ciclos
 * (para los indicadores del hato).
 */
export function analizar(eventos, hoy = hoyISO(), refs = REFS_INICIALES) {
  const ev = [...eventos].sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : a.id - b.id));
  let estado = 'vacia';
  let desde = null;
  let ultimoServicio = null;   // { fecha, id_toro, toro_texto }
  let concepcion = null;       // fecha del servicio que la preñó
  let prenadaCiclo = false;    // ya se contó la preñez de este ciclo
  let serviciosCiclo = 0;
  let ultimoParto = null;
  let ultimoSecado = null;
  const partos = [];
  const abiertos = [];         // días parto → concepción
  const secas = [];            // días secado → parto
  let servicios = 0, prenezes = 0;

  const marcarPrenez = (fechaDiag) => {
    if (!prenadaCiclo) { prenezes++; prenadaCiclo = true; }
    concepcion = ultimoServicio?.fecha || concepcion;
    if (ultimoParto && concepcion && concepcion > ultimoParto) abiertos.push(dias(ultimoParto, concepcion));
    estado = 'prenada';
    desde = fechaDiag;
  };

  for (const e of ev) {
    switch (e.tipo) {
      case 'celo':
        if (estado === 'servida') { estado = 'vacia'; desde = e.fecha; } // repitió celo: el servicio no pegó
        break;
      case 'servicio':
        servicios++; serviciosCiclo++;
        ultimoServicio = { fecha: e.fecha, id_toro: e.id_toro, toro_texto: e.toro_texto };
        if (estado !== 'prenada' && estado !== 'seca') { estado = 'servida'; desde = e.fecha; }
        break;
      case 'diagnostico':
        if (e.resultado === 'prenada') marcarPrenez(e.fecha);
        else if (estado === 'servida' || estado === 'prenada') { estado = 'vacia'; desde = e.fecha; concepcion = null; prenadaCiclo = false; }
        break;
      case 'aborto':
        estado = 'vacia'; desde = e.fecha; concepcion = null; prenadaCiclo = false; serviciosCiclo = 0; ultimoSecado = null;
        break;
      case 'secado':
        ultimoSecado = e.fecha;
        estado = 'seca';
        desde = e.fecha;
        break;
      case 'parto':
        if (!prenadaCiclo) { prenezes++; if (ultimoServicio && ultimoParto && ultimoServicio.fecha > ultimoParto) abiertos.push(dias(ultimoParto, ultimoServicio.fecha)); }
        if (ultimoSecado && (!ultimoParto || ultimoSecado > ultimoParto)) secas.push(dias(ultimoSecado, e.fecha));
        partos.push(e.fecha);
        ultimoParto = e.fecha;
        estado = 'parida'; desde = e.fecha;
        concepcion = null; prenadaCiclo = false; serviciosCiclo = 0; ultimoSecado = null;
        break;
    }
  }
  // Recién parida solo los primeros días; después, vacía (lista para servir)
  if (estado === 'parida' && dias(desde, hoy) > RECIEN_PARIDA_DIAS) estado = 'vacia';

  const base = concepcion || (estado === 'servida' ? ultimoServicio?.fecha : null);
  const parto_probable = (estado === 'prenada' || estado === 'seca' || estado === 'servida') && base ? sumarDias(base, refs.gestacion_dias) : null;
  const secar_el = parto_probable && estado !== 'seca' && estado !== 'servida' ? sumarDias(parto_probable, -refs.secado_antes_dias) : null;
  const intervalos = partos.slice(1).map((p, i) => dias(partos[i], p));
  return {
    estado, desde, parto_probable, secar_el,
    ultimo_servicio: ultimoServicio, ultimo_parto: ultimoParto, partos: partos.length, primer_parto: partos[0] || null,
    servicios_ciclo: serviciosCiclo,
    dias_abiertos: ultimoParto && (estado === 'vacia' || estado === 'servida' || estado === 'parida') ? dias(ultimoParto, hoy) : null,
    // Para los indicadores del hato
    _intervalos: intervalos, _abiertos: abiertos, _secas: secas, _servicios: servicios, _prenezes: prenezes
  };
}

// ---------------------------------------------------------------------------
// «📌 Qué le toca» (L7): lo que conviene hacer con cada vaca según su estado
// ---------------------------------------------------------------------------

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const fechaTexto = (iso) => { const [a, m, d] = iso.split('-').map(Number); return `${d} ${MESES[m - 1]} ${a}`; };

/** Nombre corto de cada tipo de pendiente (para el resumen del aviso). */
export const NOMBRES_TOCA = {
  celo: 'Vigilar celo', diagnostico: 'Confirmar preñez', secado: 'Secar', parto: 'Parto',
  vacia: 'Vacía después del parto', novilla: 'Novilla para servir',
  retiro: 'Leche en retiro', retiro_fin: 'Fin del retiro de la leche'
};

/**
 * Pendientes de una vaca: { tipo, titulo, detalle, fecha, atrasado, accion (evento a anotar), avisar (entra en el aviso de hoy) }.
 * Solo usa lo anotado: una vaca sin historia no genera pendientes (salvo la novilla en edad de servicio).
 * L8: `v.retiro` (retiro vigente de la leche) y `v.retiro_fin` (el retiro terminó hoy) vienen del gasto de salud.
 */
export function queLeToca(v, a, refs = REFS_INICIALES, hoy = hoyISO()) {
  const out = [];
  const item = (tipo, titulo, detalle, fecha, avisar, atrasado = false, accion = tipo) =>
    out.push({ id_res: Number(v.id_res), arete: v.arete || null, nombre: v.nombre || null, nombre_finca: v.nombre_finca || null,
      tipo, titulo, detalle, fecha, atrasado, accion, avisar });
  const s = a.ultimo_servicio?.fecha;

  if (a.estado === 'servida' && s) {
    const dS = dias(s, hoy);
    const celo = sumarDias(s, refs.celo_dias);
    if (Math.abs(dias(celo, hoy)) <= 3) {
      item('celo', 'Vigile si repite celo', `Servida el ${fechaTexto(s)}. Si repite celo, el servicio no pegó: anote el celo y sírvala otra vez.`, celo, hoy === celo);
    }
    if (dS >= refs.diagnostico_desde) {
      const desde = sumarDias(s, refs.diagnostico_desde);
      const atrasado = dS > refs.diagnostico_hasta;
      item('diagnostico', atrasado ? 'Diagnóstico de preñez atrasado' : 'Confirme la preñez',
        `Servida hace ${dS} días. Pida al veterinario que la palpe o le haga una ecografía.`, desde,
        hoy === desde || hoy === sumarDias(s, refs.diagnostico_hasta + 1), atrasado);
    }
  }
  if (a.estado === 'prenada' && a.secar_el && dias(hoy, a.secar_el) <= 7) {
    const atrasado = hoy > a.secar_el;
    item('secado', atrasado ? 'Secado atrasado' : 'Séquela',
      `Parto probable el ${fechaTexto(a.parto_probable)}. Conviene dejar de ordeñarla ${refs.secado_antes_dias} días antes.`, a.secar_el,
      hoy === a.secar_el || hoy === sumarDias(a.secar_el, 7), atrasado);
  }
  if ((a.estado === 'prenada' || a.estado === 'seca') && a.parto_probable) {
    const dP = dias(hoy, a.parto_probable);
    if (dP <= refs.parto_aviso_dias && dP >= -30) {
      item('parto', dP < 0 ? 'Parto atrasado' : 'Parto próximo',
        dP < 0 ? `El parto probable era el ${fechaTexto(a.parto_probable)}. Si ya parió, anote el parto.`
               : `Parto probable el ${fechaTexto(a.parto_probable)}. Vigílela de cerca y anote el parto cuando ocurra.`,
        a.parto_probable, hoy === sumarDias(a.parto_probable, -refs.parto_aviso_dias) || hoy === a.parto_probable, dP < 0);
    }
  }
  if (a.estado === 'vacia' && a.ultimo_parto && dias(a.ultimo_parto, hoy) >= refs.vacia_dias) {
    const fecha = sumarDias(a.ultimo_parto, refs.vacia_dias);
    item('vacia', `Vacía hace ${dias(a.ultimo_parto, hoy)} días después del parto`, 'Revísela con el veterinario o sírvala.', fecha, hoy === fecha, true, 'servicio');
  }
  if (a.estado === 'vacia' && !a.partos && !s && v.fecha_nacimiento && ['novilla', 'ternera'].includes(v.categoria)) {
    const fecha = sumarDias(v.fecha_nacimiento, Math.round(refs.novilla_meses * 30.44));
    if (hoy >= fecha) {
      item('novilla', 'Novilla en edad de servicio', `Tiene ${Math.floor(dias(v.fecha_nacimiento, hoy) / 30.44)} meses y no tiene servicio anotado.`, fecha, hoy === fecha, false, 'servicio');
    }
  }
  if (v.retiro) {
    item('retiro', 'Leche en retiro', `Por «${v.retiro.producto}». Su leche no se vende: anótela como pérdida. Puede venderla otra vez desde el ${fechaTexto(v.retiro.hasta)}.`, v.retiro.hasta, false, false, null);
  } else if (v.retiro_fin) {
    item('retiro_fin', 'Terminó el retiro de la leche', `Retiro por «${v.retiro_fin.producto}». Desde hoy puede vender su leche otra vez.`, hoy, true, false, null);
  }
  return out;
}

/** L8: retiro de la leche vigente y el que termina hoy, en cada vaca. */
async function ponerRetiros(vacas, hoy) {
  const ids = vacas.map(v => Number(v.id_res));
  const [vig, fin] = await Promise.all([retirosEn(ids, hoy), retirosQueTerminan(ids, hoy)]);
  for (const v of vacas) { v.retiro = vig.get(Number(v.id_res)) || null; v.retiro_fin = fin.get(Number(v.id_res)) || null; }
}

const ordenToca = (a, b) => (a.atrasado !== b.atrasado ? (a.atrasado ? -1 : 1) : a.fecha.localeCompare(b.fecha));

/**
 * Pendientes de todas las hembras activas con dueño (para el aviso diario).
 * Devuelve Map idUsuario → pendientes.
 */
export async function tocaDeTodos(hoy = hoyISO()) {
  const refs = await referenciasRepro();
  const vacas = (await query(
    `SELECT r.id_res, r.id_propietario, r.arete, r.nombre, r.categoria, to_char(r.fecha_nacimiento, 'YYYY-MM-DD') AS fecha_nacimiento, f.nombre_finca
     FROM public.reses r JOIN public.fincas f ON f.id_finca = r.id_finca
     WHERE r.sexo = 'H' AND r.estado = 'activa' AND r.id_propietario IS NOT NULL
       AND (r.categoria IN ('novilla', 'ternera') OR EXISTS (SELECT 1 FROM public.res_reproduccion e WHERE e.id_res = r.id_res)
            OR EXISTS (SELECT 1 FROM public.res_gastos g WHERE g.id_res = r.id_res AND g.dias_retiro_leche > 0
                       AND g.fecha <= $1::date AND g.fecha + g.dias_retiro_leche >= $1::date))`, [hoy])).rows;
  const ids = vacas.map(v => v.id_res);
  await ponerRetiros(vacas, hoy);
  const ev = ids.length ? (await query(`${SELECT_EVENTOS} WHERE e.id_res = ANY($1::int[])`, [ids])).rows : [];
  const evDe = new Map();
  for (const e of ev) { const k = Number(e.id_res); const l = evDe.get(k) || []; l.push(e); evDe.set(k, l); }
  const porDueno = new Map();
  for (const v of vacas) {
    const t = queLeToca(v, analizar(evDe.get(Number(v.id_res)) || [], hoy, refs), refs, hoy);
    if (!t.length) continue;
    const k = Number(v.id_propietario);
    porDueno.set(k, [...(porDueno.get(k) || []), ...t]);
  }
  return porDueno;
}

// ---------------------------------------------------------------------------
// Validación de un evento
// ---------------------------------------------------------------------------

async function normalizarEvento(req, b, vaca) {
  const tipo = String(b.tipo || '');
  if (!TIPOS.includes(tipo)) return { error: 'Tipo de evento no válido.' };
  const fecha = String(b.fecha || '').slice(0, 10);
  if (!FECHA_RE.test(fecha) || Number.isNaN(Date.parse(fecha))) return { error: 'La fecha no es válida.' };
  if (fecha > hoyISO()) return { error: 'La fecha no puede ser futura.' };
  if (vaca.fecha_nacimiento && fecha < vaca.fecha_nacimiento) return { error: 'La fecha es anterior al nacimiento de la vaca.' };
  const d = { tipo, fecha, metodo: null, resultado: null, id_toro: null, toro_texto: null, crias: null, notas: texto(b.notas, 500) };

  if (tipo === 'servicio') {
    d.metodo = b.metodo === 'inseminacion' ? 'inseminacion' : b.metodo === 'monta' ? 'monta' : null;
    if (!d.metodo) return { error: 'Elija si fue monta o inseminación.' };
    d.toro_texto = texto(b.toro_texto, 120);
    if (d.metodo === 'monta') {
      d.id_toro = entero(b.id_toro);
      if (d.id_toro) {
        const toro = await resAccesible(req, d.id_toro);
        if (!toro || toro.sexo !== 'M') return { error: 'El toro elegido no existe o no es macho.' };
        d.toro_texto = null;
      } else if (!d.toro_texto) return { error: 'Elija el toro de sus reses o escriba su nombre.' };
    } else if (!d.toro_texto) return { error: 'Escriba la raza y el código o nombre del toro de la pajilla.' };
  }
  if (tipo === 'diagnostico') {
    d.metodo = ['palpacion', 'ecografia'].includes(b.metodo) ? b.metodo : 'palpacion';
    d.resultado = b.resultado === 'prenada' ? 'prenada' : b.resultado === 'vacia' ? 'vacia' : null;
    if (!d.resultado) return { error: 'Indique si quedó preñada o vacía.' };
  }
  if (tipo === 'parto') {
    const crias = Array.isArray(b.crias) ? b.crias.slice(0, 3) : [];
    if (!crias.length) return { error: 'Anote al menos una cría (sexo y si nació viva).' };
    d.crias = [];
    for (const c of crias) {
      const sexo = String(c?.sexo || '').toUpperCase();
      if (!['M', 'H'].includes(sexo)) return { error: 'Indique el sexo de cada cría.' };
      const viva = c?.viva !== false;
      const peso = c?.peso === '' || c?.peso == null ? null : Number(c.peso);
      if (peso !== null && (!Number.isFinite(peso) || peso <= 0 || peso > 100)) return { error: 'El peso al nacer debe estar entre 1 y 100 kg.' };
      d.crias.push({ sexo, viva, peso, arete: viva ? texto(c?.arete, 40) : null, nombre: viva ? texto(c?.nombre, 80) : null });
    }
  }
  return { d };
}

/** Res hembra visible (ver) o del dueño (editar), con su historia. */
async function vacaDe(req, res, modo) {
  if (!(await tienePermiso(req, modo === 'ver' ? 'ver' : 'crear'))) {
    res.status(403).json({ message: 'Su rol no tiene permiso para esta acción sobre reses.' });
    return null;
  }
  const id = entero(req.params.id);
  const r = id ? await resAccesible(req, id, modo === 'ver' ? 'ver' : 'editar') : null;
  if (!r) {
    res.status(404).json({ message: modo === 'ver' ? 'Res no encontrada.' : 'Res no encontrada o no es el dueño.' });
    return null;
  }
  if (r.sexo !== 'H') {
    res.status(400).json({ message: 'La reproducción se lleva solo en las hembras.' });
    return null;
  }
  return r;
}

const SELECT_EVENTOS = `
  SELECT e.id, e.id_res, e.tipo, to_char(e.fecha, 'YYYY-MM-DD') AS fecha, e.metodo, e.resultado, e.id_toro, e.toro_texto, e.crias, e.notas,
         t.arete AS toro_arete, t.nombre AS toro_nombre
  FROM public.res_reproduccion e LEFT JOIN public.reses t ON t.id_res = e.id_toro`;

/** L8: la leche de la vaca para su ficha: días en leche y los controles de la lactancia. */
async function lecheDeVaca(r, a, hoy) {
  const desde = a.ultimo_parto || sumarDias(hoy, -365);
  const c = (await query(
    `SELECT to_char(fecha, 'YYYY-MM-DD') AS fecha, (COALESCE(manana, 0) + COALESCE(tarde, 0))::float AS total
     FROM public.res_pesajes_leche WHERE id_res = $1 AND fecha >= $2::date ORDER BY fecha`, [r.id_res, desde])).rows;
  if (!c.length && !a.ultimo_parto) return null;
  const seca = a.estado === 'seca';
  return {
    del: a.ultimo_parto && !seca ? dias(a.ultimo_parto, hoy) : null, seca, lactancia: a.partos,
    controles: c.map(x => ({ ...x, del: a.ultimo_parto ? dias(a.ultimo_parto, x.fecha) : null })),
    promedio: c.length ? Math.round((c.reduce((t, x) => t + x.total, 0) / c.length) * 10) / 10 : null,
    pico: c.reduce((m, x) => (!m || x.total > m.total ? x : m), null)
  };
}

/** GET /api/reproduccion/res/:id — historia y estado de una hembra. */
export const getReproduccionRes = async (req, res, next) => {
  try {
    const r = await vacaDe(req, res, 'ver');
    if (!r) return;
    const ev = (await query(`${SELECT_EVENTOS} WHERE e.id_res = $1 ORDER BY e.fecha DESC, e.id DESC`, [r.id_res])).rows;
    // Crías: el arete, el nombre y el peso al nacer de hoy (pudo ponerse después en Mis Reses); «borrada» si ya no existe
    const idsCrias = ev.flatMap(e => (e.crias || []).map(c => c.id_res).filter(Boolean));
    if (idsCrias.length) {
      const hoyCrias = new Map((await query('SELECT id_res, arete, nombre, peso_ingreso::float AS peso_ingreso FROM public.reses WHERE id_res = ANY($1::bigint[])', [idsCrias])).rows.map(x => [Number(x.id_res), x]));
      for (const e of ev) for (const c of e.crias || []) {
        if (!c.id_res) continue;
        const x = hoyCrias.get(Number(c.id_res));
        if (x) { c.arete = x.arete; c.nombre = x.nombre; if (x.peso_ingreso != null) c.peso = x.peso_ingreso; } else c.borrada = true;
      }
    }
    const refs = await referenciasRepro();
    const hoy = hoyISO();
    const a = analizar(ev, hoy, refs);
    await ponerRetiros([r], hoy);
    const { _intervalos, _abiertos, _secas, _servicios, _prenezes, ...estado } = a;
    res.json({ estado, eventos: ev, toca: queLeToca(r, a, refs, hoy).sort(ordenToca), gestacion_dias: refs.gestacion_dias, secado_antes_dias: refs.secado_antes_dias,
      retiro: r.retiro, leche: await lecheDeVaca(r, a, hoy) });
  } catch (e) { next(e); }
};

/** POST /api/reproduccion/res/:id/eventos — anota un evento (solo el dueño). El parto crea las crías vivas. */
export const crearEvento = async (req, res, next) => {
  try {
    const r = await vacaDe(req, res, 'editar');
    if (!r) return;
    if (r.estado !== 'activa') return res.status(400).json({ message: 'La res no está activa.' });
    const { d, error } = await normalizarEvento(req, req.body || {}, r);
    if (error) return res.status(400).json({ message: error });

    const creadas = [];
    await withTransaction(async (tx) => {
      if (d.tipo === 'parto') {
        // Padre: el toro del último servicio (si es una res registrada)
        const serv = (await tx(
          `SELECT id_toro FROM public.res_reproduccion WHERE id_res = $1 AND tipo = 'servicio' AND fecha <= $2 ORDER BY fecha DESC, id DESC LIMIT 1`,
          [r.id_res, d.fecha])).rows[0];
        for (const c of d.crias) {
          if (!c.viva) continue;
          if (c.arete) {
            const dup = await tx('SELECT 1 FROM public.reses WHERE lower(arete) = lower($1) AND id_propietario = $2 LIMIT 1', [c.arete, r.id_dueno]);
            if (dup.rowCount) { const e = new Error(`Ya tiene una res con el arete «${c.arete}».`); e.status = 400; throw e; }
          }
          const ins = await tx(
            `INSERT INTO public.reses (id_finca, id_potrero, arete, nombre, sexo, id_raza, fecha_nacimiento, categoria, proposito, id_madre, id_padre,
                                       peso_actual, peso_ingreso, origen, fecha_ingreso, estado, creado_por, id_propietario)
             VALUES ($1, $2, $3, $4, $5, NULL, $6, $7, $8, $9, $10, $11, $11, 'nacida', $6, 'activa', $12, $13) RETURNING id_res`,
            [r.id_finca, r.id_potrero, c.arete, c.nombre, c.sexo, d.fecha, c.sexo === 'H' ? 'ternera' : 'ternero', r.proposito,
             r.id_res, serv?.id_toro || null, c.peso, req.userId, r.id_dueno]);
          c.id_res = ins.rows[0].id_res;
          creadas.push(c);
        }
        // La novilla que pare pasa a vaca
        await tx(`UPDATE public.reses SET categoria = 'vaca', actualizado_en = now() WHERE id_res = $1 AND (categoria IS NULL OR categoria IN ('novilla', 'ternera'))`, [r.id_res]);
      }
      await tx(
        `INSERT INTO public.res_reproduccion (id_res, tipo, fecha, metodo, resultado, id_toro, toro_texto, crias, notas, creado_por)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10)`,
        [r.id_res, d.tipo, d.fecha, d.metodo, d.resultado, d.id_toro, d.toro_texto, d.crias ? JSON.stringify(d.crias) : null, d.notas, req.userId]);
    });
    auditar(req, 'RES_REPRODUCCION', `Res #${r.id_res}: ${d.tipo} el ${d.fecha}${creadas.length ? ` (${creadas.length} cría(s) registradas)` : ''}`);
    const nombres = { celo: 'Celo anotado.', servicio: 'Servicio anotado.', diagnostico: d.resultado === 'prenada' ? 'Diagnóstico anotado: preñada.' : 'Diagnóstico anotado: vacía.',
      aborto: 'Aborto anotado.', secado: 'Secado anotado.', parto: `Parto anotado.${creadas.length ? ` ${creadas.length === 1 ? 'La cría quedó registrada' : 'Las crías quedaron registradas'} en Mis Reses.` : ''}` };
    res.status(201).json({ message: nombres[d.tipo], crias: creadas.map(c => c.id_res) });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ message: e.message });
    next(e);
  }
};

/** DELETE /api/reproduccion/res/:id/eventos/:idEvento — solo el dueño. Un parto con crías vivas se borra después de borrar las crías. */
export const eliminarEvento = async (req, res, next) => {
  try {
    const r = await vacaDe(req, res, 'editar');
    if (!r) return;
    const e = (await query('SELECT id, tipo, crias FROM public.res_reproduccion WHERE id = $1 AND id_res = $2', [entero(req.params.idEvento), r.id_res])).rows[0];
    if (!e) return res.status(404).json({ message: 'Evento no encontrado.' });
    const ids = (e.crias || []).map(c => c.id_res).filter(Boolean);
    if (ids.length) {
      const quedan = (await query('SELECT arete, nombre FROM public.reses WHERE id_res = ANY($1::int[])', [ids])).rows;
      if (quedan.length) {
        const q = quedan.map(x => x.arete || x.nombre || 'sin arete').join(', ');
        return res.status(409).json({ message: `Este parto creó ${quedan.length === 1 ? 'una cría' : 'crías'} en Mis Reses (${q}). Bórrela${quedan.length === 1 ? '' : 's'} primero si el parto fue un error.` });
      }
    }
    await query('DELETE FROM public.res_reproduccion WHERE id = $1', [e.id]);
    auditar(req, 'RES_REPRODUCCION_BORRADA', `Res #${r.id_res}: ${e.tipo} borrado`);
    res.json({ message: 'Evento borrado.' });
  } catch (e) { next(e); }
};

// ---------------------------------------------------------------------------
// Hato: estado de todas las hembras e indicadores
// ---------------------------------------------------------------------------

const prom = (l) => (l.length ? l.reduce((s, x) => s + x, 0) / l.length : null);
const edadMeses = (nac, hoy) => (nac ? dias(nac, hoy) / 30.44 : null);

/** Hembras activas propias (superadmin: todas) con su estado, pendientes e indicadores del hato. */
async function calcularHato(req) {
    const refs = await referenciasRepro();
    const params = [];
    // «Mis …»: solo las reses de las que es dueño (superadmin: todas)
    const cond = resolverScope(req).esGlobal ? 'TRUE' : condicionRes(req, params, 'editar');
    const finca = entero(req.query.finca);
    if (finca) params.push(finca);
    const vacas = (await query(
      `${SELECT_RESES} WHERE r.sexo = 'H' AND r.estado = 'activa' AND ${cond}${finca ? ` AND r.id_finca = $${params.length}` : ''}
       ORDER BY f.nombre_finca, r.arete NULLS LAST, r.nombre LIMIT 3000`, params)).rows;
    const ids = vacas.map(v => v.id_res);
    const ev = ids.length ? (await query(`${SELECT_EVENTOS} WHERE e.id_res = ANY($1::int[])`, [ids])).rows : [];
    const evDe = new Map();
    for (const e of ev) { const k = Number(e.id_res); const l = evDe.get(k) || []; l.push(e); evDe.set(k, l); }

    const hoy = hoyISO();
    await ponerRetiros(vacas, hoy);
    const intervalos = [], abiertos = [], secas = [], edadesPrimer = [], toca = [];
    let servicios = 0, prenezes = 0, aptas = 0, prenadas = 0;
    const filas = vacas.map(v => {
      const a = analizar(evDe.get(Number(v.id_res)) || [], hoy, refs);
      toca.push(...queLeToca(v, a, refs, hoy));
      intervalos.push(...a._intervalos); abiertos.push(...a._abiertos); secas.push(...a._secas);
      servicios += a._servicios; prenezes += a._prenezes;
      if (a.primer_parto && v.fecha_nacimiento) edadesPrimer.push(edadMeses(v.fecha_nacimiento, a.primer_parto));
      const edad = edadMeses(v.fecha_nacimiento, hoy);
      const apta = a.partos > 0 || (edad !== null ? edad >= refs.novilla_meses : ['vaca', 'novilla'].includes(v.categoria));
      if (apta) { aptas++; if (a.estado === 'prenada' || a.estado === 'seca') prenadas++; }
      return {
        id_res: Number(v.id_res), arete: v.arete, nombre: v.nombre, nombre_finca: v.nombre_finca, id_finca: Number(v.id_finca), categoria: v.categoria, proposito: v.proposito,
        edad_meses: edad !== null ? Math.round(edad) : null, apta,
        estado: a.estado, desde: a.desde, parto_probable: a.parto_probable, secar_el: a.secar_el, partos: a.partos,
        ultimo_parto: a.ultimo_parto, servicios_ciclo: a.servicios_ciclo, dias_abiertos: a.dias_abiertos,
        ultimo_servicio: a.ultimo_servicio?.fecha || null
      };
    });

    // Crías: nacidas vivas (registradas) y muertas antes del destete; nacidas muertas, desde los partos
    let nacidas = 0, nacidasMuertas = 0;
    for (const e of ev) if (e.tipo === 'parto') for (const c of e.crias || []) { nacidas++; if (!c.viva) nacidasMuertas++; }
    const crias = ids.length ? (await query(
      `SELECT COUNT(*) FILTER (WHERE estado = 'muerta' AND fecha_baja IS NOT NULL AND fecha_nacimiento IS NOT NULL AND fecha_baja - fecha_nacimiento <= ${DESTETE_DIAS})::int AS muertas
       FROM public.reses WHERE id_madre = ANY($1::int[]) AND origen = 'nacida'`, [ids])).rows[0] : { muertas: 0 };

    const r1 = (n) => (n === null ? null : Math.round(n * 10) / 10);
    const indicadores = {
      intervalo_partos: r1(prom(intervalos)), n_intervalo: intervalos.length,
      dias_abiertos: r1(prom(abiertos)), n_abiertos: abiertos.length,
      servicios_prenez: prenezes ? r1(servicios / prenezes) : null, n_prenezes: prenezes,
      tasa_prenez: aptas ? r1((prenadas / aptas) * 100) : null, aptas, prenadas,
      edad_primer_parto: r1(prom(edadesPrimer)), n_primer_parto: edadesPrimer.length,
      dias_secas: r1(prom(secas)), n_secas: secas.length,
      nacidas, nacidas_muertas: nacidasMuertas, muertas_antes_destete: crias.muertas,
      natalidad: nacidas ? r1(((nacidas - nacidasMuertas) / nacidas) * 100) : null,
      mortalidad_crias: nacidas - nacidasMuertas > 0 ? r1((crias.muertas / (nacidas - nacidasMuertas)) * 100) : null
    };
    return { filas, indicadores, toca: toca.sort(ordenToca), metas: METAS, gestacion_dias: refs.gestacion_dias, secado_antes_dias: refs.secado_antes_dias };
}

/** GET /api/reproduccion/hato?finca= — hembras activas propias con su estado, «Qué le toca» e indicadores del hato. */
export const getHato = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'ver'))) return res.status(403).json({ message: 'Su rol no tiene permiso para ver reses.' });
    res.json(await calcularHato(req));
  } catch (e) { next(e); }
};

/** GET /api/reproduccion/que-le-toca — solo los pendientes (app). */
export const getQueLeToca = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'ver'))) return res.status(403).json({ message: 'Su rol no tiene permiso para ver reses.' });
    const { toca } = await calcularHato(req);
    res.json(toca);
  } catch (e) { next(e); }
};

/** GET /api/reproduccion/referencias — días de referencia (todos los ven). */
export const getReferencias = async (req, res, next) => {
  try {
    const v = await referenciasRepro();
    res.json(REFERENCIAS_REPRO.map(r => ({ ...r, inicial: r.valor, valor: v[r.clave] })));
  } catch (e) { next(e); }
};

/** PUT /api/reproduccion/referencias { clave: valor } — solo superadmin. */
export const guardarReferencias = async (req, res, next) => {
  try {
    if (!esRolGlobal(req.userRol)) return res.status(403).json({ message: 'Solo el SUPERADMIN cambia las referencias de reproducción.' });
    const { nuevos, error } = leerReferenciasRepro(req.body || {}, await referenciasRepro());
    if (error) return res.status(400).json({ message: error });
    for (const [clave, valor] of Object.entries(nuevos)) {
      await query(
        `INSERT INTO public.repro_referencias (clave, valor, actualizado_por, actualizado_en) VALUES ($1, $2, $3, now())
         ON CONFLICT (clave) DO UPDATE SET valor = EXCLUDED.valor, actualizado_por = EXCLUDED.actualizado_por, actualizado_en = now()`,
        [clave, valor, req.userId]);
    }
    olvidarReferenciasRepro();
    auditar(req, 'REPRO_REFERENCIAS', `Referencias de reproducción: ${Object.entries(nuevos).map(([k, v]) => k + '=' + v).join(', ') || 'sin cambios'}`);
    res.json({ message: 'Referencias guardadas.' });
  } catch (e) { next(e); }
};

/** GET /api/reproduccion/toros — machos propios activos para elegir en la monta. */
export const getToros = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'ver'))) return res.status(403).json({ message: 'Su rol no tiene permiso para ver reses.' });
    const params = [];
    const cond = condicionRes(req, params, 'editar');
    const t = await query(
      `SELECT r.id_res, r.arete, r.nombre, cr.nombre AS raza FROM public.reses r JOIN public.fincas f ON f.id_finca = r.id_finca
       LEFT JOIN public.cat_raza cr ON cr.id = r.id_raza
       WHERE r.sexo = 'M' AND r.estado = 'activa' AND (r.categoria IS NULL OR r.categoria IN ('toro', 'novillo')) AND ${cond}
       ORDER BY r.arete NULLS LAST, r.nombre LIMIT 500`, params);
    res.json(t.rows);
  } catch (e) { next(e); }
};
