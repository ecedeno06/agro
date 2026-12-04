import { Router } from 'express';
import { getAviso, getEstado, aceptar, revocar } from '../controllers/privacidad.controller.js';
import authMiddleware from '../middlewares/auth.middleware.js';

const router = Router();

// Público: el aviso debe poder leerse antes de crear una cuenta o iniciar sesión.
router.get('/aviso', getAviso);

// Con sesión (estas rutas están exentas de la exigencia de consentimiento).
router.get('/estado', authMiddleware, getEstado);
router.post('/aceptar', authMiddleware, aceptar);
router.post('/revocar', authMiddleware, revocar);

export default router;
