import express from 'express';
import * as authController from '../controllers/auth.controller.js';
import authMiddleware from '../middlewares/auth.middleware.js';
import { recuperar2FAConFrase } from '../controllers/dos-factor-recuperacion.controller.js';
import {
  limiteLoginCuenta, limiteLoginIp, limite2FA, limite2FAIp, limiteRecuperacion, limitePista, limiteFrase2FA, limiteFrase2FAIp
} from '../middlewares/seguridad.middleware.js';

const router = express.Router();

router.post('/login', limiteLoginIp, limiteLoginCuenta, authController.login);
router.post('/select-rol', limiteLoginIp, authController.selectRol);
router.post('/forgot-password', limiteRecuperacion, authController.forgotPassword);
router.get('/pista', limitePista, authController.obtenerPista);
router.get('/me', authMiddleware, authController.me);

// Rutas de Control de Sesión
router.post('/logout', authController.logout);
router.post('/refresh-session', authController.refreshSession);
router.get('/session-config', authController.getSessionConfig);

// Rutas de Doble Factor (2FA) (idénticas a Mascotas)
router.post('/2fa/setup', authMiddleware, authController.setup2FA);
router.post('/2fa/enable', authMiddleware, limite2FA, authController.enable2FA);
router.post('/2fa/disable', authMiddleware, limite2FA, authController.disable2FA);
router.post('/2fa/frase', authMiddleware, limite2FA, authController.guardarFrase2FA);
// Sin acceso al autenticador (en pleno login, con el ticket de la contraseña)
router.post('/2fa/recuperar', limiteFrase2FAIp, limiteFrase2FA, recuperar2FAConFrase);
router.post('/2fa/verify-login', limite2FAIp, limite2FA, authController.verifyLogin2FA);

export default router;
