import { Router } from 'express';
import { getProduccionMonitoreo, getGanadoMonitoreo } from '../controllers/monitoreo.controller.js';
import authMiddleware from '../middlewares/auth.middleware.js';

const router = Router();

// Solo datos propios del usuario de la sesión (se filtra en el controlador).
router.use(authMiddleware);

router.get('/produccion', getProduccionMonitoreo);
router.get('/ganado', getGanadoMonitoreo);

export default router;
