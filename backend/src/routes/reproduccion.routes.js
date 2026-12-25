import { Router } from 'express';
import authMiddleware from '../middlewares/auth.middleware.js';
import { getHato, getToros, getReproduccionRes, crearEvento, eliminarEvento, getQueLeToca, getReferencias, guardarReferencias } from '../controllers/reproduccion.controller.js';

/** /api/reproduccion — reproducción de las hembras (lechería L6 y L7). Permisos de /mis-reses y alcance en el controlador. */
const router = Router();
router.use(authMiddleware);

router.get('/hato', getHato);
router.get('/toros', getToros);
router.get('/que-le-toca', getQueLeToca);
router.get('/referencias', getReferencias);
router.put('/referencias', guardarReferencias);
router.get('/res/:id', getReproduccionRes);
router.post('/res/:id/eventos', crearEvento);
router.delete('/res/:id/eventos/:idEvento', eliminarEvento);

export default router;
