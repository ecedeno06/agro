import { Component, HostListener, OnInit, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { avisar } from '../../core/avisos/avisos';
import { GUIA, ImagenGuia, PasoGuia } from '../../core/guia/guia-pasos';
import { GuiaService } from '../../core/guia/guia.service';
import { AsistenteGuiaComponent } from '../../core/ia/asistente-guia.component';

/**
 * Guía del asociado: qué hacer al entrar por primera vez, en orden lógico, con
 * capturas reales de cada pantalla, botón para ir a ella y marca de "hecho"
 * según sus propios datos. Se puede descargar en PDF.
 */
@Component({
  selector: 'app-guia',
  standalone: true,
  imports: [RouterLink, AsistenteGuiaComponent],
  template: `
    <div class="gu">
      <header class="gu-cab">
        <div>
          <h1>🧭 Guía del asociado</h1>
          <p>Todo lo que puede hacer en AgroAzuero, paso a paso y en el orden recomendado.</p>
        </div>
        <button type="button" class="gu-btn gu-primario" (click)="descargar()" [disabled]="generando()">
          {{ generando() ? 'Generando PDF…' : '⬇ Descargar PDF' }}
        </button>
      </header>

      <app-asistente-guia></app-asistente-guia>

      <section class="gu-avance" aria-label="Su avance">
        <div class="gu-avance-txt">
          <strong>Su avance: {{ svc.avance().hechos }} de {{ svc.avance().total }} pasos principales</strong>
          <span>{{ svc.avance().pct === 100 ? '¡Listo! Ya tiene todo lo básico configurado.' : 'Los pasos ya hechos se marcan con ✅ según sus datos.' }}</span>
        </div>
        <div class="gu-barra" role="progressbar" [attr.aria-valuenow]="svc.avance().pct" aria-valuemin="0" aria-valuemax="100">
          <div [style.width.%]="svc.avance().pct"></div>
        </div>
      </section>

      <div class="gu-cuerpo">
        <nav class="gu-indice" aria-label="Contenido de la guía">
          @for (s of guia; track s.titulo) {
            <div class="gu-ind-sec">{{ s.titulo }}</div>
            @for (p of s.pasos; track p.id) {
              <a class="gu-ind-paso" [class.hecho]="esHecho(p)" (click)="irA(p.id)">
                <span class="gu-ind-num">{{ esHecho(p) ? '✓' : numero(p) }}</span>{{ p.titulo }}
              </a>
            }
          }
        </nav>

        <main class="gu-pasos">
          @for (s of guia; track s.titulo) {
            <h2 class="gu-sec">{{ s.titulo }}<small>{{ s.descripcion }}</small></h2>
            @for (p of s.pasos; track p.id) {
              <article class="gu-paso" [id]="'paso-' + p.id" [class.hecho]="esHecho(p)">
                <div class="gu-paso-cab">
                  <span class="gu-num">{{ numero(p) }}</span>
                  <h3>{{ p.icono }} {{ p.titulo }}</h3>
                  @if (esHecho(p)) { <span class="gu-chip ok">✅ Hecho</span> }
                  @else if (p.opcional) { <span class="gu-chip">Opcional</span> }
                </div>
                <p class="gu-resumen">{{ p.resumen }}</p>
                <div class="gu-paso-grid">
                  <div>
                    <ol>@for (t of p.pasos; track $index) { <li>{{ t }}</li> }</ol>
                    @for (c of p.consejos || []; track $index) { <p class="gu-consejo">💡 {{ c }}</p> }
                    @if (p.ruta) { <a class="gu-btn" [routerLink]="p.ruta">Ir a esta pantalla →</a> }
                  </div>
                  <div class="gu-imgs">
                    @for (im of p.imagenes; track im.src) {
                      <figure>
                        <button type="button" class="gu-img" (click)="ampliada.set(im)" [attr.aria-label]="'Ampliar: ' + im.pie">
                          <img [src]="im.src" [alt]="im.pie" loading="lazy" width="1100" height="660" />
                        </button>
                        <figcaption>{{ im.pie }}</figcaption>
                      </figure>
                    }
                  </div>
                </div>
              </article>
            }
          }
          <p class="gu-fin">¿Dudas? Escríbale al administrador o al tesorero de su capítulo. Las imágenes son de ejemplo, con datos anonimizados.</p>
        </main>
      </div>
    </div>

    @if (ampliada(); as im) {
      <div class="gu-fondo" (click)="ampliada.set(null)" role="dialog" aria-modal="true" [attr.aria-label]="im.pie">
        <figure (click)="$event.stopPropagation()">
          <div class="gu-marco">
            <img [src]="im.src" [alt]="im.pie" />
            <button type="button" class="gu-cerrar" (click)="ampliada.set(null)" aria-label="Cerrar" title="Cerrar (Esc)">✕ Cerrar</button>
          </div>
          <figcaption>{{ im.pie }}</figcaption>
        </figure>
      </div>
    }
  `,
  styles: [`
    :host { display: block; }
    .gu { padding: 24px; max-width: 1400px; margin: 0 auto; color: var(--text-main); }
    .gu-cab { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap;
      h1 { margin: 0; font-size: 1.6rem; } p { margin: 4px 0 0; color: var(--text-muted); } }
    .gu-btn { display: inline-flex; align-items: center; gap: 6px; padding: 0.55rem 1rem; border-radius: 0.6rem; border: 1px solid var(--border-color);
      background: var(--surface-color); color: var(--text-main); font: inherit; font-weight: 600; font-size: 0.88rem; cursor: pointer; text-decoration: none;
      &:hover { border-color: var(--brand-600); color: var(--brand-600); }
      &.gu-primario { background: var(--brand-600); border-color: var(--brand-600); color: #fff; &:hover { filter: brightness(1.08); color: #fff; } }
      &:disabled { opacity: 0.6; cursor: progress; } }
    .gu-avance { margin: 18px 0; padding: 14px 16px; border-radius: 14px; border: 1px solid var(--border-color); background: var(--surface-color); }
    .gu-avance-txt { display: flex; justify-content: space-between; gap: 10px; flex-wrap: wrap; font-size: 0.9rem; span { color: var(--text-muted); } }
    .gu-barra { height: 10px; margin-top: 10px; border-radius: 6px; background: rgba(148, 163, 184, 0.2); overflow: hidden;
      div { height: 100%; border-radius: 6px; background: var(--brand-600); transition: width 0.4s; } }
    .gu-cuerpo { display: grid; grid-template-columns: 250px 1fr; gap: 24px; align-items: start; }
    .gu-indice { position: sticky; top: 12px; max-height: calc(100vh - 140px); overflow: auto; padding: 12px; border-radius: 14px;
      border: 1px solid var(--border-color); background: var(--surface-color); font-size: 0.84rem; }
    .gu-ind-sec { font-weight: 800; font-size: 0.78rem; color: var(--brand-600); margin: 10px 0 4px; &:first-child { margin-top: 0; } }
    .gu-ind-paso { display: flex; align-items: center; gap: 8px; padding: 5px 6px; border-radius: 8px; cursor: pointer; color: var(--text-main);
      &:hover { background: rgba(148, 163, 184, 0.12); } &.hecho { color: var(--text-muted); } }
    .gu-ind-num { flex: none; width: 22px; height: 22px; border-radius: 50%; display: grid; place-items: center; font-size: 0.72rem; font-weight: 800;
      background: rgba(148, 163, 184, 0.18); }
    .gu-ind-paso.hecho .gu-ind-num { background: #16a34a; color: #fff; }
    .gu-sec { margin: 26px 0 10px; font-size: 1.25rem; small { display: block; font-size: 0.85rem; font-weight: 400; color: var(--text-muted); margin-top: 2px; }
      &:first-child { margin-top: 0; } }
    .gu-paso { padding: 18px; margin-bottom: 16px; border-radius: 14px; border: 1px solid var(--border-color); background: var(--surface-color);
      border-left: 4px solid var(--brand-600); scroll-margin-top: 16px; &.hecho { border-left-color: #16a34a; } }
    .gu-paso-cab { display: flex; align-items: center; gap: 10px; h3 { margin: 0; font-size: 1.1rem; flex: 1; } }
    .gu-num { flex: none; width: 30px; height: 30px; border-radius: 8px; display: grid; place-items: center; font-weight: 800; color: #fff; background: var(--brand-600); }
    .gu-paso.hecho .gu-num { background: #16a34a; }
    .gu-chip { font-size: 0.75rem; font-weight: 700; padding: 3px 9px; border-radius: 999px; background: rgba(148, 163, 184, 0.18); color: var(--text-muted);
      &.ok { background: rgba(22, 163, 74, 0.14); color: #15803d; } }
    .gu-resumen { margin: 8px 0 12px; color: var(--text-muted); }
    .gu-paso-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr); gap: 20px; align-items: start;
      ol { margin: 0 0 10px; padding-left: 20px; li { margin: 5px 0; line-height: 1.45; } } }
    .gu-consejo { margin: 8px 0; padding: 8px 10px; border-radius: 8px; font-size: 0.85rem; background: rgba(251, 191, 36, 0.14); }
    .gu-imgs { display: flex; flex-direction: column; gap: 12px; figure { margin: 0; } figcaption { font-size: 0.78rem; color: var(--text-muted); text-align: center; margin-top: 4px; } }
    .gu-img { display: block; width: 100%; padding: 0; border: 1px solid var(--border-color); border-radius: 10px; overflow: hidden; cursor: zoom-in; background: none;
      img { display: block; width: 100%; height: auto; } &:hover { border-color: var(--brand-600); } }
    .gu-fin { color: var(--text-muted); font-size: 0.85rem; text-align: center; margin: 20px 0; }
    .gu-fondo { position: fixed; inset: 0; z-index: 3000; display: grid; place-items: center; padding: 20px; background: rgba(0, 0, 0, 0.75);
      figure { margin: 0; max-width: 1200px; display: flex; flex-direction: column; align-items: center; }
      .gu-marco { position: relative; display: inline-block; max-width: 100%; }
      img { display: block; max-width: 100%; max-height: calc(100vh - 90px); width: auto; height: auto; border-radius: 10px; box-shadow: 0 10px 40px rgba(0,0,0,.5); }
      .gu-cerrar { position: absolute; top: 10px; right: 10px; display: inline-flex; align-items: center; gap: 6px; padding: 0.45rem 0.9rem;
        border: none; border-radius: 999px; background: rgba(15, 23, 42, 0.85); color: #fff; font: inherit; font-weight: 700; font-size: 0.9rem;
        cursor: pointer; box-shadow: 0 2px 10px rgba(0,0,0,.35); }
      .gu-cerrar:hover { background: #dc2626; }
      figcaption { color: #fff; margin-top: 8px; text-align: center; } }
    @media (max-width: 1000px) { .gu-cuerpo { grid-template-columns: 1fr; } .gu-indice { display: none; } .gu-paso-grid { grid-template-columns: 1fr; } .gu { padding: 14px; } }
    @media print { .gu-indice, .gu-cab button, .gu-btn { display: none !important; } .gu-cuerpo { grid-template-columns: 1fr; } .gu-paso { break-inside: avoid; } }
  `]
})
export class GuiaComponent implements OnInit {
  readonly svc = inject(GuiaService);
  readonly guia = GUIA;
  ampliada = signal<ImagenGuia | null>(null);
  @HostListener("document:keydown.escape") cerrarConEsc(): void { this.ampliada.set(null); }
  generando = signal(false);
  private readonly numeros = new Map(GUIA.flatMap(s => s.pasos).map((p, i) => [p.id, i + 1]));

  ngOnInit(): void { this.svc.cargar(); }
  numero(p: PasoGuia): number { return this.numeros.get(p.id) || 0; }
  esHecho(p: PasoGuia): boolean { return !!(p.hecho && this.svc.progreso()[p.hecho]); }
  irA(id: string): void { document.getElementById('paso-' + id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }

  async descargar(): Promise<void> {
    this.generando.set(true);
    try {
      const { descargarGuiaPdf } = await import('../../core/pdf/guia-pdf');
      await descargarGuiaPdf(this.svc.progreso());
    } catch {
      avisar('No se pudo generar el PDF. Intente de nuevo.', 'error');
    } finally {
      this.generando.set(false);
    }
  }
}
