/**
 * Reparto exacto de un monto entre varias partes según sus pesos relativos.
 * Trabaja en centavos (o centésimas) y asigna lo que sobra del redondeo a las
 * partes con mayor fracción (método del mayor residuo): la suma siempre da el total.
 */
export function repartirExacto(total, pesos) {
  const unidades = Math.round(Number(total) * 100);
  const sumaPesos = pesos.reduce((s, p) => s + p, 0);
  if (!pesos.length || sumaPesos <= 0) return pesos.map(() => 0);
  const crudos = pesos.map(p => (unidades * p) / sumaPesos);
  const base = crudos.map(Math.floor);
  let sobra = unidades - base.reduce((s, b) => s + b, 0);
  const orden = crudos
    .map((c, i) => ({ i, fraccion: c - Math.floor(c) }))
    .sort((a, b) => b.fraccion - a.fraccion || a.i - b.i);
  for (let k = 0; sobra > 0; k = (k + 1) % orden.length, sobra--) base[orden[k].i]++;
  return base.map(u => u / 100);
}

export const KG_POR_DEFECTO = 350;   // peso supuesto de una res sin peso registrado
export const KG_POR_UA = 450;        // 1 unidad animal = 450 kg

export const METODOS_REPARTO = ['iguales', 'peso', 'ua'];

/**
 * Calcula el reparto de una compra entre reses ({ id_res, peso_actual }).
 *  - iguales: misma parte por cabeza.
 *  - peso: proporcional al peso registrado (todas deben tener peso).
 *  - ua: unidades animales; las reses sin peso cuentan como 350 kg.
 * Devuelve { error } o { filas: [{ id_res, peso, factor, monto, cantidad }] }.
 */
export function calcularReparto(reses, { metodo, monto, cantidad }) {
  if (!METODOS_REPARTO.includes(metodo)) return { error: 'Forma de reparto inválida.' };
  if (!reses.length) return { error: 'Seleccione al menos una res.' };
  let factores;
  if (metodo === 'iguales') {
    factores = reses.map(() => 1);
  } else if (metodo === 'peso') {
    const sinPeso = reses.filter(r => !(Number(r.peso_actual) > 0));
    if (sinPeso.length) {
      const nombres = sinPeso.slice(0, 5).map(r => r.arete || r.nombre || `#${r.id_res}`).join(', ');
      return { error: `Para repartir por peso todas las reses deben tener peso. Sin peso: ${nombres}${sinPeso.length > 5 ? '…' : ''}. Use "por unidad animal" o registre el peso.` };
    }
    factores = reses.map(r => Number(r.peso_actual));
  } else {
    factores = reses.map(r => (Number(r.peso_actual) > 0 ? Number(r.peso_actual) : KG_POR_DEFECTO) / KG_POR_UA);
  }
  const montos = repartirExacto(monto, factores);
  const cantidades = cantidad != null && Number(cantidad) > 0 ? repartirExacto(cantidad, factores) : null;
  return {
    filas: reses.map((r, i) => ({
      id_res: Number(r.id_res),
      arete: r.arete || null,
      nombre: r.nombre || null,
      nombre_finca: r.nombre_finca || null,
      peso: Number(r.peso_actual) > 0 ? Number(r.peso_actual) : null,
      factor: Math.round(factores[i] * 1000) / 1000,
      monto: montos[i],
      cantidad: cantidades ? cantidades[i] : null
    }))
  };
}
