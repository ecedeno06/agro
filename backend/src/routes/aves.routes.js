import { Router } from 'express';
import {
  getReferencias, guardarReferencias, getLotes, getLote, crearLote, actualizarLote, eliminarLote,
  getGalpones, crearGalpon, editarGalpon, eliminarGalpon,
  getTipos, crearGasto, editarGasto, eliminarGasto, crearBaja, eliminarBaja,
  crearPesaje, eliminarPesaje, crearAplicacion, eliminarAplicacion, crearCaso, editarCaso, eliminarCaso,
  getPlanVacunas, crearPlanVacuna, editarPlanVacuna, eliminarPlanVacuna, getPesoEsperado, guardarPesoEsperado
  , crearMatanza, eliminarMatanza, crearDespresado, eliminarDespresado, crearSalida, eliminarSalida, crearVentaAves, compararLotes, guardarPrecioLote
} from '../controllers/aves.controller.js';
import { getRazas, crearRaza, editarRaza, eliminarRaza } from '../controllers/aves-razas.controller.js';
import authMiddleware from '../middlewares/auth.middleware.js';
import requireSuperadmin from '../middlewares/require-superadmin.middleware.js';
import { esRolGlobal } from '../security/scope.helper.js';

const rolActivoSuperadmin = (req, res, next) => {
  if (!esRolGlobal(req.userRol)) return res.status(403).json({ message: 'Solo el SUPERADMIN cambia las referencias y las razas de aves.' });
  next();
};

/** /api/aves — Mis Aves. Permisos (matriz /mis-aves) y alcance en el controlador. */
const router = Router();
router.use(authMiddleware);

router.get('/referencias', getReferencias);
router.put('/referencias', rolActivoSuperadmin, requireSuperadmin, guardarReferencias);
router.get('/razas', getRazas);
router.post('/razas', rolActivoSuperadmin, requireSuperadmin, crearRaza);
router.put('/razas/:id', rolActivoSuperadmin, requireSuperadmin, editarRaza);
router.delete('/razas/:id', rolActivoSuperadmin, requireSuperadmin, eliminarRaza);
router.get('/galpones', getGalpones);
router.post('/galpones', crearGalpon);
router.put('/galpones/:idGalpon', editarGalpon);
router.delete('/galpones/:idGalpon', eliminarGalpon);
router.get('/lotes', getLotes);
router.get('/comparar', compararLotes);
router.put('/lotes/:id/precio', guardarPrecioLote);
router.post('/lotes', crearLote);
router.get('/lotes/:id', getLote);
router.put('/lotes/:id', actualizarLote);
router.delete('/lotes/:id', eliminarLote);
router.get('/tipos', getTipos);
router.post('/lotes/:id/gastos', crearGasto);
router.put('/lotes/:id/gastos/:idGasto', editarGasto);
router.delete('/lotes/:id/gastos/:idGasto', eliminarGasto);
router.post('/lotes/:id/bajas', crearBaja);
router.delete('/lotes/:id/bajas/:idBaja', eliminarBaja);
router.post('/lotes/:id/pesajes', crearPesaje);
router.delete('/lotes/:id/pesajes/:idPesaje', eliminarPesaje);
router.post('/lotes/:id/aplicaciones', crearAplicacion);
router.delete('/lotes/:id/aplicaciones/:idAplicacion', eliminarAplicacion);
router.post('/lotes/:id/casos', crearCaso);
router.put('/lotes/:id/casos/:idCaso', editarCaso);
router.delete('/lotes/:id/casos/:idCaso', eliminarCaso);
// Fase 4: matanza, congelador y ventas (las ventas se anulan en «Mis Ventas»)
router.post('/lotes/:id/matanzas', crearMatanza);
router.delete('/lotes/:id/matanzas/:idMatanza', eliminarMatanza);
router.post('/lotes/:id/despresados', crearDespresado);
router.delete('/lotes/:id/despresados/:idDespresado', eliminarDespresado);
router.post('/lotes/:id/salidas', crearSalida);
router.delete('/lotes/:id/salidas/:idSalida', eliminarSalida);
router.post('/lotes/:id/ventas', crearVentaAves);
router.get('/vacunas', getPlanVacunas);
router.post('/vacunas', rolActivoSuperadmin, requireSuperadmin, crearPlanVacuna);
router.put('/vacunas/:idPlan', rolActivoSuperadmin, requireSuperadmin, editarPlanVacuna);
router.delete('/vacunas/:idPlan', rolActivoSuperadmin, requireSuperadmin, eliminarPlanVacuna);
router.get('/peso-esperado', getPesoEsperado);
router.put('/peso-esperado', rolActivoSuperadmin, requireSuperadmin, guardarPesoEsperado);

export default router;
