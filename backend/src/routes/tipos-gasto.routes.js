import { Router } from 'express';
import { listar, uso, crear, editar, cambiarEstado } from '../controllers/tipos-gasto.controller.js';
import authMiddleware from '../middlewares/auth.middleware.js';
import requireSuperadmin from '../middlewares/require-superadmin.middleware.js';
import { esRolGlobal } from '../security/scope.helper.js';

/** /api/tipos-gasto — catálogo global de tipos de gasto. Leer: con sesión. Cambiar: superadmin. */
const router = Router();

const rolActivoSuperadmin = (req, res, next) => {
  if (!esRolGlobal(req.userRol)) return res.status(403).json({ message: 'Solo el SUPERADMIN administra los tipos de gasto.' });
  next();
};
const soloSuperadmin = [rolActivoSuperadmin, requireSuperadmin];

router.use(authMiddleware);
router.get('/', listar);
router.get('/:id/uso', soloSuperadmin, uso);
router.post('/', soloSuperadmin, crear);
router.put('/:id', soloSuperadmin, editar);
router.patch('/:id/estado', soloSuperadmin, cambiarEstado);

export default router;
