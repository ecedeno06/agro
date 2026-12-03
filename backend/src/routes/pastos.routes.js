import { Router } from 'express';
import { getPastos, crearPasto, actualizarPasto, eliminarPasto } from '../controllers/pastos.controller.js';
import authMiddleware from '../middlewares/auth.middleware.js';
import requireSuperadmin from '../middlewares/require-superadmin.middleware.js';
import { esRolGlobal } from '../security/scope.helper.js';

const router = Router();

const rolActivoSuperadmin = (req, res, next) => {
  if (!esRolGlobal(req.userRol)) {
    return res.status(403).json({ message: 'Solo el SUPERADMIN puede administrar el catálogo de pastos.' });
  }
  next();
};

router.use(authMiddleware);

// Lectura: cualquier sesión (el formulario de pastos por finca necesita el catálogo)
router.get('/', getPastos);

// Escritura: rol activo superadmin + identidad firmada
router.post('/', rolActivoSuperadmin, requireSuperadmin, crearPasto);
router.put('/:id', rolActivoSuperadmin, requireSuperadmin, actualizarPasto);
router.delete('/:id', rolActivoSuperadmin, requireSuperadmin, eliminarPasto);

export default router;
