import { Router } from 'express';
import { listar, pedirDeNuevo } from '../controllers/aceptaciones.controller.js';
import authMiddleware from '../middlewares/auth.middleware.js';

/** /api/aceptaciones — quién aceptó el aviso de privacidad y los términos (el alcance se valida en el controlador). */
const router = Router();
router.use(authMiddleware);
router.get('/', listar);
router.post('/pendiente', pedirDeNuevo);
export default router;
