import { Router } from 'express';
import { getRazas, crearRaza, actualizarRaza, eliminarRaza } from '../controllers/razas.controller.js';
import authMiddleware from '../middlewares/auth.middleware.js';
import requireSuperadmin from '../middlewares/require-superadmin.middleware.js';
import { esRolGlobal } from '../security/scope.helper.js';

const router = Router();

const rolActivoSuperadmin = (req, res, next) => {
  if (!esRolGlobal(req.userRol)) {
    return res.status(403).json({ message: 'Solo el SUPERADMIN puede administrar el catálogo de razas.' });
  }
  next();
};

router.use(authMiddleware);

// Lectura: cualquier sesión (el formulario de reses necesita el catálogo)
router.get('/', getRazas);

// Escritura: rol activo superadmin + identidad firmada
router.post('/', rolActivoSuperadmin, requireSuperadmin, crearRaza);
router.put('/:id', rolActivoSuperadmin, requireSuperadmin, actualizarRaza);
router.delete('/:id', rolActivoSuperadmin, requireSuperadmin, eliminarRaza);

export default router;
