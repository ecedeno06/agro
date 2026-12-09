/**
 * Conexión con OpenAI para generar texto (asistente de la guía, resúmenes de
 * reportes y recomendaciones de potreros).
 *
 *  - La llave sale solo de la variable de entorno OPENAI_API_KEY (Render).
 *    Se limpia de espacios y nunca se muestra ni se registra.
 *  - Modelo: OPENAI_MODELO si está; si no, se elige solo el más económico de
 *    la cuenta (se consulta la lista de modelos una vez cada 6 horas).
 *  - Costo: cada uso queda en ia_uso, con un límite de consultas por usuario
 *    al día (IA_LIMITE_DIARIO, 30 por defecto).
 */
import { query } from '../db.js';

const URL_API = 'https://api.openai.com/v1';
const ESPERA_MS = 45000;
export const LIMITE_DIARIO = Math.max(1, Number(process.env.IA_LIMITE_DIARIO) || 30);

/** Llave limpia: sin espacios ni saltos de línea. */
export const llaveOpenAI = () => String(process.env.OPENAI_API_KEY || '').replace(/\s+/g, '').replace(/^["'`]+|["'`]+$/g, '');
export const iaGenerativaDisponible = () => !!llaveOpenAI();

/** Mensaje de error sin la llave. */
export function errorSeguro(e) {
  if (e?.name === 'AbortError') return 'tiempo agotado';
  return String(e?.message || 'error desconocido').replace(/sk-[A-Za-z0-9_\-]+/g, 'sk-***').replace(/Bearer\s+\S+/g, 'Bearer ***').slice(0, 200);
}

/** Error con mensaje propio, que se puede mostrar al usuario tal cual. */
export const errorIA = (mensaje, status = 502) => Object.assign(new Error(mensaje), { seguro: true, status });

async function pedir(ruta, cuerpo) {
  const control = new AbortController();
  const espera = setTimeout(() => control.abort(), ESPERA_MS);
  try {
    const r = await fetch(URL_API + ruta, {
      method: cuerpo ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${llaveOpenAI()}` },
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
      signal: control.signal,
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      const codigo = d?.error?.code || '';
      if (r.status === 401) throw errorIA('OpenAI rechazó la llave (401). Revise OPENAI_API_KEY en Render.');
      if (r.status === 429) throw errorIA(codigo === 'insufficient_quota'
        ? 'La cuenta de OpenAI no tiene saldo. Cargue crédito en platform.openai.com › Billing.'
        : 'Demasiadas consultas a la IA en este momento. Intente en un minuto.');
      if (r.status === 404 || codigo === 'model_not_found') throw Object.assign(errorIA('El modelo de IA configurado no existe en la cuenta.'), { modeloNoExiste: true });
      throw errorIA(`OpenAI respondió ${r.status}.`);
    }
    return d;
  } catch (e) {
    if (e?.seguro) throw e;
    console.warn(`[ia] Falló la consulta a OpenAI: ${errorSeguro(e)}`);
    throw errorIA(e?.name === 'AbortError' ? 'La IA tardó demasiado en responder. Intente de nuevo.' : 'No se pudo consultar a la IA. Intente de nuevo.');
  } finally {
    clearTimeout(espera);
  }
}

// ---------- Modelo ----------
let modeloCache = { id: null, hasta: 0 };
/** Orden de preferencia: los más económicos primero. */
const PREFERENCIA = [/luna/i, /mini/i, /nano/i, /sol/i, /terra/i, /gpt/i];
const NO_TEXTO = /(audio|image|embedding|realtime|tts|transcribe|moderation|search|whisper|dall|sora|codex|computer|live|instruct)/i;

/** Lista de modelos de texto de la cuenta (para el superadmin). */
export async function modelosDisponibles() {
  const d = await pedir('/models');
  return (d.data || []).map(m => m.id).filter(id => !NO_TEXTO.test(id)).sort();
}

export async function modeloActual() {
  const fijo = String(process.env.OPENAI_MODELO || '').trim();
  if (fijo) return fijo;
  if (modeloCache.id && Date.now() < modeloCache.hasta) return modeloCache.id;
  const lista = await modelosDisponibles();
  const elegido = PREFERENCIA.map(re => lista.filter(id => re.test(id)).sort((a, b) => a.length - b.length)[0]).find(Boolean) || lista[0];
  if (!elegido) throw errorIA('La cuenta de OpenAI no tiene modelos de texto disponibles.');
  modeloCache = { id: elegido, hasta: Date.now() + 6 * 3600000 };
  return elegido;
}

/**
 * Genera texto. mensajes: [{ role: 'user'|'assistant', content }].
 * Devuelve { texto, modelo, tokensEntrada, tokensSalida }.
 */
export async function generarTexto({ sistema, mensajes, maxTokens = 700 }) {
  if (!iaGenerativaDisponible()) throw errorIA('La IA no está activa: falta OPENAI_API_KEY en el servidor.', 503);
  let modelo = await modeloActual();
  const cuerpo = (m) => ({ model: m, max_completion_tokens: maxTokens, messages: [{ role: 'system', content: sistema }, ...mensajes] });
  let d;
  try {
    d = await pedir('/chat/completions', cuerpo(modelo));
  } catch (e) {
    // El modelo guardado ya no existe: se elige otro una sola vez (si no está fijo por variable)
    if (!e.modeloNoExiste || process.env.OPENAI_MODELO) throw e;
    modeloCache = { id: null, hasta: 0 };
    modelo = await modeloActual();
    d = await pedir('/chat/completions', cuerpo(modelo));
  }
  const texto = String(d?.choices?.[0]?.message?.content || '').trim();
  if (!texto) throw errorIA('La IA no devolvió respuesta. Intente de nuevo.');
  return {
    texto, modelo, tokensEntrada: d?.usage?.prompt_tokens || 0, tokensSalida: d?.usage?.completion_tokens || 0,
    tokensCache: d?.usage?.prompt_tokens_details?.cached_tokens || 0,
  };
}

// ---------- Uso y límite diario ----------
/** Consultas que le quedan hoy (hora de Panamá) al usuario. */
export async function consultasRestantes(idUsuario) {
  const r = await query(
    `SELECT COUNT(*)::int AS n FROM public.ia_uso
     WHERE id_usuario = $1 AND ok AND (creado_en AT TIME ZONE 'America/Panama')::date = (now() AT TIME ZONE 'America/Panama')::date`,
    [idUsuario]
  );
  return Math.max(0, LIMITE_DIARIO - r.rows[0].n);
}

export function registrarUso(idUsuario, funcion, resultado) {
  query(
    'INSERT INTO public.ia_uso (id_usuario, funcion, modelo, tokens_entrada, tokens_salida, tokens_cache) VALUES ($1, $2, $3, $4, $5, $6)',
    [idUsuario, funcion, resultado.modelo, resultado.tokensEntrada, resultado.tokensSalida, resultado.tokensCache || 0]
  ).catch(e => console.error('[ia] No se pudo registrar el uso:', e.message));
}

/** Consulta que falló (sin la llave ni datos del usuario): para el monitoreo; no cuenta para el límite. */
export function registrarFallo(idUsuario, funcion, mensaje) {
  query(
    'INSERT INTO public.ia_uso (id_usuario, funcion, modelo, ok, error) VALUES ($1, $2, $3, false, $4)',
    [idUsuario, funcion, modeloCache.id, errorSeguro({ message: mensaje }).slice(0, 120)]
  ).catch(e => console.error('[ia] No se pudo registrar el fallo:', e.message));
}
