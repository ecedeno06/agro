import { Router } from 'express';
import {
  getReses, getResById, crearRes, actualizarRes, eliminarRes,
  getGastos, crearGasto, actualizarGasto, eliminarGasto, asignarPotrero,
  getFotoRes, guardarFotoRes, borrarFotoRes, getCasos, crearCaso, actualizarCaso, eliminarCaso
} from '../controllers/reses.controller.js';
import authMiddleware from '../middlewares/auth.middleware.js';

const router = Router();

// Alcance y permisos (matriz /mis-reses) se validan dentro del controlador.
router.use(authMiddleware);

router.get('/', getReses);
router.get('/:id', getResById);
router.post('/', crearRes);
// Antes de '/:id' para que "potrero" no se tome como id
router.put('/potrero', asignarPotrero);
router.put('/:id', actualizarRes);
router.delete('/:id', eliminarRes);

// Gastos de una res (vacunas, vitaminas, veterinario, medicamentos...)
router.get('/:id/foto', getFotoRes);
router.put('/:id/foto', guardarFotoRes);
router.delete('/:id/foto', borrarFotoRes);
router.get('/:id/gastos', getGastos);
router.post('/:id/gastos', crearGasto);
router.put('/:id/gastos/:idGasto', actualizarGasto);
router.delete('/:id/gastos/:idGasto', eliminarGasto);
// Casos de enfermos de una res
router.get('/:id/casos', getCasos);
router.post('/:id/casos', crearCaso);
router.put('/:id/casos/:idCaso', actualizarCaso);
router.delete('/:id/casos/:idCaso', eliminarCaso);

export default router;
