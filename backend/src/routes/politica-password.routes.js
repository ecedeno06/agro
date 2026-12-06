import { Router } from 'express';
import authMiddleware from '../middlewares/auth.middleware.js';
import requireSuperadmin from '../middlewares/require-superadmin.middleware.js';
import { esRolGlobal } from '../security/scope.helper.js';
import { politica, guardarPolitica, RANGOS } from '../security/politica-password.js';
import { registrarAuditoria } from '../security/auditoria.service.js';

const router = Router();
router.use(authMiddleware);

/** GET /api/politica-password — cualquier usuario con sesión (la pantalla Seguridad la muestra). */
router.get('/', (req, res) => res.json({ ...politica(), rangos: RANGOS }));

/** El rol ACTIVO debe ser superadmin, con identidad firmada válida. */
const rolActivoSuperadmin = (req, res, next) => {
  if (!esRolGlobal(req.userRol)) return res.status(403).json({ message: 'Solo el SUPERADMIN puede cambiar la política de contraseñas.' });
  next();
};

/** PUT /api/politica-password { minLength, upper, numbers, special, hintMaxSimilarity } */
router.put('/', rolActivoSuperadmin, requireSuperadmin, async (req, res, next) => {
  try {
    const antes = politica();
    const r = await guardarPolitica(req.body || {}, req.userId);
    if (r.error) return res.status(400).json({ message: r.error });
    const p = r.politica;
    const txt = x => `mín. ${x.minLength}, mayúscula ${x.upper ? 'sí' : 'no'}, número ${x.numbers ? 'sí' : 'no'}, especial ${x.special ? 'sí' : 'no'}, pista ≤ ${x.hintMaxSimilarity}%`;
    registrarAuditoria({
      idUsuario: req.userId, evento: 'POLITICA_PASSWORD_ACTUALIZADA',
      descripcion: `Antes: ${txt(antes)} | Ahora: ${txt(p)}`, ip: req.ip, userAgent: req.headers['user-agent'],
    }).catch(() => {});
    return res.json({ message: 'Política de contraseñas actualizada. Se exige desde el próximo cambio de contraseña.', politica: p });
  } catch (error) { next(error); }
});

export default router;
