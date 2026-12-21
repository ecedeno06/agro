import { Router } from 'express';
import {
  getTipos, getLotes, getLote, crearLote, actualizarLote, eliminarLote,
  crearGasto, eliminarGasto, crearVenta, eliminarVenta, crearBaja, eliminarBaja,
  crearPesaje, eliminarPesaje, getReferencias, guardarReferencias,
  crearAplicacion, eliminarAplicacion, getPlanSanitario, crearPlanSanitario, editarPlanSanitario,
  getCorrales, crearCorral, editarCorral, eliminarCorral, guardarProyeccion
, crearCaso, editarCaso, eliminarCaso
} from '../controllers/cerdos.controller.js';
import authMiddleware from '../middlewares/auth.middleware.js';
import requireSuperadmin from '../middlewares/require-superadmin.middleware.js';
import { esRolGlobal } from '../security/scope.helper.js';

const rolActivoSuperadmin = (req, res, next) => {
  if (!esRolGlobal(req.userRol)) return res.status(403).json({ message: 'Solo el SUPERADMIN cambia las referencias y el calendario de cerdos.' });
  next();
};

/** /api/cerdos — Mis Cerdos (prueba de concepto). Permisos (matriz /mis-cerdos) y alcance en el controlador. */
const router = Router();
router.use(authMiddleware);

router.get('/tipos', getTipos);
router.get('/referencias', getReferencias);
router.put('/referencias', rolActivoSuperadmin, requireSuperadmin, guardarReferencias);
router.get('/sanidad-plan', getPlanSanitario);
router.post('/sanidad-plan', rolActivoSuperadmin, requireSuperadmin, crearPlanSanitario);
router.put('/sanidad-plan/:idPlan', rolActivoSuperadmin, requireSuperadmin, editarPlanSanitario);
router.get('/corrales', getCorrales);
router.post('/corrales', crearCorral);
router.put('/corrales/:idCorral', editarCorral);
router.delete('/corrales/:idCorral', eliminarCorral);
router.get('/lotes', getLotes);
router.post('/lotes', crearLote);
router.get('/lotes/:id', getLote);
router.put('/lotes/:id', actualizarLote);
router.delete('/lotes/:id', eliminarLote);
router.put('/lotes/:id/proyeccion', guardarProyeccion);

router.post('/lotes/:id/gastos', crearGasto);
router.delete('/lotes/:id/gastos/:idGasto', eliminarGasto);
router.post('/lotes/:id/ventas', crearVenta);
router.delete('/lotes/:id/ventas/:idVenta', eliminarVenta);
router.post('/lotes/:id/bajas', crearBaja);
router.delete('/lotes/:id/bajas/:idBaja', eliminarBaja);
router.post('/lotes/:id/casos', crearCaso);
router.put('/lotes/:id/casos/:idCaso', editarCaso);
router.delete('/lotes/:id/casos/:idCaso', eliminarCaso);
router.post('/lotes/:id/pesajes', crearPesaje);
router.delete('/lotes/:id/pesajes/:idPesaje', eliminarPesaje);
router.post('/lotes/:id/aplicaciones', crearAplicacion);
router.delete('/lotes/:id/aplicaciones/:idAplicacion', eliminarAplicacion);

export default router;
