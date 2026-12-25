import { Routes } from '@angular/router';
import { LoginComponent } from './pages/login/login.component';
import { DashboardComponent } from './pages/dashboard/dashboard.component';
import { authGuard, publicGuard, adminGuard, superadminGuard } from './core/guards/auth.guard';

// Cada pantalla se descarga solo al entrar a ella (carga por partes), así la
// carga inicial de la web queda liviana. Login y el panel (dashboard) van en la inicial.
export const routes: Routes = [
  { path: 'login', component: LoginComponent, canActivate: [publicGuard] },
  { path: 'privacidad', loadComponent: () => import('./pages/privacidad/privacidad-publica.component').then(m => m.PrivacidadPublicaComponent) },
  {
    path: 'dashboard',
    component: DashboardComponent, // shell: sidebar + topbar + <router-outlet>
    canActivate: [authGuard],
    children: [
      { path: '', redirectTo: 'monitoreo', pathMatch: 'full' },
      { path: 'monitoreo', loadComponent: () => import('./pages/monitoreo/monitoreo.component').then(m => m.MonitoreoComponent) },
      { path: 'perfil', loadComponent: () => import('./pages/perfil/perfil.component').then(m => m.PerfilComponent) },
      { path: 'seguridad', loadComponent: () => import('./pages/seguridad/seguridad.component').then(m => m.SeguridadComponent) },
      { path: 'mis-fincas', loadComponent: () => import('./pages/mis-fincas/mis-fincas.component').then(m => m.MisFincasComponent) },
      { path: 'mis-reses', loadComponent: () => import('./pages/mis-reses/mis-reses.component').then(m => m.MisResesComponent) },
      { path: 'mis-cerdos', loadComponent: () => import('./pages/mis-cerdos/mis-cerdos.component').then(m => m.MisCerdosComponent) },
      { path: 'mis-aves', loadComponent: () => import('./pages/mis-aves/mis-aves.component').then(m => m.MisAvesComponent) },
      { path: 'mi-lecheria', loadComponent: () => import('./pages/mi-lecheria/mi-lecheria.component').then(m => m.MiLecheriaComponent) },
      { path: 'reporte-produccion', loadComponent: () => import('./pages/reporte-produccion/reporte-produccion.component').then(m => m.ReporteProduccionComponent) },
      { path: 'guia', loadComponent: () => import('./pages/guia/guia.component').then(m => m.GuiaComponent) },
      { path: 'anuncios', loadComponent: () => import('./pages/anuncios/anuncios.component').then(m => m.AnunciosComponent) },
      { path: 'enfermedades-estadisticas', loadComponent: () => import('./pages/enfermedades-estadisticas/enfermedades-estadisticas.component').then(m => m.EnfermedadesEstadisticasComponent) },
      { path: 'reporte-balance', loadComponent: () => import('./pages/reporte-balance/reporte-balance.component').then(m => m.ReporteBalanceComponent) },
      { path: 'reporte-potreros', loadComponent: () => import('./pages/reporte-potreros/reporte-potreros.component').then(m => m.ReportePotrerosComponent) },
      { path: 'reporte-lecheria', loadComponent: () => import('./pages/reporte-lecheria/reporte-lecheria.component').then(m => m.ReporteLecheriaComponent) },
      { path: 'alquiler-pasto', loadComponent: () => import('./pages/alquiler-pasto/alquiler-pasto.component').then(m => m.AlquilerPastoComponent) },
      { path: 'mis-compras', loadComponent: () => import('./pages/mis-compras/mis-compras.component').then(m => m.MisComprasComponent) },
      { path: 'mis-ventas', loadComponent: () => import('./pages/mis-ventas/mis-ventas.component').then(m => m.MisVentasComponent) },
      { path: 'mis-cuotas', loadComponent: () => import('./pages/mis-cuotas/mis-cuotas.component').then(m => m.MisCuotasComponent) },
      { path: 'tesoreria', loadComponent: () => import('./pages/tesoreria/tesoreria.component').then(m => m.TesoreriaComponent) },
      { path: 'tipo-suelos', loadComponent: () => import('./pages/tipo-suelos/tipo-suelos.component').then(m => m.TipoSuelosComponent) },
      { path: 'tipo-terreno', loadComponent: () => import('./pages/tipo-terreno/tipo-terreno.component').then(m => m.TipoTerrenoComponent) },
      { path: 'tipo-geografia', loadComponent: () => import('./pages/tipo-geografia/tipo-geografia.component').then(m => m.TipoGeografiaComponent) },
      { path: 'tipo-estado-legal', loadComponent: () => import('./pages/tipo-estado-legal/tipo-estado-legal.component').then(m => m.TipoEstadoLegalComponent) },
      { path: 'paises', loadComponent: () => import('./pages/paises/paises.component').then(m => m.PaisesComponent) },
      { path: 'ocupaciones', loadComponent: () => import('./pages/ocupaciones/ocupaciones.component').then(m => m.OcupacionesComponent) },
      { path: 'productos', loadComponent: () => import('./pages/productos/productos.component').then(m => m.ProductosComponent) },
      { path: 'fenomenos', loadComponent: () => import('./pages/fenomenos/fenomenos.component').then(m => m.FenomenosComponent) },
      { path: 'mapafincas', loadComponent: () => import('./pages/mapa-fincas/mapa-fincas.component').then(m => m.MapaFincasComponent) },

      // Solo administración
      { path: 'usuarios', loadComponent: () => import('./pages/usuarios/usuarios.component').then(m => m.UsuariosComponent), canActivate: [adminGuard] },
      { path: 'roles-permisos', loadComponent: () => import('./pages/mantenimiento/mantenimiento.component').then(m => m.MantenimientoComponent), canActivate: [adminGuard] },
      { path: 'auditoria-sesiones', loadComponent: () => import('./pages/auditoria-sesiones/auditoria-sesiones.component').then(m => m.AuditoriaSesionesComponent), canActivate: [adminGuard] },
      { path: 'terminos-aceptaciones', loadComponent: () => import('./pages/terminos-aceptaciones/terminos-aceptaciones.component').then(m => m.TerminosAceptacionesComponent), canActivate: [adminGuard] },
      { path: 'capitulos', loadComponent: () => import('./pages/capitulos/capitulos.component').then(m => m.CapitulosComponent), canActivate: [superadminGuard] },
      { path: 'tipos-gasto', loadComponent: () => import('./pages/tipos-gasto/tipos-gasto.component').then(m => m.TiposGastoComponent), canActivate: [superadminGuard] },
      { path: 'enfermedades', loadComponent: () => import('./pages/enfermedades/enfermedades.component').then(m => m.EnfermedadesComponent), canActivate: [superadminGuard] },
      { path: 'razas-aves', loadComponent: () => import('./pages/razas-aves/razas-aves.component').then(m => m.RazasAvesComponent), canActivate: [superadminGuard] },
      { path: 'razas', loadComponent: () => import('./pages/razas/razas.component').then(m => m.RazasComponent), canActivate: [superadminGuard] },
      { path: 'politica-password', loadComponent: () => import('./pages/politica-password/politica-password.component').then(m => m.PoliticaPasswordComponent), canActivate: [superadminGuard] },
      { path: 'pastos', loadComponent: () => import('./pages/pastos/pastos.component').then(m => m.PastosComponent), canActivate: [superadminGuard] },
    ]
  },
  { path: '', redirectTo: '/login', pathMatch: 'full' },
  { path: '**', redirectTo: '/login' }
];
