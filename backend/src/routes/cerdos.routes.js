import { Router } from 'express';
import {
  getTipos, getLotes, getLote, crearLote, actualizarLote, eliminarLote,
  crearGasto, eliminarGasto, crearVenta, eliminarVenta, crearBaja, eliminarBaja
} from '../controllers/cerdos.controller.js';
import authMiddleware from '../middlewares/auth.middleware.js';

/** /api/cerdos — Mis Cerdos (prueba de concepto). Permisos (matriz /mis-cerdos) y alcance en el controlador. */
const router = Router();
router.use(authMiddleware);

router.get('/tipos', getTipos);
router.get('/lotes', getLotes);
router.post('/lotes', crearLote);
router.get('/lotes/:id', getLote);
router.put('/lotes/:id', actualizarLote);
router.delete('/lotes/:id', eliminarLote);

router.post('/lotes/:id/gastos', crearGasto);
router.delete('/lotes/:id/gastos/:idGasto', eliminarGasto);
router.post('/lotes/:id/ventas', crearVenta);
router.delete('/lotes/:id/ventas/:idVenta', eliminarVenta);
router.post('/lotes/:id/bajas', crearBaja);
router.delete('/lotes/:id/bajas/:idBaja', eliminarBaja);

export default router;
