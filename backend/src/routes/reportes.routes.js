import { Router } from 'express';
import { getReporteProduccion, getReporteGanaderia, generarDemoProduccion, borrarDemoProduccion } from '../controllers/reporte-produccion.controller.js';
import authMiddleware from '../middlewares/auth.middleware.js';

const router = Router();

// Permiso (Roles y Permisos) y alcance se validan en el controlador.
router.use(authMiddleware);

router.get('/produccion', getReporteProduccion);
router.get('/ganaderia', getReporteGanaderia);
// Datos de prueba: solo en las fincas propias de la sesión
router.post('/produccion/demo', generarDemoProduccion);
router.delete('/produccion/demo', borrarDemoProduccion);

export default router;
