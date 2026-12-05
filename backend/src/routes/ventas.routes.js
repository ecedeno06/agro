import { Router } from 'express';
import {
  getCompradores, previsualizarVenta, crearVenta, getVentas, getVenta, anularVenta
} from '../controllers/ventas.controller.js';
import { getReporteVentas } from '../controllers/reporte-ventas.controller.js';
import { guardarComprobante, verComprobante } from '../controllers/comprobante-venta.controller.js';
import authMiddleware from '../middlewares/auth.middleware.js';

const router = Router();

// Alcance y permisos (matriz /mis-reses) se validan dentro del controlador.
router.use(authMiddleware);

router.get('/', getVentas);
router.get('/compradores', getCompradores);
router.get('/reporte', getReporteVentas);
router.post('/previsualizar', previsualizarVenta);
router.post('/', crearVenta);
router.get('/:id', getVenta);
router.post('/:id/anular', anularVenta);
router.get('/:id/comprobante', verComprobante);
router.put('/:id/comprobante', guardarComprobante);

export default router;
