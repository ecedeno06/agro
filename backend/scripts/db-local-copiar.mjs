// Copia la base de datos de producción (Supabase) a una base LOCAL para
// probar ramas sin tocar producción.
//
//   node scripts/db-local-copiar.mjs --confirmar            respaldo nuevo + restaurar
//   node scripts/db-local-copiar.mjs --confirmar --sin-respaldo   restaura el último respaldo
//
// - Lee producción de backend/.env y la base local de backend/.env.local.
// - En producción solo LEE (pg_dump). Nunca escribe allí.
// - La base local (DB_NAME de .env.local) se BORRA y se vuelve a crear.
// - El respaldo queda en C:\proyectos\agro-db-local (fuera del repositorio:
//   tiene datos personales de los asociados; no lo suba a ningún lado).
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const dotenv = require('dotenv');
const dir = path.dirname(fileURLToPath(import.meta.url));
const raiz = path.resolve(dir, '..');

const PG_BIN = process.env.PG_BIN || 'C:/Program Files/PostgreSQL/18/bin';
const CARPETA = process.env.DB_LOCAL_CARPETA || 'C:/proyectos/agro-db-local';
const RESPALDO = path.join(CARPETA, 'agro-prod.dump');
const args = process.argv.slice(2);

if (!args.includes('--confirmar')) {
  console.log('Esto BORRA la base local y la vuelve a crear con una copia de producción.');
  console.log('Repita con --confirmar para hacerlo.');
  process.exit(1);
}

const fEnvLocal = path.join(raiz, '.env.local');
if (!existsSync(fEnvLocal)) { console.error('Falta backend/.env.local'); process.exit(1); }
const prod = dotenv.parse(readFileSync(path.join(raiz, '.env')));
const local = dotenv.parse(readFileSync(fEnvLocal));

// Seguridad: la base que se borra tiene que ser local.
if (!['localhost', '127.0.0.1', '::1'].includes(local.DB_HOST)) {
  console.error(`DB_HOST de .env.local es "${local.DB_HOST}": solo se permite localhost.`);
  process.exit(1);
}
if (!local.DB_PASSWORD || local.DB_PASSWORD.startsWith('ESCRIBA_AQUI')) {
  console.error('Escriba la clave de su PostgreSQL local en DB_PASSWORD de backend/.env.local');
  process.exit(1);
}
const BASE = local.DB_NAME || 'agro_local';
if (!/^[a-z0-9_]+$/.test(BASE) || BASE === 'postgres') {
  console.error(`DB_NAME local no válido: ${BASE}`);
  process.exit(1);
}

function correr(exe, argumentos, clave, extraEnv = {}) {
  const r = spawnSync(path.join(PG_BIN, exe), argumentos, {
    env: { ...process.env, PGPASSWORD: clave, ...extraEnv },
    encoding: 'utf8',
  });
  if (r.error) throw r.error;
  return r;
}
const conLocal = ['-h', local.DB_HOST, '-p', local.DB_PORT || '5432', '-U', local.DB_USER || 'postgres'];
function sqlLocal(base, sql) {
  const r = correr('psql.exe', [...conLocal, '-d', base, '-v', 'ON_ERROR_STOP=1', '-q', '-c', sql], local.DB_PASSWORD);
  if (r.status !== 0) { console.error(r.stderr); process.exit(1); }
}

// 1. Respaldo de producción (solo lectura). Puerto 5432 del pooler = modo sesión.
if (!args.includes('--sin-respaldo')) {
  mkdirSync(CARPETA, { recursive: true });
  console.log('1/3 Respaldo de producción (solo lectura)…');
  const r = correr('pg_dump.exe', [
    '-h', prod.DB_HOST, '-p', '5432', '-U', prod.DB_USER, '-d', prod.DB_NAME || 'postgres',
    '-n', 'public', '-n', 'security', '--no-owner', '--no-privileges', '-Fc', '-f', RESPALDO,
  ], prod.DB_PASSWORD, { PGSSLMODE: 'require' });
  if (r.status !== 0) { console.error(r.stderr); process.exit(1); }
} else if (!existsSync(RESPALDO)) {
  console.error(`No hay respaldo en ${RESPALDO}`); process.exit(1);
}

// 2. Base local nueva, con lo que Supabase trae de fábrica.
console.log(`2/3 Creando la base local ${BASE}…`);
sqlLocal('postgres', `DROP DATABASE IF EXISTS ${BASE} WITH (FORCE)`);
sqlLocal('postgres', `CREATE DATABASE ${BASE}`);
sqlLocal(BASE, `
  CREATE SCHEMA IF NOT EXISTS extensions;
  CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
  CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA extensions;
  DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
  END $$;
  ALTER DATABASE ${BASE} SET search_path = public, extensions;
`);

// 3. Restaurar. pg_restore puede avisar de cosas propias de Supabase; se muestran.
console.log('3/3 Restaurando…');
const r = correr('pg_restore.exe', [...conLocal, '-d', BASE, '--no-owner', '--no-privileges', RESPALDO], local.DB_PASSWORD);
const avisos = (r.stderr || '').trim();
if (avisos) console.log(avisos.split('\n').slice(-30).join('\n'));

const n = correr('psql.exe', [...conLocal, '-d', BASE, '-At', '-c',
  `select count(*) from information_schema.tables where table_schema in ('public','security')`], local.DB_PASSWORD);
console.log(`Listo: ${BASE} con ${n.stdout.trim()} tablas. Arranque el backend con npm run dev.`);
