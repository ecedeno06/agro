import dotenv from 'dotenv';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import app from './app.js';
import { ensureComprobanteVentas } from './controllers/comprobante-venta.controller.js';
import { ensureEnlacesPdf } from './controllers/compartir-pdf.controller.js';
import { ensureCerdos } from './controllers/cerdos.controller.js';
import { ensureAves } from './controllers/aves.controller.js';
import { ensureEnfermedades } from './controllers/enfermedades.controller.js';
import { ensureAvisosEnfermedades } from './notificaciones/avisos-enfermedades.js';
import { ensureMenuEstadisticasEnfermedades } from './controllers/enfermedades-estadisticas.controller.js';
import { ensureIndicesSesiones } from './middlewares/auth.middleware.js';
import { ensureSuperadminExists, ensureMenuCapitulos, ensureCapituloPais, ensureTablasReses, ensureMenusReses, ensureTablasManejoHato, ensureMenuPastos, ensureTablasCuotas, ensureMenusCuotas, ensureTablaConsentimientos, ensureCorregimientoTexto, ensureReciboPagos, ensurePotreros, ensureOcupacionesPotrero, ensureGastosCompartidos, ensureVentas, ensureVentaProductos, ensureProduccionSalidas, ensureProduccionEntregas, ensureProduccionGastos, ensureMenuVentas, ensureMenuReportes, ensureMenuReportePotreros, ensureMenuReporteLecheria, ensureMenuReporteBalance, ensureAlquilerPasto, ensureEstadosYFotos, ensureModeracion, ensureIA, ensureAnuncios, ensureMenuGuia, ensureDosFactor, ensureMenuPoliticaPassword, ensureMenuTerminos, ensureFincaVisibleMapa, ensureTiposGasto, ensureMenuTiposGasto } from './helpers/init-db.helper.js';
import { ensurePoliticaPassword } from './security/politica-password.js';
import { ensureNotificaciones } from './notificaciones/notificaciones.service.js';
import { ensureAvisosCuotas } from './notificaciones/avisos-cuotas.js';
import { ensureAvisosVentas } from './notificaciones/avisos-ventas.js';
import { ensureRecordatorioOrdeno } from './notificaciones/recordatorio-ordeno.js';
import { ensureVentaAbonos } from './controllers/venta-abonos.controller.js';
import { ensureLecheria, ensureMenuLecheria } from './controllers/lecheria.controller.js';
import { ensureLecheCalidad } from './helpers/leche-calidad.js';
import { ensureReproduccion } from './controllers/reproduccion.controller.js';
import { ensureLecheVacas } from './controllers/leche-vacas.controller.js';
import { ensureAvisosCerdos } from './notificaciones/avisos-cerdos.js';
import { ensureAvisosReproduccion } from './notificaciones/avisos-reproduccion.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Load environment variables. Se resuelve contra la ubicación de este
// archivo (no contra process.cwd()) para que funcione igual sin importar
// desde qué directorio se arranque el proceso (npm run dev, botón "Run"
// del IDE, etc.).
// backend/.env.local (si existe) va primero y sus valores mandan; sirve para
// probar contra una base de datos local sin tocar producción.
const ENV_LOCAL = path.resolve(__dirname, '..', '.env.local');
if (existsSync(ENV_LOCAL)) {
  dotenv.config({ path: ENV_LOCAL, quiet: true });
  console.log('⚠️  Usando backend/.env.local → base de datos ' + process.env.DB_HOST + '/' + process.env.DB_NAME);
}
dotenv.config({ path: path.resolve(__dirname, '..', '.env') });

const PORT = process.env.PORT || 3000;

app.listen(PORT, async () => {
  console.log(`=========================================`);
  console.log(` Agro1.0 API Server running on port ${PORT}`);
  console.log(` Local URL: http://localhost:${PORT}`);
  console.log(`=========================================`);
  
  // Auto-creación / verificación del usuario superadmin al arrancar el servidor
  await ensureTablaConsentimientos();
  await ensureSuperadminExists();
  await ensureMenuCapitulos();
  await ensureCapituloPais();
  await ensureTablasReses();
  await ensureMenusReses();
  await ensureTablasManejoHato();
  await ensureCorregimientoTexto();
  await ensureReciboPagos();
  await ensurePotreros();
  await ensureOcupacionesPotrero();
  await ensureGastosCompartidos();
  await ensureVentas();
  await ensureVentaProductos();
  await ensureProduccionSalidas();
  await ensureProduccionEntregas();
  await ensureVentaAbonos();
  await ensureLecheria();
  await ensureLecheCalidad();
  await ensureReproduccion();
  await ensureLecheVacas();
  await ensureProduccionGastos();
  await ensureMenuVentas();
  await ensureCerdos();
  await ensureEnfermedades();
  await ensureAvisosEnfermedades();
  await ensureAves();
  await ensureMenuReportes();
  await ensureMenuReportePotreros();
  await ensureMenuReporteLecheria();
  await ensureMenuReporteBalance();
  await ensureMenuEstadisticasEnfermedades();
  await ensureAlquilerPasto();
  await ensureEstadosYFotos();
  await ensureModeracion();
  await ensureIA();
  await ensureAnuncios();
  await ensureNotificaciones();
  await ensureAvisosCuotas();
  await ensureAvisosVentas();
  await ensureRecordatorioOrdeno();
  await ensureAvisosCerdos();
  await ensureAvisosReproduccion();
  await ensureMenuLecheria();
  await ensureMenuGuia();
  await ensureDosFactor();
  await ensurePoliticaPassword();
  await ensureMenuPoliticaPassword();
  await ensureMenuTerminos();
  await ensureFincaVisibleMapa();
  await ensureTiposGasto();
  await ensureMenuTiposGasto();
  await ensureComprobanteVentas();
  await ensureEnlacesPdf();
  await ensureMenuPastos();
  await ensureTablasCuotas();
  await ensureMenusCuotas();
  // Índices de rendimiento al final (las tablas ya existen)
  await ensureIndicesSesiones();

  // Verificar configuración de identidad firmada SUPERADMIN
  if (process.env.SUPERUSER_PUBLIC_KEY_PATH) {
    try {
      readFileSync(path.resolve(__dirname, '..', process.env.SUPERUSER_PUBLIC_KEY_PATH));
      console.log('[Security] ✅ Clave pública de SUPERADMIN cargada correctamente.');
    } catch {
      console.warn('[Security] ⚠️  No se pudo leer la clave pública. Verificación de SUPERADMIN deshabilitada.');
    }
  } else {
    console.warn('[Security] ⚠️  SUPERUSER_PUBLIC_KEY_PATH no definida. Verificación de SUPERADMIN deshabilitada.');
  }
});
