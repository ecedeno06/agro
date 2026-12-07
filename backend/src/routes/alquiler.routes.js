import { Router } from 'express';
import {
  getTarifas, guardarTarifa, getPendientes, crearCobro, getCobros, marcarPagado, anularCobro
} from '../controllers/alquiler.controller.js';
import authMiddleware from '../middlewares/auth.middleware.js';

const router = Router();

// Solo datos propios: fincas de la sesión o cobros donde es parte (se valida en el controlador).
router.use(authMiddleware);

router.get('/tarifas', getTarifas);
router.put('/tarifas/:idFinca', guardarTarifa);
router.get('/pendientes', getPendientes);
router.get('/cobros', getCobros);
router.post('/cobros', crearCobro);
router.post('/cobros/:id/pagado', marcarPagado);
router.post('/cobros/:id/anular', anularCobro);

export default router;
