// Genera public/guia/guia.json con los pasos de la Guía del asociado (fuente: src/app/core/guia/guia-pasos.ts).
// Corre solo antes de cada "npm run build" (prebuild). Lo usa el servidor para el asistente de la guía
// (la app del teléfono pregunta y el servidor busca aquí los pasos relacionados).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fuente = fs.readFileSync(path.join(raiz, 'src/app/core/guia/guia-pasos.ts'), 'utf8');
const js = ts.transpileModule(fuente, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 } }).outputText;
const tmp = path.join(raiz, 'scripts', '.guia-pasos.tmp.mjs');
fs.writeFileSync(tmp, js);
try {
  const { TODOS_LOS_PASOS } = await import(pathToFileURL(tmp).href + '?t=' + Date.now());
  const pasos = TODOS_LOS_PASOS.map(p => ({ id: p.id, titulo: p.titulo, resumen: p.resumen, pasos: p.pasos, consejos: p.consejos || [], ruta: p.ruta || null }));
  fs.mkdirSync(path.join(raiz, 'public/guia'), { recursive: true });
  fs.writeFileSync(path.join(raiz, 'public/guia/guia.json'), JSON.stringify({ pasos }));
  console.log(`guia.json: ${pasos.length} pasos`);
} finally {
  fs.rmSync(tmp, { force: true });
}
