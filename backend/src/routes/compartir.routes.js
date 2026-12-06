import { Router } from 'express';
import authMiddleware from '../middlewares/auth.middleware.js';
import { crearEnlacePdf, limiteCompartir, verEnlacePdf } from '../controllers/compartir-pdf.controller.js';

const router = Router();

// Crear el enlace: requiere sesión. Ver el PDF: público, con el código del enlace (vence a los 7 días).
router.post('/compartir-pdf', authMiddleware, limiteCompartir, crearEnlacePdf);
router.get('/publico/pdf/:token', verEnlacePdf);

export default router;
