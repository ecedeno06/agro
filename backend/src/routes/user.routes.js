import express from 'express';
import * as userController from '../controllers/user.controller.js';
import authMiddleware from '../middlewares/auth.middleware.js';

const router = express.Router();

// Obtener todos los usuarios
router.get('/', authMiddleware, userController.getUsuarios);

// Registrar un nuevo usuario (Requiere estar autenticado)
router.post('/', authMiddleware, userController.crearUsuario);

// Cambiar contraseña (Requiere estar autenticado)
router.put('/cambiar-password', authMiddleware, userController.cambiarPassword);

// Actualizar datos de contacto/personales propios (Requiere estar autenticado)
router.put('/perfil', authMiddleware, userController.actualizarPerfilPropio);

// Margen de ganancia deseado: cada venta propone el precio recomendado con él
router.get('/margen-venta', authMiddleware, userController.getMargenVenta);
router.put('/margen-venta', authMiddleware, userController.guardarMargenVenta);

// Generar una contraseña segura según políticas de .env
router.get('/generar-password', authMiddleware, userController.generarPassword);

// Rutas de gestión de roles de usuario
router.get('/roles-catalogo', authMiddleware, userController.getCatalogoRoles);
router.get('/:id/roles', authMiddleware, userController.getRolesUsuario);
router.post('/:id/roles', authMiddleware, userController.asignarRolUsuario);
router.put('/roles/:idRegistro/toggle', authMiddleware, userController.toggleEstadoRolUsuario);
router.delete('/roles/:idRegistro', authMiddleware, userController.eliminarRolUsuario);

// Rutas de avatar del usuario autenticado
router.put('/avatar', authMiddleware, userController.actualizarAvatar);
router.delete('/avatar', authMiddleware, userController.eliminarAvatar);

// Edición de datos y reseteo de contraseña por un administrador (van al final
// para no chocar con las rutas literales de arriba, ej. /perfil, /avatar).
router.put('/:id', authMiddleware, userController.actualizarUsuarioAdmin);
router.post('/:id/reset-password', authMiddleware, userController.resetPasswordAdmin);
router.post('/:id/asignar-password', authMiddleware, userController.asignarPasswordAdmin);
router.put('/:id/toggle-acceso', authMiddleware, userController.toggleAccesoUsuario);
router.post('/:id/liberar-intentos', authMiddleware, userController.liberarIntentosUsuario);
router.post('/:id/enviar-invitacion', authMiddleware, userController.enviarInvitacionUsuario);

export default router;
