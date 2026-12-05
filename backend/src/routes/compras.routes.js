import { Router } from 'express';
import { getReporteCompras } from '../controllers/reporte-compras.controller.js';
import authMiddleware from '../middlewares/auth.middleware.js';

const router = Router();

// Alcance y permisos (matriz /mis-reses) se validan dentro del controlador.
router.use(authMiddleware);

router.get('/reporte', getReporteCompras);

export default router;
