/**
 * Crea un capítulo DEMO aislado para presentaciones:
 *  - «Capítulo Demo» con dos asociados (Juan Pérez y María Gómez, correos @agroazuero.demo)
 *  - 3 fincas con potreros, pasto y agua (una de María «En alquiler» con tarifa)
 *  - ~26 reses repartidas en los potreros
 *  - Cerdos de Juan: 5 corrales y 4 lotes que recorren todos los flujos (ver demo-cerdos.mjs)
 * Los asociados demo solo ven fincas y compradores de su capítulo: ventas,
 * movimientos y alquiler quedan entre ellos y no tocan datos reales.
 *
 * Uso (desde backend):   node scripts/demo-crear.mjs
 * Borrar todo después:   node scripts/demo-borrar.mjs            (solo muestra qué se borraría)
 *                        node scripts/demo-borrar.mjs --confirmar
 */
import pg from 'pg';
import bcrypt from 'bcrypt';
import crypto from 'crypto';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { crearCerdosDemo } from './demo-cerdos.mjs';

const dir = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(dir, '../.env') });

export const CAPITULO_DEMO = 'Capítulo Demo';
export const DOMINIO_DEMO = '@agroazuero.demo';

const client = new pg.Client({
  user: process.env.DB_USER, host: process.env.DB_HOST, database: process.env.DB_NAME || process.env.DB_DATABASE || 'postgres',
  password: process.env.DB_PASSWORD, port: parseInt(process.env.DB_PORT || '5432')
});

/** Rectángulo GeoJSON alrededor de un centro (lat, lng), lados en metros. */
function rect(lat, lng, anchoM, altoM) {
  const dLat = altoM / 2 / 111320;
  const dLng = anchoM / 2 / (111320 * Math.cos(lat * Math.PI / 180));
  const r = (n) => Math.round(n * 1e7) / 1e7;
  return {
    type: 'Polygon',
    coordinates: [[[r(lng - dLng), r(lat - dLat)], [r(lng + dLng), r(lat - dLat)], [r(lng + dLng), r(lat + dLat)], [r(lng - dLng), r(lat + dLat)], [r(lng - dLng), r(lat - dLat)]]]
  };
}

/** Divide la finca (ancho×alto) en franjas verticales: una por potrero. */
function franjas(lat, lng, anchoM, altoM, n) {
  const w = anchoM / n;
  const metroLng = 1 / (111320 * Math.cos(lat * Math.PI / 180));
  return Array.from({ length: n }, (_, i) => ({
    poligono: rect(lat, lng + (-anchoM / 2 + w * (i + 0.5)) * metroLng, w - 8, altoM - 8),
    ha: Math.round(((w - 8) * (altoM - 8)) / 100) / 100
  }));
}

const FINCAS = [
  {
    dueno: 'juan', nombre: 'Finca El Roble', lat: 7.7705, lng: -80.3010, ancho: 700, alto: 520, estado: 'En producción',
    corregimiento: 'La Palma', clima: 'Cálido de Sabana',
    potreros: [['Potrero La Loma', 2, '#4caf50'], ['Potrero El Mango', 4, '#8bc34a'], ['Potrero La Quebrada', 6, '#cddc39']]
  },
  {
    dueno: 'juan', nombre: 'Finca La Esperanza', lat: 7.7880, lng: -80.2650, ancho: 520, alto: 480, estado: 'En producción',
    corregimiento: 'El Cocal', clima: 'Cálido de Sabana',
    potreros: [['Potrero Norte', 1, '#009688'], ['Potrero Sur', 5, '#26a69a']]
  },
  {
    dueno: 'maria', nombre: 'Finca Los Mangos', lat: 7.7560, lng: -80.2520, ancho: 600, alto: 500, estado: 'En alquiler',
    corregimiento: 'San José', clima: 'Tropical Seco',
    potreros: [['Potrero Grande', 2, '#ff9800'], ['Potrero Chico', 7, '#ffb74d']],
    tarifa: { modalidad: 'cabeza_mes', precio: 12 }
  }
];

// [arete, nombre, sexo, raza, categoria, proposito, peso, nacimiento, finca, potrero(índice), origen, precio_compra]
const RESES = [
  ['DEMO-001', 'Canela', 'H', 1, 'vaca', 'carne', 450, '2020-03-10', 0, 0, 'nacida'],
  ['DEMO-002', 'Lucera', 'H', 1, 'vaca', 'carne', 470, '2019-11-02', 0, 0, 'nacida'],
  ['DEMO-003', 'Paloma', 'H', 3, 'vaca', 'doble', 430, '2020-06-21', 0, 0, 'comprada', 650],
  ['DEMO-004', 'Mariposa', 'H', 1, 'vaca', 'carne', 455, '2021-01-15', 0, 0, 'nacida'],
  ['DEMO-005', 'Bonita', 'H', 2, 'vaca', 'carne', 440, '2020-09-30', 0, 0, 'nacida'],
  ['DEMO-006', 'Tormenta', 'M', 1, 'toro', 'reproduccion', 720, '2018-05-04', 0, 1, 'comprada', 1400],
  ['DEMO-007', 'Pinta', 'H', 1, 'novilla', 'carne', 320, '2023-02-11', 0, 1, 'nacida'],
  ['DEMO-008', 'Estrella', 'H', 2, 'novilla', 'carne', 305, '2023-04-19', 0, 1, 'nacida'],
  ['DEMO-009', 'Morena', 'H', 1, 'novilla', 'carne', 298, '2023-06-01', 0, 1, 'nacida'],
  ['DEMO-010', null, 'M', 1, 'novillo', 'carne', 380, '2022-12-08', 0, 2, 'nacida'],
  ['DEMO-011', null, 'M', 2, 'novillo', 'carne', 395, '2022-10-14', 0, 2, 'nacida'],
  ['DEMO-012', null, 'M', 1, 'novillo', 'carne', 410, '2022-08-27', 0, 2, 'comprada', 780],
  ['DEMO-013', null, 'M', 5, 'novillo', 'carne', 402, '2022-09-03', 0, 2, 'nacida'],
  ['DEMO-014', 'Chispa', 'H', 1, 'ternera', 'carne', 160, '2026-04-02', 0, 0, 'nacida'],
  ['DEMO-015', 'Rayo', 'M', 1, 'ternero', 'carne', 175, '2026-03-18', 0, 0, 'nacida'],
  ['DEMO-016', 'Nube', 'H', 8, 'vaca', 'leche', 520, '2019-07-07', 1, 0, 'comprada', 900],
  ['DEMO-017', 'Luna', 'H', 3, 'vaca', 'leche', 480, '2020-02-23', 1, 0, 'nacida'],
  ['DEMO-018', 'Perla', 'H', 8, 'vaca', 'leche', 505, '2021-05-12', 1, 0, 'nacida'],
  ['DEMO-019', null, 'M', 1, 'novillo', 'carne', 360, '2023-01-30', 1, 1, 'nacida'],
  ['DEMO-020', null, 'M', 1, 'novillo', 'carne', 372, '2023-01-05', 1, 1, 'nacida'],
  ['DEMO-021', 'Reina', 'H', 1, 'vaca', 'carne', 462, '2019-12-12', 2, 0, 'nacida'],
  ['DEMO-022', 'Flor', 'H', 6, 'vaca', 'doble', 490, '2020-08-08', 2, 0, 'comprada', 820],
  ['DEMO-023', 'Gitana', 'H', 1, 'novilla', 'carne', 315, '2023-03-03', 2, 0, 'nacida'],
  ['DEMO-024', 'Sultán', 'M', 7, 'toro', 'reproduccion', 690, '2019-02-14', 2, 1, 'comprada', 1600],
  ['DEMO-025', null, 'M', 1, 'novillo', 'carne', 388, '2022-11-11', 2, 1, 'nacida'],
  ['DEMO-026', 'Cielo', 'H', 1, 'ternera', 'carne', 150, '2026-05-09', 2, 0, 'nacida']
];

const FECHA_INGRESO = '2026-09-01';

async function main() {
  await client.connect();
  const q = (t, p) => client.query(t, p);

  const ya = await q('SELECT id_capitulo FROM public.capitulo WHERE nombre_capitulo = $1', [CAPITULO_DEMO]);
  if (ya.rowCount) {
    console.log(`Ya existe «${CAPITULO_DEMO}» (#${ya.rows[0].id_capitulo}). Bórrelo primero con: node scripts/demo-borrar.mjs --confirmar`);
    return;
  }

  const rol = (await q(`SELECT idrol, codigo, exige_2fa FROM public.catalogo_rol WHERE descripcion = 'Asociado' AND id_capitulo IS NULL AND activo LIMIT 1`)).rows[0];
  if (!rol) throw new Error('No se encontró el rol «Asociado».');
  const pais = (await q(`SELECT id_pais FROM public.capitulo WHERE id_pais IS NOT NULL ORDER BY id_capitulo LIMIT 1`)).rows[0]?.id_pais;

  const clave = 'Demo-' + crypto.randomBytes(3).toString('hex');
  const hash = await bcrypt.hash(clave, 10);

  await q('BEGIN');
  try {
    const idCap = Number((await q(
      `INSERT INTO public.capitulo (nombre_capitulo, fecha_registro, activo, notas, id_pais)
       VALUES ($1, to_char(CURRENT_DATE, 'YYYY-MM-DD'), true, 'Datos de demostración. Se borra con scripts/demo-borrar.mjs', $2)
       RETURNING id_capitulo`,
      [CAPITULO_DEMO, pais ?? null]
    )).rows[0].id_capitulo);
    // Solo aviso de privacidad al entrar (sin firma de términos): la demo arranca más rápido
    await q(`INSERT INTO public.capitulo_parametros (id_capitulo, clave, valor) VALUES ($1, 'terminos_activos', 'false')`, [idCap]);

    const usuarios = {};
    for (const [k, nombre, apellidos, tel, dni] of [
      ['juan', 'Juan', 'Pérez', '6000-0001', '7-000-0001'],
      ['maria', 'María', 'Gómez', '6000-0002', '7-000-0002']
    ]) {
      const email = `${k}${DOMINIO_DEMO}`;
      const u = await q(
        `INSERT INTO public.usuarios (nombre, apellidos, email, password, telefono, rol, tipo_persona, dni, activo, debe_cambiar_password)
         VALUES ($1, $2, $3, $4, $5, $6, 'natural', $7, true, false) RETURNING "idUsuario" AS id`,
        [nombre, apellidos, email, hash, tel, rol.codigo, dni]
      );
      usuarios[k] = { id: Number(u.rows[0].id), email, nombre: `${nombre} ${apellidos}` };
      await q(
        `INSERT INTO public.usuario_rol (id_capitulo, id_usuario, id_rol, fecha_creacion, expira, activo)
         VALUES ($1, $2, $3, CURRENT_DATE, false, true)`,
        [idCap, usuarios[k].id, rol.idrol]
      );
    }

    const fincas = [];
    for (const f of FINCAS) {
      const dueno = usuarios[f.dueno].id;
      const ha = Math.round((f.ancho * f.alto) / 100) / 100;
      const r = await q(
        `INSERT INTO public.fincas (id_propietario, id_propietario_legal, tamano, ubicacion_mapa, estado, area_terreno, clima,
           id_pais, id_privincia, id_distrito, id_corregimiento, mapa_logitud, mapa_latitud, nombre_finca, notas)
         VALUES ($1, $1, $2, $3::json, $4, $5, $6, 'PA', 'Los Santos', 'Las Tablas', $7, $8, $9, $10, 'Finca de demostración')
         RETURNING id_finca`,
        [dueno, ha, JSON.stringify(rect(f.lat, f.lng, f.ancho, f.alto)), f.estado, Math.round(f.ancho * f.alto), f.clima,
          f.corregimiento, f.lng, f.lat, f.nombre]
      );
      const idFinca = Number(r.rows[0].id_finca);
      const partes = franjas(f.lat, f.lng, f.ancho, f.alto, f.potreros.length);
      const potreros = [];
      for (let i = 0; i < f.potreros.length; i++) {
        const [nombre, pasto, color] = f.potreros[i];
        const p = await q(
          `INSERT INTO public.potreros (id_finca, nombre, id_pasto, hectareas, poligono, color, estado)
           VALUES ($1, $2, $3, $4, $5::json, $6, 'En producción') RETURNING id_potrero`,
          [idFinca, nombre, pasto, partes[i].ha, JSON.stringify(partes[i].poligono), color]
        );
        potreros.push(Number(p.rows[0].id_potrero));
        await q('INSERT INTO public.finca_pastos (id_finca, id_pasto, hectareas) VALUES ($1, $2, $3)', [idFinca, pasto, partes[i].ha]);
      }
      await q(
        `INSERT INTO public.finca_fuentes_hidricas (id_finca, tipo, nombre, permanente, latitud, longitud)
         VALUES ($1, 'quebrada', 'Quebrada demo', true, $2, $3)`,
        [idFinca, f.lat, f.lng]
      );
      if (f.tarifa) {
        await q(
          `INSERT INTO public.alquiler_tarifas (id_finca, activo, modalidad, precio, actualizado_por) VALUES ($1, true, $2, $3, $4)`,
          [idFinca, f.tarifa.modalidad, f.tarifa.precio, dueno]
        );
      }
      fincas.push({ id: idFinca, dueno, potreros, nombre: f.nombre });
    }

    for (const [arete, nombre, sexo, raza, categoria, proposito, peso, nac, fi, pi, origen, precio] of RESES) {
      const f = fincas[fi];
      await q(
        `INSERT INTO public.reses (id_finca, id_potrero, arete, nombre, sexo, id_raza, fecha_nacimiento, categoria, proposito,
           peso_actual, origen, precio_compra, fecha_ingreso, estado, creado_por, id_propietario, notas)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, 'activa', $14, $14, 'Res de demostración')`,
        [f.id, f.potreros[pi], arete, nombre, sexo, raza, nac, categoria, proposito, peso, origen, precio ?? null, FECHA_INGRESO, f.dueno]
      );
    }

    const cerdos = await crearCerdosDemo(q, usuarios.juan.id, fincas[0].id, fincas[1].id);

    if (process.argv.includes('--probar')) { await q('ROLLBACK'); console.log('Prueba: todo se creó bien y se deshizo (no quedó nada).', cerdos); return; }
    await q('COMMIT');
    console.log(`\nListo: «${CAPITULO_DEMO}» #${idCap}`);
    for (const u of Object.values(usuarios)) console.log(`  ${u.nombre.padEnd(14)} ${u.email}`);
    console.log(`  Contraseña de ambos: ${clave}`);
    for (const f of fincas) console.log(`  ${f.nombre} (#${f.id}): ${RESES.filter(r => fincas[r[8]] === f).length} reses, ${f.potreros.length} potreros`);
    if (cerdos) console.log(`  Cerdos de Juan: ${cerdos.corrales} corrales, ${cerdos.lotes.length} lotes`);
    if (rol.exige_2fa) console.log('  Aviso: el rol Asociado exige verificación en dos pasos.');
  } catch (e) {
    await q('ROLLBACK');
    throw e;
  }
}

main().catch(e => { console.error('Error:', e.message); process.exitCode = 1; }).finally(() => client.end());
