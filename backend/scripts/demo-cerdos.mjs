/**
 * Cerdos de la demo (los usa demo-crear.mjs). Todo es de Juan Pérez y cubre cada flujo de «Mis Cerdos»:
 *  - Corrales: ocupado, apretado (poco espacio en engorde), en limpieza (vacío sanitario) y libre.
 *  - «Engorde Agosto»: compra activa, lista para vender, con pesajes, alimento por etapa, sanidad,
 *    una muerte y una venta parcial en libra en pie con merma (su precio alimenta la proyección).
 *  - «Engorde Noviembre»: compra activa en crecimiento, en días de retiro por un antibiótico.
 *  - «Camada Lola»: nacida en la finca, con nacidos muertos, calendario sanitario y la próxima vacuna.
 *  - «Engorde Julio»: lote cerrado, vendido en canal a crédito, con los números finales.
 * Se borra junto con el resto de la demo (scripts/demo-borrar.mjs).
 */
const LB = 2.20462;
const kg = (lb) => Math.round((lb / LB) * 100) / 100;
const r2 = (n) => Math.round(n * 100) / 100;

export async function crearCerdosDemo(q, idUsuario, fincaRoble, fincaEsperanza) {
  if (!(await q("SELECT to_regclass('public.cerdos_lotes') AS t")).rows[0].t) return null;
  const plan = Object.fromEntries((await q('SELECT id_plan, dia, aplica FROM public.cerdos_sanidad_plan WHERE activo')).rows
    .map(p => [`${p.dia}-${p.aplica}`, p.id_plan]));
  const idPlan = (dia, aplica) => plan[`${dia}-${aplica}`] ?? null;

  // ---------- Corrales ----------
  const corral = async (finca, nombre, m2, notas, vaciado = null) => Number((await q(
    `INSERT INTO public.cerdos_corrales (id_propietario, id_finca, nombre, area_m2, notas, vaciado_en)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id_corral`, [idUsuario, finca, nombre, m2, notas, vaciado])).rows[0].id_corral);
  const c1 = await corral(fincaRoble, 'Corral 1 · Engorde', 12, 'Piso de cemento, 2 chupones');
  const c2 = await corral(fincaRoble, 'Corral 2 · Recría', 20, 'Techo de zinc, comedero de tolva');
  const c3 = await corral(fincaRoble, 'Corral 3 · Engorde', 16, 'Se vació con la venta del 18 de diciembre', '2026-12-18');
  const cm = await corral(fincaRoble, 'Maternidad', 8, 'Con lechonera y bombillo de calor');
  await corral(fincaEsperanza, 'Corral 4', 15, 'Listo para el próximo lote');

  // ---------- Ayudantes ----------
  const lote = async (d) => Number((await q(
    `INSERT INTO public.cerdos_lotes (id_propietario, id_finca, nombre, fecha_compra, cabezas, peso_compra_kg, costo_compra, proveedor, notas,
       creado_por, origen, nacidos_muertos, madre, id_corral, machos, hembras, edad_ingreso_dias, estado)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $1, $10, $11, $12, $13, $14, $15, $16, $17) RETURNING id_lote`,
    [idUsuario, d.finca, d.nombre, d.fecha, d.cabezas, d.pesoLb ? kg(d.pesoLb) : null, d.costo || 0, d.proveedor || null, d.notas || null,
     d.origen || 'compra', d.nacidosMuertos ?? null, d.madre || null, d.corral, d.machos ?? null, d.hembras ?? null, d.edad ?? null, d.estado || 'activo']
  )).rows[0].id_lote);
  const gasto = (idLote, fecha, tipo, monto, descripcion, extra = {}) => q(
    `INSERT INTO public.cerdos_gastos (id_lote, fecha, tipo, descripcion, cantidad, unidad, monto, proveedor, creado_por, alimento_kg, peso_saco_lb, etapa_alimento)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id_gasto`,
    [idLote, fecha, tipo, descripcion, extra.cantidad ?? null, extra.unidad ?? null, monto, extra.proveedor ?? null, idUsuario,
     extra.alimentoKg ?? null, extra.pesoSaco ?? null, extra.etapa ?? null]);
  /** Sacos de alimento: cantidad, libras por saco, precio por saco y etapa. */
  const alimento = (idLote, fecha, sacos, precio, etapa, pesoSaco = 100) => gasto(idLote, fecha, 'alimento', r2(sacos * precio),
    `Alimento de ${etapa}`, { cantidad: sacos, unidad: 'saco', alimentoKg: kg(sacos * pesoSaco), pesoSaco, etapa, proveedor: 'Agroveterinaria Las Tablas' });
  const pesaje = (idLote, fecha, cerdos, promLb, notas = null) => q(
    'INSERT INTO public.cerdos_pesajes (id_lote, fecha, cerdos, peso_total_kg, notas, creado_por) VALUES ($1, $2, $3, $4, $5, $6)',
    [idLote, fecha, cerdos, kg(cerdos * promLb), notas, idUsuario]);
  /** Aplicación sanitaria; si tiene costo, su gasto (como lo hace la pantalla). */
  const aplicacion = async (idLote, d) => {
    let idGasto = null;
    if (d.costo) idGasto = Number((await gasto(idLote, d.fecha, d.tipoGasto || 'medicina', d.costo, `Aplicación: ${d.producto}`)).rows[0].id_gasto);
    await q(
      `INSERT INTO public.cerdos_aplicaciones (id_lote, id_plan, fecha, producto, dosis, cerdos, dias_retiro, responsable, costo, id_gasto, notas, creado_por)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [idLote, d.plan ?? null, d.fecha, d.producto, d.dosis || null, d.cerdos, d.retiro || 0, d.responsable || 'Juan Pérez', d.costo || null, idGasto, d.notas || null, idUsuario]);
  };
  const baja = (idLote, fecha, cabezas, notas) => q(
    `INSERT INTO public.cerdos_bajas (id_lote, fecha, cabezas, motivo, notas, creado_por) VALUES ($1, $2, $3, 'muerte', $4, $5)`,
    [idLote, fecha, cabezas, notas, idUsuario]);
  /** Venta como la registra la pantalla: queda en «Mis Ventas» (tipo cerdos) y en el lote. */
  const venta = async (idLote, finca, d) => {
    const lbCobradas = d.modalidad === 'lb_pie' ? d.pieLb : d.canalLb;
    const bruto = r2(lbCobradas * d.precioLb);
    const precioKg = Math.round(d.precioLb * LB * 10000) / 10000;
    const totalGastos = r2(d.gastos.reduce((s, g) => s + g.monto, 0));
    const neto = r2(bruto - totalGastos);
    const v = await q(
      `INSERT INTO public.ventas
         (tipo, id_finca, fecha, id_vendedor, comprador_tipo, id_comprador, comprador_nombre, comprador_documento, comprador_telefono,
          modalidad, precio_kg, total_reses, total_kg, total_bruto, gastos, total_gastos, total_neto,
          forma_pago, fecha_vencimiento, saldo, guia_movilizacion, notas, creado_por)
       VALUES ('cerdos', $1, $2, $3, 'externo', NULL, $4, $5, $6, 'kg', $7, $8, $9, $10, $11::jsonb, $12, $13, $14, $15, $16, NULL, $17, $3)
       RETURNING id_venta`,
      [finca, d.fecha, idUsuario, d.comprador, d.documento, d.telefono, precioKg, d.cabezas, kg(lbCobradas), bruto, JSON.stringify(d.gastos), totalGastos, neto,
       d.credito ? 'credito' : 'contado', d.credito || null, d.credito ? neto : 0, d.notas || null]);
    await q(
      `INSERT INTO public.cerdos_ventas (id_lote, fecha, cabezas, peso_kg, monto, comprador, notas, creado_por, venta_id, modalidad, precio_kg, gasto, neto,
         precio_lb, peso_canal_kg, peso_salida_kg)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
      [idLote, d.fecha, d.cabezas, kg(d.pieLb), bruto, d.comprador, d.notas || null, idUsuario, v.rows[0].id_venta, d.modalidad, precioKg, totalGastos, neto,
       d.precioLb, d.canalLb ? kg(d.canalLb) : null, d.salidaLb ? kg(d.salidaLb) : null]);
  };

  // ---------- 1. Engorde Agosto: compra activa, lista para vender ----------
  const l1 = await lote({ finca: fincaRoble, nombre: 'Engorde Agosto', fecha: '2026-08-14', cabezas: 20, pesoLb: 1000, costo: 1000,
    proveedor: 'Granja San Isidro', corral: c1, machos: 11, hembras: 9, edad: 60, notas: 'Lechones destetados de 60 días, a B/. 50 cada uno.' });
  await gasto(l1, '2026-08-14', 'transporte', 50, 'Flete de los lechones desde la granja');
  await aplicacion(l1, { plan: idPlan(0, 'compra'), fecha: '2026-08-14', producto: 'Ivermectina + complejo B', dosis: '1 ml por cada 33 kg', cerdos: 20, retiro: 0, costo: 40 });
  await alimento(l1, '2026-08-14', 8, 42, 'inicio');
  await alimento(l1, '2026-08-28', 8, 42, 'inicio');
  await gasto(l1, '2026-09-01', 'mano_obra', 60, 'Ayudante: limpieza y comida (agosto)');
  await pesaje(l1, '2026-09-11', 10, 84);
  await alimento(l1, '2026-09-11', 12, 38, 'crecimiento');
  await baja(l1, '2026-09-20', 1, 'Neumonía. Lo revisó el veterinario.');
  await gasto(l1, '2026-09-20', 'veterinario', 35, 'Visita por tos en el corral');
  await alimento(l1, '2026-09-25', 14, 38, 'crecimiento');
  await gasto(l1, '2026-10-01', 'mano_obra', 60, 'Ayudante (septiembre)');
  await aplicacion(l1, { fecha: '2026-10-01', producto: 'Vacuna contra erisipela', dosis: '2 ml', cerdos: 19, retiro: 21, costo: 60 });
  await gasto(l1, '2026-10-05', 'servicios', 25, 'Agua y luz (septiembre)');
  await pesaje(l1, '2026-10-09', 10, 125);
  await alimento(l1, '2026-10-09', 16, 36, 'engorde');
  await alimento(l1, '2026-10-23', 16, 36, 'engorde');
  await gasto(l1, '2026-11-01', 'mano_obra', 60, 'Ayudante (octubre)');
  await gasto(l1, '2026-11-05', 'servicios', 25, 'Agua y luz (octubre)');
  await pesaje(l1, '2026-11-06', 10, 168);
  await alimento(l1, '2026-11-06', 18, 36, 'engorde');
  await aplicacion(l1, { plan: idPlan(90, 'ambos'), fecha: '2026-11-12', producto: 'Fenbendazol', dosis: 'En el alimento, 3 días', cerdos: 19, retiro: 7, costo: 45 });
  await gasto(l1, '2026-12-01', 'mano_obra', 60, 'Ayudante (noviembre)');
  await pesaje(l1, '2026-12-04', 10, 203);
  await gasto(l1, '2026-12-05', 'servicios', 25, 'Agua y luz (noviembre)');
  await venta(l1, fincaRoble, { fecha: '2026-12-12', cabezas: 6, modalidad: 'lb_pie', pieLb: 1350, salidaLb: 1390, precioLb: 1.30,
    comprador: 'Embutidos Azuero, S.A.', documento: '155-123-456', telefono: '994-0000',
    gastos: [{ concepto: 'Transporte', monto: 60 }], notas: 'Los 6 más pesados. Se pesaron en la finca y otra vez en la planta.' });
  await pesaje(l1, '2026-12-18', 10, 222, 'Los 10 más parejos');

  // ---------- 2. Engorde Noviembre: compra activa, en días de retiro ----------
  const l2 = await lote({ finca: fincaRoble, nombre: 'Engorde Noviembre', fecha: '2026-11-02', cabezas: 15, pesoLb: 675, costo: 870,
    proveedor: 'Granja San Isidro', corral: c2, machos: 8, hembras: 7, edad: 55, notas: 'Pagado por cerdo: B/. 58.' });
  await aplicacion(l2, { plan: idPlan(0, 'compra'), fecha: '2026-11-02', producto: 'Ivermectina + complejo B', dosis: '1 ml por cada 33 kg', cerdos: 15, retiro: 0, costo: 30 });
  await alimento(l2, '2026-11-02', 6, 42, 'inicio');
  await alimento(l2, '2026-11-23', 8, 38, 'crecimiento');
  await pesaje(l2, '2026-11-30', 15, 82, 'Todos');
  await gasto(l2, '2026-12-01', 'mano_obra', 60, 'Ayudante (noviembre)');
  await alimento(l2, '2026-12-07', 8, 38, 'crecimiento');
  await pesaje(l2, '2026-12-14', 10, 101);
  await aplicacion(l2, { fecha: '2026-12-15', producto: 'Oxitetraciclina', dosis: '1 ml por cada 10 kg', cerdos: 3, retiro: 28, costo: 18,
    tipoGasto: 'veterinario', notas: 'Tres cerdos con diarrea. Marcados con pintura azul.' });

  // ---------- 3. Camada Lola: nacida en la finca ----------
  const l3 = await lote({ finca: fincaRoble, nombre: 'Camada Lola', fecha: '2026-12-01', cabezas: 11, origen: 'camada', nacidosMuertos: 1,
    madre: 'Lola', corral: cm, machos: 6, hembras: 5, notas: 'Parto normal. 12 nacidos: 11 vivos.' });
  await aplicacion(l3, { plan: idPlan(2, 'camada'), fecha: '2026-12-03', producto: 'Hierro dextrano', dosis: '1 ml', cerdos: 11, retiro: 0, costo: 12 });
  await baja(l3, '2026-12-05', 1, 'Aplastado por la madre.');
  await aplicacion(l3, { plan: idPlan(7, 'camada'), fecha: '2026-12-08', producto: 'Vacuna Mycoplasma + Circovirus', dosis: '1 ml', cerdos: 10, retiro: 0, costo: 25 });
  await alimento(l3, '2026-12-10', 2, 28, 'preinicio', 50);
  await pesaje(l3, '2026-12-15', 10, 10, 'Toda la camada');

  // ---------- 4. Engorde Julio: lote cerrado, vendido en canal ----------
  const l4 = await lote({ finca: fincaRoble, nombre: 'Engorde Julio', fecha: '2026-07-28', cabezas: 12, pesoLb: 576, costo: 624,
    proveedor: 'Porcinos El Ejido', corral: c3, machos: 6, hembras: 6, edad: 58, estado: 'cerrado', notas: 'Pagado por libra: B/. 1.08.' });
  await gasto(l4, '2026-07-28', 'transporte', 36, 'Flete de los lechones');
  await aplicacion(l4, { plan: idPlan(0, 'compra'), fecha: '2026-07-28', producto: 'Ivermectina + complejo B', dosis: '1 ml por cada 33 kg', cerdos: 12, retiro: 0, costo: 30 });
  await alimento(l4, '2026-07-28', 10, 42, 'inicio');
  await pesaje(l4, '2026-08-25', 10, 80);
  await alimento(l4, '2026-08-25', 10, 38, 'crecimiento');
  await gasto(l4, '2026-09-01', 'mano_obra', 60, 'Ayudante (agosto)');
  await gasto(l4, '2026-09-02', 'veterinario', 30, 'Revisión general');
  await pesaje(l4, '2026-09-22', 10, 118);
  await alimento(l4, '2026-09-22', 10, 38, 'crecimiento');
  await gasto(l4, '2026-10-01', 'mano_obra', 60, 'Ayudante (septiembre)');
  await gasto(l4, '2026-10-05', 'servicios', 25, 'Agua y luz (septiembre)');
  await pesaje(l4, '2026-10-20', 10, 160);
  await alimento(l4, '2026-10-20', 16, 36, 'engorde');
  await aplicacion(l4, { plan: idPlan(90, 'ambos'), fecha: '2026-10-26', producto: 'Fenbendazol', dosis: 'En el alimento, 3 días', cerdos: 12, retiro: 7, costo: 35 });
  await gasto(l4, '2026-11-01', 'mano_obra', 60, 'Ayudante (octubre)');
  await gasto(l4, '2026-11-05', 'servicios', 25, 'Agua y luz (octubre)');
  await pesaje(l4, '2026-11-17', 10, 200);
  await alimento(l4, '2026-11-17', 15, 36, 'engorde');
  await gasto(l4, '2026-12-05', 'servicios', 25, 'Agua y luz (noviembre)');
  await pesaje(l4, '2026-12-15', 12, 238, 'Todos, antes de vender');
  await venta(l4, fincaRoble, { fecha: '2026-12-18', cabezas: 12, modalidad: 'lb_canal', pieLb: 2856, canalLb: 2199, salidaLb: 2935, precioLb: 1.75,
    comprador: 'Carnes del Valle', documento: '8-765-4321', telefono: '6600-1234', credito: '2027-01-17',
    gastos: [{ concepto: 'Transporte', monto: 70 }, { concepto: 'Comisión', monto: 40 }], notas: 'Pago a 30 días. Matadero de Chitré.' });

  return { corrales: 5, lotes: [l1, l2, l3, l4] };
}
