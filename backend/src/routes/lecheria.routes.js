import { Router } from 'express';
import authMiddleware from '../middlewares/auth.middleware.js';
import {
  getLeches, getLecheria, getCuenta, registrarDia, crearComprador, editarComprador, fijarPrecio, previsualizarPago, registrarPago,
  getReferenciasCalidad, guardarReferenciasCalidad
} from '../controllers/lecheria.controller.js';
import { getRecordatorio, guardarRecordatorio } from '../notificaciones/recordatorio-ordeno.js';
import { getVacasLeche, guardarControl } from '../controllers/leche-vacas.controller.js';

/** /api/lecheria — «🥛 Mi Lechería». Solo la leche de las fincas propias (se valida en el controlador). */
const router = Router();
router.use(authMiddleware);

router.get('/productos', getLeches);
router.get('/recordatorio', getRecordatorio);
router.put('/recordatorio', guardarRecordatorio);
router.get('/calidad/referencias', getReferenciasCalidad);
router.put('/calidad/referencias', guardarReferenciasCalidad);
router.get('/compradores/:id/cuenta', getCuenta);
router.patch('/compradores/:id', editarComprador);
router.post('/compradores/:id/precios', fijarPrecio);
router.post('/compradores/:id/pagos/previsualizar', previsualizarPago);
router.post('/compradores/:id/pagos', registrarPago);
router.get('/:id', getLecheria);
router.post('/:id/dia', registrarDia);
router.post('/:id/compradores', crearComprador);
router.get('/:id/vacas', getVacasLeche);
router.post('/:id/vacas/control', guardarControl);

export default router;
