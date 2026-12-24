/**
 * IA generativa al servicio del asociado:
 *  1. Asistente de la guía: responde «¿cómo hago…?» con los textos de la Guía del asociado.
 *  2. Resumen de reportes: explica en palabras las cifras que el usuario ya ve en pantalla.
 *  3. Recomendaciones de potreros: con los potreros PROPIOS del usuario (rotación,
 *     descanso, capacidad), sugiere qué hacer.
 *
 * Privacidad: a OpenAI solo va lo del propio usuario (o la guía, que es pública),
 * sin teléfonos, cédulas ni correos. Cada consulta cuenta para el límite diario.
 */
import { query } from '../db.js';
import { resolverScope } from '../security/scope.helper.js';
import {
  generarTexto, consultasRestantes, registrarUso, registrarFallo, iaGenerativaDisponible, LIMITE_DIARIO, modeloActual, modelosDisponibles, llaveOpenAI,
} from '../helpers/openai.helper.js';
import { estadoDe } from './reporte-lecheria.controller.js';
import { pasosGuia, buscarPasos, textoPaso, separarPaso } from '../helpers/guia-ia.helper.js';

const ESTILO = `Responde en español de Panamá, tratando al usuario de «usted», con frases cortas y claras para un productor agropecuario.
Usa los nombres de botones y menús entre «» tal como aparecen. No inventes datos, cifras ni pantallas que no estén en la información dada.
Formato: texto plano con viñetas «• » cuando haya varios puntos; sin títulos con # ni tablas.`;

/** Revisa que la IA esté activa y que al usuario le queden consultas hoy. */
async function puedeConsultar(req, res) {
  if (!iaGenerativaDisponible()) { res.status(503).json({ message: 'La IA no está activa todavía. Avise a la administración.' }); return false; }
  if ((await consultasRestantes(req.userId)) <= 0) {
    res.status(429).json({ message: `Ya usó sus ${LIMITE_DIARIO} consultas de IA de hoy. Mañana se renuevan.` });
    return false;
  }
  return true;
}

/** Ejecuta la consulta, registra el uso y responde { respuesta, restantes }. */
async function responder(req, res, funcion, peticion, transformar = (t) => ({ respuesta: t })) {
  try {
    const r = await generarTexto(peticion);
    registrarUso(req.userId, funcion, r);
    return res.status(200).json({ ...transformar(r.texto), restantes: Math.max(0, (await consultasRestantes(req.userId))) });
  } catch (e) {
    // Fallos de OpenAI quedan registrados para el monitoreo (no cuentan para el límite del usuario)
    if (e?.seguro && e.status !== 503) registrarFallo(req.userId, funcion, e.message);
    if (e?.seguro) return res.status(e.status || 502).json({ message: e.message });
    throw e;
  }
}

const texto = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** GET /api/ia/estado — si la IA está activa y cuántas consultas le quedan hoy. */
export const estadoIA = async (req, res, next) => {
  try {
    const activa = iaGenerativaDisponible();
    return res.status(200).json({ activa, limite: LIMITE_DIARIO, restantes: activa ? await consultasRestantes(req.userId) : 0 });
  } catch (error) { next(error); }
};

const RUTA_OK = /^\/dashboard\/[a-z0-9\-/]+$/;

/**
 * POST /api/ia/guia { pregunta, contexto?: [{ id, titulo, texto, ruta }], historial?: [{ role, content }] }
 * La web manda los pasos de la guía más relacionados (la guía es pública); la app del teléfono
 * no la tiene: si no viene contexto, el servidor los busca en /guia/guia.json.
 * Responde { respuesta, paso: { id, titulo, ruta } | null, restantes } — paso es la pantalla de la
 * guía que más usó la IA (para el botón «Ir a la pantalla»).
 */
export const preguntarGuia = async (req, res, next) => {
  try {
    const pregunta = texto(req.body?.pregunta, 500);
    if (pregunta.length < 3) return res.status(400).json({ message: 'Escriba su pregunta.' });
    const historial = (Array.isArray(req.body?.historial) ? req.body.historial : []).slice(-6)
      .filter(m => m && (m.role === 'user' || m.role === 'assistant'))
      .map(m => ({ role: m.role, content: String(m.content ?? '').slice(0, 1500) }));
    let pasos = (Array.isArray(req.body?.contexto) ? req.body.contexto : []).slice(0, 8).map(p => ({
      id: texto(p?.id, 40).replace(/[^a-z0-9_-]/gi, ''), titulo: texto(p?.titulo, 120), texto: String(p?.texto ?? '').slice(0, 2500),
      ruta: RUTA_OK.test(String(p?.ruta || '')) ? String(p.ruta) : null,
    }));
    if (!pasos.length) {
      const anteriores = historial.filter(m => m.role === 'user').slice(-2).map(m => m.content).join(' ');
      pasos = buscarPasos(await pasosGuia(), pregunta + ' ' + anteriores)
        .map(p => ({ id: p.id, titulo: p.titulo, texto: textoPaso(p), ruta: p.ruta }));
    }
    const contexto = pasos.map(p => `## [${p.id || '?'}] ${p.titulo}${p.ruta ? ' (pantalla: ' + p.ruta + ')' : ''}\n${p.texto}`).join('\n\n').slice(0, 14000);
    if (!(await puedeConsultar(req, res))) return;
    return await responder(req, res, 'guia', {
      sistema: `Eres el asistente de la «Guía del asociado» de AgroAzuero, un sistema web y móvil para asociados ganaderos y agrícolas de Panamá.
Responde SOLO con base en estos pasos de la guía. Si la respuesta no está ahí, dilo con amabilidad y sugiera revisar la «Guía del asociado» o preguntar a la administración del capítulo.
Indique el camino exacto (menú › pantalla › botón). Máximo 8 viñetas.
${ESTILO}
Al final, en una línea aparte, escribe exactamente [[paso:ID]] con el ID (lo que va entre corchetes en el título) del paso que más usaste, o [[paso:ninguno]] si no usaste ninguno.

PASOS DE LA GUÍA:
${contexto || '(sin pasos relacionados)'}`,
      mensajes: [...historial, { role: 'user', content: pregunta }],
      maxTokens: 600,
    }, (t) => {
      const { texto: limpio, id } = separarPaso(t);
      const p = id ? pasos.find(x => x.id === id) : null;
      return { respuesta: limpio, paso: p ? { id: p.id, titulo: p.titulo, ruta: p.ruta } : null };
    });
  } catch (error) { next(error); }
};

const REPORTES = {
  produccion: 'Reporte de producción agrícola (productos, cantidades y valor por mes, finca y sector, con proyección)',
  ganaderia: 'Reporte de ganadería (inventario de cabezas por mes, nacimientos, compras, ventas, bajas, peso y proyección)',
  lecheria: 'Informe de lechería (fincas y potreros con pasto apto para leche y su estado)',
  alquiler: 'Alquiler de pasto (cobros, pagos y días sin cobrar)',
  potreros: 'Reporte de potreros (ocupación, descanso y capacidad)',
  cerdos: 'Reporte de cerdos (inventario por mes de los lotes, entradas por compra o camada, ventas, bajas, mortalidad y proyección)',
  aves: 'Reporte de aves (inventario por mes de los lotes de engorde y postura, ingresos de aves, ventas en pie y de pelados, matanza, bajas, mortalidad y proyección)',
};

/** POST /api/ia/resumen { reporte, datos } — explica las cifras que el usuario está viendo. */
export const resumenReporte = async (req, res, next) => {
  try {
    const tipo = String(req.body?.reporte || '');
    if (!REPORTES[tipo]) return res.status(400).json({ message: 'Reporte no válido.' });
    const datos = JSON.stringify(req.body?.datos ?? {});
    if (datos.length < 10) return res.status(400).json({ message: 'No hay datos para resumir.' });
    if (datos.length > 16000) return res.status(413).json({ message: 'Hay demasiados datos en pantalla: use los filtros para acotar el reporte.' });
    if (!(await puedeConsultar(req, res))) return;
    return await responder(req, res, 'resumen_' + tipo, {
      sistema: `Eres un analista agropecuario que explica reportes del sistema AgroAzuero a un productor de Panamá.
Reporte: ${REPORTES[tipo]}.
Con los datos JSON que te da el usuario, escribe:
• Un resumen de 2 o 3 frases de cómo va.
• De 3 a 5 viñetas con lo más importante: tendencias, cambios fuertes, lo que está bien y lo que preocupa, con las cifras exactas.
• 1 o 2 sugerencias prácticas, al final, empezando con «Sugerencia:».
Usa solo las cifras de los datos; si algo no se puede saber, no lo supongas. Montos en balboas (B/.).
${ESTILO}`,
      mensajes: [{ role: 'user', content: `Datos del reporte que estoy viendo:\n${datos}` }],
      maxTokens: 700,
    });
  } catch (error) { next(error); }
};

/** Potreros de las fincas PROPIAS del usuario, con su estado (ocupado, descanso, disponible…). */
async function potrerosPropios(idUsuario) {
  const r = await query(
    `SELECT f.id_finca, f.nombre_finca, f.estado AS estado_finca,
            p.id_potrero, p.nombre AS potrero, p.estado AS estado_potrero, p.hectareas::float AS hectareas,
            cp.nombre AS pasto, cp.dias_descanso, cp.calidad, cp.apto_leche,
            (cp.carga_ua_ha * p.hectareas)::float AS capacidad_ua,
            (SELECT COUNT(*) FROM public.reses r WHERE r.id_potrero = p.id_potrero AND r.estado = 'activa')::int AS cabezas,
            (SELECT COUNT(*) FROM public.reses r WHERE r.id_potrero = p.id_potrero AND r.estado = 'activa' AND r.id_propietario <> f.id_propietario)::int AS cabezas_ajenas,
            to_char(ab.fecha_entrada, 'YYYY-MM-DD') AS ocupado_desde,
            (CURRENT_DATE - ab.fecha_entrada) AS dias_ocupado,
            CASE WHEN ab.id IS NULL THEN to_char(ul.fecha_salida, 'YYYY-MM-DD') END AS descanso_desde,
            CASE WHEN ab.id IS NULL THEN (CURRENT_DATE - ul.fecha_salida) END AS dias_descanso_lleva,
            CASE WHEN ab.id IS NULL THEN to_char(ul.fecha_salida + cp.dias_descanso, 'YYYY-MM-DD') END AS listo_el
     FROM public.potreros p
     JOIN public.fincas f ON f.id_finca = p.id_finca
     JOIN public.cat_pasto cp ON cp.id = p.id_pasto
     LEFT JOIN public.potrero_ocupaciones ab ON ab.id_potrero = p.id_potrero AND ab.fecha_salida IS NULL
     LEFT JOIN LATERAL (
       SELECT o.fecha_salida FROM public.potrero_ocupaciones o
       WHERE o.id_potrero = p.id_potrero AND o.fecha_salida IS NOT NULL
       ORDER BY o.fecha_salida DESC, o.id DESC LIMIT 1
     ) ul ON true
     WHERE f.id_propietario = $1 OR f.id_propietario_legal = $1
     ORDER BY f.nombre_finca, p.nombre
     LIMIT 300`,
    [idUsuario]
  );
  const CALIDAD = { 1: 'baja', 2: 'media', 3: 'alta' };
  return r.rows.map(x => {
    const e = estadoDe(x);
    return {
      finca: x.nombre_finca, estado_finca: x.estado_finca || 'En producción', potrero: x.potrero, estado_potrero: x.estado_potrero || 'En producción',
      pasto: x.pasto, calidad_pasto: CALIDAD[x.calidad] || x.calidad, apto_leche: !!x.apto_leche, hectareas: Number(x.hectareas) || 0,
      capacidad_ua: Math.round((Number(x.capacidad_ua) || 0) * 10) / 10, reses: x.cabezas, reses_ajenas_en_alquiler: x.cabezas_ajenas,
      situacion: e.estado, dias_ocupado: e.estado === 'ocupado' ? e.dias : null,
      dias_descanso_requeridos: Number(x.dias_descanso) || 0, dias_en_descanso: e.estado === 'descanso' || e.estado === 'disponible' ? e.dias : null,
      faltan_dias_descanso: e.faltan, listo_el: e.listo_el,
    };
  });
}

/** POST /api/ia/potreros — recomendaciones de manejo para los potreros propios. */
export const recomendarPotreros = async (req, res, next) => {
  try {
    const potreros = await potrerosPropios(req.userId);
    if (!potreros.length) return res.status(400).json({ message: 'No tiene potreros registrados en sus fincas. Dibújelos en «Mis Fincas» › «Pastos y Agua».' });
    if (!(await puedeConsultar(req, res))) return;
    const hoy = new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10);
    return await responder(req, res, 'potreros', {
      sistema: `Eres un asesor de manejo de pastos y rotación de potreros para ganaderos de Panamá (trópico seco del Azuero).
Hoy es ${hoy}. Con la lista de potreros del productor (JSON), da recomendaciones concretas:
• Qué potreros están listos para recibir ganado y cuáles deben seguir en descanso (y hasta cuándo).
• Potreros sobrecargados: compara «reses» con «capacidad_ua» (1 res adulta ≈ 1 UA).
• Potreros ocupados por muchos días que conviene rotar.
• Si hay reses ajenas en alquiler, menciónalo.
• Usa los nombres exactos de finca y potrero. Máximo 8 viñetas, ordenadas de lo más urgente a lo menos.
Termina con una línea «Recuerde: …» con un consejo general breve. No inventes datos que no estén en la lista.
${ESTILO}`,
      mensajes: [{ role: 'user', content: `Mis potreros:\n${JSON.stringify(potreros)}` }],
      maxTokens: 800,
    });
  } catch (error) { next(error); }
};

/**
 * Base de los últimos 30 días con el gasto estimado de cada consulta: tokens × precio
 * del modelo (ia_precios, USD por millón). Sin precio, el gasto queda en NULL.
 * Los tokens de caché se cobran a su precio (si no se puso, al de entrada).
 */
const BASE_30_DIAS = `
  WITH b AS (
    SELECT i.*, (i.creado_en AT TIME ZONE 'America/Panama') AS local,
           CASE WHEN NOT i.ok THEN 0 WHEN p.modelo IS NULL THEN NULL ELSE
             (GREATEST(i.tokens_entrada - i.tokens_cache, 0) * p.entrada
              + i.tokens_cache * COALESCE(NULLIF(p.entrada_cache, 0), p.entrada)
              + i.tokens_salida * p.salida) / 1000000.0 END AS gasto
    FROM public.ia_uso i LEFT JOIN public.ia_precios p ON p.modelo = i.modelo
    WHERE i.creado_en > now() - interval '30 days'
  )`;

/** GET /api/ia/uso — solo superadmin: uso de los últimos 30 días, gasto estimado, errores, modelo y precios. */
export const usoIA = async (req, res, next) => {
  try {
    if (!resolverScope(req).esGlobal) return res.status(403).json({ message: 'Solo el superadmin ve el uso de la IA.' });
    const [totales, porFuncion, porUsuario, porDia, porHora, hoy, errores, precios, moderacion] = await Promise.all([
      query(`${BASE_30_DIAS}
             SELECT COUNT(*) FILTER (WHERE ok)::int AS consultas, COUNT(*) FILTER (WHERE NOT ok)::int AS errores,
                    COALESCE(SUM(tokens_entrada), 0)::int AS tokens_entrada, COALESCE(SUM(tokens_salida), 0)::int AS tokens_salida,
                    COALESCE(SUM(tokens_cache), 0)::int AS tokens_cache, SUM(gasto)::float AS gasto,
                    COALESCE(ARRAY_AGG(DISTINCT modelo) FILTER (WHERE ok AND gasto IS NULL AND modelo IS NOT NULL), '{}') AS sin_precio
             FROM b`),
      query(`${BASE_30_DIAS}
             SELECT funcion, COUNT(*)::int AS consultas, SUM(tokens_entrada)::int AS tokens_entrada, SUM(tokens_salida)::int AS tokens_salida,
                    SUM(gasto)::float AS gasto
             FROM b WHERE ok GROUP BY funcion ORDER BY consultas DESC`),
      query(`SELECT TRIM(CONCAT(u.nombre, ' ', COALESCE(u.apellidos, ''))) AS usuario, COUNT(*)::int AS consultas
             FROM public.ia_uso i LEFT JOIN public.usuarios u ON u."idUsuario" = i.id_usuario
             WHERE i.ok AND i.creado_en > now() - interval '30 days' GROUP BY u.nombre, u.apellidos ORDER BY consultas DESC LIMIT 20`),
      query(`${BASE_30_DIAS}
             SELECT to_char(local::date, 'YYYY-MM-DD') AS dia, COUNT(*) FILTER (WHERE ok)::int AS consultas,
                    COUNT(*) FILTER (WHERE NOT ok)::int AS errores, COALESCE(SUM(tokens_entrada + tokens_salida), 0)::int AS tokens,
                    SUM(gasto)::float AS gasto
             FROM b GROUP BY 1 ORDER BY 1`),
      query(`${BASE_30_DIAS}
             SELECT EXTRACT(HOUR FROM local)::int AS hora, COUNT(*)::int AS consultas FROM b WHERE ok GROUP BY 1 ORDER BY 1`),
      query(`SELECT COUNT(*)::int AS consultas, COUNT(DISTINCT id_usuario)::int AS usuarios,
                    COALESCE(MAX(n), 0)::int AS max_usuario
             FROM (SELECT id_usuario, COUNT(*) OVER (PARTITION BY id_usuario) AS n FROM public.ia_uso
                   WHERE ok AND (creado_en AT TIME ZONE 'America/Panama')::date = (now() AT TIME ZONE 'America/Panama')::date) t`),
      query(`SELECT to_char(creado_en AT TIME ZONE 'America/Panama', 'DD/MM/YYYY HH24:MI') AS fecha, funcion, error
             FROM public.ia_uso WHERE NOT ok AND creado_en > now() - interval '30 days' ORDER BY creado_en DESC LIMIT 5`),
      query(`SELECT modelo, entrada::float, entrada_cache::float, salida::float,
                    to_char(actualizado_en AT TIME ZONE 'America/Panama', 'DD/MM/YYYY') AS actualizado_en
             FROM public.ia_precios ORDER BY modelo`),
      query(`SELECT resultado, fuente, COUNT(*)::int AS n FROM public.moderacion_registros
             WHERE creado_en > now() - interval '30 days' GROUP BY resultado, fuente`).catch(() => ({ rows: [] })),
    ]);
    let modelo = null, modelos = [], error = null;
    if (iaGenerativaDisponible()) {
      try { modelo = await modeloActual(); modelos = await modelosDisponibles(); } catch (e) { error = e?.seguro ? e.message : 'No se pudo consultar a OpenAI.'; }
    }
    // Cómo termina la llave del servidor (igual que la muestra OpenAI en su lista), para comparar
    const k = llaveOpenAI();
    const llave = k ? { termina: '…' + k.slice(-4), largo: k.length } : null;
    return res.status(200).json({ activa: iaGenerativaDisponible(), limite: LIMITE_DIARIO, modelo, modelos, error, llave,
      totales: totales.rows[0], hoy: hoy.rows[0], porDia: porDia.rows, porHora: porHora.rows, porFuncion: porFuncion.rows,
      porUsuario: porUsuario.rows, errores: errores.rows, precios: precios.rows, moderacion: moderacion.rows });
  } catch (error) { next(error); }
};

/** PUT /api/ia/precios { modelo, entrada, entrada_cache, salida } — solo superadmin. USD por millón de tokens. */
export const guardarPrecio = async (req, res, next) => {
  try {
    if (!resolverScope(req).esGlobal) return res.status(403).json({ message: 'Solo el superadmin cambia los precios de la IA.' });
    const b = req.body || {};
    const modelo = String(b.modelo || '').trim().slice(0, 80);
    if (!modelo) return res.status(400).json({ message: 'Falta el modelo.' });
    const num = (v) => { const n = Number(v); return Number.isFinite(n) && n >= 0 && n < 100000 ? Math.round(n * 10000) / 10000 : null; };
    const entrada = num(b.entrada), salida = num(b.salida), entradaCache = num(b.entrada_cache ?? 0);
    if (entrada == null || salida == null || entradaCache == null) return res.status(400).json({ message: 'Los precios deben ser números de 0 en adelante (USD por millón de tokens).' });
    await query(
      `INSERT INTO public.ia_precios (modelo, entrada, entrada_cache, salida, actualizado_por, actualizado_en)
       VALUES ($1, $2, $3, $4, $5, now())
       ON CONFLICT (modelo) DO UPDATE SET entrada = EXCLUDED.entrada, entrada_cache = EXCLUDED.entrada_cache,
         salida = EXCLUDED.salida, actualizado_por = EXCLUDED.actualizado_por, actualizado_en = now()`,
      [modelo, entrada, entradaCache, salida, req.userId]);
    return res.status(200).json({ message: `Precio de ${modelo} guardado.` });
  } catch (error) { next(error); }
};
