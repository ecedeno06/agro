import { Router } from 'express';
import authMiddleware from '../middlewares/auth.middleware.js';
import { listar, contarNoLeidas, marcarLeida, marcarTodas, registrarDispositivo, quitarDispositivo, crearNotificaciones } from './notificaciones.service.js';
import { limitarIntentos } from '../middlewares/seguridad.middleware.js';
import { query } from '../db.js';
import { pushActivo } from './push.helper.js';

const idValido = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };

/** /api/notificaciones — la campana del usuario de la sesión (solo sus avisos). */
export const notificacionesRouter = Router();
notificacionesRouter.use(authMiddleware);

notificacionesRouter.get('/', async (req, res, next) => {
  try {
    const [avisos, noLeidas] = await Promise.all([
      listar(req.userId, { limite: req.query.limite, soloNoLeidas: req.query.solo_no_leidas === 'true' }),
      contarNoLeidas(req.userId),
    ]);
    res.json({ avisos, noLeidas, push: pushActivo() });
  } catch (e) { next(e); }
});

notificacionesRouter.get('/no-leidas', async (req, res, next) => {
  try { res.json({ noLeidas: await contarNoLeidas(req.userId) }); } catch (e) { next(e); }
});

notificacionesRouter.put('/leidas', async (req, res, next) => {
  try { res.json({ marcadas: await marcarTodas(req.userId) }); } catch (e) { next(e); }
});

/**
 * POST /api/notificaciones/prueba — aviso de prueba a los teléfonos del propio usuario.
 * Llega a los 15 s (para probar con la app abierta, en segundo plano o cerrada). Máximo 5 por hora.
 */
const ESPERA_PRUEBA_S = 15;
const limitePrueba = limitarIntentos({
  ventanaMs: 60 * 60 * 1000, max: 5, clave: (req) => `prueba-push:${req.userId}`,
  mensaje: 'Ya envió 5 avisos de prueba en la última hora.'
});
notificacionesRouter.post('/prueba', limitePrueba, async (req, res, next) => {
  try {
    if (!pushActivo()) return res.status(503).json({ message: 'El envío de notificaciones push no está activo en el servidor.' });
    const d = await query('SELECT COUNT(*)::int AS n FROM public.dispositivos_push WHERE id_usuario = $1', [req.userId]);
    const n = d.rows[0].n;
    if (!n) return res.status(409).json({ message: 'No tiene teléfonos registrados. Instale la app 1.3, entre con su cuenta y acepte las notificaciones.' });
    const idUsuario = req.userId;
    setTimeout(() => {
      crearNotificaciones([{
        idUsuario, tipo: 'sistema', titulo: '🔔 Aviso de prueba',
        mensaje: 'Si ve este aviso en su teléfono, las notificaciones de AgroAzuero funcionan.', enlace: '/dashboard',
      }]);
    }, ESPERA_PRUEBA_S * 1000).unref();
    res.json({ dispositivos: n, segundos: ESPERA_PRUEBA_S });
  } catch (e) { next(e); }
});

notificacionesRouter.put('/:id/leida', async (req, res, next) => {
  try {
    const id = idValido(req.params.id);
    if (!id || !(await marcarLeida(req.userId, id))) return res.status(404).json({ message: 'Aviso no encontrado.' });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

/** /api/dispositivos — tokens de push de los teléfonos del usuario. */
export const dispositivosRouter = Router();
dispositivosRouter.use(authMiddleware);

const tokenValido = (t) => typeof t === 'string' && t.length >= 20 && t.length <= 4096 && /^[\w:.\-]+$/.test(t);

dispositivosRouter.post('/', async (req, res, next) => {
  try {
    const { token, plataforma, dispositivo } = req.body || {};
    if (!tokenValido(token)) return res.status(400).json({ message: 'Token de dispositivo no válido.' });
    await registrarDispositivo(req.userId, {
      token,
      plataforma: ['android', 'ios', 'web'].includes(plataforma) ? plataforma : 'android',
      dispositivo: dispositivo ? String(dispositivo).slice(0, 120) : null,
    });
    res.status(201).json({ ok: true });
  } catch (e) { next(e); }
});

dispositivosRouter.delete('/', async (req, res, next) => {
  try {
    const token = req.body?.token ?? req.query.token;
    if (!tokenValido(token)) return res.status(400).json({ message: 'Token de dispositivo no válido.' });
    await quitarDispositivo(req.userId, token);
    res.json({ ok: true });
  } catch (e) { next(e); }
});
