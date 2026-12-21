/**
 * Borra TODO lo del capítulo demo creado con scripts/demo-crear.mjs, incluido lo
 * que se hizo durante la presentación (ventas, compras, movimientos, alquiler,
 * gastos, producción, anuncios, cuotas, notificaciones, sesiones, auditoría).
 *
 *   node scripts/demo-borrar.mjs              → simula: muestra qué se borraría y deshace
 *   node scripts/demo-borrar.mjs --confirmar  → borra de verdad
 *
 * Todo ocurre en UNA transacción. Al final revisa cada columna de la base que
 * guarda un usuario, finca, res, venta o capítulo: si queda alguna referencia a
 * la demo, deshace todo y la muestra. Se detiene antes de borrar si una res demo
 * terminó en manos de un usuario que no es demo.
 */
import pg from 'pg';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const dir = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(dir, '../.env') });

const CAPITULO_DEMO = 'Capítulo Demo';
const DOMINIO_DEMO = '@agroazuero.demo';
const CONFIRMAR = process.argv.includes('--confirmar');

const client = new pg.Client({
  user: process.env.DB_USER, host: process.env.DB_HOST, database: process.env.DB_NAME || process.env.DB_DATABASE || 'postgres',
  password: process.env.DB_PASSWORD, port: parseInt(process.env.DB_PORT || '5432')
});
const q = (t, p) => client.query(t, p);
const ids = async (t, p) => (await q(t, p)).rows.map(r => Number(r.id));

const resumen = [];
async function borrar(etiqueta, sql, params) {
  const r = await q(sql, params);
  if (r.rowCount) resumen.push([etiqueta, r.rowCount]);
}

async function main() {
  await client.connect();
  await q('BEGIN');
  try {
    const C = await ids('SELECT id_capitulo AS id FROM public.capitulo WHERE nombre_capitulo = $1', [CAPITULO_DEMO]);
    const U = await ids(`SELECT "idUsuario" AS id FROM public.usuarios WHERE lower(email) LIKE $1`, ['%' + DOMINIO_DEMO]);
    if (!C.length && !U.length) { console.log('No hay datos demo.'); await q('ROLLBACK'); return; }
    const c = C[0] ?? -1;

    // Los usuarios demo no deben tener roles fuera del capítulo demo
    const fuera = await q('SELECT DISTINCT id_capitulo FROM public.usuario_rol WHERE id_usuario = ANY($1) AND id_capitulo IS DISTINCT FROM $2', [U, c]);
    if (fuera.rowCount) throw new Error(`Un usuario demo tiene roles en otro capítulo (${fuera.rows.map(r => r.id_capitulo).join(', ')}). Revise antes de borrar.`);

    const F = await ids('SELECT id_finca AS id FROM public.fincas WHERE id_propietario = ANY($1) OR id_propietario_legal = ANY($1)', [U]);
    let V = await ids(
      `SELECT id_venta AS id FROM public.ventas WHERE id_vendedor = ANY($1) OR id_comprador = ANY($1) OR creado_por = ANY($1) OR id_finca = ANY($2)`, [U, F]);
    const R = await ids(
      `SELECT id_res AS id FROM public.reses
        WHERE id_propietario = ANY($1) OR creado_por = ANY($1) OR id_finca = ANY($2)
           OR id_res IN (SELECT id_res FROM public.venta_reses WHERE id_venta = ANY($3) OR id_propietario_anterior = ANY($1))
           OR id_res IN (SELECT id_res FROM public.res_estadias WHERE id_propietario = ANY($1) OR id_finca = ANY($2))`, [U, F, V]);
    V = await ids(`SELECT id_venta AS id FROM public.ventas WHERE id_venta = ANY($1)
                   UNION SELECT id_venta FROM public.venta_reses WHERE id_res = ANY($2)`, [V, R]);

    // Seguridad: una res demo que hoy es de alguien que no es demo (p. ej. vendida a un asociado real)
    const ajenas = await q(
      `SELECT r.id_res, r.arete, u.email FROM public.reses r LEFT JOIN public.usuarios u ON u."idUsuario" = r.id_propietario
        WHERE r.id_res = ANY($1) AND r.id_propietario IS NOT NULL AND NOT (r.id_propietario = ANY($2))`, [R, U]);
    if (ajenas.rowCount) {
      console.table(ajenas.rows);
      throw new Error('Estas reses de la demo son hoy de usuarios reales. No se borra nada: revíselas primero.');
    }
    const ventasAjenas = await q(
      `SELECT id_venta, id_vendedor, id_comprador FROM public.ventas WHERE id_venta = ANY($1)
          AND ((id_vendedor IS NOT NULL AND NOT (id_vendedor = ANY($2))) OR (id_comprador IS NOT NULL AND NOT (id_comprador = ANY($2))))`, [V, U]);
    if (ventasAjenas.rowCount) {
      console.table(ventasAjenas.rows);
      throw new Error('Hay ventas entre la demo y usuarios reales. No se borra nada: revíselas primero.');
    }

    const FP = await ids('SELECT id FROM public.finca_productos WHERE finca_id = ANY($1)', [F]);
    const M = await ids(
      `SELECT id_movimiento AS id FROM public.movimientos_hato WHERE id_finca_origen = ANY($1) OR id_finca_destino = ANY($1) OR creado_por = ANY($2)
       UNION SELECT id_movimiento FROM public.movimiento_reses WHERE id_res = ANY($3)`, [F, U, R]);
    const GC = await ids('SELECT id_compra AS id FROM public.gastos_compartidos WHERE creado_por = ANY($1) OR id_movimiento = ANY($2)', [U, M]);
    const AC = await ids(
      `SELECT id_cobro AS id FROM public.alquiler_cobros
        WHERE id_finca = ANY($1) OR id_arrendatario = ANY($2) OR id_arrendador = ANY($2) OR creado_por = ANY($2)`, [F, U]);
    const AN = await ids('SELECT id FROM public.anuncios WHERE creado_por = ANY($1) OR id_capitulo = $2', [U, c]);
    const desde = (await q('SELECT MIN(fecha_creacion) AS d FROM public.usuarios WHERE "idUsuario" = ANY($1)', [U])).rows[0].d;
    const nombres = (await q(`SELECT TRIM(nombre || ' ' || COALESCE(apellidos, '')) AS n FROM public.usuarios WHERE "idUsuario" = ANY($1)`, [U])).rows.map(r => '%' + r.n + '%');

    console.log(`Capítulo demo: ${C.join(', ') || '—'} · usuarios ${U.length} · fincas ${F.length} · reses ${R.length} · ventas ${V.length} · movimientos ${M.length}`);

    // --- Movimiento de ganado, ventas, gastos, alquiler
    await borrar('produccion_entregas', 'DELETE FROM public.produccion_entregas WHERE id_venta = ANY($1) OR id_finca_producto = ANY($2) OR creado_por = ANY($3)', [V, FP, U]);
    await borrar('venta_productos', 'DELETE FROM public.venta_productos WHERE id_venta = ANY($1) OR id_finca_producto = ANY($2)', [V, FP]);
    await borrar('ventas (+ venta_reses)', 'DELETE FROM public.ventas WHERE id_venta = ANY($1)', [V]);
    await borrar('res_gastos', `DELETE FROM public.res_gastos WHERE id_res = ANY($1) OR id_propietario = ANY($2) OR creado_por = ANY($2)
                                 OR id_cobro_alquiler = ANY($3) OR id_compra = ANY($4)`, [R, U, AC, GC]);
    await borrar('gastos_compartidos', 'DELETE FROM public.gastos_compartidos WHERE id_compra = ANY($1)', [GC]);
    await borrar('alquiler_cobros', 'DELETE FROM public.alquiler_cobros WHERE id_cobro = ANY($1)', [AC]);
    await borrar('movimientos_hato (+ movimiento_reses)', 'DELETE FROM public.movimientos_hato WHERE id_movimiento = ANY($1)', [M]);
    await borrar('reses (+ estadías)', 'DELETE FROM public.reses WHERE id_res = ANY($1)', [R]);
    await borrar('res_estadias', 'DELETE FROM public.res_estadias WHERE id_propietario = ANY($1) OR id_finca = ANY($2)', [U, F]);

    // --- Fincas y lo que cuelga de ellas
    await borrar('potrero_ocupaciones', 'DELETE FROM public.potrero_ocupaciones WHERE creado_por = ANY($1) OR id_potrero IN (SELECT id_potrero FROM public.potreros WHERE id_finca = ANY($2))', [U, F]);
    await borrar('finca_fenomenos', 'DELETE FROM public.finca_fenomenos WHERE id_finca = ANY($1)', [F]);
    for (const t of ['produccion_registros', 'produccion_salidas']) {
      await borrar(t, `DELETE FROM public.${t} WHERE id_finca_producto = ANY($1) OR creado_por = ANY($2)`, [FP, U]);
    }
    await borrar('produccion_gastos', 'DELETE FROM public.produccion_gastos WHERE creado_por = ANY($1) OR id_ciclo IN (SELECT id_ciclo FROM public.produccion_ciclos WHERE id_finca_producto = ANY($2))', [U, FP]);
    await borrar('produccion_ciclos', 'DELETE FROM public.produccion_ciclos WHERE id_finca_producto = ANY($1) OR creado_por = ANY($2)', [FP, U]);
    // Mis Cerdos: los lotes arrastran gastos, ventas, bajas, pesajes y aplicaciones; luego los corrales
    if ((await q("SELECT to_regclass('public.cerdos_lotes') AS t")).rows[0].t) {
      if ((await q("SELECT to_regclass('public.avisos_cerdos') AS t")).rows[0].t) {
        await borrar('avisos_cerdos', 'DELETE FROM public.avisos_cerdos WHERE id_lote IN (SELECT id_lote FROM public.cerdos_lotes WHERE id_propietario = ANY($1) OR id_finca = ANY($2))', [U, F]);
      }
      await borrar('cerdos_lotes (+ gastos, ventas, bajas, pesajes, aplicaciones)', 'DELETE FROM public.cerdos_lotes WHERE id_propietario = ANY($1) OR id_finca = ANY($2)', [U, F]);
      if ((await q("SELECT to_regclass('public.cerdos_corrales') AS t")).rows[0].t) {
        await borrar('cerdos_corrales', 'DELETE FROM public.cerdos_corrales WHERE id_propietario = ANY($1) OR id_finca = ANY($2)', [U, F]);
      }
    }
    // Mis Aves: los lotes arrastran sus gastos; luego los galpones
    if ((await q("SELECT to_regclass('public.aves_lotes') AS t")).rows[0].t) {
      await borrar('aves_lotes (+ gastos)', 'DELETE FROM public.aves_lotes WHERE id_propietario = ANY($1) OR id_finca = ANY($2)', [U, F]);
      await borrar('aves_galpones', 'DELETE FROM public.aves_galpones WHERE id_propietario = ANY($1) OR id_finca = ANY($2)', [U, F]);
    }
    await borrar('fincas (+ potreros, pastos, agua, fotos, tarifas, productos)', 'DELETE FROM public.fincas WHERE id_finca = ANY($1)', [F]);

    // --- Anuncios, cuotas, avisos y cuenta
    await borrar('anuncio_votos', 'DELETE FROM public.anuncio_votos WHERE id_usuario = ANY($1) OR id_anuncio = ANY($2)', [U, AN]);
    await borrar('anuncio_ocultos', 'DELETE FROM public.anuncio_ocultos WHERE id_usuario = ANY($1) OR id_anuncio = ANY($2)', [U, AN]);
    await borrar('moderacion_registros', 'DELETE FROM public.moderacion_registros WHERE id_usuario = ANY($1) OR id_capitulo = $2 OR id_anuncio = ANY($3)', [U, c, AN]);
    await borrar('anuncios', 'DELETE FROM public.anuncios WHERE id = ANY($1)', [AN]);
    await borrar('anuncio_bloqueos', 'DELETE FROM public.anuncio_bloqueos WHERE id_usuario = ANY($1) OR id_capitulo = $2 OR creado_por = ANY($1)', [U, c]);
    await borrar('cuota_pagos', 'DELETE FROM public.cuota_pagos WHERE id_usuario = ANY($1) OR id_capitulo = $2', [U, c]);
    await borrar('cuotas_asociados', 'DELETE FROM public.cuotas_asociados WHERE id_usuario = ANY($1) OR id_capitulo = $2', [U, c]);
    await borrar('cuota_config', 'DELETE FROM public.cuota_config WHERE id_capitulo = $1', [c]);
    await borrar('avisos_cuota', 'DELETE FROM public.avisos_cuota WHERE id_usuario = ANY($1)', [U]);
    await borrar('notificaciones (demo)', 'DELETE FROM public.notificaciones WHERE id_usuario = ANY($1)', [U]);
    // Avisos que recibieron otros usuarios sobre la demo (p. ej. superadmin): mencionan a los asociados demo
    if (nombres.length && desde) {
      await borrar('notificaciones (otros, mencionan la demo)',
        `DELETE FROM public.notificaciones WHERE creado_en >= $1 AND (titulo ILIKE ANY($2) OR mensaje ILIKE ANY($2))`, [desde, nombres]);
    }
    await borrar('dispositivos_push', 'DELETE FROM public.dispositivos_push WHERE id_usuario = ANY($1)', [U]);
    await borrar('enlaces_pdf', 'DELETE FROM public.enlaces_pdf WHERE creado_por = ANY($1)', [U]);
    await borrar('ia_uso', 'DELETE FROM public.ia_uso WHERE id_usuario = ANY($1)', [U]);
    await borrar('junta_directiva_usuario', 'DELETE FROM public.junta_directiva_usuario WHERE id_usuario_juridico = ANY($1)', [U]);
    await borrar('auditoria_seguridad', 'DELETE FROM security.auditoria_seguridad WHERE id_usuario = ANY($1)', [U]);
    await borrar('sesiones', 'DELETE FROM public.sesiones WHERE id_usuario = ANY($1) OR id_capitulo = $2', [U, c]);
    await borrar('usuario_rol', 'DELETE FROM public.usuario_rol WHERE id_usuario = ANY($1) OR id_capitulo = $2', [U, c]);
    await borrar('capitulo_parametros', 'DELETE FROM public.capitulo_parametros WHERE id_capitulo = $1', [c]);
    await q('UPDATE public.usuarios SET rep_legal = NULL WHERE rep_legal = ANY($1)', [U]);
    await borrar('usuarios (+ consentimientos, direcciones)', 'DELETE FROM public.usuarios WHERE "idUsuario" = ANY($1)', [U]);
    await borrar('capitulo', 'DELETE FROM public.capitulo WHERE id_capitulo = $1', [c]);

    // --- Verificación: ninguna columna de la base apunta a algo de la demo
    const grupos = [
      ['usuario', U, /(usuario|propietario|creado_por|vendedor|comprador|arrendatario|arrendador|actualizado_por|anulado_por|revisado_por|levantado_por|desactivado_por|publicado_por|rep_legal)/i],
      ['finca', F, /^(id_finca|finca_id|id_finca_origen|id_finca_destino)$/i],
      ['res', R, /^(id_res|id_madre|id_padre)$/i],
      ['venta', V, /^id_venta$/i],
      ['capitulo', C, /^id_capitulo$/i]
    ];
    const cols = (await q(
      `SELECT table_schema s, table_name t, column_name col FROM information_schema.columns c
        JOIN information_schema.tables tb USING (table_schema, table_name)
       WHERE table_schema IN ('public', 'security') AND tb.table_type = 'BASE TABLE'
         AND data_type IN ('integer', 'bigint', 'smallint', 'numeric')
         AND table_name NOT IN ('agro_usuarios')`)).rows;
    const restos = [];
    for (const [tipo, lista, patron] of grupos) {
      if (!lista.length) continue;
      for (const { s, t, col } of cols.filter(x => patron.test(x.col))) {
        const n = (await q(`SELECT COUNT(*)::int n FROM "${s}"."${t}" WHERE "${col}" = ANY($1)`, [lista])).rows[0].n;
        if (n) restos.push({ tabla: `${s}.${t}`, columna: col, apunta_a: tipo, filas: n });
      }
    }

    console.table(resumen.map(([tabla, filas]) => ({ tabla, filas })));
    if (restos.length) {
      console.table(restos);
      throw new Error('Quedarían referencias a la demo: no se borró nada.');
    }
    console.log('Verificación: ninguna tabla queda apuntando a la demo.');

    if (CONFIRMAR) {
      await q('COMMIT');
      console.log('Demo borrada.');
    } else {
      await q('ROLLBACK');
      console.log('Simulación: no se borró nada. Para borrar de verdad: node scripts/demo-borrar.mjs --confirmar');
    }
  } catch (e) {
    await q('ROLLBACK');
    throw e;
  }
}

main().catch(e => { console.error('Error:', e.message); process.exitCode = 1; }).finally(() => client.end());
