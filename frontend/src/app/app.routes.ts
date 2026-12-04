import { Routes } from '@angular/router';
import { LoginComponent } from './pages/login/login.component';
import { DashboardComponent } from './pages/dashboard/dashboard.component';
import { MonitoreoComponent } from './pages/monitoreo/monitoreo.component';
import { PerfilComponent } from './pages/perfil/perfil.component';
import { SeguridadComponent } from './pages/seguridad/seguridad.component';
import { MisFincasComponent } from './pages/mis-fincas/mis-fincas.component';
import { UsuariosComponent } from './pages/usuarios/usuarios.component';
import { MantenimientoComponent } from './pages/mantenimiento/mantenimiento.component';
import { TipoSuelosComponent } from './pages/tipo-suelos/tipo-suelos.component';
import { TipoTerrenoComponent } from './pages/tipo-terreno/tipo-terreno.component';
import { TipoGeografiaComponent } from './pages/tipo-geografia/tipo-geografia.component';
import { TipoEstadoLegalComponent } from './pages/tipo-estado-legal/tipo-estado-legal.component';
import { PaisesComponent } from './pages/paises/paises.component';
import { OcupacionesComponent } from './pages/ocupaciones/ocupaciones.component';
import { ProductosComponent } from './pages/productos/productos.component';
import { FenomenosComponent } from './pages/fenomenos/fenomenos.component';
import { MapaFincasComponent } from './pages/mapa-fincas/mapa-fincas.component';
import { AuditoriaSesionesComponent } from './pages/auditoria-sesiones/auditoria-sesiones.component';
import { CapitulosComponent } from './pages/capitulos/capitulos.component';
import { MisResesComponent } from './pages/mis-reses/mis-reses.component';
import { RazasComponent } from './pages/razas/razas.component';
import { PastosComponent } from './pages/pastos/pastos.component';
import { MisCuotasComponent } from './pages/mis-cuotas/mis-cuotas.component';
import { TesoreriaComponent } from './pages/tesoreria/tesoreria.component';
import { PrivacidadPublicaComponent } from './pages/privacidad/privacidad-publica.component';
import { authGuard, publicGuard, adminGuard, superadminGuard } from './core/guards/auth.guard';

export const routes: Routes = [
  { path: 'login', component: LoginComponent, canActivate: [publicGuard] },
  { path: 'privacidad', component: PrivacidadPublicaComponent },
  {
    path: 'dashboard',
    component: DashboardComponent, // shell: sidebar + topbar + <router-outlet>
    canActivate: [authGuard],
    children: [
      { path: '', redirectTo: 'monitoreo', pathMatch: 'full' },
      { path: 'monitoreo', component: MonitoreoComponent },
      { path: 'perfil', component: PerfilComponent },
      { path: 'seguridad', component: SeguridadComponent },
      { path: 'mis-fincas', component: MisFincasComponent },
      { path: 'mis-reses', component: MisResesComponent },
      { path: 'mis-cuotas', component: MisCuotasComponent },
      { path: 'tesoreria', component: TesoreriaComponent },
      { path: 'tipo-suelos', component: TipoSuelosComponent },
      { path: 'tipo-terreno', component: TipoTerrenoComponent },
      { path: 'tipo-geografia', component: TipoGeografiaComponent },
      { path: 'tipo-estado-legal', component: TipoEstadoLegalComponent },
      { path: 'paises', component: PaisesComponent },
      { path: 'ocupaciones', component: OcupacionesComponent },
      { path: 'productos', component: ProductosComponent },
      { path: 'fenomenos', component: FenomenosComponent },
      { path: 'mapafincas', component: MapaFincasComponent },

      // Solo administración
      { path: 'usuarios', component: UsuariosComponent, canActivate: [adminGuard] },
      { path: 'roles-permisos', component: MantenimientoComponent, canActivate: [adminGuard] },
      { path: 'auditoria-sesiones', component: AuditoriaSesionesComponent, canActivate: [adminGuard] },
      { path: 'capitulos', component: CapitulosComponent, canActivate: [superadminGuard] },
      { path: 'razas', component: RazasComponent, canActivate: [superadminGuard] },
      { path: 'pastos', component: PastosComponent, canActivate: [superadminGuard] },
    ]
  },
  { path: '', redirectTo: '/login', pathMatch: 'full' },
  { path: '**', redirectTo: '/login' }
];
