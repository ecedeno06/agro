import { Router } from 'express';
import {
  getManejoFinca, guardarManejoFinca, recomendarDestino, ejecutarMovimiento, getMovimientos,
  registrarCostoMovimiento, getMovimientosRes,
  registrarEntradaPotrero, registrarSalidaPotrero, getOcupacionesPotrero, deshacerUltimoPotrero, getCapasMapa,
  destinosEntrega, entregarAlDueno, cambiarEstadoFinca, cambiarEstadoPotrero,
  getFotoFinca, guardarFotoFinca, borrarFotoFinca, getFotoPotrero, guardarFotoPotrero, borrarFotoPotrero
} from '../controllers/manejo-hato.controller.js';
import authMiddleware from '../middlewares/auth.middleware.js';

const router = Router();

// Alcance y permisos se validan dentro del controlador.
router.use(authMiddleware);

router.get('/capas-mapa', getCapasMapa);
router.get('/entregar/destinos', destinosEntrega);
router.post('/entregar', entregarAlDueno);
router.get('/fincas/:id', getManejoFinca);
router.put('/fincas/:id', guardarManejoFinca);
router.put('/fincas/:id/estado', cambiarEstadoFinca);
router.put('/potreros/:id/estado', cambiarEstadoPotrero);
router.get('/fincas/:id/foto', getFotoFinca);
router.put('/fincas/:id/foto', guardarFotoFinca);
router.delete('/fincas/:id/foto', borrarFotoFinca);
router.get('/potreros/:id/foto', getFotoPotrero);
router.put('/potreros/:id/foto', guardarFotoPotrero);
router.delete('/potreros/:id/foto', borrarFotoPotrero);
router.post('/recomendar', recomendarDestino);
router.get('/movimientos', getMovimientos);
router.post('/movimientos', ejecutarMovimiento);
router.put('/movimientos/:id/costo', registrarCostoMovimiento);
router.get('/reses/:id/movimientos', getMovimientosRes);
router.post('/potreros/:id/entrada', registrarEntradaPotrero);
router.post('/potreros/:id/salida', registrarSalidaPotrero);
router.get('/potreros/:id/ocupaciones', getOcupacionesPotrero);
router.delete('/potreros/:id/ultimo', deshacerUltimoPotrero);

export default router;
