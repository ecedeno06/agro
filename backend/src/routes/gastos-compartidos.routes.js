import { Router } from 'express';
import {
  previsualizar, crearGastoCompartido, getGastosCompartidos, getGastoCompartido, anularGastoCompartido
} from '../controllers/gastos-compartidos.controller.js';
import authMiddleware from '../middlewares/auth.middleware.js';

const router = Router();

// Alcance y permisos (matriz /mis-reses) se validan dentro del controlador.
router.use(authMiddleware);

router.get('/', getGastosCompartidos);
router.post('/previsualizar', previsualizar);
router.post('/', crearGastoCompartido);
router.get('/:id', getGastoCompartido);
router.post('/:id/anular', anularGastoCompartido);

export default router;
