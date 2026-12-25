import { Router } from 'express';
import { getReporteProduccion, getReporteGanaderia, getReporteLotesAnimales, generarDemoProduccion, borrarDemoProduccion, generarDemoGanaderia, borrarDemoGanaderia } from '../controllers/reporte-produccion.controller.js';
import { getReportePotreros } from '../controllers/reporte-potreros.controller.js';
import { getReporteLecheria, getResultadosLecheria, getMapaFincaLecheria } from '../controllers/reporte-lecheria.controller.js';
import { getReporteBalance } from '../controllers/reporte-balance.controller.js';
import authMiddleware from '../middlewares/auth.middleware.js';

const router = Router();

// Permiso (Roles y Permisos) y alcance se validan en el controlador.
router.use(authMiddleware);

router.get('/produccion', getReporteProduccion);
router.get('/ganaderia', getReporteGanaderia);
router.get('/lotes-animales', getReporteLotesAnimales);
router.get('/potreros', getReportePotreros);
router.get('/lecheria', getReporteLecheria);
router.get('/lecheria/resultados', getResultadosLecheria);
router.get('/lecheria/fincas/:id/mapa', getMapaFincaLecheria);
router.get('/balance', getReporteBalance);
// Datos de prueba: solo en las fincas propias de la sesión
router.post('/produccion/demo', generarDemoProduccion);
router.delete('/produccion/demo', borrarDemoProduccion);
router.post('/ganaderia/demo', generarDemoGanaderia);
router.delete('/ganaderia/demo', borrarDemoGanaderia);

export default router;
