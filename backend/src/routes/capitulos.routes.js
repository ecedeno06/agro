import { Router } from 'express';
import {
  getCapitulos,
  crearCapitulo,
  actualizarCapitulo,
  eliminarCapitulo,
  getParametros,
  guardarParametro
} from '../controllers/capitulos.controller.js';
import authMiddleware from '../middlewares/auth.middleware.js';
import requireSuperadmin from '../middlewares/require-superadmin.middleware.js';
import { esRolGlobal } from '../security/scope.helper.js';

const router = Router();

/** El rol ACTIVO de la sesión debe ser superadmin (no basta con tenerlo asignado). */
const rolActivoSuperadmin = (req, res, next) => {
  if (!esRolGlobal(req.userRol)) {
    return res.status(403).json({ message: 'Solo el SUPERADMIN puede administrar capítulos.' });
  }
  next();
};

// Autenticación + rol activo superadmin + identidad firmada válida
router.use(authMiddleware, rolActivoSuperadmin, requireSuperadmin);

router.get('/', getCapitulos);
router.post('/', crearCapitulo);
router.put('/:id', actualizarCapitulo);
router.delete('/:id', eliminarCapitulo);
// Parámetros del capítulo (p. ej. exigir los términos de uso)
router.get('/:id/parametros', getParametros);
router.put('/:id/parametros/:clave', guardarParametro);

export default router;
