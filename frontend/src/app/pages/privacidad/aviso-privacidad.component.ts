import { Component, EventEmitter, Input, OnInit, Output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { environment } from '../../../environments/environment';

export interface AvisoPrivacidad {
  version: string;
  fecha: string;
  titulo: string;
  introduccion: string;
  secciones: { titulo: string; parrafos?: string[]; lista?: string[]; termino?: boolean }[];
  /** Con los términos de uso encendidos: el documento incluye ambos y pide firma. */
  incluye_terminos?: boolean;
}

/** Muestra el aviso de privacidad vigente (lo sirve el backend con su versión). */
@Component({
  selector: 'app-aviso-privacidad',
  standalone: true,
  imports: [CommonModule],
  template: `
    <p class="ap-muted" *ngIf="cargando()">Cargando...</p>
    <p class="ap-error" *ngIf="error()">{{ error() }}</p>
    <article class="ap" *ngIf="aviso() as a">
      <h3>{{ a.titulo }}</h3>
      <p class="ap-muted">Versión {{ a.version }} · vigente desde {{ a.fecha }}</p>
      <p>{{ a.introduccion }}</p>
      <section *ngFor="let s of a.secciones">
        <h4>{{ s.titulo }}</h4>
        <ul *ngIf="s.lista?.length"><li *ngFor="let l of s.lista">{{ l }}</li></ul>
        <p *ngFor="let p of s.parrafos">{{ p }}</p>
      </section>
    </article>
  `,
  styles: [`
    :host { display: block; }
    .ap { font-size: 0.875rem; line-height: 1.55; color: var(--text-main); }
    .ap h3 { margin: 0 0 0.25rem; font-size: 1.05rem; }
    .ap h4 { margin: 1rem 0 0.35rem; font-size: 0.9rem; color: var(--brand-700, #0f766e); }
    .ap p { margin: 0.35rem 0; }
    .ap ul { margin: 0.35rem 0; padding-left: 1.2rem; }
    .ap li { margin: 0.2rem 0; }
    .ap-muted { font-size: 0.75rem; color: var(--text-muted); margin: 0 0 0.5rem; }
    .ap-error { color: #e11d48; font-size: 0.85rem; }
  `]
})
export class AvisoPrivacidadComponent implements OnInit {
  /** 'aviso' = aviso de privacidad (con términos si el capítulo los exige); 'terminos' = solo los términos de uso. */
  @Input() documento: 'aviso' | 'terminos' = 'aviso';
  @Output() cargado = new EventEmitter<AvisoPrivacidad>();
  aviso = signal<AvisoPrivacidad | null>(null);
  cargando = signal(true);
  error = signal('');

  async ngOnInit(): Promise<void> {
    try {
      // Con sesión, el servidor arma el documento según el capítulo (con o sin términos de uso)
      const token = localStorage.getItem('agro_session_token');
      const res = await fetch(`${environment.apiUrl}/privacidad/${this.documento}`, { cache: 'no-store', headers: token ? { Authorization: `Bearer ${token}` } : {} });
      if (!res.ok) throw new Error(this.documento === 'terminos' ? 'No se pudieron cargar los términos de uso.' : 'No se pudo cargar el aviso de privacidad.');
      const data = await res.json();
      this.aviso.set(data);
      this.cargado.emit(data);
    } catch (e: any) {
      this.error.set(e.message || 'Error de conexión.');
    } finally {
      this.cargando.set(false);
    }
  }
}
