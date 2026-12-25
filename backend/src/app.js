import express from 'express';
import compression from 'compression';
import cors from 'cors';
import authRoutes from './routes/auth.routes.js';
import userRoutes from './routes/user.routes.js';
import fincasRoutes from './routes/fincas.routes.js';
import cuotasRoutes from './routes/cuotas.routes.js';
import juntaRoutes from './routes/junta.routes.js';
import navigationRoutes from './routes/navigation.routes.js';
import maintenanceRoutes from './routes/maintenance.routes.js';
import tipoSuelosRoutes from './routes/tipo-suelos.routes.js';
import tipoProduccionRoutes from './routes/tipo-produccion.routes.js';
import tipoTerrenoRoutes from './routes/tipo-terreno.routes.js';
import tipoGeografiaRoutes from './routes/tipo-geografia.routes.js';
import tipoEstadoLegalRoutes from './routes/tipo-estado-legal.routes.js';
import paisesRoutes from './routes/paises.routes.js';
import provinciasRoutes from './routes/provincias.routes.js';
import distritosRoutes from './routes/distritos.routes.js';
import fenomenosRoutes from './routes/fenomenos.routes.js';
import fincaFenomenosRoutes from './routes/finca-fenomenos.routes.js';
import fincaProductosRoutes from './routes/finca-productos.routes.js';
import geocodificacionRoutes from './routes/geocodificacion.routes.js';
import auditoriaRoutes from './routes/auditoria.routes.js';
import usuarioDireccionesRoutes from './routes/usuario-direcciones.routes.js';
import categoriaOcupacionRoutes from './routes/categoria-ocupacion.routes.js';
import ocupacionRoutes from './routes/ocupacion.routes.js';
import categoriaProductoRoutes from './routes/categoria-producto.routes.js';
import catalogoProductoRoutes from './routes/catalogo-producto.routes.js';
import unidadMedidaRoutes from './routes/unidad-medida.routes.js';
import capitulosRoutes from './routes/capitulos.routes.js';
import terminosAdminRoutes from './routes/terminos-admin.routes.js';
import aceptacionesRoutes from './routes/aceptaciones.routes.js';
import resesRoutes from './routes/reses.routes.js';
import razasRoutes from './routes/razas.routes.js';
import pastosRoutes from './routes/pastos.routes.js';
import manejoHatoRoutes from './routes/manejo-hato.routes.js';
import gastosCompartidosRoutes from './routes/gastos-compartidos.routes.js';
import ventasRoutes from './routes/ventas.routes.js';
import ventasProductosRoutes from './routes/ventas-productos.routes.js';
import lecheriaRoutes from './routes/lecheria.routes.js';
import reproduccionRoutes from './routes/reproduccion.routes.js';
import produccionGastosRoutes from './routes/produccion-gastos.routes.js';
import tiposGastoRoutes from './routes/tipos-gasto.routes.js';
import comprasRoutes from './routes/compras.routes.js';
import compartirRoutes from './routes/compartir.routes.js';
import monitoreoRoutes from './routes/monitoreo.routes.js';
import reportesRoutes from './routes/reportes.routes.js';
import anunciosRoutes from './routes/anuncios.routes.js';
import iaRoutes from './routes/ia.routes.js';
import guiaRoutes from './routes/guia.routes.js';
import politicaPasswordRoutes from './routes/politica-password.routes.js';
import { notificacionesRouter, dispositivosRouter } from './notificaciones/notificaciones.routes.js';
import { misCuotasRouter, tesoreriaRouter } from './routes/cuotas-v2.routes.js';
import privacidadRoutes from './routes/privacidad.routes.js';
import alquilerRoutes from './routes/alquiler.routes.js';
import cerdosRoutes from './routes/cerdos.routes.js';
import avesRoutes from './routes/aves.routes.js';
import enfermedadesRoutes from './routes/enfermedades.routes.js';
import { encabezadosSeguridad, opcionesCors } from './middlewares/seguridad.middleware.js';
import errorMiddleware from './middlewares/error.middleware.js';

import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();

// Render (y Vercel) sirven detrás de un proxy inverso: sin esto, req.ip
// devuelve la IP interna del proxy en vez de la IP real del cliente
// (auditoría de sesiones y límite de intentos de inicio de sesión).
app.set('trust proxy', true);

// Middlewares
app.disable('x-powered-by');
app.use(encabezadosSeguridad);
app.use(cors(opcionesCors()));
// Respuestas comprimidas (gzip): los listados y reportes viajan varias veces más livianos
app.use(compression({ threshold: 1024 }));
// Default de Express es 100kb — insuficiente para el avatar de usuario (hasta
// 2MB) y los íconos de menú subidos en base64.
app.use(express.json({ limit: '5mb' }));
app.use('/assets', express.static(path.join(__dirname, '../public/assets')));

// Routes
app.use('/api/auth', authRoutes);
app.use('/api/privacidad', privacidadRoutes);
app.use('/api/usuarios', userRoutes);
app.use('/api/fincas', fincasRoutes);
app.use('/api/cuotas', cuotasRoutes);
app.use('/api/junta-directiva', juntaRoutes);
app.use('/api/navigation', navigationRoutes);
app.use('/api/maintenance', maintenanceRoutes);
app.use('/api/tipo-suelos', tipoSuelosRoutes);
app.use('/api/tipo-produccion', tipoProduccionRoutes);
app.use('/api/tipo-terreno', tipoTerrenoRoutes);
app.use('/api/tipo-geografia', tipoGeografiaRoutes);
app.use('/api/tipo-estado-legal', tipoEstadoLegalRoutes);
app.use('/api/paises', paisesRoutes);
app.use('/api/provincias', provinciasRoutes);
app.use('/api/distritos', distritosRoutes);
app.use('/api/fenomenos', fenomenosRoutes);
app.use('/api/fincas-fenomenos', fincaFenomenosRoutes);
app.use('/api/fincas-productos', fincaProductosRoutes);
app.use('/api/geocodificacion', geocodificacionRoutes);
app.use('/api/auditoria', auditoriaRoutes);
app.use('/api/usuarios/direcciones', usuarioDireccionesRoutes);
app.use('/api/categorias-ocupacion', categoriaOcupacionRoutes);
app.use('/api/ocupaciones', ocupacionRoutes);
app.use('/api/categorias-producto', categoriaProductoRoutes);
app.use('/api/catalogo-productos', catalogoProductoRoutes);
app.use('/api/unidades-medida', unidadMedidaRoutes);
app.use('/api/capitulos', capitulosRoutes);
app.use('/api/terminos', terminosAdminRoutes);
app.use('/api/aceptaciones', aceptacionesRoutes);
app.use('/api/reses', resesRoutes);
app.use('/api/razas', razasRoutes);
app.use('/api/pastos', pastosRoutes);
app.use('/api/manejo-hato', manejoHatoRoutes);
app.use('/api/gastos-compartidos', gastosCompartidosRoutes);
app.use('/api/alquiler', alquilerRoutes);
app.use('/api/cerdos', cerdosRoutes);
app.use('/api/aves', avesRoutes);
app.use('/api/enfermedades', enfermedadesRoutes);
app.use('/api/ventas-productos', ventasProductosRoutes);
app.use('/api/lecheria', lecheriaRoutes);
app.use('/api/reproduccion', reproduccionRoutes);
app.use('/api/produccion-gastos', produccionGastosRoutes);
app.use('/api/tipos-gasto', tiposGastoRoutes);
app.use('/api/ventas', ventasRoutes);
app.use('/api/compras', comprasRoutes);
app.use('/api/monitoreo', monitoreoRoutes);
app.use('/api/reportes', reportesRoutes);
app.use('/api/anuncios', anunciosRoutes);
app.use('/api/ia', iaRoutes);
app.use('/api/guia', guiaRoutes);
app.use('/api/politica-password', politicaPasswordRoutes);
app.use('/api/notificaciones', notificacionesRouter);
app.use('/api/dispositivos', dispositivosRouter);
app.use('/api', compartirRoutes);
app.use('/api/mis-cuotas', misCuotasRouter);
app.use('/api/tesoreria', tesoreriaRouter);

// Root Endpoint
app.get('/', (req, res) => {
  res.json({ message: 'Agro1.0 API de Autenticación Funcionando...' });
});

// Error handling
app.use(errorMiddleware);

export default app;
