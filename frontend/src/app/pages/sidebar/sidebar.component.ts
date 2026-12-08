import { Component, Input, Output, EventEmitter, OnDestroy, signal, inject, effect } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { NavigationService } from '../../core/services/navigation.service';
import { PendientesTesoreriaService } from '../../core/tesoreria/pendientes-tesoreria.service';

@Component({
  selector: 'app-sidebar',
  standalone: true,
  imports: [CommonModule, RouterLink, RouterLinkActive],
  templateUrl: './sidebar.component.html',
  styleUrls: ['./sidebar.component.scss'],
  host: {
    '[class.collapsed]': 'collapsed()'
  }
})
export class SidebarComponent implements OnDestroy {
  readonly navService = inject(NavigationService);
  readonly pendientes = inject(PendientesTesoreriaService);

  constructor() {
    // Contador de pagos por verificar: solo si el menú del rol activo trae «Tesorería».
    effect(() => {
      const menu = this.navService.menu();
      const tiene = menu.some((m: any) => this.esTesoreria(m.ruta) || (m.submenu || []).some((s: any) => this.esTesoreria(s.ruta)));
      this.pendientes.detener();
      if (tiene) this.pendientes.iniciar();
    }, { allowSignalWrites: true });
  }

  ngOnDestroy(): void { this.pendientes.detener(); }

  esTesoreria(ruta: string | null | undefined): boolean {
    return String(ruta || '').replace(/^\//, '') === 'tesoreria';
  }

  /** Pagos por verificar para mostrar junto a «Tesorería» (o su grupo). */
  contador(m: any): number {
    const n = this.pendientes.total();
    if (!n) return 0;
    if (this.esTesoreria(m?.ruta) || (m?.submenu || []).some((s: any) => this.esTesoreria(s.ruta))) return n;
    return 0;
  }

  readonly collapsed = signal(false);
  readonly activeSubmenu = signal<number | null>(null);

  toggleCollapsed(): void {
    this.collapsed.set(!this.collapsed());
  }

  @Input() canManageUsers = false;

  @Input({ required: true }) submenuOpenProductos!: boolean;
  @Output() submenuOpenProductosChange = new EventEmitter<boolean>();

  @Input({ required: true }) submenuOpenConfiguracion!: boolean;
  @Output() submenuOpenConfiguracionChange = new EventEmitter<boolean>();

  @Input({ required: true }) isDark!: boolean;
  @Output() themeToggle = new EventEmitter<void>();

  @Output() logoutRequested = new EventEmitter<void>();
  @Output() triggerInactivity = new EventEmitter<void>();

  /** Normaliza la ruta que viene del backend (puede venir con o sin '/' inicial) */
  rutaMenu(ruta: string): string[] {
    const normalized = ruta?.startsWith('/') ? ruta.substring(1) : ruta;
    return ['/dashboard', normalized];
  }

  toggleSubmenu(id: number): void {
    this.activeSubmenu.set(this.activeSubmenu() === id ? null : id);
  }

  getIconUrl(icono: string): string {
    if (!icono) return '';
    // Ícono subido (base64): se usa tal cual, no es una ruta de archivo.
    if (icono.trim().startsWith('data:image/')) return icono.trim();
    let cleaned = icono.trim().replace(/\\/g, '/');
    if (cleaned.startsWith('public/')) {
      cleaned = cleaned.substring(6); // Convierte public/assets/... a /assets/...
    }
    if (cleaned.startsWith('http://') || cleaned.startsWith('https://')) {
      return cleaned;
    }
    // Si solo se ingresó el nombre del archivo (ej. "paises.png" o "seguridad.svg")
    if (!cleaned.includes('/')) {
      return `/assets/icons/${cleaned}`;
    }
    // Si se ingresó "icons/paises.png"
    if (cleaned.startsWith('icons/')) {
      return `/assets/${cleaned}`;
    }
    // Si se ingresó "assets/icons/paises.png" sin slash inicial
    if (!cleaned.startsWith('/')) {
      cleaned = '/' + cleaned;
    }
    return cleaned;
  }

  isUrlIcon(icono: string): boolean {
    if (!icono) return false;
    const lower = icono.trim().toLowerCase();
    return lower.startsWith('data:image/') ||
           lower.startsWith('http://') ||
           lower.startsWith('https://') ||
           lower.startsWith('/') ||
           lower.includes('/') ||
           lower.endsWith('.png') ||
           lower.endsWith('.svg') ||
           lower.endsWith('.jpg') ||
           lower.endsWith('.jpeg') ||
           lower.endsWith('.webp') ||
           lower.endsWith('.gif');
  }

  toggleSubmenuProductos(): void {
    this.submenuOpenProductosChange.emit(!this.submenuOpenProductos);
  }

  toggleSubmenuConfiguracion(): void {
    this.submenuOpenConfiguracionChange.emit(!this.submenuOpenConfiguracion);
  }

  toggleTheme(): void {
    this.themeToggle.emit();
  }

  logout(): void {
    this.logoutRequested.emit();
  }
}
