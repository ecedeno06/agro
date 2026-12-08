import { Router } from 'express';
import { getActivos, getAnuncios, getModeracion, probarModeracion, crearAnuncio, editarAnuncio, desactivarAnuncio, getBloqueos, buscarUsuariosBloqueo, crearBloqueoAnuncios, levantarBloqueoAnuncios, votarAnuncio } from '../controllers/anuncios.controller.js';
import authMiddleware from '../middlewares/auth.middleware.js';

const router = Router();
router.use(authMiddleware);

// La cinta la ve cualquier usuario con sesión (solo los de su capítulo)
router.get('/activos', getActivos);
// Permisos (Roles y Permisos) y quién puede desactivar se validan en el controlador
router.get('/', getAnuncios);
// Registro de moderación: administración del capítulo y superadmin
router.get('/moderacion', getModeracion);
router.post('/moderacion/prueba', probarModeracion);
// Bloqueos para publicar (administración, tesorería y superadmin)
router.get('/bloqueos', getBloqueos);
router.get('/bloqueos/usuarios', buscarUsuariosBloqueo);
router.post('/bloqueos', crearBloqueoAnuncios);
router.post('/bloqueos/:id/levantar', levantarBloqueoAnuncios);
router.post('/', crearAnuncio);
router.put('/:id', editarAnuncio);
router.post('/:id/desactivar', desactivarAnuncio);
// Votaciones: solo asociados del capítulo, mientras esté abierta
router.post('/:id/votar', votarAnuncio);

export default router;
