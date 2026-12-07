import { Router } from 'express';
import authMiddleware from '../middlewares/auth.middleware.js';
import { listar, contarNoLeidas, marcarLeida, marcarTodas, registrarDispositivo, quitarDispositivo, borrarLeidas, borrarUna } from './notificaciones.service.js';
import { pushActivo } from './push.helper.js';
import { suscribir, avisarCambio } from './tiempo-real.js';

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

/** GET /api/notificaciones/flujo — SSE: la campana de la web se actualiza al instante. */
notificacionesRouter.get('/flujo', (req, res, next) => { suscribir(req, res).catch(next); });

notificacionesRouter.get('/no-leidas', async (req, res, next) => {
  try { res.json({ noLeidas: await contarNoLeidas(req.userId) }); } catch (e) { next(e); }
});

notificacionesRouter.put('/leidas', async (req, res, next) => {
  try {
    const marcadas = await marcarTodas(req.userId);
    if (marcadas) avisarCambio(req.userId, { telefonos: true });
    res.json({ marcadas });
  } catch (e) { next(e); }
});

/** DELETE /api/notificaciones/leidas — "Limpiar leídas". */
notificacionesRouter.delete('/leidas', async (req, res, next) => {
  try {
    const borradas = await borrarLeidas(req.userId);
    if (borradas) avisarCambio(req.userId, { telefonos: true });
    res.json({ borradas });
  } catch (e) { next(e); }
});

/** DELETE /api/notificaciones/:id — borra un aviso propio. */
notificacionesRouter.delete('/:id', async (req, res, next) => {
  try {
    const id = idValido(req.params.id);
    if (!id || !(await borrarUna(req.userId, id))) return res.status(404).json({ message: 'Aviso no encontrado.' });
    avisarCambio(req.userId, { telefonos: true });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

notificacionesRouter.put('/:id/leida', async (req, res, next) => {
  try {
    const id = idValido(req.params.id);
    if (!id || !(await marcarLeida(req.userId, id))) return res.status(404).json({ message: 'Aviso no encontrado.' });
    avisarCambio(req.userId, { telefonos: true });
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
      version: /^\d+(\.\d+){0,3}$/.test(String(req.body?.version || '')) ? String(req.body.version) : null,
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
