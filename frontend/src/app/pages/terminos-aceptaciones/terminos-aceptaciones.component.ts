import { Component, computed, inject, signal } from '@angular/core';
import { SessionService } from '../../core/services/session.service';
import { TerminosAdminComponent } from '../capitulos/terminos-admin.component';
import { AceptacionesComponent } from '../../core/privacidad/aceptaciones.component';

type Pestana = 'versiones' | 'aceptaciones' | 'pendientes';

/**
 * «Términos y aceptaciones» (Configuración): en un solo lugar
 *  - Versiones: crear, editar y publicar los términos de uso (solo superadmin).
 *  - Aceptaciones: quién aceptó, con fecha, hora y firma; «Pedir de nuevo».
 *  - Pendientes: los que aún no aceptan la versión vigente.
 * La administración del capítulo ve solo Aceptaciones y Pendientes de su capítulo.
 */
@Component({
  selector: 'app-terminos-aceptaciones',
  standalone: true,
  imports: [TerminosAdminComponent, AceptacionesComponent],
  template: `
    <div class="tx">
      <header class="tx-cab">
        <h1>📜 Términos y aceptaciones</h1>
        <p>Versiones de los términos y condiciones de uso, quién los aceptó y quién falta.</p>
      </header>

      <nav class="tx-tabs" role="tablist">
        @for (t of pestanas(); track t.id) {
          <button type="button" role="tab" [attr.aria-selected]="pestana() === t.id" [class.activa]="pestana() === t.id" (click)="pestana.set(t.id)">{{ t.texto }}</button>
        }
      </nav>

      @switch (pestana()) {
        @case ('versiones') { <app-terminos-admin [enPagina]="true"></app-terminos-admin> }
        @case ('aceptaciones') { <app-aceptaciones [enPagina]="true"></app-aceptaciones> }
        @case ('pendientes') { <app-aceptaciones [enPagina]="true" estadoInicial="pendiente"></app-aceptaciones> }
      }
    </div>
  `,
  styles: [`
    .tx { display: flex; flex-direction: column; gap: 14px; }
    .tx-cab h1 { margin: 0; font-size: 1.5rem; }
    .tx-cab p { margin: 4px 0 0; color: var(--text-muted); font-size: 0.9rem; }
    .tx-tabs { display: flex; gap: 6px; flex-wrap: wrap; border-bottom: 1px solid var(--border-color); }
    .tx-tabs button { padding: 9px 16px; border: none; border-bottom: 3px solid transparent; background: none; color: var(--text-muted);
      font-weight: 600; font-size: 0.9rem; cursor: pointer; margin-bottom: -1px; }
    .tx-tabs button:hover { color: var(--text-main); }
    .tx-tabs button.activa { color: var(--brand-600, #0d9488); border-bottom-color: var(--brand-600, #0d9488); }
  `]
})
export class TerminosAceptacionesComponent {
  private readonly session = inject(SessionService);

  /** Versiones solo para superadmin (la API también lo exige). */
  readonly pestanas = computed(() => [
    ...(this.session.isSuperadmin() ? [{ id: 'versiones' as Pestana, texto: '📜 Versiones' }] : []),
    { id: 'aceptaciones' as Pestana, texto: '✅ Aceptaciones' },
    { id: 'pendientes' as Pestana, texto: '⏳ Pendientes' }
  ]);
  readonly pestana = signal<Pestana>(this.session.isSuperadmin() ? 'versiones' : 'aceptaciones');
}
