import { Router } from 'express';
import { reverseGeocode, buscarLugar } from '../controllers/geocodificacion.controller.js';
import authMiddleware from '../middlewares/auth.middleware.js';

const router = Router();

router.use(authMiddleware);

router.get('/reverse', reverseGeocode);
router.get('/buscar', buscarLugar);

export default router;
