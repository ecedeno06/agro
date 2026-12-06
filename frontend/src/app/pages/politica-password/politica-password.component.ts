import { Component, OnInit, computed, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { environment } from '../../../environments/environment';
import { avisar } from '../../core/avisos/avisos';

interface Politica {
  minLength: number; upper: boolean; numbers: boolean; special: boolean; hintMaxSimilarity: number;
  actualizadoEn?: string | null; actualizadoPor?: string | null;
  rangos?: { minLength: [number, number]; hintMaxSimilarity: [number, number] };
}

/**
 * Configuración › Política de contraseñas (solo superadmin), como en ISE.
 * Define qué debe cumplir una contraseña nueva; se exige desde el próximo cambio.
 */
@Component({
  selector: 'app-politica-password',
  standalone: true,
  imports: [FormsModule, DatePipe],
  template: `
    <div class="pp">
      <header class="pp-cab">
        <div>
          <h1>🛡️ Política de contraseñas</h1>
          <p>Lo que debe cumplir toda contraseña nueva en AgroAzuero. Se exige desde el próximo cambio de contraseña; las actuales siguen sirviendo.</p>
        </div>
        @if (original(); as o) {
          @if (o.actualizadoEn) { <small class="pp-meta">Última modificación: {{ o.actualizadoEn | date:'dd/MM/yyyy HH:mm' }}{{ o.actualizadoPor ? ' · ' + o.actualizadoPor : '' }}</small> }
        }
      </header>

      @if (cargando()) {
        <div class="pp-card">Cargando…</div>
      } @else {
        <div class="pp-grid">
          <section class="pp-card">
            <h2>Requisitos</h2>

            <div class="pp-campo">
              <div class="pp-fila">
                <label for="pp-min"><strong>Longitud mínima</strong><small>Entre {{ rMin()[0] }} y {{ rMin()[1] }} caracteres. Recomendado: 12 o más.</small></label>
                <input id="pp-min" class="pp-num" type="number" [min]="rMin()[0]" [max]="rMin()[1]" [ngModel]="minLength()" (ngModelChange)="minLength.set(+$event)" />
              </div>
              <input type="range" [min]="rMin()[0]" [max]="rMin()[1]" [ngModel]="minLength()" (ngModelChange)="minLength.set(+$event)" aria-label="Longitud mínima" />
            </div>

            <label class="pp-int">
              <input type="checkbox" [ngModel]="upper()" (ngModelChange)="upper.set($event)" />
              <span class="pp-pista" aria-hidden="true"></span>
              <span><strong>Exigir una letra mayúscula</strong><small>Ej.: A, B, C…</small></span>
            </label>
            <label class="pp-int">
              <input type="checkbox" [ngModel]="numbers()" (ngModelChange)="numbers.set($event)" />
              <span class="pp-pista" aria-hidden="true"></span>
              <span><strong>Exigir un número</strong><small>Ej.: 0–9</small></span>
            </label>
            <label class="pp-int">
              <input type="checkbox" [ngModel]="special()" (ngModelChange)="special.set($event)" />
              <span class="pp-pista" aria-hidden="true"></span>
              <span><strong>Exigir un carácter especial</strong><small>Ej.: ! &#64; # $ % & * - _</small></span>
            </label>
            <p class="pp-fija">✓ Siempre se exige al menos una letra minúscula y que sea distinta de la contraseña actual.</p>

            <div class="pp-campo">
              <div class="pp-fila">
                <label for="pp-pista"><strong>Parecido máximo de la pista</strong><small>Qué tanto puede parecerse la pista a la contraseña. Menor = más estricto.</small></label>
                <span class="pp-valor">{{ hint() }}%</span>
              </div>
              <input id="pp-pista" type="range" [min]="rHint()[0]" [max]="rHint()[1]" step="5" [ngModel]="hint()" (ngModelChange)="hint.set(+$event)" />
            </div>

            <div class="pp-acciones">
              <button type="button" class="pp-btn" (click)="descartar()" [disabled]="!cambiado() || guardando()">Descartar cambios</button>
              <button type="button" class="pp-btn pp-primario" (click)="guardar()" [disabled]="!cambiado() || !valido() || guardando()">
                {{ guardando() ? 'Guardando…' : 'Guardar política' }}
              </button>
            </div>
          </section>

          <section class="pp-card">
            <h2>Vista previa</h2>
            <p class="pp-sub">Así verán los usuarios los requisitos al cambiar su contraseña. Pruebe una contraseña de ejemplo (no se guarda).</p>
            <input class="pp-prueba" type="text" autocomplete="off" placeholder="Escriba una contraseña de prueba" [ngModel]="prueba()" (ngModelChange)="prueba.set($event)" />
            <ul class="pp-check">
              @for (r of requisitos(); track r.texto) { <li [class.ok]="r.ok"><span>{{ r.ok ? '✓' : '○' }}</span>{{ r.texto }}</li> }
            </ul>
            <div class="pp-nivel" [attr.data-nivel]="nivel().n">
              <strong>{{ nivel().t }}</strong><small>{{ nivel().d }}</small>
            </div>
          </section>
        </div>
      }
    </div>
  `,
  styles: [`
    :host { display: block; }
    .pp { padding: 24px; max-width: 1200px; margin: 0 auto; color: var(--text-main); display: flex; flex-direction: column; gap: 18px; }
    .pp-cab { display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; flex-wrap: wrap;
      h1 { margin: 0; font-size: 1.5rem; } p { margin: 4px 0 0; color: var(--text-muted); font-size: 0.9rem; max-width: 720px; } }
    .pp-meta { color: var(--text-muted); font-size: 0.8rem; }
    .pp-grid { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr); gap: 18px; align-items: start; }
    .pp-card { padding: 20px; border-radius: 16px; border: 1px solid var(--border-color); background: var(--surface-color); display: flex; flex-direction: column; gap: 14px;
      h2 { margin: 0; font-size: 1.05rem; } }
    .pp-sub { margin: -6px 0 0; color: var(--text-muted); font-size: 0.83rem; }
    .pp-campo { display: flex; flex-direction: column; gap: 8px; input[type=range] { width: 100%; accent-color: var(--brand-600); } }
    .pp-fila { display: flex; justify-content: space-between; align-items: center; gap: 12px;
      label { display: flex; flex-direction: column; gap: 2px; } strong { font-size: 0.9rem; } small { color: var(--text-muted); font-size: 0.78rem; } }
    .pp-num { width: 80px; height: 40px; text-align: center; border-radius: 10px; border: 1px solid var(--border-color); background: var(--surface-raised, var(--surface-color)); color: var(--text-main); font: inherit; font-weight: 700; }
    .pp-valor { font-weight: 800; color: var(--brand-600); min-width: 48px; text-align: right; }
    .pp-int { display: flex; align-items: center; gap: 12px; padding: 12px 14px; border-radius: 12px; border: 1px solid var(--border-color); cursor: pointer;
      input { position: absolute; opacity: 0; pointer-events: none; }
      .pp-pista { flex: none; position: relative; width: 40px; height: 22px; border-radius: 11px; background: rgba(148, 163, 184, 0.4); transition: background 0.2s;
        &::after { content: ''; position: absolute; top: 3px; left: 3px; width: 16px; height: 16px; border-radius: 50%; background: #fff; transition: transform 0.2s; } }
      input:checked + .pp-pista { background: var(--brand-600); &::after { transform: translateX(18px); } }
      input:focus-visible + .pp-pista { outline: 2px solid var(--brand-600); outline-offset: 2px; }
      strong { display: block; font-size: 0.9rem; } small { color: var(--text-muted); font-size: 0.78rem; } }
    .pp-fija { margin: 0; font-size: 0.8rem; color: var(--text-muted); }
    .pp-acciones { display: flex; justify-content: flex-end; gap: 10px; padding-top: 14px; border-top: 1px solid var(--border-color); }
    .pp-btn { padding: 0.6rem 1.1rem; border-radius: 10px; border: 1px solid var(--border-color); background: var(--surface-color); color: var(--text-main); font: inherit; font-weight: 600; cursor: pointer;
      &.pp-primario { background: var(--brand-600); border-color: var(--brand-600); color: #fff; font-weight: 700; }
      &:disabled { opacity: 0.5; cursor: not-allowed; } }
    .pp-prueba { height: 42px; padding: 0 12px; border-radius: 10px; border: 1px solid var(--border-color); background: var(--surface-raised, var(--surface-color)); color: var(--text-main); font: inherit; font-family: ui-monospace, Consolas, monospace; }
    .pp-check { list-style: none; margin: 0; padding: 12px 14px; border-radius: 12px; background: var(--surface-raised, rgba(148,163,184,.08)); display: flex; flex-direction: column; gap: 6px;
      li { font-size: 0.85rem; color: var(--text-muted); display: flex; gap: 8px; span { width: 16px; text-align: center; font-weight: 700; } &.ok { color: #16a34a; } } }
    .pp-nivel { padding: 12px 14px; border-radius: 12px; border: 1px solid var(--border-color); display: flex; flex-direction: column; gap: 2px;
      small { color: var(--text-muted); font-size: 0.8rem; }
      &[data-nivel="1"] { border-color: rgba(220, 38, 38, .4); strong { color: #dc2626; } }
      &[data-nivel="2"] { border-color: rgba(217, 119, 6, .4); strong { color: #d97706; } }
      &[data-nivel="3"] { border-color: rgba(22, 163, 74, .4); strong { color: #16a34a; } } }
    @media (max-width: 900px) { .pp-grid { grid-template-columns: 1fr; } .pp { padding: 14px; } }
  `]
})
export class PoliticaPasswordComponent implements OnInit {
  private readonly api = `${environment.apiUrl}/politica-password`;
  cargando = signal(true);
  guardando = signal(false);
  original = signal<Politica | null>(null);
  minLength = signal(12);
  upper = signal(false);
  numbers = signal(false);
  special = signal(false);
  hint = signal(70);
  prueba = signal('');
  rMin = computed<[number, number]>(() => this.original()?.rangos?.minLength ?? [8, 64]);
  rHint = computed<[number, number]>(() => this.original()?.rangos?.hintMaxSimilarity ?? [30, 100]);

  cambiado = computed(() => {
    const o = this.original();
    return !!o && (o.minLength !== this.minLength() || o.upper !== this.upper() || o.numbers !== this.numbers() || o.special !== this.special() || o.hintMaxSimilarity !== this.hint());
  });
  valido = computed(() => Number.isInteger(this.minLength()) && this.minLength() >= this.rMin()[0] && this.minLength() <= this.rMin()[1]);

  requisitos = computed(() => {
    const p = this.prueba();
    const l = [
      { texto: `Al menos ${this.minLength()} caracteres`, ok: p.length >= this.minLength() },
      { texto: 'Una letra minúscula', ok: /[a-z]/.test(p) },
    ];
    if (this.upper()) l.push({ texto: 'Una letra mayúscula', ok: /[A-Z]/.test(p) });
    if (this.numbers()) l.push({ texto: 'Un número', ok: /[0-9]/.test(p) });
    if (this.special()) l.push({ texto: 'Un carácter especial (!@#$…)', ok: /[^A-Za-z0-9]/.test(p) });
    return l;
  });

  /** Qué tan exigente es la política elegida (orientativo). */
  nivel = computed(() => {
    const extra = [this.upper(), this.numbers(), this.special()].filter(Boolean).length;
    const n = this.minLength();
    if (n >= 14 || (n >= 12 && extra >= 2)) return { n: 3, t: 'Política fuerte', d: 'Buena protección contra el adivinado de contraseñas.' };
    if (n >= 10) return { n: 2, t: 'Política media', d: 'Considere 12 caracteres o más.' };
    return { n: 1, t: 'Política débil', d: 'Contraseñas cortas se adivinan con facilidad. Recomendado: 12 o más.' };
  });

  private headers(json = false): HeadersInit {
    const token = localStorage.getItem('agro_session_token');
    return { ...(json ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  }

  async ngOnInit(): Promise<void> {
    try {
      const r = await fetch(this.api, { headers: this.headers() });
      const d = await r.json();
      if (!r.ok) throw new Error(d.message || 'No se pudo cargar la política.');
      this.aplicar(d);
    } catch (e: any) {
      avisar(e.message || 'No se pudo cargar la política.', 'error');
    } finally {
      this.cargando.set(false);
    }
  }

  private aplicar(p: Politica): void {
    this.original.set(p);
    this.minLength.set(p.minLength); this.upper.set(p.upper); this.numbers.set(p.numbers); this.special.set(p.special); this.hint.set(p.hintMaxSimilarity);
  }

  descartar(): void { const o = this.original(); if (o) this.aplicar(o); }

  async guardar(): Promise<void> {
    if (!this.cambiado() || !this.valido()) return;
    this.guardando.set(true);
    try {
      const r = await fetch(this.api, {
        method: 'PUT', headers: this.headers(true),
        body: JSON.stringify({ minLength: this.minLength(), upper: this.upper(), numbers: this.numbers(), special: this.special(), hintMaxSimilarity: this.hint() })
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.message || 'No se pudo guardar.');
      this.aplicar({ ...d.politica, rangos: this.original()?.rangos });
      avisar(d.message, 'exito');
    } catch (e: any) {
      avisar(e.message || 'No se pudo guardar.', 'error');
    } finally {
      this.guardando.set(false);
    }
  }
}
