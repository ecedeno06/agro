import { Router } from 'express';
import {
  getProductosFinca, getRegistrosProduccion, registrarProduccion, eliminarRegistroProduccion,
  registrarOrdeno, registrarSalida, eliminarSalida,
  previsualizarVentaProductos, crearVentaProductos
} from '../controllers/productos-venta.controller.js';
import { registrarEntrega, eliminarEntrega, previsualizarLiquidacion, crearLiquidacion } from '../controllers/entregas.controller.js';
import authMiddleware from '../middlewares/auth.middleware.js';

const router = Router();

// La finca debe ser de la sesión (dueño, propietario legal o superadmin); se valida en el controlador.
router.use(authMiddleware);

router.get('/productos', getProductosFinca);
router.get('/produccion/:id', getRegistrosProduccion);
router.post('/produccion/:id', registrarProduccion);
router.delete('/produccion/registro/:id', eliminarRegistroProduccion);
router.post('/ordeno/:id', registrarOrdeno);
router.post('/salidas/:id', registrarSalida);
router.delete('/salidas/:id', eliminarSalida);
router.post('/entregas/:id', registrarEntrega);
router.delete('/entregas/:id', eliminarEntrega);
router.post('/liquidaciones/:id/previsualizar', previsualizarLiquidacion);
router.post('/liquidaciones/:id', crearLiquidacion);
router.post('/previsualizar', previsualizarVentaProductos);
router.post('/', crearVentaProductos);

export default router;
