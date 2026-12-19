import { query, withTransaction } from '../db.js';
import { resolverScope } from '../security/scope.helper.js';
import { registrarAuditoria } from '../security/auditoria.service.js';
import { tienePermiso, esAsociado, resAccesible } from './reses.controller.js';
import { validarPoligono } from './fincas.controller.js';
import { crearCompraTx } from './gastos-compartidos.controller.js';
import { anilloDe, areaAnilloM2, areaInterseccionM2, m2AHa } from '../helpers/geo.helper.js';
import { enSegundoPlano } from '../notificaciones/notificaciones.service.js';
import { avisarMovimiento } from '../notificaciones/eventos.js';
import { ESTADOS_TERRENO, ESTADOS_NO_DESTINO, ESTADO_POR_DEFECTO, normalizarEstado } from '../helpers/estados-terreno.helper.js';
import { leerFoto } from '../helpers/fotos.helper.js';
import { recalcularDescansoFinca, sincronizarPotreros } from '../helpers/ocupacion-potreros.helper.js';

/**
 * Manejo de hatos: pastos y fuentes hídricas por finca, recomendación de la
 * finca destino para mover un hato y registro del movimiento.
 *
 * Parámetros por defecto (luego serán configurables):
 */
export const PARAMETROS = {
  FACTOR_CAMINO: 1.35,        // distancia por camino ≈ línea recta × 1.35
  KG_POR_UA: 450,             // 1 unidad animal = 450 kg
  PESO_DEFECTO_KG: 350,       // si la res no tiene peso registrado
  PIE_KMH: 3,                 // arreo a pie
  PIE_KM_JORNADA: 15,         // km máximos por jornada de arreo
  PIE_KM_AGUA: 8,             // parada de agua cada 8 km
  CAMION_KMH: 40,             // caminos rurales
  CAMION_HORAS_CARGA: 1,      // carga + descarga
  CAMION_CAPACIDAD: 15,       // reses adultas por viaje
  FACTOR_VERANO: 0.7          // el pasto rinde menos en verano
};

export const TIPOS_FUENTE = ['rio', 'quebrada', 'pozo', 'ojo_de_agua', 'reservorio', 'acueducto', 'otro'];
const MEDIOS = ['pie', 'camion'];
const EPOCAS = ['verano', 'invierno'];

const SUBQUERY_PROPIETARIOS_DEL_CAPITULO = `
  SELECT ur.id_usuario FROM public.usuario_rol ur
  WHERE ur.activo = true AND ur.id_capitulo = `;

const auditar = (req, evento, descripcion) =>
  registrarAuditoria({
    idUsuario: req.userId,
    evento,
    descripcion,
    ip: req.ip,
    userAgent: req.headers['user-agent']
  }).catch(() => {});

const entero = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};

/**
 * Reses activas dentro de una finca o de un potrero. Una finca o un potrero con
 * reses no puede quedar en descanso (estado, salida de ganado o fecha manual).
 */
async function resesActivasEn({ idFinca = null, idPotrero = null }) {
  const r = idPotrero
    ? await query(`SELECT COUNT(*)::int AS n FROM public.reses WHERE id_potrero = $1 AND estado = 'activa'`, [idPotrero])
    : await query(`SELECT COUNT(*)::int AS n FROM public.reses WHERE id_finca = $1 AND estado = 'activa'`, [idFinca]);
  return r.rows[0]?.n || 0;
}
const resesTexto = (n) => `${n} res${n === 1 ? '' : 'es'}`;

const redondear = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

/** Distancia en km entre dos coordenadas (fórmula de haversine). */
export function distanciaKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const rad = (g) => (g * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/** Tiempo de recorrido según el medio. */
export function calcularRecorrido(distanciaRectaKm, medio, totalReses) {
  const P = PARAMETROS;
  const km = distanciaRectaKm * P.FACTOR_CAMINO;
  if (medio === 'camion') {
    const viajes = Math.max(1, Math.ceil(totalReses / P.CAMION_CAPACIDAD));
    return {
      distancia_km: redondear(km),
      horas: redondear(km / P.CAMION_KMH + P.CAMION_HORAS_CARGA),
      jornadas: null,
      viajes,
      paradas_agua: null
    };
  }
  return {
    distancia_km: redondear(km),
    horas: redondear(km / P.PIE_KMH),
    jornadas: Math.max(1, Math.ceil(km / P.PIE_KM_JORNADA)),
    viajes: null,
    paradas_agua: Math.floor(km / P.PIE_KM_AGUA)
  };
}

const uaDeRes = (peso) => (Number(peso) > 0 ? Number(peso) : PARAMETROS.PESO_DEFECTO_KG) / PARAMETROS.KG_POR_UA;

// ---------------------------------------------------------------------------
// Alcance de fincas
// ---------------------------------------------------------------------------

/** Fincas que la sesión puede considerar como destino (propias + las de su capítulo). */
function condicionDestinos(req, params) {
  const { esGlobal, idCapitulo } = resolverScope(req);
  if (esGlobal) return 'TRUE';
  const partes = [];
  if (esAsociado(req)) {
    params.push(req.userId);
    partes.push(`f.id_propietario = $${params.length} OR f.id_propietario_legal = $${params.length}`);
  }
  if (idCapitulo != null) {
    params.push(idCapitulo);
    partes.push(`f.id_propietario IN (${SUBQUERY_PROPIETARIOS_DEL_CAPITULO}$${params.length})`);
  }
  return partes.length ? `(${partes.join(' OR ')})` : null;
}

/** ¿Puede editar los pastos/agua de esta finca? Superadmin o asociado propietario. */
async function puedeEditarFinca(req, idFinca) {
  if (resolverScope(req).esGlobal) return true;
  if (!esAsociado(req)) return false;
  const r = await query(
    'SELECT 1 FROM public.fincas WHERE id_finca = $1 AND (id_propietario = $2 OR id_propietario_legal = $2)',
    [idFinca, req.userId]
  );
  return r.rowCount > 0;
}

async function puedeVerFinca(req, idFinca) {
  const params = [idFinca];
  const cond = condicionDestinos(req, params);
  if (!cond) return false;
  const r = await query(`SELECT 1 FROM public.fincas f WHERE f.id_finca = $1 AND ${cond}`, params);
  return r.rowCount > 0;
}

// ---------------------------------------------------------------------------
// Pastos y agua por finca
// ---------------------------------------------------------------------------

/** Potrero con su pasto y su estado de ocupación (ocupación abierta o última salida). */
const SELECT_POTRERO = `
  SELECT p.id_potrero, p.id_finca, p.nombre, p.id_pasto, p.hectareas::float AS hectareas, p.poligono, p.color, p.estado, p.foto_mini, (p.foto IS NOT NULL) AS tiene_foto,
         cp.nombre AS pasto, cp.carga_ua_ha::float AS carga_ua_ha, cp.dias_descanso, cp.calidad, cp.apto_leche,
         to_char(ab.fecha_entrada, 'YYYY-MM-DD') AS ocupado_desde, ab.reses AS reses_ocupacion,
         CASE WHEN ab.id IS NULL THEN to_char(ul.fecha_salida, 'YYYY-MM-DD') END AS descanso_desde
  FROM public.potreros p
  JOIN public.cat_pasto cp ON cp.id = p.id_pasto
  LEFT JOIN public.potrero_ocupaciones ab ON ab.id_potrero = p.id_potrero AND ab.fecha_salida IS NULL
  LEFT JOIN LATERAL (
    SELECT o.fecha_salida FROM public.potrero_ocupaciones o
    WHERE o.id_potrero = p.id_potrero AND o.fecha_salida IS NOT NULL
    ORDER BY o.fecha_salida DESC, o.id DESC LIMIT 1
  ) ul ON true`;

async function leerManejoFinca(idFinca) {
  const [pastos, fuentes, finca, ocupacion, potreros] = await Promise.all([
    query(
      `SELECT fp.id_pasto, fp.hectareas::float AS hectareas, cp.nombre, cp.carga_ua_ha::float AS carga_ua_ha,
              cp.dias_descanso, cp.calidad, cp.apto_leche
       FROM public.finca_pastos fp JOIN public.cat_pasto cp ON cp.id = fp.id_pasto
       WHERE fp.id_finca = $1 ORDER BY fp.hectareas DESC`,
      [idFinca]
    ),
    query(
      `SELECT id, tipo, nombre, permanente, latitud::float AS latitud, longitud::float AS longitud
       FROM public.finca_fuentes_hidricas WHERE id_finca = $1 ORDER BY id`,
      [idFinca]
    ),
    query(
      `SELECT id_finca, nombre_finca, estado, foto_mini, tamano::float AS tamano, to_char(descanso_desde, 'YYYY-MM-DD') AS descanso_desde,
              ubicacion_mapa AS poligono_finca, mapa_latitud::float AS mapa_latitud, mapa_logitud::float AS mapa_longitud
       FROM public.fincas WHERE id_finca = $1`,
      [idFinca]
    ),
    query(
      `SELECT COUNT(*)::int AS reses,
              COALESCE(SUM(COALESCE(NULLIF(peso_actual, 0), $2)), 0)::float / $3 AS ua
       FROM public.reses WHERE id_finca = $1 AND estado = 'activa'`,
      [idFinca, PARAMETROS.PESO_DEFECTO_KG, PARAMETROS.KG_POR_UA]
    ),
    query(
      `${SELECT_POTRERO} WHERE p.id_finca = $1 ORDER BY p.nombre`,
      [idFinca]
    )
  ]);
  if (finca.rowCount === 0) return null;
  return {
    ...finca.rows[0],
    pastos: pastos.rows,
    potreros: potreros.rows,
    fuentes: fuentes.rows,
    reses_actuales: ocupacion.rows[0].reses,
    ua_actuales: redondear(ocupacion.rows[0].ua)
  };
}

/** GET /api/manejo-hato/fincas/:id */
export const getManejoFinca = async (req, res, next) => {
  try {
    const id = entero(req.params.id);
    if (!id || !(await puedeVerFinca(req, id))) return res.status(404).json({ message: 'Finca no encontrada.' });
    const datos = await leerManejoFinca(id);
    if (!datos) return res.status(404).json({ message: 'Finca no encontrada.' });
    return res.status(200).json({ ...datos, puede_editar: await puedeEditarFinca(req, id), tipos_fuente: TIPOS_FUENTE, estados: ESTADOS_TERRENO });
  } catch (error) {
    next(error);
  }
};

/**
 * Valida la lista de potreros de una finca. Devuelve { error } o { lista }.
 * Con polígono, las hectáreas se calculan del dibujo; el polígono debe quedar
 * dentro de la finca (si la finca tiene el suyo) y no montarse sobre otro potrero.
 */
async function validarPotreros(idFinca, potreros) {
  if (potreros.length > 300) return { error: 'Demasiados potreros (máximo 300).' };
  const fincaR = await query('SELECT tamano::float AS tamano, ubicacion_mapa FROM public.fincas WHERE id_finca = $1', [idFinca]);
  const finca = fincaR.rows[0] || {};
  const anilloFinca = anilloDe(finca.ubicacion_mapa);
  const areaFinca = anilloFinca ? areaAnilloM2(anilloFinca) : 0;

  const catalogo = await query('SELECT id FROM public.cat_pasto');
  const pastosValidos = new Set(catalogo.rows.map(r => Number(r.id)));
  const existentes = await query('SELECT id_potrero FROM public.potreros WHERE id_finca = $1', [idFinca]);
  const idsExistentes = new Set(existentes.rows.map(r => Number(r.id_potrero)));

  const lista = [];
  const nombres = new Set();
  for (const p of potreros) {
    const nombre = String(p?.nombre || '').trim().slice(0, 80);
    if (!nombre) return { error: 'Todos los potreros necesitan un nombre.' };
    const clave = nombre.toLowerCase();
    if (nombres.has(clave)) return { error: `Hay dos potreros llamados "${nombre}".` };
    nombres.add(clave);

    const idPasto = entero(p.id_pasto);
    if (!idPasto || !pastosValidos.has(idPasto)) return { error: `Seleccione el tipo de pasto del potrero "${nombre}".` };

    const idPotrero = entero(p.id_potrero);
    if (idPotrero && !idsExistentes.has(idPotrero)) return { error: `El potrero "${nombre}" no pertenece a esta finca.` };

    const color = p.color == null || p.color === '' ? null : String(p.color).trim().toLowerCase();
    if (color != null && !/^#[0-9a-f]{6}$/.test(color)) return { error: `El color del potrero "${nombre}" no es válido.` };

    let poligono = null;
    let anillo = null;
    let ha = Number(p.hectareas);
    if (p.poligono) {
      poligono = validarPoligono(p.poligono);
      if (!poligono) return { error: `El dibujo del potrero "${nombre}" no es válido.` };
      anillo = anilloDe(poligono);
      const m2 = areaAnilloM2(anillo);
      if (m2 < 1) return { error: `El dibujo del potrero "${nombre}" no tiene área.` };
      if (anilloFinca && areaInterseccionM2(anillo, anilloFinca) < m2 * 0.98) {
        return { error: `El potrero "${nombre}" se sale del límite de la finca.` };
      }
      ha = m2AHa(m2);
      if (ha <= 0) ha = 0.01;
    }
    if (!Number.isFinite(ha) || ha <= 0 || ha > 100000) return { error: `Las hectáreas del potrero "${nombre}" deben ser mayores que 0.` };
    const estado = p.estado == null || p.estado === '' ? null : normalizarEstado(p.estado);
    if (p.estado != null && p.estado !== '' && !estado) return { error: `El estado del potrero "${nombre}" no es válido.` };
    lista.push({ idPotrero, nombre, idPasto, ha: redondear(ha), poligono, anillo, color, estado });
  }

  // Sin solapes entre potreros dibujados (tolerancia 1 % del menor)
  const dibujados = lista.filter(p => p.anillo);
  for (let i = 0; i < dibujados.length; i++) {
    for (let j = i + 1; j < dibujados.length; j++) {
      const a = dibujados[i], b = dibujados[j];
      const menor = Math.min(areaAnilloM2(a.anillo), areaAnilloM2(b.anillo));
      if (areaInterseccionM2(a.anillo, b.anillo) > menor * 0.01) {
        return { error: `Los potreros "${a.nombre}" y "${b.nombre}" se montan uno sobre otro.` };
      }
    }
  }

  // La suma no puede pasar el tamaño de la finca (2 % de tolerancia)
  const limite = Math.max(Number(finca.tamano) || 0, m2AHa(areaFinca));
  const total = lista.reduce((s, p) => s + p.ha, 0);
  if (limite > 0 && total > limite * 1.02) {
    return { error: `Los potreros suman ${redondear(total)} ha y la finca mide ${redondear(limite)} ha.` };
  }
  return { lista };
}

/** PUT /api/manejo-hato/fincas/:id  { potreros:[{id_potrero?,nombre,id_pasto,hectareas,poligono?,color?}], fuentes:[...], descanso_desde } */
export const guardarManejoFinca = async (req, res, next) => {
  try {
    const id = entero(req.params.id);
    if (!id) return res.status(404).json({ message: 'Finca no encontrada.' });
    if (!(await puedeEditarFinca(req, id))) {
      return res.status(403).json({ message: 'Solo el asociado propietario puede modificar pastos y agua de la finca.' });
    }

    const body = req.body || {};
    const fuentes = Array.isArray(body.fuentes) ? body.fuentes : [];
    if (!Array.isArray(body.potreros)) return res.status(400).json({ message: 'Falta la lista de potreros.' });
    const validacion = await validarPotreros(id, body.potreros);
    // Sin potreros la finca es el potrero: un solo tipo de pasto para toda la finca
    let pastoFinca = null;
    if (!body.potreros.length && body.pasto_finca && body.pasto_finca.id_pasto) {
      const idPasto = entero(body.pasto_finca.id_pasto);
      const ha = Number(body.pasto_finca.hectareas);
      const existe = idPasto ? await query('SELECT 1 FROM public.cat_pasto WHERE id = $1', [idPasto]) : { rowCount: 0 };
      if (!existe.rowCount) return res.status(400).json({ message: 'Seleccione el tipo de pasto de la finca.' });
      if (!Number.isFinite(ha) || ha <= 0 || ha > 100000) return res.status(400).json({ message: 'Indique las hectáreas de pasto de la finca (mayor que 0).' });
      pastoFinca = { idPasto, ha: redondear(ha) };
    }
    if (validacion.error) return res.status(400).json({ message: validacion.error });
    const potrerosOk = validacion.lista;

    const fuentesOk = [];
    for (const f of fuentes) {
      const tipo = String(f.tipo || '').trim();
      if (!TIPOS_FUENTE.includes(tipo)) return res.status(400).json({ message: 'Tipo de fuente hídrica inválido.' });
      const lat = f.latitud === '' || f.latitud == null ? null : Number(f.latitud);
      const lng = f.longitud === '' || f.longitud == null ? null : Number(f.longitud);
      if ((lat != null && (!Number.isFinite(lat) || Math.abs(lat) > 90)) || (lng != null && (!Number.isFinite(lng) || Math.abs(lng) > 180))) {
        return res.status(400).json({ message: 'Coordenadas de la fuente hídrica inválidas.' });
      }
      fuentesOk.push([tipo, f.nombre ? String(f.nombre).trim().slice(0, 120) || null : null, f.permanente !== false, lat, lng]);
    }

    let descanso = null;
    if (body.descanso_desde) {
      descanso = String(body.descanso_desde).slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(descanso) || Number.isNaN(Date.parse(descanso))) {
        return res.status(400).json({ message: 'La fecha de inicio de descanso no es válida.' });
      }
      if (descanso > new Date().toISOString().slice(0, 10)) {
        return res.status(400).json({ message: 'La fecha de inicio de descanso no puede ser futura.' });
      }
      // Con reses dentro la finca no esta en descanso: la fecha manual no se guarda
      if (await resesActivasEn({ idFinca: id })) descanso = null;
    }

    await withTransaction(async (tx) => {
      // Potreros: se conservan los ids (las reses se asignarán a potreros)
      const conservar = potrerosOk.filter(p => p.idPotrero).map(p => p.idPotrero);
      await tx('DELETE FROM public.potreros WHERE id_finca = $1 AND NOT (id_potrero = ANY($2::bigint[]))', [id, conservar]);
      // Nombres temporales para no chocar con el índice único al renombrar
      await tx("UPDATE public.potreros SET nombre = '~' || id_potrero WHERE id_finca = $1", [id]);
      for (const p of potrerosOk) {
        if (p.idPotrero) {
          await tx(
            `UPDATE public.potreros SET nombre = $3, id_pasto = $4, hectareas = $5, poligono = $6::json, color = $7,
               estado = COALESCE($8, estado), actualizado_en = now()
             WHERE id_potrero = $1 AND id_finca = $2`,
            [p.idPotrero, id, p.nombre, p.idPasto, p.ha, p.poligono, p.color, p.estado]
          );
        } else {
          await tx(
            'INSERT INTO public.potreros (id_finca, nombre, id_pasto, hectareas, poligono, color, estado) VALUES ($1, $2, $3, $4, $5::json, $6, $7)',
            [id, p.nombre, p.idPasto, p.ha, p.poligono, p.color, p.estado || ESTADO_POR_DEFECTO]
          );
        }
      }
      // Resumen por tipo de pasto (lo usa la recomendación de "Mover hato")
      await tx('DELETE FROM public.finca_pastos WHERE id_finca = $1', [id]);
      await tx(
        `INSERT INTO public.finca_pastos (id_finca, id_pasto, hectareas)
         SELECT id_finca, id_pasto, SUM(hectareas) FROM public.potreros WHERE id_finca = $1 GROUP BY id_finca, id_pasto`,
        [id]
      );
      if (pastoFinca) {
        await tx('INSERT INTO public.finca_pastos (id_finca, id_pasto, hectareas) VALUES ($1, $2, $3)', [id, pastoFinca.idPasto, pastoFinca.ha]);
      }
      await tx('DELETE FROM public.finca_fuentes_hidricas WHERE id_finca = $1', [id]);
      for (const [tipo, nombre, permanente, lat, lng] of fuentesOk) {
        await tx(
          `INSERT INTO public.finca_fuentes_hidricas (id_finca, tipo, nombre, permanente, latitud, longitud)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [id, tipo, nombre, permanente, lat, lng]
        );
      }
      await tx('UPDATE public.fincas SET descanso_desde = $2 WHERE id_finca = $1', [id, descanso]);
      await recalcularDescansoFinca(tx, id);
    });

    auditar(req, 'FINCA_PASTOS_AGUA', `Finca #${id}: ${potrerosOk.length} potrero(s), ${fuentesOk.length} fuente(s) hídrica(s)`);
    return res.status(200).json({ message: 'Potreros y fuentes de agua guardados.', ...(await leerManejoFinca(id)) });
  } catch (error) {
    next(error);
  }
};

// ---------------------------------------------------------------------------
// Recomendación de destino
// ---------------------------------------------------------------------------

/**
 * Carga y valida el hato: reses activas, de las que la sesión es dueña,
 * todas en la misma finca de origen.
 */
async function cargarHato(req, ids) {
  const unicos = [...new Set((Array.isArray(ids) ? ids : []).map(entero).filter(Boolean))];
  if (unicos.length === 0) return { error: 'Seleccione al menos una res.' };
  if (unicos.length > 2000) return { error: 'Demasiadas reses en un solo movimiento (máximo 2000).' };

  const reses = [];
  for (const id of unicos) {
    const r = await resAccesible(req, id, 'editar');
    if (!r) return { error: `La res #${id} no existe o usted no es su dueño.` };
    if (r.estado !== 'activa') return { error: `La res ${r.arete || '#' + id} no está activa (${r.estado}).` };
    reses.push(r);
  }
  const origenes = new Set(reses.map(r => Number(r.id_finca)));
  if (origenes.size > 1) return { error: 'Todas las reses del hato deben estar en la misma finca de origen.' };

  const ua = reses.reduce((s, r) => s + uaDeRes(r.peso_actual), 0);
  const lecheras = reses.filter(r => r.proposito === 'leche').length;
  const potrerosOrigen = [...new Set(reses.map(r => Number(r.id_potrero) || null).filter(Boolean))];
  const todasConPotrero = reses.every(r => r.id_potrero);
  return {
    reses,
    ids: reses.map(r => Number(r.id_res)),
    potrerosOrigen,
    /** Potrero de origen si todas salen del mismo; null si vienen de varios o sin potrero. */
    idPotreroOrigen: todasConPotrero && potrerosOrigen.length === 1 ? potrerosOrigen[0] : null,
    idOrigen: [...origenes][0],
    total: reses.length,
    ua: redondear(ua),
    proposito: lecheras > reses.length / 2 ? 'leche' : 'carne'
  };
}

/**
 * Evalúa un potrero de la finca destino frente al hato: pasto, descanso y
 * capacidad. `otras` = reses activas del potrero que no son del hato.
 */
function evaluarPotrero(p, hato, epoca, otras, hatoAqui) {
  const requisitos = [];
  if (hato.proposito === 'leche' && !p.apto_leche) {
    requisitos.push({ clave: 'pasto', estado: 'fail', detalle: `Potrero ${p.nombre}: ${p.pasto} no es apto para lechería` });
  } else {
    requisitos.push({ clave: 'pasto', estado: 'ok', detalle: `Potrero ${p.nombre}: ${p.pasto} ${p.hectareas} ha` });
  }
  const diasRequeridos = Number(p.dias_descanso) || 30;
  let diasDescanso = null;
  if (otras.n > 0) {
    requisitos.push({ clave: 'descanso', estado: 'fail', detalle: `Potrero ${p.nombre} ocupado con ${otras.n} res(es)` });
  } else if (p.ocupado_desde && !hatoAqui) {
    requisitos.push({ clave: 'descanso', estado: 'fail', detalle: `Potrero ${p.nombre} ocupado desde el ${p.ocupado_desde}` });
  } else if (!p.descanso_desde) {
    requisitos.push({ clave: 'descanso', estado: 'warn', detalle: `Potrero ${p.nombre} sin fecha de descanso (requiere ${diasRequeridos} días)` });
  } else {
    diasDescanso = Math.floor((Date.now() - Date.parse(p.descanso_desde + 'T00:00:00')) / 86400000);
    requisitos.push(diasDescanso >= diasRequeridos
      ? { clave: 'descanso', estado: 'ok', detalle: `Potrero ${p.nombre}: ${diasDescanso} días (requiere ${diasRequeridos})` }
      : { clave: 'descanso', estado: 'fail', detalle: `Potrero ${p.nombre}: solo ${diasDescanso} de ${diasRequeridos} días de descanso` });
  }
  const factor = epoca === 'verano' ? PARAMETROS.FACTOR_VERANO : 1;
  const capacidad = p.hectareas * p.carga_ua_ha * factor;
  const disponible = capacidad - otras.ua;
  requisitos.push(disponible >= hato.ua && capacidad > 0
    ? { clave: 'capacidad', estado: 'ok', detalle: `Potrero ${p.nombre}: caben ${redondear(disponible, 1)} UA; el hato suma ${hato.ua} UA` }
    : { clave: 'capacidad', estado: 'fail', detalle: `Potrero ${p.nombre}: disponible ${redondear(Math.max(0, disponible), 1)} UA; el hato necesita ${hato.ua} UA` });
  return {
    id_potrero: Number(p.id_potrero),
    nombre: p.nombre,
    pasto: p.pasto,
    hectareas: p.hectareas,
    color: p.color,
    calidad: Number(p.calidad) || 0,
    reses_actuales: otras.n,
    cumple: requisitos.every(r => r.estado !== 'fail'),
    avisos: requisitos.filter(r => r.estado === 'warn').length,
    requisitos,
    dias_descanso: diasDescanso,
    dias_requeridos: diasRequeridos,
    capacidad_ua: redondear(capacidad, 1),
    ua_actuales: redondear(otras.ua),
    disponible_ua: redondear(disponible, 1)
  };
}

/** Mejor potrero: el que cumple, con menos avisos y más holgura. */
const mejorPotrero = (lista) => [...lista].sort((a, b) =>
  Number(b.cumple) - Number(a.cumple) || a.avisos - b.avisos || b.disponible_ua - a.disponible_ua)[0] || null;

/** Evalúa una finca candidata frente al hato. */
function evaluarFinca(f, origen, hato, medio, epoca) {
  const requisitos = [];
  const hoy = Date.now();

  // 1. Pasto
  const haPasto = f.pastos.reduce((s, p) => s + p.hectareas, 0);
  const pastosLeche = f.pastos.filter(p => p.apto_leche);
  if (f.pastos.length === 0) {
    requisitos.push({ clave: 'pasto', estado: 'fail', detalle: 'Sin pastos registrados' });
  } else if (hato.proposito === 'leche' && pastosLeche.length === 0) {
    requisitos.push({ clave: 'pasto', estado: 'fail', detalle: 'Ningún pasto apto para lechería' });
  } else {
    requisitos.push({ clave: 'pasto', estado: 'ok', detalle: f.pastos.map(p => `${p.nombre} ${p.hectareas} ha`).join(', ') });
  }

  // 2. Agua
  const permanentes = f.fuentes.filter(x => x.permanente);
  if (f.fuentes.length === 0) {
    requisitos.push({ clave: 'agua', estado: 'fail', detalle: 'Sin fuentes de agua registradas' });
  } else if (epoca === 'verano' && permanentes.length === 0) {
    requisitos.push({ clave: 'agua', estado: 'fail', detalle: 'Solo fuentes de invierno (se secan en verano)' });
  } else {
    const lista = (epoca === 'verano' ? permanentes : f.fuentes).map(x => x.nombre || x.tipo.replace(/_/g, ' '));
    requisitos.push({ clave: 'agua', estado: 'ok', detalle: lista.join(', ') });
  }

  // 3. Descanso (promedio de días requeridos ponderado por hectáreas)
  const diasRequeridos = haPasto > 0
    ? Math.round(f.pastos.reduce((s, p) => s + p.dias_descanso * p.hectareas, 0) / haPasto)
    : 30;
  let diasDescanso = null;
  if (f.reses_actuales > 0) {
    requisitos.push({ clave: 'descanso', estado: 'fail', detalle: `Ocupada con ${f.reses_actuales} res(es); no está en descanso` });
  } else if (!f.descanso_desde) {
    requisitos.push({ clave: 'descanso', estado: 'warn', detalle: `Sin fecha de inicio de descanso (requiere ${diasRequeridos} días)` });
  } else {
    diasDescanso = Math.floor((hoy - Date.parse(f.descanso_desde + 'T00:00:00')) / 86400000);
    requisitos.push(diasDescanso >= diasRequeridos
      ? { clave: 'descanso', estado: 'ok', detalle: `${diasDescanso} días (requiere ${diasRequeridos})` }
      : { clave: 'descanso', estado: 'fail', detalle: `Solo ${diasDescanso} de ${diasRequeridos} días de descanso` });
  }

  // 4. Capacidad
  const factor = epoca === 'verano' ? PARAMETROS.FACTOR_VERANO : 1;
  const capacidad = f.pastos.reduce((s, p) => s + p.hectareas * p.carga_ua_ha, 0) * factor;
  const disponible = capacidad - f.ua_actuales;
  requisitos.push(disponible >= hato.ua && capacidad > 0
    ? { clave: 'capacidad', estado: 'ok', detalle: `Caben ${redondear(disponible, 1)} UA; el hato suma ${hato.ua} UA` }
    : { clave: 'capacidad', estado: 'fail', detalle: `Disponible ${redondear(Math.max(0, disponible), 1)} UA; el hato necesita ${hato.ua} UA` });

  // Distancia y recorrido
  let recorrido = null;
  let distanciaRecta = null;
  const coordsOk = [origen.lat, origen.lng, f.lat, f.lng].every(v => Number.isFinite(v));
  if (f.misma) {
    distanciaRecta = 0;
    recorrido = calcularRecorrido(0, medio, hato.total);
  } else if (coordsOk) {
    distanciaRecta = redondear(distanciaKm(origen.lat, origen.lng, f.lat, f.lng));
    recorrido = calcularRecorrido(distanciaRecta, medio, hato.total);
  } else {
    requisitos.push({ clave: 'ubicacion', estado: 'fail', detalle: 'Finca sin coordenadas en el mapa' });
  }

  let calidad = haPasto > 0 ? f.pastos.reduce((s, p) => s + p.calidad * p.hectareas, 0) / haPasto : 0;
  let capacidadUa = capacidad, uaActuales = f.ua_actuales, disponibleUa = disponible;

  // Finca con potreros: el ganado entra a un potrero; pasto, descanso y capacidad son los de ese potrero.
  const potreros = f.potreros_eval || [];
  const elegido = potreros.length
    ? (f.id_potrero_elegido ? potreros.find(p => p.id_potrero === f.id_potrero_elegido) : null) || mejorPotrero(potreros)
    : null;
  const requisitosFinca = requisitos.filter(r => !['pasto', 'descanso', 'capacidad'].includes(r.clave));
  let lista = requisitos;
  if (elegido) {
    lista = [...elegido.requisitos, ...requisitosFinca];
    capacidadUa = elegido.capacidad_ua;
    uaActuales = elegido.ua_actuales;
    disponibleUa = elegido.disponible_ua;
    diasDescanso = elegido.dias_descanso;
    calidad = elegido.calidad;
  }
  const cumple = lista.every(r => r.estado !== 'fail');

  return {
    id_finca: Number(f.id_finca),
    nombre_finca: f.nombre_finca,
    nombre_propietario: f.nombre_propietario,
    propia: f.propia,
    misma: !!f.misma,
    lat: f.lat,
    lng: f.lng,
    cumple,
    requisitos: lista,
    /** Requisitos de la finca que no dependen del potrero (agua, ubicación). */
    requisitos_finca: requisitosFinca,
    potreros,
    id_potrero: elegido ? elegido.id_potrero : null,
    hectareas_pasto: redondear(haPasto),
    capacidad_ua: redondear(capacidadUa, 1),
    ua_actuales: uaActuales,
    disponible_ua: redondear(disponibleUa, 1),
    dias_descanso: diasDescanso,
    dias_requeridos: elegido ? elegido.dias_requeridos : diasRequeridos,
    calidad: redondear(calidad, 2),
    distancia_recta_km: distanciaRecta,
    ...(recorrido || { distancia_km: null, horas: null, jornadas: null, viajes: null, paradas_agua: null }),
    puntaje: 0
  };
}

/** Puntaje 0-100 entre las que cumplen: cercanía 35, holgura 25, descanso extra 20, calidad 20. */
function puntuar(candidatas, hato) {
  const validas = candidatas.filter(c => c.cumple && c.horas != null);
  const minHoras = Math.min(...validas.map(c => Math.max(c.horas, 0.1)));
  for (const c of validas) {
    const cercania = 35 * Math.min(1, minHoras / Math.max(c.horas, 0.1));
    const holgura = 25 * Math.max(0, Math.min(1, (c.disponible_ua - hato.ua) / Math.max(hato.ua, 1)));
    const extra = c.dias_descanso != null && c.dias_requeridos > 0
      ? 20 * Math.max(0, Math.min(1, (c.dias_descanso - c.dias_requeridos) / c.dias_requeridos))
      : 0;
    const calidad = 20 * (c.calidad / 3);
    c.puntaje = redondear(cercania + holgura + extra + calidad, 1);
    c.desglose = {
      cercania: redondear(cercania, 1),
      holgura: redondear(holgura, 1),
      descanso: redondear(extra, 1),
      calidad: redondear(calidad, 1)
    };
  }
  return candidatas.sort((a, b) =>
    Number(b.cumple) - Number(a.cumple) || b.puntaje - a.puntaje || (a.horas ?? 1e9) - (b.horas ?? 1e9)
  );
}

async function evaluarDestinos(req, hato, medio, epoca, soloFinca = null, soloPotrero = null) {
  const params = [];
  const cond = condicionDestinos(req, params);
  if (!cond) return { origen: null, candidatas: [] };

  const fincasRes = await query(
    `SELECT f.id_finca, f.nombre_finca, f.mapa_latitud::float AS lat, f.mapa_logitud::float AS lng,
            f.id_propietario,
            TRIM(CONCAT(u.nombre, ' ', COALESCE(u.apellidos, ''))) AS nombre_propietario
     FROM public.fincas f
     LEFT JOIN public.usuarios u ON u."idUsuario" = f.id_propietario
     WHERE ${cond}`,
    params
  );
  const noDestino = (estado) => ESTADOS_NO_DESTINO.includes(normalizarEstado(estado));
  const origenRes = await query(
    `SELECT id_finca, nombre_finca, mapa_latitud::float AS lat, mapa_logitud::float AS lng FROM public.fincas WHERE id_finca = $1`,
    [hato.idOrigen]
  );
  const origen = origenRes.rows[0];

  const candidatas = [];
  for (const f of fincasRes.rows) {
    const misma = Number(f.id_finca) === Number(hato.idOrigen);
    if (soloFinca != null && Number(f.id_finca) !== Number(soloFinca)) continue;
    const manejo = await leerManejoFinca(f.id_finca);
    if (!manejo) continue;
    if (!misma && noDestino(manejo.estado)) continue;
    // Reses de cada potrero que no son del hato
    const ocup = manejo.potreros.length ? await query(
      `SELECT id_potrero, COUNT(*)::int AS n,
              COALESCE(SUM(COALESCE(NULLIF(peso_actual, 0), $3)), 0)::float / $4 AS ua
       FROM public.reses WHERE id_finca = $1 AND estado = 'activa' AND id_potrero IS NOT NULL AND NOT (id_res = ANY($2::bigint[]))
       GROUP BY id_potrero`,
      [f.id_finca, hato.ids, PARAMETROS.PESO_DEFECTO_KG, PARAMETROS.KG_POR_UA]
    ) : { rows: [] };
    const porPotrero = new Map(ocup.rows.map(r => [Number(r.id_potrero), { n: r.n, ua: r.ua }]));
    const potrerosEval = manejo.potreros
      // No tiene sentido "mover" al potrero donde ya está todo el hato
      .filter(p => !(hato.idPotreroOrigen && Number(p.id_potrero) === hato.idPotreroOrigen))
      .filter(p => !noDestino(p.estado))
      .map(p => evaluarPotrero(p, hato, epoca, porPotrero.get(Number(p.id_potrero)) || { n: 0, ua: 0 },
        hato.potrerosOrigen.includes(Number(p.id_potrero))));
    // La misma finca solo es destino si tiene otro potrero al que pasar; una finca
    // con potreros, solo si alguno está disponible (no en venta ni inutilizado)
    if ((misma || manejo.potreros.length) && !potrerosEval.length) continue;
    candidatas.push(evaluarFinca(
      { ...f, ...manejo, misma, potreros_eval: potrerosEval, id_potrero_elegido: soloPotrero,
        propia: Number(f.id_propietario) === Number(req.userId) },
      origen, hato, medio, epoca
    ));
  }
  return { origen, candidatas: puntuar(candidatas, hato) };
}

const leerOpciones = (body) => ({
  medio: MEDIOS.includes(body?.medio) ? body.medio : 'pie',
  epoca: EPOCAS.includes(body?.epoca) ? body.epoca : 'verano'
});

/**
 * Registra el costo de transporte como gasto 'transporte' repartido entre las
 * reses del movimiento (los centavos sobrantes van a la última).
 */
/**
 * Reparte el costo de transporte entre las reses del traslado como un gasto
 * compartido (partes iguales), enlazado al movimiento: se puede anular completo.
 */
async function repartirCostoTransporte(tx, { idMovimiento, ids, costo, fecha, destino, medio, idUsuario }) {
  const reses = ids.map(id => ({ id_res: id, peso_actual: null }));
  const datos = {
    fecha, tipo: 'transporte', descripcion: `Traslado a ${destino}`.slice(0, 200), cantidad: null, unidad: null,
    monto: costo, proveedor: null, notas: `Movimiento de hato #${idMovimiento} (${medio === 'pie' ? 'a pie' : 'en camión'})`, metodo: 'iguales'
  };
  const r = await crearCompraTx(tx, { reses, datos, origen: 'traslado', idMovimiento, idUsuario });
  if (r.error) throw new Error(r.error);
}

/** POST /api/manejo-hato/recomendar { reses:[ids], medio, epoca } */
export const recomendarDestino = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) {
      return res.status(403).json({ message: 'Su rol no tiene permiso para mover reses.' });
    }
    const hato = await cargarHato(req, req.body?.reses);
    if (hato.error) return res.status(400).json({ message: hato.error });
    const { medio, epoca } = leerOpciones(req.body);
    const { origen, candidatas } = await evaluarDestinos(req, hato, medio, epoca);
    return res.status(200).json({
      hato: { total: hato.total, ua: hato.ua, proposito: hato.proposito },
      origen,
      medio,
      epoca,
      parametros: PARAMETROS,
      candidatas
    });
  } catch (error) {
    next(error);
  }
};

/** POST /api/manejo-hato/movimientos { reses, id_finca_destino, medio, epoca, fecha, notas, costo_transporte, forzar } */
export const ejecutarMovimiento = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) {
      return res.status(403).json({ message: 'Su rol no tiene permiso para mover reses.' });
    }
    const body = req.body || {};
    const hato = await cargarHato(req, body.reses);
    if (hato.error) return res.status(400).json({ message: hato.error });
    const { medio, epoca } = leerOpciones(body);

    const idDestino = entero(body.id_finca_destino);
    if (!idDestino) return res.status(400).json({ message: 'Seleccione la finca destino.' });
    const idPotreroDestino = entero(body.id_potrero_destino);
    const misma = idDestino === Number(hato.idOrigen);
    if (misma && !idPotreroDestino) return res.status(400).json({ message: 'Para mover dentro de la misma finca elija el potrero destino.' });

    const { candidatas } = await evaluarDestinos(req, hato, medio, epoca, idDestino, idPotreroDestino);
    const destino = candidatas[0];
    if (!destino) {
      return res.status(misma ? 400 : 403).json({ message: misma
        ? 'Esta finca no tiene otro potrero al que mover las reses.'
        : 'La finca destino no existe o no está a su alcance.' });
    }
    const potreroDestino = idPotreroDestino ? destino.potreros.find(p => p.id_potrero === idPotreroDestino) : null;
    if (destino.potreros.length && !idPotreroDestino) {
      return res.status(400).json({ message: `${destino.nombre_finca} tiene potreros: elija a cuál entran las reses.` });
    }
    if (idPotreroDestino && !potreroDestino) {
      return res.status(400).json({ message: 'El potrero destino no es de esa finca o las reses ya están en él.' });
    }
    if (destino.distancia_km == null) return res.status(400).json({ message: 'Origen o destino sin coordenadas: no se puede calcular el recorrido.' });
    if (!destino.cumple && body.forzar !== true) {
      return res.status(409).json({
        message: 'La finca destino no cumple todos los requisitos.',
        requisitos: destino.requisitos.filter(r => r.estado === 'fail')
      });
    }

    const hoy = new Date().toISOString().slice(0, 10);
    const fecha = body.fecha ? String(body.fecha).slice(0, 10) : hoy;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || Number.isNaN(Date.parse(fecha)) || fecha > hoy) {
      return res.status(400).json({ message: 'La fecha del movimiento no es válida o es futura.' });
    }
    const costo = body.costo_transporte === '' || body.costo_transporte == null ? null : Number(body.costo_transporte);
    if (costo != null && (!Number.isFinite(costo) || costo < 0 || costo > 9999999999)) {
      return res.status(400).json({ message: 'El costo de transporte debe ser un número mayor o igual a 0.' });
    }
    const notas = body.notas ? String(body.notas).trim().slice(0, 1000) || null : null;

    const idMovimiento = await withTransaction(async (tx) => {
      const mov = await tx(
        `INSERT INTO public.movimientos_hato
           (id_finca_origen, id_finca_destino, fecha, medio, epoca, total_reses, total_ua,
            distancia_recta_km, distancia_km, horas, jornadas, viajes, puntaje, costo_transporte, notas, creado_por,
            id_potrero_origen, id_potrero_destino)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING id_movimiento`,
        [hato.idOrigen, idDestino, fecha, medio, epoca, hato.total, hato.ua,
         destino.distancia_recta_km, destino.distancia_km, destino.horas, destino.jornadas, destino.viajes,
         destino.cumple ? destino.puntaje : null, costo, notas, req.userId,
         hato.idPotreroOrigen, idPotreroDestino]
      );
      const id = mov.rows[0].id_movimiento;

      const ids = hato.ids;
      for (const r of hato.reses) {
        await tx('INSERT INTO public.movimiento_reses (id_movimiento, id_res, peso, id_potrero_origen) VALUES ($1, $2, $3, $4)',
          [id, r.id_res, r.peso_actual, r.id_potrero || null]);
      }
      // Fecha del traslado para el historial de estadías (alquiler de pasto)
      await tx("SELECT set_config('agro.fecha_mov', $1, true)", [fecha]);
      // Finca sin potreros: la finca es el potrero (id_potrero queda vacío)
      await tx('UPDATE public.reses SET id_finca = $1, id_potrero = $3, actualizado_en = now() WHERE id_res = ANY($2::bigint[])',
        [idDestino, ids, idPotreroDestino]);

      // Descanso: el destino queda ocupado; el origen descansa si quedó sin reses activas.
      await tx('UPDATE public.fincas SET descanso_desde = NULL WHERE id_finca = $1', [idDestino]);
      const quedan = await tx(`SELECT COUNT(*)::int AS n FROM public.reses WHERE id_finca = $1 AND estado = 'activa'`, [hato.idOrigen]);
      if (quedan.rows[0].n === 0) {
        await tx('UPDATE public.fincas SET descanso_desde = $2 WHERE id_finca = $1', [hato.idOrigen, fecha]);
      }

      // Ocupación automática: el potrero destino queda ocupado y el de origen que se vacía, en descanso
      await sincronizarPotreros(tx, [...hato.potrerosOrigen, idPotreroDestino], fecha, req.userId);

      if (costo && costo > 0) {
        const lugarGasto = potreroDestino ? `${destino.nombre_finca} · potrero ${potreroDestino.nombre}` : destino.nombre_finca;
        await repartirCostoTransporte(tx, { idMovimiento: id, ids, costo, fecha, destino: lugarGasto, medio, idUsuario: req.userId });
      }
      return id;
    });

    const lugar = potreroDestino
      ? (misma ? `el potrero ${potreroDestino.nombre}` : `${destino.nombre_finca} (potrero ${potreroDestino.nombre})`)
      : destino.nombre_finca;
    enSegundoPlano(() => avisarMovimiento(idMovimiento, req.userId));
    auditar(req, 'HATO_MOVIDO',
      `Movimiento #${idMovimiento}: ${hato.total} res(es) de finca #${hato.idOrigen} a #${idDestino}${idPotreroDestino ? ' potrero #' + idPotreroDestino : ''} (${medio}, ${destino.distancia_km} km)`);
    return res.status(201).json({
      message: `Hato de ${hato.total} res(es) movido a ${lugar}.`,
      id_movimiento: idMovimiento
    });
  } catch (error) {
    next(error);
  }
};

/** GET /api/manejo-hato/movimientos — historial visible para la sesión */
export const getMovimientos = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'ver'))) {
      return res.status(403).json({ message: 'Su rol no tiene permiso para ver movimientos.' });
    }
    const { esGlobal, idCapitulo } = resolverScope(req);
    const params = [];
    let cond = 'TRUE';
    if (!esGlobal) {
      const partes = [];
      // "Mis …" = solo datos propios: ningún rol (asociado, adm, tesorero…) ve datos ajenos.
      params.push(req.userId);
      const n = params.length;
      partes.push(`m.creado_por = $${n} OR fo.id_propietario = $${n} OR fd.id_propietario = $${n}`);
      if (!partes.length) return res.status(200).json([]);
      cond = `(${partes.join(' OR ')})`;
    }
    const r = await query(
      `SELECT m.id_movimiento, to_char(m.fecha, 'YYYY-MM-DD') AS fecha, m.medio, m.epoca, m.total_reses,
              m.total_ua::float AS total_ua, m.distancia_recta_km::float AS distancia_recta_km,
              m.distancia_km::float AS distancia_km, m.horas::float AS horas, m.jornadas, m.viajes,
              m.puntaje::float AS puntaje, m.costo_transporte::float AS costo_transporte, m.notas, m.creado_por,
              m.id_finca_origen, fo.nombre_finca AS finca_origen,
              m.id_finca_destino, fd.nombre_finca AS finca_destino,
              po.nombre AS potrero_origen, pd.nombre AS potrero_destino,
              TRIM(CONCAT(u.nombre, ' ', COALESCE(u.apellidos, ''))) AS nombre_usuario,
              (SELECT STRING_AGG(COALESCE(re.arete, re.nombre, '#' || re.id_res), ', ' ORDER BY re.id_res)
                 FROM public.movimiento_reses mr JOIN public.reses re ON re.id_res = mr.id_res
                WHERE mr.id_movimiento = m.id_movimiento) AS reses
       FROM public.movimientos_hato m
       JOIN public.fincas fo ON fo.id_finca = m.id_finca_origen
       JOIN public.fincas fd ON fd.id_finca = m.id_finca_destino
       LEFT JOIN public.potreros po ON po.id_potrero = m.id_potrero_origen
       LEFT JOIN public.potreros pd ON pd.id_potrero = m.id_potrero_destino
       LEFT JOIN public.usuarios u ON u."idUsuario" = m.creado_por
       WHERE ${cond}
       ORDER BY m.fecha DESC, m.id_movimiento DESC
       LIMIT 500`,
      params
    );
    return res.status(200).json(r.rows);
  } catch (error) {
    next(error);
  }
};

/**
 * PUT /api/manejo-hato/movimientos/:id/costo { costo_transporte }
 * Registra el costo de un traslado que se hizo sin costo: lo guarda en el
 * movimiento y lo reparte como gasto de transporte entre sus reses.
 */
export const registrarCostoMovimiento = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) {
      return res.status(403).json({ message: 'Su rol no tiene permiso para modificar movimientos.' });
    }
    const id = entero(req.params.id);
    const costo = Number(req.body?.costo_transporte);
    if (!Number.isFinite(costo) || costo <= 0 || costo > 9999999999) {
      return res.status(400).json({ message: 'Indique un costo mayor que 0.' });
    }
    const movRes = await query(
      `SELECT m.id_movimiento, m.costo_transporte, m.creado_por, m.medio, to_char(m.fecha, 'YYYY-MM-DD') AS fecha,
              fd.nombre_finca AS destino
       FROM public.movimientos_hato m JOIN public.fincas fd ON fd.id_finca = m.id_finca_destino
       WHERE m.id_movimiento = $1`,
      [id]
    );
    const mov = movRes.rows[0];
    if (!mov) return res.status(404).json({ message: 'Movimiento no encontrado.' });
    if (!resolverScope(req).esGlobal && Number(mov.creado_por) !== Number(req.userId)) {
      return res.status(403).json({ message: 'Solo quien registró el traslado puede agregar su costo.' });
    }
    if (mov.costo_transporte != null) {
      return res.status(409).json({ message: 'Este traslado ya tiene costo registrado.' });
    }
    const reses = await query('SELECT id_res FROM public.movimiento_reses WHERE id_movimiento = $1 ORDER BY id_res', [id]);
    const ids = reses.rows.map(r => Number(r.id_res));
    if (!ids.length) return res.status(409).json({ message: 'El traslado ya no tiene reses registradas.' });

    await withTransaction(async (tx) => {
      await tx('UPDATE public.movimientos_hato SET costo_transporte = $2 WHERE id_movimiento = $1', [id, redondear(costo)]);
      await repartirCostoTransporte(tx, {
        idMovimiento: id, ids, costo: redondear(costo), fecha: mov.fecha, destino: mov.destino, medio: mov.medio, idUsuario: req.userId
      });
    });
    auditar(req, 'HATO_COSTO', `Movimiento #${id}: costo de transporte ${redondear(costo)} repartido en ${ids.length} res(es)`);
    return res.status(200).json({ message: `Costo registrado y repartido como gasto entre ${ids.length} res(es).` });
  } catch (error) {
    next(error);
  }
};

/** GET /api/manejo-hato/reses/:id/movimientos — traslados de una res */
export const getMovimientosRes = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'ver'))) {
      return res.status(403).json({ message: 'Su rol no tiene permiso para ver movimientos.' });
    }
    const idRes = entero(req.params.id);
    if (!idRes || !(await resAccesible(req, idRes, 'ver'))) return res.status(404).json({ message: 'Res no encontrada.' });
    // Cada traslado pertenece al dueño que tenía la res en ese momento: si después
    // hubo una venta a otro asociado, el traslado es del vendedor (dueño anterior).
    // El asociado solo ve los traslados de cuando la res era suya (no los del dueño anterior).
    const soloPropios = esAsociado(req) && !resolverScope(req).esGlobal;
    const r = await query(
      `SELECT * FROM (
         SELECT m.id_movimiento, to_char(m.fecha, 'YYYY-MM-DD') AS fecha, m.medio, m.epoca, m.total_reses,
                m.distancia_km::float AS distancia_km, m.horas::float AS horas, m.jornadas, m.viajes,
                m.costo_transporte::float AS costo_transporte, m.notas, mr.peso::float AS peso,
                fo.nombre_finca AS finca_origen, fd.nombre_finca AS finca_destino, m.fecha AS fecha_orden,
                pro.nombre AS potrero_origen, prd.nombre AS potrero_destino,
                COALESCE((
                  SELECT vr.id_propietario_anterior FROM public.venta_reses vr
                  JOIN public.ventas v ON v.id_venta = vr.id_venta
                  WHERE vr.id_res = mr.id_res AND v.estado = 'activa' AND v.comprador_tipo = 'asociado'
                    AND v.creado_en > m.creado_en
                  ORDER BY v.creado_en ASC LIMIT 1
                ), r.id_propietario) AS dueno_en_fecha
         FROM public.movimiento_reses mr
         JOIN public.movimientos_hato m ON m.id_movimiento = mr.id_movimiento
         JOIN public.reses r ON r.id_res = mr.id_res
         JOIN public.fincas fo ON fo.id_finca = m.id_finca_origen
         JOIN public.fincas fd ON fd.id_finca = m.id_finca_destino
         LEFT JOIN public.potreros pro ON pro.id_potrero = mr.id_potrero_origen
         LEFT JOIN public.potreros prd ON prd.id_potrero = m.id_potrero_destino
         WHERE mr.id_res = $1
       ) t
       ${soloPropios ? 'WHERE t.dueno_en_fecha = $2' : ''}
       ORDER BY t.fecha_orden DESC, t.id_movimiento DESC`,
      soloPropios ? [idRes, req.userId] : [idRes]
    );
    return res.status(200).json(r.rows);
  } catch (error) {
    next(error);
  }
};

// ---------------------------------------------------------------------------
// Ocupación y descanso de potreros (registro manual de entradas y salidas)
// ---------------------------------------------------------------------------

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;
const hoyISO = () => {
  const d = new Date();
  // Fecha local de Panamá (UTC-5), para no adelantar el día por la noche
  return new Date(d.getTime() - 5 * 3600000).toISOString().slice(0, 10);
};

/** Potrero accesible para editar (asociado propietario o superadmin). */
async function potreroEditable(req, idPotrero) {
  const r = await query('SELECT id_potrero, id_finca, nombre FROM public.potreros WHERE id_potrero = $1', [idPotrero]);
  const p = r.rows[0];
  if (!p || !(await puedeEditarFinca(req, p.id_finca))) return null;
  return p;
}

async function leerPotrero(idPotrero) {
  const r = await query(`${SELECT_POTRERO} WHERE p.id_potrero = $1`, [idPotrero]);
  return r.rows[0] || null;
}

function leerFecha(valor) {
  const fecha = valor ? String(valor).slice(0, 10) : hoyISO();
  if (!FECHA_RE.test(fecha) || Number.isNaN(Date.parse(fecha))) return { error: 'La fecha no es válida.' };
  if (fecha > hoyISO()) return { error: 'La fecha no puede ser futura.' };
  return { fecha };
}

/** POST /api/manejo-hato/potreros/:id/entrada  { fecha?, reses? } */
export const registrarEntradaPotrero = async (req, res, next) => {
  try {
    const id = entero(req.params.id);
    const pot = id && (await potreroEditable(req, id));
    if (!pot) return res.status(404).json({ message: 'Potrero no encontrado o sin permiso para modificarlo.' });
    const f = leerFecha(req.body?.fecha);
    if (f.error) return res.status(400).json({ message: f.error });
    let reses = null;
    if (req.body?.reses != null && req.body.reses !== '') {
      reses = entero(req.body.reses);
      if (!reses || reses > 100000) return res.status(400).json({ message: 'El número de reses debe ser mayor que 0.' });
    }
    const previa = await query(
      `SELECT to_char(fecha_salida, 'YYYY-MM-DD') AS fecha_salida, fecha_salida IS NULL AS abierta FROM public.potrero_ocupaciones
       WHERE id_potrero = $1 ORDER BY fecha_entrada DESC, id DESC LIMIT 1`,
      [id]
    );
    const ultima = previa.rows[0];
    if (ultima?.abierta) return res.status(409).json({ message: `El potrero "${pot.nombre}" ya está ocupado.` });
    if (ultima?.fecha_salida && f.fecha < ultima.fecha_salida) {
      return res.status(400).json({ message: 'La entrada no puede ser anterior a la última salida del potrero.' });
    }
    await withTransaction(async (tx) => {
      await tx(
        'INSERT INTO public.potrero_ocupaciones (id_potrero, fecha_entrada, reses, creado_por) VALUES ($1, $2, $3, $4)',
        [id, f.fecha, reses, req.userId]
      );
      await recalcularDescansoFinca(tx, pot.id_finca);
    });
    auditar(req, 'POTRERO_ENTRADA', `Potrero #${id} (${pot.nombre}): entró ganado el ${f.fecha}${reses ? `, ${reses} res(es)` : ''}`);
    return res.status(200).json({ message: `Ganado registrado en "${pot.nombre}".`, potrero: await leerPotrero(id) });
  } catch (error) {
    next(error);
  }
};

/** POST /api/manejo-hato/potreros/:id/salida  { fecha? } */
export const registrarSalidaPotrero = async (req, res, next) => {
  try {
    const id = entero(req.params.id);
    const pot = id && (await potreroEditable(req, id));
    if (!pot) return res.status(404).json({ message: 'Potrero no encontrado o sin permiso para modificarlo.' });
    const f = leerFecha(req.body?.fecha);
    if (f.error) return res.status(400).json({ message: f.error });
    const abierta = await query(
      `SELECT id, to_char(fecha_entrada, 'YYYY-MM-DD') AS entrada FROM public.potrero_ocupaciones
       WHERE id_potrero = $1 AND fecha_salida IS NULL`,
      [id]
    );
    const oc = abierta.rows[0];
    if (!oc) return res.status(409).json({ message: `El potrero "${pot.nombre}" no tiene ganado registrado.` });
    if (f.fecha < oc.entrada) return res.status(400).json({ message: `La salida no puede ser anterior a la entrada (${oc.entrada}).` });
    // No se registra la salida (descanso) mientras queden reses asignadas al potrero
    const quedan = await resesActivasEn({ idPotrero: id });
    if (quedan) return res.status(409).json({ message: `El potrero "${pot.nombre}" aún tiene ${resesTexto(quedan)} asignadas: muévalas con Mover hato antes de registrar la salida.` });
    await withTransaction(async (tx) => {
      await tx('UPDATE public.potrero_ocupaciones SET fecha_salida = $2 WHERE id = $1', [oc.id, f.fecha]);
      await recalcularDescansoFinca(tx, pot.id_finca);
    });
    auditar(req, 'POTRERO_SALIDA', `Potrero #${id} (${pot.nombre}): salió el ganado el ${f.fecha}`);
    return res.status(200).json({ message: `"${pot.nombre}" quedó en descanso desde el ${f.fecha}.`, potrero: await leerPotrero(id) });
  } catch (error) {
    next(error);
  }
};

/** GET /api/manejo-hato/potreros/:id/ocupaciones — historial (últimos 50). */
export const getOcupacionesPotrero = async (req, res, next) => {
  try {
    const id = entero(req.params.id);
    const r = id ? await query('SELECT id_finca FROM public.potreros WHERE id_potrero = $1', [id]) : { rows: [] };
    if (!r.rows[0] || !(await puedeVerFinca(req, r.rows[0].id_finca))) return res.status(404).json({ message: 'Potrero no encontrado.' });
    const h = await query(
      `SELECT id, to_char(fecha_entrada, 'YYYY-MM-DD') AS fecha_entrada, to_char(fecha_salida, 'YYYY-MM-DD') AS fecha_salida, reses
       FROM public.potrero_ocupaciones WHERE id_potrero = $1 ORDER BY fecha_entrada DESC, id DESC LIMIT 50`,
      [id]
    );
    return res.status(200).json(h.rows);
  } catch (error) {
    next(error);
  }
};

/**
 * DELETE /api/manejo-hato/potreros/:id/ultimo — corrige un error: si la última
 * ocupación está cerrada, reabre (quita la salida); si está abierta, la borra.
 */
export const deshacerUltimoPotrero = async (req, res, next) => {
  try {
    const id = entero(req.params.id);
    const pot = id && (await potreroEditable(req, id));
    if (!pot) return res.status(404).json({ message: 'Potrero no encontrado o sin permiso para modificarlo.' });
    const r = await query(
      `SELECT id, fecha_salida IS NULL AS abierta FROM public.potrero_ocupaciones
       WHERE id_potrero = $1 ORDER BY fecha_entrada DESC, id DESC LIMIT 1`,
      [id]
    );
    const ult = r.rows[0];
    if (!ult) return res.status(404).json({ message: 'El potrero no tiene registros que deshacer.' });
    await withTransaction(async (tx) => {
      if (ult.abierta) await tx('DELETE FROM public.potrero_ocupaciones WHERE id = $1', [ult.id]);
      else await tx('UPDATE public.potrero_ocupaciones SET fecha_salida = NULL WHERE id = $1', [ult.id]);
      await recalcularDescansoFinca(tx, pot.id_finca);
    });
    auditar(req, 'POTRERO_DESHACER', `Potrero #${id} (${pot.nombre}): se deshizo ${ult.abierta ? 'la entrada' : 'la salida'}`);
    return res.status(200).json({
      message: ult.abierta ? 'Se quitó la última entrada de ganado.' : 'Se quitó la última salida: el potrero vuelve a estar ocupado.',
      potrero: await leerPotrero(id)
    });
  } catch (error) {
    next(error);
  }
};

// ---------------------------------------------------------------------------
// Capas del mapa general: potreros y fuentes de agua de las fincas visibles
// ---------------------------------------------------------------------------

/** GET /api/manejo-hato/capas-mapa — potreros y fuentes hídricas de las fincas a su alcance. */
export const getCapasMapa = async (req, res, next) => {
  try {
    const params = [];
    let cond = condicionDestinos(req, params);
    if (!cond) return res.status(200).json({ potreros: [], fuentes: [] });
    // Asociado: sus fincas y las de su capítulo marcadas «Visible en el mapa» (no todo el capítulo)
    const { esGlobal, idCapitulo } = resolverScope(req);
    if (!esGlobal && esAsociado(req)) {
      params.length = 0;
      params.push(req.userId);
      cond = '(f.id_propietario = $1 OR f.id_propietario_legal = $1';
      if (idCapitulo != null) {
        params.push(idCapitulo);
        cond += ` OR (f.visible_mapa = true AND f.id_propietario IN (${SUBQUERY_PROPIETARIOS_DEL_CAPITULO}$2))`;
      }
      cond += ')';
    }
    const [potreros, fuentes] = await Promise.all([
      query(
        `${SELECT_POTRERO}
         JOIN public.fincas f ON f.id_finca = p.id_finca
         WHERE ${cond}
         ORDER BY p.id_finca, p.nombre`,
        params
      ),
      query(
        `SELECT fh.id, fh.id_finca, fh.tipo, fh.nombre, fh.permanente,
                fh.latitud::float AS latitud, fh.longitud::float AS longitud
         FROM public.finca_fuentes_hidricas fh
         JOIN public.fincas f ON f.id_finca = fh.id_finca
         WHERE ${cond}
         ORDER BY fh.id_finca, fh.id`,
        params
      )
    ]);
    return res.status(200).json({ potreros: potreros.rows, fuentes: fuentes.rows });
  } catch (error) {
    next(error);
  }
};

// ---------------------------------------------------------------------------
// Entregar al dueño: el dueño de un terreno saca reses AJENAS (p. ej. vendidas
// a otro asociado) y las lleva a una finca del dueño de esas reses.
// ---------------------------------------------------------------------------

/** Valida las reses a entregar: activas, en mi terreno, de un mismo dueño y una misma finca. */
async function cargarEntrega(req, ids) {
  const unicos = [...new Set((Array.isArray(ids) ? ids : String(ids || '').split(',')).map(entero).filter(Boolean))];
  if (!unicos.length) return { error: 'Seleccione al menos una res.' };
  if (unicos.length > 2000) return { error: 'Demasiadas reses (máximo 2000).' };
  const r = await query(
    `SELECT r.id_res, r.arete, r.nombre, r.estado, r.id_finca, r.id_potrero, r.id_propietario AS id_dueno, r.peso_actual,
            f.id_propietario AS dueno_finca, f.id_propietario_legal, f.nombre_finca,
            f.mapa_latitud::float AS lat, f.mapa_logitud::float AS lng,
            TRIM(CONCAT(u.nombre, ' ', COALESCE(u.apellidos, ''))) AS nombre_dueno, u.email AS email_dueno
     FROM public.reses r JOIN public.fincas f ON f.id_finca = r.id_finca
     LEFT JOIN public.usuarios u ON u."idUsuario" = r.id_propietario
     WHERE r.id_res = ANY($1::bigint[])`,
    [unicos]
  );
  if (r.rowCount !== unicos.length) return { error: 'Alguna res no existe.' };
  const yo = Number(req.userId);
  const global = resolverScope(req).esGlobal;
  for (const x of r.rows) {
    const nombre = x.arete || x.nombre || '#' + x.id_res;
    if (x.estado !== 'activa') return { error: `La res ${nombre} no está activa.` };
    if (!global && Number(x.dueno_finca) !== yo && Number(x.id_propietario_legal) !== yo) {
      return { error: `La res ${nombre} no está en una finca suya.` };
    }
    if (Number(x.id_dueno) === Number(x.dueno_finca)) return { error: `La res ${nombre} es del dueño de la finca: use "Mover hato".` };
  }
  if (new Set(r.rows.map(x => Number(x.id_dueno))).size > 1) return { error: 'Seleccione reses de un mismo dueño.' };
  if (new Set(r.rows.map(x => Number(x.id_finca))).size > 1) return { error: 'Seleccione reses de una misma finca de origen.' };
  const o = r.rows[0];
  return {
    reses: r.rows,
    idDueno: Number(o.id_dueno),
    nombreDueno: o.nombre_dueno,
    emailDueno: o.email_dueno,
    origen: { id_finca: Number(o.id_finca), nombre_finca: o.nombre_finca, lat: o.lat, lng: o.lng }
  };
}

/** Fincas del dueño de las reses, con la distancia desde el origen. */
async function fincasDelDueno(idDueno, origen) {
  const r = await query(
    // Solo fincas que el dueño de las reses administra (id_propietario), no las que figura como propietario legal
    `SELECT f.id_finca, f.nombre_finca, f.mapa_latitud::float AS lat, f.mapa_logitud::float AS lng,
            TRIM(CONCAT(u.nombre, ' ', COALESCE(u.apellidos, ''))) AS nombre_dueno, u.email AS email_dueno,
            TRIM(CONCAT(ul.nombre, ' ', COALESCE(ul.apellidos, ''))) AS nombre_legal
     FROM public.fincas f LEFT JOIN public.usuarios u ON u."idUsuario" = f.id_propietario
     LEFT JOIN public.usuarios ul ON ul."idUsuario" = f.id_propietario_legal
     WHERE f.id_propietario = $1 AND f.id_finca <> $2
     ORDER BY f.nombre_finca`,
    [idDueno, origen.id_finca]
  );
  return r.rows.map(f => {
    const recta = f.lat != null && f.lng != null && origen.lat != null && origen.lng != null
      ? distanciaKm(origen.lat, origen.lng, f.lat, f.lng) : null;
    return { id_finca: Number(f.id_finca), nombre_finca: f.nombre_finca, nombre_dueno: f.nombre_dueno, email_dueno: f.email_dueno, nombre_legal: f.nombre_legal || null, distancia_recta_km: recta == null ? null : redondear(recta) };
  });
}

/** GET /api/manejo-hato/entregar/destinos?reses=1,2 */
export const destinosEntrega = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: 'Su rol no tiene permiso para mover reses.' });
    const carga = await cargarEntrega(req, req.query.reses);
    if (carga.error) return res.status(400).json({ message: carga.error });
    return res.status(200).json({
      dueno: { id_usuario: carga.idDueno, nombre: carga.nombreDueno, email: carga.emailDueno },
      origen: { id_finca: carga.origen.id_finca, nombre_finca: carga.origen.nombre_finca },
      fincas: await fincasDelDueno(carga.idDueno, carga.origen)
    });
  } catch (error) {
    next(error);
  }
};

/** POST /api/manejo-hato/entregar { reses, id_finca_destino, medio, fecha, notas } */
export const entregarAlDueno = async (req, res, next) => {
  try {
    if (!(await tienePermiso(req, 'editar'))) return res.status(403).json({ message: 'Su rol no tiene permiso para mover reses.' });
    const body = req.body || {};
    const carga = await cargarEntrega(req, body.reses);
    if (carga.error) return res.status(400).json({ message: carga.error });
    const idDestino = entero(body.id_finca_destino);
    const destino = (await fincasDelDueno(carga.idDueno, carga.origen)).find(f => f.id_finca === idDestino);
    if (!destino) return res.status(400).json({ message: `Seleccione una finca de ${carga.nombreDueno || 'el dueño de las reses'}.` });

    const medio = body.medio === 'camion' ? 'camion' : 'pie';
    const hoy = new Date().toISOString().slice(0, 10);
    const fecha = body.fecha ? String(body.fecha).slice(0, 10) : hoy;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || Number.isNaN(Date.parse(fecha)) || fecha > hoy) {
      return res.status(400).json({ message: 'La fecha no es válida o es futura.' });
    }
    const notas = String(body.notas || '').trim().slice(0, 1000) || null;
    const ids = carga.reses.map(r => Number(r.id_res));
    const ua = redondear(carga.reses.reduce((s, r) => s + uaDeRes(r.peso_actual), 0));
    const recta = destino.distancia_recta_km ?? 0;
    const rec = calcularRecorrido(recta, medio, ids.length);
    const epoca = [12, 1, 2, 3, 4].includes(Number(fecha.slice(5, 7))) ? 'verano' : 'invierno';

    const idMov = await withTransaction(async (tx) => {
      const mov = await tx(
        `INSERT INTO public.movimientos_hato
           (id_finca_origen, id_finca_destino, fecha, medio, epoca, total_reses, total_ua,
            distancia_recta_km, distancia_km, horas, jornadas, viajes, puntaje, costo_transporte, notas, creado_por)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,NULL,NULL,$13,$14) RETURNING id_movimiento`,
        [carga.origen.id_finca, idDestino, fecha, medio, epoca, ids.length, ua, recta, rec.distancia_km, rec.horas,
         rec.jornadas, rec.viajes, ('Entrega al dueño' + (notas ? ': ' + notas : '')).slice(0, 1000), req.userId]
      );
      const id = mov.rows[0].id_movimiento;
      for (const r of carga.reses) {
        await tx('INSERT INTO public.movimiento_reses (id_movimiento, id_res, peso, id_potrero_origen) VALUES ($1, $2, $3, $4)',
          [id, r.id_res, r.peso_actual, r.id_potrero || null]);
      }
      await tx("SELECT set_config('agro.fecha_mov', $1, true)", [fecha]);
      await tx('UPDATE public.reses SET id_finca = $1, id_potrero = NULL, actualizado_en = now() WHERE id_res = ANY($2::bigint[])', [idDestino, ids]);
      await tx('UPDATE public.fincas SET descanso_desde = NULL WHERE id_finca = $1', [idDestino]);
      const quedan = await tx(`SELECT COUNT(*)::int AS n FROM public.reses WHERE id_finca = $1 AND estado = 'activa'`, [carga.origen.id_finca]);
      if (quedan.rows[0].n === 0) await tx('UPDATE public.fincas SET descanso_desde = $2 WHERE id_finca = $1', [carga.origen.id_finca, fecha]);
      await sincronizarPotreros(tx, carga.reses.map(r => r.id_potrero), fecha, req.userId);
      return id;
    });
    enSegundoPlano(() => avisarMovimiento(idMov, req.userId));
    auditar(req, 'HATO_ENTREGA', `Movimiento #${idMov}: ${ids.length} res(es) de ${carga.nombreDueno} entregadas de ${carga.origen.nombre_finca} a ${destino.nombre_finca}`);
    return res.status(200).json({ message: `${ids.length} res(es) entregadas a ${carga.nombreDueno} en ${destino.nombre_finca}.`, id_movimiento: idMov });
  } catch (error) {
    next(error);
  }
};

// ---------------------------------------------------------------------------
// Estado de la finca y de cada potrero
// ---------------------------------------------------------------------------

/** PUT /api/manejo-hato/fincas/:id/estado { estado } — solo el dueño */
export const cambiarEstadoFinca = async (req, res, next) => {
  try {
    const id = entero(req.params.id);
    if (!id || !(await puedeEditarFinca(req, id))) return res.status(403).json({ message: 'Solo el dueño puede cambiar el estado de la finca.' });
    const estado = normalizarEstado(req.body?.estado);
    if (!estado) return res.status(400).json({ message: `Estado inválido. Use: ${ESTADOS_TERRENO.join(', ')}.` });
    if (estado === 'En descanso') {
      const n = await resesActivasEn({ idFinca: id });
      if (n) return res.status(409).json({ message: `La finca aún tiene ${resesTexto(n)} dentro: muévalas a otra finca antes de ponerla en descanso.` });
    }
    const r = await query('UPDATE public.fincas SET estado = $2 WHERE id_finca = $1 RETURNING nombre_finca', [id, estado]);
    if (!r.rowCount) return res.status(404).json({ message: 'Finca no encontrada.' });
    // En alquiler: si ya tiene tarifa, el cobro queda activo
    if (estado === 'En alquiler') await query('UPDATE public.alquiler_tarifas SET activo = true WHERE id_finca = $1', [id]);
    auditar(req, 'FINCA_ESTADO', `Finca #${id}: ${estado}`);
    return res.status(200).json({ message: `${r.rows[0].nombre_finca}: ${estado}.`, estado });
  } catch (error) {
    next(error);
  }
};

/** PUT /api/manejo-hato/potreros/:id/estado { estado } — solo el dueño de la finca */
export const cambiarEstadoPotrero = async (req, res, next) => {
  try {
    const id = entero(req.params.id);
    const p = id ? (await query('SELECT id_finca, nombre FROM public.potreros WHERE id_potrero = $1', [id])).rows[0] : null;
    if (!p) return res.status(404).json({ message: 'Potrero no encontrado.' });
    if (!(await puedeEditarFinca(req, p.id_finca))) return res.status(403).json({ message: 'Solo el dueño puede cambiar el estado del potrero.' });
    const estado = normalizarEstado(req.body?.estado);
    if (!estado) return res.status(400).json({ message: `Estado inválido. Use: ${ESTADOS_TERRENO.join(', ')}.` });
    if (estado === 'En descanso') {
      const n = await resesActivasEn({ idPotrero: id });
      if (n) return res.status(409).json({ message: `El potrero "${p.nombre}" aún tiene ${resesTexto(n)} dentro: muévalas a otro potrero antes de ponerlo en descanso.` });
    }
    await query('UPDATE public.potreros SET estado = $2, actualizado_en = now() WHERE id_potrero = $1', [id, estado]);
    auditar(req, 'POTRERO_ESTADO', `Potrero #${id} (${p.nombre}): ${estado}`);
    return res.status(200).json({ message: `Potrero ${p.nombre}: ${estado}.`, estado });
  } catch (error) {
    next(error);
  }
};

// ---------------------------------------------------------------------------
// Foto de la finca y de cada potrero (base64; ver fotos.helper.js)
// ---------------------------------------------------------------------------

/** GET /api/manejo-hato/fincas/:id/foto */
export const getFotoFinca = async (req, res, next) => {
  try {
    const id = entero(req.params.id);
    if (!id || !(await puedeVerFinca(req, id))) return res.status(404).json({ message: 'Finca no encontrada.' });
    const r = await query('SELECT foto FROM public.finca_fotos WHERE id_finca = $1', [id]);
    return res.status(200).json({ foto: r.rows[0]?.foto || null });
  } catch (error) {
    next(error);
  }
};

/** PUT /api/manejo-hato/fincas/:id/foto { foto, foto_mini } — solo el dueño */
export const guardarFotoFinca = async (req, res, next) => {
  try {
    const id = entero(req.params.id);
    if (!id || !(await puedeEditarFinca(req, id))) return res.status(403).json({ message: 'Solo el dueño puede cambiar la foto de la finca.' });
    const { foto, mini, error, status } = leerFoto(req.body);
    if (error) return res.status(status).json({ message: error });
    await withTransaction(async (tx) => {
      await tx(`INSERT INTO public.finca_fotos (id_finca, foto) VALUES ($1, $2)
                ON CONFLICT (id_finca) DO UPDATE SET foto = EXCLUDED.foto, actualizado_en = now()`, [id, foto]);
      await tx('UPDATE public.fincas SET foto_mini = $2 WHERE id_finca = $1', [id, mini]);
    });
    return res.status(200).json({ message: 'Foto de la finca guardada.' });
  } catch (error) {
    next(error);
  }
};

/** DELETE /api/manejo-hato/fincas/:id/foto */
export const borrarFotoFinca = async (req, res, next) => {
  try {
    const id = entero(req.params.id);
    if (!id || !(await puedeEditarFinca(req, id))) return res.status(403).json({ message: 'Solo el dueño puede cambiar la foto de la finca.' });
    await withTransaction(async (tx) => {
      await tx('DELETE FROM public.finca_fotos WHERE id_finca = $1', [id]);
      await tx('UPDATE public.fincas SET foto_mini = NULL WHERE id_finca = $1', [id]);
    });
    return res.status(200).json({ message: 'Foto eliminada.' });
  } catch (error) {
    next(error);
  }
};

async function potreroDe(req, modo) {
  const id = entero(req.params.id);
  const p = id ? (await query('SELECT id_potrero, id_finca FROM public.potreros WHERE id_potrero = $1', [id])).rows[0] : null;
  if (!p) return null;
  const ok = modo === 'editar' ? await puedeEditarFinca(req, p.id_finca) : await puedeVerFinca(req, p.id_finca);
  return ok ? p : null;
}

/** GET /api/manejo-hato/potreros/:id/foto */
export const getFotoPotrero = async (req, res, next) => {
  try {
    const p = await potreroDe(req, 'ver');
    if (!p) return res.status(404).json({ message: 'Potrero no encontrado.' });
    const r = await query('SELECT foto FROM public.potreros WHERE id_potrero = $1', [p.id_potrero]);
    return res.status(200).json({ foto: r.rows[0]?.foto || null });
  } catch (error) {
    next(error);
  }
};

/** PUT /api/manejo-hato/potreros/:id/foto { foto, foto_mini } — solo el dueño */
export const guardarFotoPotrero = async (req, res, next) => {
  try {
    const p = await potreroDe(req, 'editar');
    if (!p) return res.status(403).json({ message: 'Solo el dueño de la finca puede cambiar la foto del potrero.' });
    const { foto, mini, error, status } = leerFoto(req.body);
    if (error) return res.status(status).json({ message: error });
    await query('UPDATE public.potreros SET foto = $2, foto_mini = $3 WHERE id_potrero = $1', [p.id_potrero, foto, mini]);
    return res.status(200).json({ message: 'Foto del potrero guardada.' });
  } catch (error) {
    next(error);
  }
};

/** DELETE /api/manejo-hato/potreros/:id/foto */
export const borrarFotoPotrero = async (req, res, next) => {
  try {
    const p = await potreroDe(req, 'editar');
    if (!p) return res.status(403).json({ message: 'Solo el dueño de la finca puede cambiar la foto del potrero.' });
    await query('UPDATE public.potreros SET foto = NULL, foto_mini = NULL WHERE id_potrero = $1', [p.id_potrero]);
    return res.status(200).json({ message: 'Foto eliminada.' });
  } catch (error) {
    next(error);
  }
};
