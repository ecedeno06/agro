import { Component, HostListener, effect } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MontoDirective } from '../directives/monto.directive';
import { Confirmacion, cerrarToast, confirmaciones, responder, toasts } from './avisos';

@Component({
  selector: 'app-avisos',
  standalone: true,
  imports: [FormsModule, MontoDirective],
  template: `
    @if (confirmaciones().length) {
      @let c = confirmaciones()[confirmaciones().length - 1];
      <div class="av-fondo" (click)="responder(c, false)">
        <div class="av-dialogo" [class.peligro]="c.peligro" role="alertdialog" aria-modal="true" [attr.aria-label]="c.titulo" (click)="$event.stopPropagation()">
          <div class="av-dialogo-icono">{{ c.monto ? '💵' : c.clave ? '🔐' : c.peligro ? '⚠️' : '💬' }}</div>
          <h3>{{ c.titulo }}</h3>
          <p>{{ c.mensaje }}</p>
          @if (c.monto; as m) {
            <label class="av-monto">
              <span>{{ m.etiqueta }}</span>
              <div class="av-monto-campo">
                <span class="av-moneda">B/.</span>
                <input type="text" appMonto placeholder="0.00" [ngModel]="m.valor" (ngModelChange)="m.valor = $event; m.error = ''"
                       [attr.aria-label]="m.etiqueta" />
              </div>
              <small>Escriba los dígitos: 8 → 0.08 · 87 → 0.87 · 875 → 8.75</small>
              @if (m.error) { <em class="av-monto-error">{{ m.error }}</em> }
            </label>
          }
          @if (c.clave; as k) {
            @if (k.con2FA) {
              <div class="av-metodos" role="tablist">
                <button type="button" [class.activo]="k.metodo === 'password'" (click)="k.metodo = 'password'; k.error = ''; enfocar()">🔑 Contraseña</button>
                <button type="button" [class.activo]="k.metodo === 'codigo'" (click)="k.metodo = 'codigo'; k.error = ''; enfocar()">📱 Código del autenticador</button>
              </div>
            }
            <label class="av-monto">
              @if (k.metodo === 'password') {
                <span>Contraseña</span>
                <!-- Siempre en blanco: el navegador no rellena la contraseña guardada. Es un campo de texto
                     que se ve con puntos (los navegadores solo autocompletan los campos type=password). -->
                <input type="text" class="av-clave av-oculto" [attr.name]="'confirmar-' + c.id" autocomplete="off" autocapitalize="off" spellcheck="false"
                       data-lpignore="true" data-1p-ignore data-bwignore data-form-type="other"
                       placeholder="Su contraseña" [ngModel]="k.valor" (ngModelChange)="k.valor = $event; k.error = ''" aria-label="Contraseña" />
              } @else {
                <span>Código de 6 dígitos</span>
                <input type="text" class="av-clave av-codigo" inputmode="numeric" autocomplete="one-time-code" maxlength="7" placeholder="000000" [ngModel]="k.codigo" (ngModelChange)="k.codigo = $event; k.error = ''" aria-label="Código del autenticador" />
              }
              @if (k.error) { <em class="av-monto-error">{{ k.error }}</em> }
            </label>
          }
          <div class="av-botones">
            <button type="button" class="av-cancelar" (click)="responder(c, false)">Cancelar</button>
            <button type="button" class="av-aceptar" (click)="responder(c, true)">{{ c.aceptar }}</button>
          </div>
        </div>
      </div>
    }
    <div class="av-pila" aria-live="polite">
      @for (t of toasts(); track t.id) {
        <div class="av-toast" [class]="'av-toast av-' + t.tipo" role="status" (click)="cerrarToast(t.id)">
          <div class="av-icono">{{ t.tipo === 'exito' ? '✅' : t.tipo === 'error' ? '⛔' : 'ℹ️' }}</div>
          <div class="av-cuerpo"><p>{{ t.mensaje }}</p></div>
        </div>
      }
    </div>
  `,
  styles: [`
    .av-pila { position: fixed; top: 1rem; right: 1rem; z-index: 10000; display: flex; flex-direction: column; gap: 0.6rem;
      width: min(420px, calc(100vw - 2rem)); pointer-events: none; }
    .av-toast { pointer-events: auto; display: flex; gap: 0.75rem; padding: 0.9rem 1rem; border-radius: 0.8rem;
      background: var(--surface-raised, #1e2636); color: var(--text-main, #f1f5f9);
      border: 1px solid var(--border-color, #33405a); border-left: 4px solid var(--primary-color, #14b8a6);
      box-shadow: var(--shadow-lg, 0 10px 30px rgba(0,0,0,.5)); animation: av-entrar .18s ease-out; font-size: 0.9rem; }
    .av-toast.av-exito { border-left-color: var(--success-color, #34d399); cursor: pointer; }
    .av-toast.av-error { border-left-color: var(--danger-color, #f87171); cursor: pointer; }
    .av-toast.av-info { cursor: pointer; }
    .av-fondo { position: fixed; inset: 0; z-index: 10001; display: flex; align-items: center; justify-content: center; padding: 1rem;
      background: rgba(2, 6, 23, 0.55); backdrop-filter: blur(2px); animation: av-aparecer .15s ease-out; }
    .av-dialogo { width: min(440px, 100%); padding: 1.5rem 1.5rem 1.25rem; border-radius: 1rem; text-align: center;
      background: var(--surface-raised, #1e2636); color: var(--text-main, #f1f5f9);
      border: 1px solid var(--border-color, #33405a); border-top: 4px solid var(--primary-color, #14b8a6);
      box-shadow: var(--shadow-xl, 0 20px 50px rgba(0,0,0,.6)); animation: av-zoom .18s ease-out; }
    .av-dialogo.peligro { border-top-color: var(--danger-color, #f87171); }
    .av-dialogo-icono { font-size: 2rem; line-height: 1; margin-bottom: 0.6rem; }
    .av-dialogo h3 { margin: 0 0 0.5rem; font-size: 1.1rem; }
    .av-dialogo p { margin: 0; white-space: pre-line; line-height: 1.5; font-size: 0.92rem; color: var(--text-muted, #94a3b8); }
    .av-dialogo .av-botones { justify-content: center; margin-top: 1.25rem; }
    .av-monto { display: flex; flex-direction: column; gap: 0.35rem; margin-top: 1rem; text-align: left; }
    .av-monto > span { font-size: 0.78rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted, #94a3b8); }
    .av-monto-campo { display: flex; align-items: center; border: 2px solid var(--primary-color, #14b8a6); border-radius: 0.7rem;
      background: var(--surface-color, #0f172a); overflow: hidden; }
    .av-moneda { padding: 0 0.75rem; font-weight: 700; color: var(--text-muted, #94a3b8); font-size: 1.1rem; }
    .av-monto-campo input { flex: 1; min-width: 0; border: none; outline: none; background: transparent; color: var(--text-main, #f1f5f9);
      font-size: 1.6rem; font-weight: 700; padding: 0.55rem 0.8rem 0.55rem 0; font-variant-numeric: tabular-nums; }
    .av-clave { width: 100%; box-sizing: border-box; padding: 0.65rem 0.8rem; border-radius: 0.7rem; border: 2px solid var(--primary-color, #14b8a6);
      background: var(--surface-color, #0f172a); color: var(--text-main, #f1f5f9); font-size: 1rem; outline: none; }
    .av-metodos { display: flex; gap: 4px; margin-top: 1rem; padding: 4px; border-radius: 0.7rem; background: var(--surface-color, #0f172a); border: 1px solid var(--border-color, #33405a);
      button { flex: 1; padding: 0.45rem 0.5rem; border: none; border-radius: 0.5rem; background: transparent; color: var(--text-muted, #94a3b8); font-size: 0.8rem; font-weight: 600; cursor: pointer; }
      button.activo { background: var(--primary-color, #14b8a6); color: #fff; } }
    .av-oculto { -webkit-text-security: disc; text-security: disc; }
    .av-codigo { text-align: center; letter-spacing: 0.4em; font-size: 1.3rem; font-weight: 700; font-variant-numeric: tabular-nums; }
    .av-monto small { font-size: 0.72rem; color: var(--text-muted, #94a3b8); }
    .av-monto-error { font-style: normal; font-size: 0.8rem; color: var(--danger-color, #f87171); font-weight: 600; }
    .av-dialogo .av-botones button { min-width: 7.5rem; padding: 0.6rem 1.1rem; }
    @keyframes av-aparecer { from { opacity: 0; } to { opacity: 1; } }
    @keyframes av-zoom { from { opacity: 0; transform: scale(.95); } to { opacity: 1; transform: none; } }
    .av-icono { font-size: 1.15rem; line-height: 1.3; }
    .av-cuerpo { flex: 1; min-width: 0; }
    .av-cuerpo strong { display: block; margin-bottom: 0.2rem; }
    .av-cuerpo p { margin: 0; white-space: pre-line; line-height: 1.4; color: var(--text-main, #f1f5f9); }
    .av-botones { display: flex; justify-content: flex-end; gap: 0.5rem; margin-top: 0.8rem; }
    .av-botones button { padding: 0.45rem 0.95rem; border-radius: 0.55rem; font-weight: 600; font-size: 0.85rem; cursor: pointer;
      border: 1px solid var(--border-color, #33405a); background: transparent; color: var(--text-muted, #94a3b8); }
    .av-botones .av-aceptar { background: var(--primary-color, #14b8a6); border-color: var(--primary-color, #14b8a6); color: #fff; }
    .av-dialogo.peligro .av-aceptar { background: #dc2626; border-color: #dc2626; }
    .av-botones button:hover { filter: brightness(1.1); }
    @keyframes av-entrar { from { opacity: 0; transform: translateY(-8px); } to { opacity: 1; transform: none; } }
  `]
})
export class AvisosComponent {
  readonly confirmaciones = confirmaciones;
  readonly toasts = toasts;
  readonly responder = responder;
  readonly cerrarToast = cerrarToast;

  constructor() {
    // Al abrir un diálogo de monto, el cursor queda en el campo (autofocus no aplica a elementos nuevos)
    effect(() => {
      const lista = confirmaciones();
      const ult = lista[lista.length - 1];
      if (ult?.monto || ult?.clave) {
        setTimeout(() => document.querySelector<HTMLInputElement>('.av-monto-campo input, .av-clave')?.focus(), 30);
      }
    });
  }

  enfocar(): void { setTimeout(() => document.querySelector<HTMLInputElement>('.av-clave')?.focus(), 30); }

  /** Esc cancela y Enter acepta la confirmación más reciente. */
  @HostListener('document:keydown', ['$event'])
  teclado(ev: KeyboardEvent): void {
    const lista = confirmaciones();
    const c: Confirmacion | undefined = lista[lista.length - 1];
    if (!c) return;
    if (ev.key === 'Escape') { ev.preventDefault(); ev.stopImmediatePropagation(); responder(c, false); }
    else if (ev.key === 'Enter') { ev.preventDefault(); ev.stopImmediatePropagation(); responder(c, true); }
  }
}
