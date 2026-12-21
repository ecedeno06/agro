import { Router } from 'express';
import { getEnfermedades, crearEnfermedad, editarEnfermedad, eliminarEnfermedad } from '../controllers/enfermedades.controller.js';
import { getEstadisticas } from '../controllers/enfermedades-estadisticas.controller.js';
import authMiddleware from '../middlewares/auth.middleware.js';
import requireSuperadmin from '../middlewares/require-superadmin.middleware.js';
import { esRolGlobal } from '../security/scope.helper.js';

const rolActivoSuperadmin = (req, res, next) => {
  if (!esRolGlobal(req.userRol)) return res.status(403).json({ message: 'Solo el SUPERADMIN cambia el catálogo de enfermedades.' });
  next();
};

/** /api/enfermedades — catálogo global. Todos lo leen (solo las activas); lo cambia el superadmin. */
const router = Router();
router.use(authMiddleware);
router.get('/', getEnfermedades);
// Estadísticas por nivel (asociado: lo suyo; capítulo: sin nombres; superadmin: todo e informe para proveedores)
router.get('/estadisticas', getEstadisticas);
router.post('/', rolActivoSuperadmin, requireSuperadmin, crearEnfermedad);
router.put('/:id', rolActivoSuperadmin, requireSuperadmin, editarEnfermedad);
router.delete('/:id', rolActivoSuperadmin, requireSuperadmin, eliminarEnfermedad);

export default router;
