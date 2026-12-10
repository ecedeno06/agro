import { Router } from 'express';
import {
  getResumen, getGastosProducto, crearGasto, editarGasto, eliminarGasto,
  crearCiclo, editarCiclo, cerrarCiclo, reabrirCiclo, eliminarCiclo
} from '../controllers/produccion-gastos.controller.js';
import authMiddleware from '../middlewares/auth.middleware.js';

const router = Router();

// Datos privados del asociado: el controlador exige ser dueño o propietario legal de la finca.
router.use(authMiddleware);

router.get('/resumen', getResumen);
router.get('/producto/:id', getGastosProducto);
router.post('/producto/:id', crearGasto);
router.post('/producto/:id/ciclos', crearCiclo);
router.put('/ciclos/:id', editarCiclo);
router.post('/ciclos/:id/cerrar', cerrarCiclo);
router.post('/ciclos/:id/reabrir', reabrirCiclo);
router.delete('/ciclos/:id', eliminarCiclo);
router.put('/:id', editarGasto);
router.delete('/:id', eliminarGasto);

export default router;
