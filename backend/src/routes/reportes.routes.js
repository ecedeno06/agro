import { Router } from 'express';
import { getReporteProduccion } from '../controllers/reporte-produccion.controller.js';
import authMiddleware from '../middlewares/auth.middleware.js';

const router = Router();

// Permiso (Roles y Permisos) y alcance se validan en el controlador.
router.use(authMiddleware);

router.get('/produccion', getReporteProduccion);

export default router;
