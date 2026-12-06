import { Router } from 'express';
import { getActivos, getAnuncios, crearAnuncio, desactivarAnuncio, ocultarAnuncio } from '../controllers/anuncios.controller.js';
import authMiddleware from '../middlewares/auth.middleware.js';

const router = Router();
router.use(authMiddleware);

// La cinta la ve cualquier usuario con sesión (solo los de su capítulo)
router.get('/activos', getActivos);
// Permisos (Roles y Permisos) y quién puede desactivar se validan en el controlador
router.get('/', getAnuncios);
router.post('/', crearAnuncio);
router.post('/:id/desactivar', desactivarAnuncio);
router.post('/:id/ocultar', ocultarAnuncio);

export default router;
