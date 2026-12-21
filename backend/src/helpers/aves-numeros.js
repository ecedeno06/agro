import { query } from '../db.js';
import { esperadoEnDia } from './aves-sanidad.js';

/**
 * Mis Aves, fase 5: indicadores (conversión, mortalidad, costo por libra, índice de eficiencia)
 * y proyección (vender hoy, en 3 o en 7 días) de los lotes de engorde.
 * El peso producido junta lo vendido en pie, lo matado (en vivo) y las aves que siguen vivas.
 * Lo que no se pesó se estima con la tabla de peso esperado, corregida por el último pesaje del lote.
 */
const LB_POR_KG = 2.20462;
const r2 = (n) => Math.round(n * 100) / 100;
const diasEntre = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const sumarDias = (f, n) => new Date(Date.parse(f) + n * 86400000).toISOString().slice(0, 10);
const hoyISO = () => new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10);

/** Peso esperado a una edad; más allá de la tabla sigue con la ganancia de la última semana. */
function esperado(tabla, dias) {
  const v = esperadoEnDia(tabla, dias);
  if (v != null) return v;
  if (!tabla.length) return null;
  const u = tabla[tabla.length - 1], p = tabla.length > 1 ? tabla[tabla.length - 2] : { semana: 0, peso_lb: 0.09 };
  const porDia = (u.peso_lb - p.peso_lb) / ((u.semana - p.semana) * 7);
  return Math.round((u.peso_lb + porDia * (dias - u.semana * 7)) * 100) / 100;
}

const semaforo = (v, verde, amarillo, menorEsMejor = true) => {
  if (v == null) return null;
  if (menorEsMejor) return v <= verde ? 'verde' : v <= amarillo ? 'amarillo' : 'rojo';
  return v >= verde ? 'verde' : v >= amarillo ? 'amarillo' : 'rojo';
};

/** Datos de pesajes, ventas en pie, matanzas y alimento de varios lotes, y precios de sus dueños. */
async function datosLotes(lotes) {
  const ids = lotes.map(l => l.id_lote);
  const duenos = [...new Set(lotes.map(l => Number(l.id_propietario)))];
  if (!ids.length) return { porLote: new Map(), precioVenta: new Map(), precioAlimento: new Map() };
  const [x, pv, pa] = await Promise.all([
    query(`
      SELECT l.id_lote,
        (SELECT COALESCE(SUM(g.monto), 0) FROM public.aves_gastos g WHERE g.id_lote = l.id_lote AND g.alimento_kg IS NOT NULL)::float AS alimento_monto,
        (SELECT COALESCE(SUM(g.alimento_kg), 0) FROM public.aves_gastos g WHERE g.id_lote = l.id_lote AND g.alimento_kg IS NOT NULL)::float AS alimento_kg,
        p.fecha::text AS pesaje_fecha, (p.peso_total_lb / NULLIF(p.aves, 0))::float AS pesaje_prom,
        COALESCE(pie.lb_con_peso, 0)::float AS pie_lb, COALESCE(pie.aves_sin_peso, 0)::int AS pie_sin_peso, pie.ultima::text AS pie_ultima,
        COALESCE(mt.vivo_lb, 0)::float AS mat_vivo_lb, COALESCE(mt.pelado_sin_vivo, 0)::float AS mat_pelado_sin_vivo, mt.ultima::text AS mat_ultima
      FROM public.aves_lotes l
      LEFT JOIN LATERAL (SELECT fecha, peso_total_lb, aves FROM public.aves_pesajes WHERE id_lote = l.id_lote ORDER BY fecha DESC, id_pesaje DESC LIMIT 1) p ON true
      LEFT JOIN LATERAL (SELECT SUM(peso_lb) FILTER (WHERE peso_lb IS NOT NULL) AS lb_con_peso, SUM(aves) FILTER (WHERE peso_lb IS NULL) AS aves_sin_peso, MAX(fecha) AS ultima
                         FROM public.aves_ventas WHERE id_lote = l.id_lote AND clase = 'pie') pie ON true
      LEFT JOIN LATERAL (SELECT SUM(peso_vivo_lb) AS vivo_lb, SUM(peso_pelado_lb) FILTER (WHERE peso_vivo_lb IS NULL) AS pelado_sin_vivo, MAX(fecha) AS ultima
                         FROM public.aves_matanzas WHERE id_lote = l.id_lote) mt ON true
      WHERE l.id_lote = ANY($1::bigint[])`, [ids]),
    // Último precio por libra en pie que logró cada dueño (si vendió por ave con peso, se saca la libra)
    query(`
      SELECT DISTINCT ON (l.id_propietario) l.id_propietario, av.fecha::text AS fecha,
             COALESCE(av.precio_lb, av.monto / NULLIF(av.peso_lb, 0))::float AS precio
      FROM public.aves_ventas av JOIN public.aves_lotes l ON l.id_lote = av.id_lote
      WHERE av.clase = 'pie' AND l.id_propietario = ANY($1::bigint[]) AND COALESCE(av.precio_lb, av.monto / NULLIF(av.peso_lb, 0)) > 0
      ORDER BY l.id_propietario, av.fecha DESC, av.id_venta_ave DESC`, [duenos]),
    // Precio del alimento por kg de cada dueño (todos sus lotes)
    query(`
      SELECT l.id_propietario, (SUM(g.monto) / NULLIF(SUM(g.alimento_kg), 0))::float AS precio_kg
      FROM public.aves_gastos g JOIN public.aves_lotes l ON l.id_lote = g.id_lote
      WHERE g.alimento_kg > 0 AND l.id_propietario = ANY($1::bigint[]) GROUP BY l.id_propietario`, [duenos]),
  ]);
  return {
    porLote: new Map(x.rows.map(r => [Number(r.id_lote), r])),
    precioVenta: new Map(pv.rows.map(r => [Number(r.id_propietario), { precio: r2(r.precio), fecha: r.fecha }])),
    precioAlimento: new Map(pa.rows.map(r => [Number(r.id_propietario), r.precio_kg])),
  };
}

/** Indicadores y proyección de un lote (ya con su resumen). */
export function calcular(l, x, ref, tabla, ultimaVenta, precioAliKgDueno) {
  const hoy = hoyISO();
  const edadIngreso = Number(l.edad_ingreso_dias) || 0;
  const edadEn = (fecha) => edadIngreso + Math.max(0, diasEntre(l.fecha_ingreso, fecha));
  const edadHoy = l.edad.dias;
  const actuales = l.resumen.aves_actuales;
  const rend = (l.resumen.rendimiento_pct || ref.rendimiento_pct) / 100;

  // Crecimiento del lote contra la tabla: el último pesaje corrige el peso esperado
  let ratio = 1, base = 'tabla';
  if (x?.pesaje_fecha && x.pesaje_prom > 0) {
    const e = esperado(tabla, edadEn(x.pesaje_fecha));
    if (e) { ratio = x.pesaje_prom / e; base = 'pesaje'; }
  }
  const pesoA = (edad) => { const e = esperado(tabla, edad); return e == null ? null : r2(e * ratio); };

  // Peso vivo producido: vendido en pie + matado + lo que sigue vivo
  const pieLb = (x?.pie_lb || 0) + (x?.pie_sin_peso ? x.pie_sin_peso * (pesoA(edadEn(x.pie_ultima || hoy)) || 0) : 0);
  const matLb = (x?.mat_vivo_lb || 0) + (x?.mat_pelado_sin_vivo || 0) / rend;
  const pesoHoy = actuales > 0 ? pesoA(edadHoy) : null;
  const vivasLb = actuales > 0 ? actuales * (pesoHoy || 0) : 0;
  const avesFinal = l.resumen.matadas + l.resumen.vendidas_pie + actuales;
  const pesoTotal = r2(pieLb + matLb + vivasLb);
  const pesoProm = avesFinal > 0 && pesoTotal > 0 ? r2(pesoTotal / avesFinal) : null;
  const estimado = vivasLb > 0 || !!x?.pie_sin_peso || !!x?.mat_pelado_sin_vivo;

  // Se evalúa con semáforo en la última semana del ciclo o con el lote terminado
  const desdeDia = Math.max(0, ref.dias_venta_min - 7);
  const terminado = actuales === 0 || l.estado === 'cerrado';
  const evaluado = terminado || edadHoy >= desdeDia;

  const alimentoLb = (Number(l.resumen.alimento_kg) || 0) * LB_POR_KG;
  const ca = alimentoLb > 0 && pesoTotal > 0 ? r2(alimentoLb / pesoTotal) : null;
  const mort = l.resumen.mortalidad_pct;
  const ultimaSalida = [x?.pie_ultima, x?.mat_ultima].filter(Boolean).sort().pop() || hoy;
  const edadFinal = actuales > 0 ? edadHoy : edadEn(ultimaSalida);
  const viabilidad = l.aves ? ((l.aves - l.resumen.bajas) / l.aves) * 100 : 0;
  const iep = ca && pesoProm && edadFinal > 0 ? Math.round((viabilidad * (pesoProm / LB_POR_KG)) / (edadFinal * ca) * 100) : null;

  const precioLb = l.precio_proy_lb != null ? Number(l.precio_proy_lb) : ultimaVenta?.precio ?? null;
  const costoTotal = l.resumen.costo_total;
  const costoLbPie = pesoTotal > 0 ? r2(costoTotal / pesoTotal) : null;
  const costoLbPelado = pesoTotal > 0 ? r2(costoTotal / (pesoTotal * rend)) : null;

  const indicadores = {
    conversion: { valor: ca, semaforo: evaluado ? semaforo(ca, ref.ca_verde, ref.ca_amarilla) : null },
    mortalidad: { valor: mort, semaforo: semaforo(mort, ref.mortalidad_lote_pct, ref.mortalidad_regular_pct) },
    costo_lb: {
      pie: costoLbPie, pelado: costoLbPelado,
      // Contra el precio de venta: bien si deja al menos un 15 % de margen
      semaforo: evaluado && costoLbPie != null && precioLb ? (costoLbPie <= precioLb * 0.85 ? 'verde' : costoLbPie <= precioLb ? 'amarillo' : 'rojo') : null
    },
    iep: { valor: iep, semaforo: evaluado ? semaforo(iep, ref.iep_verde, ref.iep_amarillo, false) : null }
  };

  // Proyección: las aves vivas, vendidas en pie hoy, en 3 o en 7 días (o desde el día de venta)
  let proyeccion = null;
  if (l.tipo === 'engorde' && l.estado === 'activo' && actuales > 0 && pesoHoy) {
    const aliKgLote = x?.alimento_kg > 0 && x?.alimento_monto > 0 ? x.alimento_monto / x.alimento_kg : null;
    const aliKg = aliKgLote ?? precioAliKgDueno ?? null;
    const precioAliLb = aliKg != null ? aliKg / LB_POR_KG : null;
    const caTemprana = ca && !evaluado ? ca : ref.ca_verde;
    const inicio = Math.max(0, ref.dias_venta_min - edadHoy);
    const escenarios = [inicio, inicio + 3, inicio + 7].map((dias) => {
      const edadF = edadHoy + dias;
      let alimentoExtra = 0;
      for (let d = edadHoy; d < edadF; d++) {
        const gana = Math.max(0, (pesoA(d + 1) || 0) - (pesoA(d) || 0));
        alimentoExtra += gana * (d >= desdeDia ? ref.ca_final : caTemprana) * actuales;
      }
      const pesoF = pesoA(edadF);
      const lb = r2(actuales * pesoF);
      const venta = precioLb ? r2(lb * precioLb) : null;
      const costoAli = precioAliLb != null ? r2(alimentoExtra * precioAliLb) : (dias === 0 ? 0 : null);
      const costoFinal = costoAli != null ? r2(costoTotal + costoAli) : null;
      const ingresosFinal = venta != null ? r2(l.resumen.ingresos + venta) : null;
      return {
        dias, fecha: sumarDias(hoy, dias), edad: edadF, peso_ave_lb: pesoF, lb, alimento_lb: Math.round(alimentoExtra),
        costo_alimento: costoAli, venta, costo_final: costoFinal, ingresos_final: ingresosFinal,
        utilidad: costoFinal != null && ingresosFinal != null ? r2(ingresosFinal - costoFinal) : null
      };
    });
    const conUtilidad = escenarios.filter(e => e.utilidad != null);
    const mejor = conUtilidad.length ? conUtilidad.reduce((a, b) => (b.utilidad > a.utilidad ? b : a)).dias : null;
    proyeccion = {
      precio_lb: precioLb,
      precio_origen: l.precio_proy_lb != null ? 'lote' : ultimaVenta ? 'ultima_venta' : null,
      ultima_venta: ultimaVenta?.fecha || null,
      precio_alimento_lb: precioAliLb != null ? Math.round(precioAliLb * 10000) / 10000 : null,
      aves: actuales,
      escenarios,
      mejor_dias: mejor,
      falta: [!precioLb ? 'precio' : null, precioAliLb == null ? 'alimento' : null].filter(Boolean)
    };
  }

  return {
    peso: { total_lb: pesoTotal, promedio_lb: pesoProm, hoy_lb: pesoHoy, estimado, base, crecimiento_pct: r2((ratio - 1) * 100) },
    edad_final: edadFinal,
    evaluado, desde_dia: desdeDia,
    indicadores,
    proyeccion
  };
}

/** Indicadores y proyección de varios lotes: Map id_lote → números. */
export async function numerosDeLotes(lotes, ref, tabla) {
  const engorde = lotes.filter(l => l.tipo === 'engorde');
  const d = await datosLotes(engorde);
  const out = new Map();
  for (const l of engorde) {
    const dueno = Number(l.id_propietario);
    out.set(l.id_lote, calcular(l, d.porLote.get(l.id_lote), ref, tabla, d.precioVenta.get(dueno) || null, d.precioAlimento.get(dueno) ?? null));
  }
  return out;
}
