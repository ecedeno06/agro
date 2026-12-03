import { Router } from 'express';
import { getReses, getResById, crearRes, actualizarRes, eliminarRes } from '../controllers/reses.controller.js';
import authMiddleware from '../middlewares/auth.middleware.js';

const router = Router();

// Alcance y permisos (matriz /mis-reses) se validan dentro del controlador.
router.use(authMiddleware);

router.get('/', getReses);
router.get('/:id', getResById);
router.post('/', crearRes);
router.put('/:id', actualizarRes);
router.delete('/:id', eliminarRes);

export default router;
