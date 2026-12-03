import { Router } from 'express';
import {
  getManejoFinca, guardarManejoFinca, recomendarDestino, ejecutarMovimiento, getMovimientos
} from '../controllers/manejo-hato.controller.js';
import authMiddleware from '../middlewares/auth.middleware.js';

const router = Router();

// Alcance y permisos se validan dentro del controlador.
router.use(authMiddleware);

router.get('/fincas/:id', getManejoFinca);
router.put('/fincas/:id', guardarManejoFinca);
router.post('/recomendar', recomendarDestino);
router.get('/movimientos', getMovimientos);
router.post('/movimientos', ejecutarMovimiento);

export default router;
