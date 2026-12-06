import { Router } from 'express';
import { getProgresoGuia } from '../controllers/guia.controller.js';
import authMiddleware from '../middlewares/auth.middleware.js';

const router = Router();
router.use(authMiddleware);
router.get('/progreso', getProgresoGuia);

export default router;
