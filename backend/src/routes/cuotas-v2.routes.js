import { Router } from 'express';
import * as C from '../controllers/cuotas-v2.controller.js';
import authMiddleware from '../middlewares/auth.middleware.js';

/** Rutas del asociado: /api/mis-cuotas */
export const misCuotasRouter = Router();
misCuotasRouter.use(authMiddleware);
misCuotasRouter.get('/capitulos', C.misCapitulos);
misCuotasRouter.get('/estado', C.miEstado);
misCuotasRouter.post('/simular', C.simular);
misCuotasRouter.post('/pagos', C.reportarPago);
misCuotasRouter.put('/pagos/:id/anular', C.anularMiPago);
misCuotasRouter.get('/pagos/:id/comprobante', C.verComprobante);
misCuotasRouter.get('/pagos/:id/recibo', C.verRecibo);

/** Rutas de tesorería: /api/tesoreria (tesorero del capítulo o superadmin) */
export const tesoreriaRouter = Router();
tesoreriaRouter.use(authMiddleware, C.soloTesoreria);
tesoreriaRouter.get('/capitulos', C.capitulosTesoreria);
tesoreriaRouter.get('/pagos', C.pagosTesoreria);
tesoreriaRouter.get('/pendientes', C.pendientesTesoreria);
tesoreriaRouter.post('/pagos', C.registrarPagoTesoreria);
tesoreriaRouter.get('/pagos/:id/comprobante', C.verComprobante);
tesoreriaRouter.get('/pagos/:id/recibo', C.verRecibo);
tesoreriaRouter.put('/pagos/:id/recibo', C.guardarRecibo);
tesoreriaRouter.put('/pagos/:id/aprobar', C.aprobarPago);
tesoreriaRouter.put('/pagos/:id/rechazar', C.rechazarPago);
tesoreriaRouter.put('/pagos/:id/anular', C.anularPago);
tesoreriaRouter.get('/resumen', C.resumenCuotas);
tesoreriaRouter.get('/asociados', C.asociadosTesoreria);
tesoreriaRouter.get('/asociados/:id/estado', C.estadoAsociado);
tesoreriaRouter.get('/config', C.getConfig);
tesoreriaRouter.post('/config', C.guardarConfig);
tesoreriaRouter.delete('/config/:id', C.eliminarConfig);
