import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { environment } from '../../../environments/environment';
import { SessionService } from '../services/session.service';

interface UsoIA {
  activa: boolean; limite: number; modelo: string | null; modelos: string[]; error: string | null;
  llave: { termina: string; largo: number } | null;
  hoy: { consultas: number; usuarios: number };
  porDia: { dia: string; consultas: number; tokens: number }[];
  porFuncion: { funcion: string; consultas: number; tokens_entrada: number; tokens_salida: number }[];
  porUsuario: { usuario: string; consultas: number }[];
  moderacion: { resultado: string; fuente: string | null; n: number }[];
}

const FUNCIONES: Record<string, string> = {
  guia: 'Pregúntele a la guía', potreros: 'Recomendaciones de potreros',
  resumen_produccion: 'Explicar: producción', resumen_ganaderia: 'Explicar: ganadería',
  resumen_lecheria: 'Explicar: lechería', resumen_alquiler: 'Explicar: alquiler de pasto', resumen_potreros: 'Explicar: potreros',
};

/**
 * Monitoreo de la IA (solo superadmin): si está activa, la llave del servidor
 * (cómo termina), el modelo, consultas de hoy y de los últimos 30 días por
 * función, por usuario y por día, y lo que hizo la moderación de anuncios.
 * El costo en dinero se ve en OpenAI › Analytics / Billing.
 */
@Component({
  selector: 'app-uso-ia',
  standalone: true,
  imports: [DecimalPipe],
  template: `
    @if (session.isSuperadmin()) {
      <section class="ui glass-card" aria-label="Uso de la IA">
        <div class="ui-cab">
          <div>
            <h2>🤖 Uso de la IA <small>últimos 30 días · solo superadmin</small></h2>
            <p>El dinero gastado y el saldo se ven en OpenAI › «Analytics» y «Billing».</p>
          </div>
          <button type="button" class="ui-btn" (click)="cargar()" [disabled]="cargando()">{{ cargando() ? 'Cargando…' : '↻ Actualizar' }}</button>
        </div>

        @if (error()) { <p class="ui-error">{{ error() }}</p> }
        @if (d(); as u) {
          <div class="ui-estado" [class.mal]="!u.activa || u.error">
            @if (!u.activa) { ⚠️ La IA no está activa: falta <code>OPENAI_API_KEY</code> en Render. }
            @else if (u.error) { ❌ {{ u.error }} }
            @else { ✅ Activa · modelo <b>{{ u.modelo }}</b> }
            @if (u.llave) { <span class="ui-llave">Llave del servidor: termina en <b>{{ u.llave.termina }}</b> · {{ u.llave.largo }} caracteres</span> }
          </div>

          <div class="ui-kpis">
            <div><span>Consultas hoy</span><strong>{{ u.hoy.consultas }}</strong><small>{{ u.hoy.usuarios }} usuario(s)</small></div>
            <div><span>Consultas 30 días</span><strong>{{ total() }}</strong><small>límite {{ u.limite }} por usuario al día</small></div>
            <div><span>Tokens 30 días</span><strong>{{ tokens() | number:'1.0-0' }}</strong><small>entrada + salida</small></div>
            <div><span>Anuncios rechazados</span><strong>{{ moderados('rechazado') }}</strong><small>{{ moderados('sin_ia') }} publicados sin IA</small></div>
          </div>

          <div class="ui-tablas">
            <div>
              <h3>Por función</h3>
              <table><thead><tr><th>Función</th><th>Consultas</th><th>Tokens</th></tr></thead><tbody>
                @for (f of u.porFuncion; track f.funcion) { <tr><td>{{ nombre(f.funcion) }}</td><td>{{ f.consultas }}</td><td>{{ (f.tokens_entrada + f.tokens_salida) | number:'1.0-0' }}</td></tr> }
                @empty { <tr><td colspan="3" class="vacio">Todavía no se ha usado.</td></tr> }
              </tbody></table>
            </div>
            <div>
              <h3>Por usuario</h3>
              <table><thead><tr><th>Usuario</th><th>Consultas</th></tr></thead><tbody>
                @for (p of u.porUsuario; track $index) { <tr><td>{{ p.usuario || '—' }}</td><td>{{ p.consultas }}</td></tr> }
                @empty { <tr><td colspan="2" class="vacio">—</td></tr> }
              </tbody></table>
            </div>
            <div>
              <h3>Por día</h3>
              <table><thead><tr><th>Día</th><th>Consultas</th><th>Tokens</th></tr></thead><tbody>
                @for (x of porDiaDesc(); track x.dia) { <tr><td>{{ fecha(x.dia) }}</td><td>{{ x.consultas }}</td><td>{{ x.tokens | number:'1.0-0' }}</td></tr> }
                @empty { <tr><td colspan="3" class="vacio">—</td></tr> }
              </tbody></table>
            </div>
          </div>
        }
      </section>
    }
  `,
  styles: [`
    .ui { padding: 1rem 1.1rem; margin-top: 1rem; }
    .ui-cab { display: flex; justify-content: space-between; align-items: flex-start; gap: 0.8rem; flex-wrap: wrap;
      h2 { margin: 0; font-size: 1.05rem; small { font-size: 0.75rem; font-weight: 500; color: var(--text-muted); margin-left: 0.4rem; } }
      p { margin: 0.2rem 0 0; font-size: 0.8rem; color: var(--text-muted); } }
    .ui-btn { padding: 0.45rem 0.8rem; border-radius: 0.6rem; border: 1px solid var(--border-color); background: none; color: var(--text-main); font: inherit; font-size: 0.8rem; font-weight: 600; cursor: pointer; }
    .ui-error { color: #dc3c3d; }
    .ui-estado { margin: 0.8rem 0; padding: 0.6rem 0.8rem; border-radius: 0.6rem; font-size: 0.85rem; display: flex; flex-wrap: wrap; gap: 0.4rem 1rem;
      background: rgba(10, 172, 35, 0.1); border: 1px solid rgba(10, 172, 35, 0.35);
      &.mal { background: rgba(220, 60, 61, 0.08); border-color: rgba(220, 60, 61, 0.35); } }
    .ui-llave { color: var(--text-muted); }
    .ui-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 0.6rem; margin-bottom: 0.9rem;
      div { border: 1px solid var(--border-color); border-radius: 0.7rem; padding: 0.6rem 0.8rem; display: flex; flex-direction: column; }
      span { font-size: 0.72rem; text-transform: uppercase; color: var(--text-muted); } strong { font-size: 1.35rem; } small { font-size: 0.75rem; color: var(--text-muted); } }
    .ui-tablas { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 0.9rem;
      h3 { font-size: 0.85rem; margin: 0 0 0.3rem; }
      table { width: 100%; border-collapse: collapse; font-size: 0.8rem; }
      th { text-align: left; font-size: 0.7rem; text-transform: uppercase; color: var(--text-muted); padding: 0.3rem 0.4rem; border-bottom: 1px solid var(--border-color); }
      td { padding: 0.3rem 0.4rem; border-bottom: 1px solid var(--border-color); }
      .vacio { color: var(--text-muted); text-align: center; } }
  `]
})
export class UsoIaComponent implements OnInit {
  readonly session = inject(SessionService);
  d = signal<UsoIA | null>(null);
  cargando = signal(false);
  error = signal('');
  total = computed(() => (this.d()?.porFuncion || []).reduce((s, f) => s + f.consultas, 0));
  tokens = computed(() => (this.d()?.porFuncion || []).reduce((s, f) => s + f.tokens_entrada + f.tokens_salida, 0));
  porDiaDesc = computed(() => [...(this.d()?.porDia || [])].reverse());

  ngOnInit(): void { if (this.session.isSuperadmin()) void this.cargar(); }

  async cargar(): Promise<void> {
    this.cargando.set(true); this.error.set('');
    try {
      const token = localStorage.getItem('agro_session_token');
      const r = await fetch(`${environment.apiUrl}/ia/uso`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.message || 'No se pudo cargar el uso de la IA.');
      this.d.set(j);
    } catch (e: any) { this.error.set(e.message); }
    finally { this.cargando.set(false); }
  }
  nombre(f: string): string { return FUNCIONES[f] || f; }
  moderados(resultado: string): number { return (this.d()?.moderacion || []).filter(m => m.resultado === resultado).reduce((s, m) => s + m.n, 0); }
  fecha(d: string): string { return d.split('-').reverse().join('/'); }
}
