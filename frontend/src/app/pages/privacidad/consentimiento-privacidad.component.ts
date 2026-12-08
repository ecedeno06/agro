import { Component, EventEmitter, OnInit, Output, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { environment } from '../../../environments/environment';
import { AvisoPrivacidad, AvisoPrivacidadComponent } from './aviso-privacidad.component';

/**
 * Ventana bloqueante del dashboard: si el usuario no aceptó la versión vigente
 * del aviso de privacidad (Ley 81), debe aceptarlo para continuar o salir.
 */
@Component({
  selector: 'app-consentimiento-privacidad',
  standalone: true,
  imports: [CommonModule, FormsModule, AvisoPrivacidadComponent],
  template: `
    <div class="cp-overlay" *ngIf="visible()" role="dialog" aria-modal="true" aria-labelledby="cp-titulo">
      <section class="cp-panel">
        <header class="cp-head">
          <h2 id="cp-titulo">Antes de continuar</h2>
          <p>Para usar AgroAzuero debe leer y aceptar {{ conTerminos() ? 'el aviso de privacidad y los términos y condiciones de uso' : 'el aviso de privacidad' }}{{ yaAcepto() ? ' actualizados' : '' }}.</p>
        </header>
        <div class="cp-cuerpo">
          <app-aviso-privacidad (cargado)="aviso.set($event)"></app-aviso-privacidad>
        </div>
        <footer class="cp-pie">
          <p *ngIf="error()" class="cp-error">{{ error() }}</p>
          <label class="cp-check">
            <input type="checkbox" [ngModel]="leido()" (ngModelChange)="leido.set($event)" [disabled]="!aviso() || enviando()" />
            <span>He leído el aviso de privacidad y acepto el tratamiento de mis datos personales, incluida su transferencia a servidores en los Estados Unidos.@if (conTerminos()) { También acepto los términos y condiciones de uso: soy responsable del uso de mi cuenta y de la información que registro y publico. }</span>
          </label>
          @if (conTerminos()) {
            <label class="cp-firma"><span>Firma: escriba su nombre completo</span>
              <input type="text" maxlength="150" autocomplete="name" [ngModel]="firma()" (ngModelChange)="firma.set($event)" [disabled]="!aviso() || enviando()" placeholder="Nombre y apellidos" /></label>
          }
          <div class="cp-acciones">
            <button type="button" class="ui-btn-brand" (click)="aceptar()" [disabled]="!leido() || !aviso() || enviando() || (conTerminos() && firma().trim().length < 5)">
              {{ enviando() ? 'Guardando...' : 'Aceptar y continuar' }}
            </button>
            <button type="button" class="cp-salir" (click)="salir.emit()" [disabled]="enviando()">No acepto, cerrar sesión</button>
          </div>
        </footer>
      </section>
    </div>
  `,
  styles: [`
    .cp-overlay { position: fixed; inset: 0; z-index: 2000; background: rgba(15, 23, 42, 0.6); display: flex; align-items: center; justify-content: center; padding: 1rem; }
    .cp-panel { width: min(760px, 100%); max-height: calc(100dvh - 2rem); display: flex; flex-direction: column; background: var(--surface-color); color: var(--text-main); border-radius: 1rem; border: 1px solid var(--border-color); box-shadow: 0 24px 60px rgba(0,0,0,.35); overflow: hidden; }
    .cp-head { padding: 1.1rem 1.4rem 0.6rem; border-bottom: 1px solid var(--border-color); }
    .cp-head h2 { margin: 0; font-size: 1.15rem; }
    .cp-head p { margin: 0.3rem 0 0; font-size: 0.85rem; color: var(--text-muted); }
    .cp-cuerpo { padding: 1rem 1.4rem; overflow-y: auto; flex: 1; min-height: 0; }
    .cp-pie { padding: 0.9rem 1.4rem 1.1rem; border-top: 1px solid var(--border-color); display: flex; flex-direction: column; gap: 0.75rem; }
    .cp-check { display: flex; gap: 0.6rem; align-items: flex-start; font-size: 0.85rem; cursor: pointer; }
    .cp-check input { margin-top: 0.2rem; width: 1rem; height: 1rem; accent-color: #0d9488; flex: none; }
    .cp-acciones { display: flex; flex-wrap: wrap; gap: 0.5rem; }
    .cp-acciones .ui-btn-brand:disabled { opacity: 0.5; cursor: not-allowed; }
    .cp-salir { padding: 0.625rem 1rem; border-radius: 0.75rem; border: 1px solid var(--border-color); background: var(--surface-color); color: var(--text-main); font-size: 0.875rem; font-weight: 600; cursor: pointer; }
    .cp-firma { display: flex; flex-direction: column; gap: 0.3rem; font-size: 0.8rem; font-weight: 600; color: var(--text-muted);
      input { padding: 0.55rem 0.7rem; border-radius: 0.6rem; border: 1px solid var(--border-color); background: var(--surface-raised, var(--surface-color)); color: var(--text-main); font: inherit; font-size: 0.95rem; font-weight: 500; } }
    .cp-error { margin: 0; color: #e11d48; font-size: 0.85rem; }
  `]
})
export class ConsentimientoPrivacidadComponent implements OnInit {
  @Output() salir = new EventEmitter<void>();

  visible = signal(false);
  aviso = signal<AvisoPrivacidad | null>(null);
  leido = signal(false);
  enviando = signal(false);
  error = signal('');
  yaAcepto = signal(false);
  firma = signal('');
  conTerminos = computed(() => !!this.aviso()?.incluye_terminos);

  private headers(): Record<string, string> {
    const token = localStorage.getItem('agro_session_token');
    return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  }

  async ngOnInit(): Promise<void> {
    try {
      const res = await fetch(`${environment.apiUrl}/privacidad/estado`, { headers: this.headers(), cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      this.yaAcepto.set(Array.isArray(data.historial) && data.historial.length > 0);
      this.visible.set(!data.aceptado);
    } catch { /* sin conexión: el backend seguirá exigiendo el consentimiento */ }
  }

  async aceptar(): Promise<void> {
    const a = this.aviso();
    if (!a || !this.leido()) return;
    this.enviando.set(true);
    this.error.set('');
    try {
      const res = await fetch(`${environment.apiUrl}/privacidad/aceptar`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify({ version: a.version, ...(this.conTerminos() ? { firma: this.firma().trim() } : {}) })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.message || 'No se pudo registrar la aceptación.');
      // Recargar para que todas las pantallas consulten de nuevo sus datos
      location.reload();
    } catch (e: any) {
      this.error.set(e.message || 'Error de conexión.');
      this.enviando.set(false);
    }
  }
}
