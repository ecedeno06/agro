/**
 * Ocupación automática de potreros a partir de las reses asignadas.
 *
 * Al mover reses (Mover hato, entrega al dueño o asignación de potrero):
 *  - el potrero que recibe reses queda ocupado desde la fecha del movimiento;
 *  - el potrero que queda sin reses activas pasa a descanso desde esa fecha.
 * Después se recalcula el descanso de las fincas involucradas.
 *
 * Todas las funciones reciben `tx` (consulta dentro de una transacción).
 */

/**
 * Si la finca tiene historial en sus potreros, su descanso se calcula solo:
 * con algún potrero ocupado no está en descanso; si no, descansa desde la
 * última salida. Sin historial se respeta la fecha manual.
 */
export async function recalcularDescansoFinca(tx, idFinca) {
  const r = await tx(
    `SELECT COUNT(*) FILTER (WHERE o.fecha_salida IS NULL)::int AS abiertas,
            to_char(MAX(o.fecha_salida), 'YYYY-MM-DD') AS ultima_salida,
            COUNT(o.id)::int AS registros
     FROM public.potreros p JOIN public.potrero_ocupaciones o ON o.id_potrero = p.id_potrero
     WHERE p.id_finca = $1`,
    [idFinca]
  );
  const { abiertas, ultima_salida: ultima, registros } = r.rows[0] || {};
  if (!registros) return;
  await tx('UPDATE public.fincas SET descanso_desde = $2 WHERE id_finca = $1', [idFinca, abiertas > 0 ? null : ultima]);
}

/**
 * Pone al día la ocupación de los potreros indicados según las reses activas
 * que tienen asignadas, con la fecha del movimiento (YYYY-MM-DD).
 */
export async function sincronizarPotreros(tx, idsPotrero, fecha, idUsuario = null) {
  const ids = [...new Set((idsPotrero || []).filter(Boolean).map(Number))];
  if (!ids.length) return;
  const fincas = new Set();
  for (const id of ids) {
    const p = (await tx('SELECT id_finca FROM public.potreros WHERE id_potrero = $1', [id])).rows[0];
    if (!p) continue;
    fincas.add(Number(p.id_finca));
    const n = (await tx(`SELECT COUNT(*)::int AS n FROM public.reses WHERE id_potrero = $1 AND estado = 'activa'`, [id])).rows[0].n;
    const abierta = (await tx(
      `SELECT id, to_char(fecha_entrada, 'YYYY-MM-DD') AS entrada FROM public.potrero_ocupaciones
       WHERE id_potrero = $1 AND fecha_salida IS NULL`,
      [id]
    )).rows[0];
    if (n > 0) {
      if (abierta) {
        await tx('UPDATE public.potrero_ocupaciones SET reses = $2 WHERE id = $1', [abierta.id, n]);
      } else {
        // La entrada no puede quedar antes de la última salida registrada
        const ult = (await tx(
          `SELECT to_char(MAX(fecha_salida), 'YYYY-MM-DD') AS salida FROM public.potrero_ocupaciones WHERE id_potrero = $1`,
          [id]
        )).rows[0]?.salida;
        const entrada = ult && ult > fecha ? ult : fecha;
        await tx(
          'INSERT INTO public.potrero_ocupaciones (id_potrero, fecha_entrada, reses, creado_por) VALUES ($1, $2, $3, $4)',
          [id, entrada, n, idUsuario]
        );
      }
    } else if (abierta) {
      const salida = abierta.entrada > fecha ? abierta.entrada : fecha;
      await tx('UPDATE public.potrero_ocupaciones SET fecha_salida = $2 WHERE id = $1', [abierta.id, salida]);
    }
  }
  for (const idFinca of fincas) await recalcularDescansoFinca(tx, idFinca);
}
