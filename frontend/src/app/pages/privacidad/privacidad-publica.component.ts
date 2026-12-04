import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AvisoPrivacidadComponent } from './aviso-privacidad.component';

/** Página pública del aviso de privacidad (accesible sin iniciar sesión). */
@Component({
  selector: 'app-privacidad-publica',
  standalone: true,
  imports: [RouterLink, AvisoPrivacidadComponent],
  template: `
    <main class="pp">
      <a routerLink="/login" class="pp-volver">← Volver al inicio de sesión</a>
      <div class="pp-card"><app-aviso-privacidad></app-aviso-privacidad></div>
      <p class="pp-pie">© 2026 AgroAzuero. Todos los derechos reservados.</p>
    </main>
  `,
  styles: [`
    .pp { max-width: 820px; margin: 0 auto; padding: 2rem 1rem; min-height: 100dvh; box-sizing: border-box; }
    .pp-volver { display: inline-block; margin-bottom: 1rem; color: var(--brand-600, #0d9488); font-weight: 600; text-decoration: none; font-size: 0.875rem; }
    .pp-card { padding: 1.5rem; border-radius: 1rem; border: 1px solid var(--border-color); background: var(--surface-color); }
    .pp-pie { margin-top: 1rem; text-align: center; font-size: 0.75rem; color: var(--text-muted); }
  `]
})
export class PrivacidadPublicaComponent {}
