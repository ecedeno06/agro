import crypto from 'node:crypto';
import { query } from '../db.js';
import { limitarIntentos } from '../middlewares/seguridad.middleware.js';

/**
 * Enlaces para compartir un PDF (recibo, comprobante) sin descargarlo:
 * la app sube el PDF que está viendo y recibe un enlace privado y temporal
 * (código aleatorio de 32 bytes, vence a los 7 días) para mandarlo por WhatsApp.
 * Quien abre el enlace ve el PDF sin iniciar sesión.
 */

const DIAS_VIGENCIA = 7;
const MAX_CARACTERES = Math.ceil(3 * 1024 * 1024 * 1.37);
const PREFIJO = 'data:application/pdf;base64,';
const B64 = /^[A-Za-z0-9+/=]+$/;

export const ensureEnlacesPdf = async () => {
  try {
    await query(`
      CREATE TABLE IF NOT EXISTS public.enlaces_pdf (
        token varchar(64) PRIMARY KEY,
        nombre varchar(120) NOT NULL,
        pdf text NOT NULL,
        creado_por bigint,
        creado_en timestamptz NOT NULL DEFAULT now(),
        expira_en timestamptz NOT NULL
      )`);
    await query('CREATE INDEX IF NOT EXISTS enlaces_pdf_expira_idx ON public.enlaces_pdf (expira_en)');
  } catch (error) {
    console.error('[DB Init] ❌ Error al asegurar los enlaces de PDF:', error.message);
  }
};

/** Máximo 40 enlaces por usuario cada hora. */
export const limiteCompartir = limitarIntentos({
  ventanaMs: 60 * 60 * 1000, max: 40,
  clave: (req) => `compartir:${req.userId || req.ip}`,
  mensaje: 'Demasiados enlaces compartidos en poco tiempo.'
});

/** POST /api/compartir-pdf { nombre, pdf: 'data:application/pdf;base64,...' } → { url, expira } */
export const crearEnlacePdf = async (req, res, next) => {
  try {
    const pdf = String(req.body?.pdf || '');
    if (!pdf.startsWith(PREFIJO) || !B64.test(pdf.slice(PREFIJO.length))) {
      return res.status(400).json({ message: 'Solo se pueden compartir PDF.' });
    }
    if (pdf.length > MAX_CARACTERES) return res.status(413).json({ message: 'El PDF es demasiado grande para compartir (máximo 3 MB).' });
    const nombre = (String(req.body?.nombre || 'documento.pdf').replace(/[^\w.\- ]/g, '').trim() || 'documento.pdf').slice(0, 120);
    const token = crypto.randomBytes(32).toString('base64url');
    // Limpieza de enlaces vencidos
    await query('DELETE FROM public.enlaces_pdf WHERE expira_en < now()');
    const r = await query(
      `INSERT INTO public.enlaces_pdf (token, nombre, pdf, creado_por, expira_en)
       VALUES ($1, $2, $3, $4, now() + ($5 || ' days')::interval) RETURNING to_char(expira_en, 'YYYY-MM-DD') AS expira`,
      [token, nombre, pdf, req.userId, String(DIAS_VIGENCIA)]
    );
    const base = `${req.protocol}://${req.get('host')}`;
    return res.status(201).json({ url: `${base}/api/publico/pdf/${token}`, expira: r.rows[0].expira });
  } catch (error) {
    next(error);
  }
};

/** GET /api/publico/pdf/:token — el PDF (sin sesión) mientras el enlace esté vigente */
export const verEnlacePdf = async (req, res, next) => {
  try {
    const token = String(req.params.token || '');
    if (!/^[A-Za-z0-9_-]{40,64}$/.test(token)) return res.status(404).send('Enlace no válido.');
    const r = await query('SELECT nombre, pdf FROM public.enlaces_pdf WHERE token = $1 AND expira_en > now()', [token]);
    const e = r.rows[0];
    if (!e) return res.status(404).send('El enlace no existe o ya venció.');
    const buf = Buffer.from(e.pdf.slice(PREFIJO.length), 'base64');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${e.nombre.replace(/"/g, '')}"`);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    return res.send(buf);
  } catch (error) {
    next(error);
  }
};
