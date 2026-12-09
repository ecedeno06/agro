import { Router } from 'express';
import { listar, crearBorrador, guardarBorrador, borrarBorrador, publicar } from '../controllers/terminos-admin.controller.js';
import authMiddleware from '../middlewares/auth.middleware.js';
import requireSuperadmin from '../middlewares/require-superadmin.middleware.js';
import { esRolGlobal } from '../security/scope.helper.js';

/** /api/terminos — administración de los términos y condiciones de uso (rol activo superadmin). */
const router = Router();

const rolActivoSuperadmin = (req, res, next) => {
  if (!esRolGlobal(req.userRol)) return res.status(403).json({ message: 'Solo el SUPERADMIN administra los términos y condiciones.' });
  next();
};
router.use(authMiddleware, rolActivoSuperadmin, requireSuperadmin);

router.get('/', listar);
router.post('/', crearBorrador);
router.put('/:id', guardarBorrador);
router.delete('/:id', borrarBorrador);
router.post('/:id/publicar', publicar);

export default router;
