import { Router } from 'express';
import {
  getProductosFinca, getRegistrosProduccion, registrarProduccion, eliminarRegistroProduccion,
  previsualizarVentaProductos, crearVentaProductos
} from '../controllers/productos-venta.controller.js';
import authMiddleware from '../middlewares/auth.middleware.js';

const router = Router();

// La finca debe ser de la sesión (dueño, propietario legal o superadmin); se valida en el controlador.
router.use(authMiddleware);

router.get('/productos', getProductosFinca);
router.get('/produccion/:id', getRegistrosProduccion);
router.post('/produccion/:id', registrarProduccion);
router.delete('/produccion/registro/:id', eliminarRegistroProduccion);
router.post('/previsualizar', previsualizarVentaProductos);
router.post('/', crearVentaProductos);

export default router;
