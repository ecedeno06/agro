import { Router } from 'express';
import authMiddleware from '../middlewares/auth.middleware.js';
import { estadoIA, preguntarGuia, resumenReporte, recomendarPotreros, usoIA, guardarPrecio } from '../controllers/ia.controller.js';

const router = Router();
router.use(authMiddleware);

// IA generativa: cualquier usuario con sesión, con límite diario de consultas
router.get('/estado', estadoIA);
router.post('/guia', preguntarGuia);
router.post('/resumen', resumenReporte);
router.post('/potreros', recomendarPotreros);
// Uso y modelo: solo superadmin (se valida en el controlador)
router.get('/uso', usoIA);
router.put('/precios', guardarPrecio);

export default router;
