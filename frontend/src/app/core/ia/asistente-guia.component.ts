import { Component, ElementRef, OnInit, ViewChild, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { PasoGuia, TODOS_LOS_PASOS } from '../guia/guia-pasos';
import { IaService, MensajeIA, PasoIA } from './ia.service';

type Mensaje = MensajeIA & { paso?: PasoIA | null };

const VACIAS = new Set(('a al como con cual cuando de del donde el en es esta este hago hay la las lo los me mi mis no o para pero por puedo que se si su sus un una y ya yo tengo quiero como hacer usted').split(' '));
const normal = (t: string) => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const palabras = (t: string) => normal(t).split(/[^a-z0-9ñ]+/).filter(p => p.length > 2 && !VACIAS.has(p));

/** Texto completo de un paso de la guía (lo que se le pasa a la IA). */
function textoPaso(p: PasoGuia): string {
  return [p.resumen, ...p.pasos.map((x, i) => `${i + 1}. ${x}`), ...(p.consejos || []).map(c => `Consejo: ${c}`)].join('\n');
}

/**
 * «✨ Pregúntele a la guía»: el asociado escribe su duda y la IA responde con
 * los pasos de la Guía del asociado más relacionados (se eligen aquí por
 * palabras en común; la guía es pública, no va ningún dato personal).
 */
@Component({
  selector: 'app-asistente-guia',
  standalone: true,
  imports: [FormsModule, RouterLink],
  template: `
    @if (ia.activa()) {
      <section class="ag" aria-label="Pregúntele a la guía">
        <div class="ag-cab">
          <strong>✨ Pregúntele a la guía</strong>
          <small>Escriba su duda como se la diría a un compañero. {{ ia.restantes() !== null ? 'Le quedan ' + ia.restantes() + ' consultas hoy.' : '' }}</small>
        </div>
        @if (mensajes().length) {
          <div class="ag-chat" #chat>
            @for (m of mensajes(); track $index) {
              <div class="ag-msg" [class.yo]="m.role === 'user'">{{ m.content }}
                @if (m.paso?.ruta) {
                  <a class="ag-ir" [routerLink]="m.paso!.ruta" title="Abrir la pantalla de la que habla la respuesta">➜ Ir a «{{ m.paso!.titulo }}»</a>
                }
              </div>
            }
            @if (cargando()) { <div class="ag-msg ag-pensando">Buscando en la guía…</div> }
          </div>
        } @else {
          <div class="ag-ejemplos">
            @for (e of ejemplos; track e) { <button type="button" (click)="preguntar(e)">{{ e }}</button> }
          </div>
        }
        @if (error()) { <p class="ag-error">{{ error() }}</p> }
        <form class="ag-form" (ngSubmit)="preguntar()">
          <input type="text" name="pregunta" maxlength="500" [ngModel]="pregunta()" (ngModelChange)="pregunta.set($event)"
                 placeholder="Ej.: ¿Cómo alquilo un potrero a otro asociado?" aria-label="Su pregunta" [disabled]="cargando()" />
          <button type="submit" [disabled]="cargando() || pregunta().trim().length < 3">{{ cargando() ? '…' : 'Preguntar' }}</button>
          @if (mensajes().length) { <button type="button" class="ag-sec" (click)="limpiar()" [disabled]="cargando()">Nueva conversación</button> }
        </form>
        <small class="ag-nota">Las respuestas las genera una IA con los textos de esta guía: si algo no coincide con lo que ve en pantalla, siga la pantalla.</small>
      </section>
    }
  `,
  styles: [`
    .ag { border: 1px solid rgba(139, 92, 246, 0.45); border-radius: 1rem; padding: 1rem 1.1rem; margin: 0 0 1rem;
      background: linear-gradient(135deg, rgba(139, 92, 246, 0.07), rgba(13, 148, 136, 0.07)); }
    .ag-cab { display: flex; flex-direction: column; gap: 0.15rem; margin-bottom: 0.7rem; strong { font-size: 1.05rem; } small { color: var(--text-muted); } }
    .ag-ejemplos { display: flex; flex-wrap: wrap; gap: 0.4rem; margin-bottom: 0.7rem;
      button { padding: 0.35rem 0.75rem; border-radius: 999px; border: 1px solid var(--border-color); background: var(--surface-color);
        color: var(--text-main); font: inherit; font-size: 0.8rem; cursor: pointer; &:hover { border-color: #8b5cf6; } } }
    .ag-chat { display: flex; flex-direction: column; gap: 0.5rem; max-height: 380px; overflow-y: auto; margin-bottom: 0.7rem; padding-right: 0.2rem; }
    .ag-msg { max-width: 88%; padding: 0.6rem 0.8rem; border-radius: 0.8rem; white-space: pre-wrap; line-height: 1.5; font-size: 0.9rem;
      background: var(--surface-color); border: 1px solid var(--border-color); align-self: flex-start; }
    .ag-msg.yo { align-self: flex-end; background: var(--brand-600, #0d9488); border-color: transparent; color: #fff; }
    .ag-ir { display: inline-block; margin-top: 0.55rem; padding: 0.35rem 0.75rem; border-radius: 999px; background: #7c3aed; color: #fff !important;
      font-size: 0.8rem; font-weight: 700; text-decoration: none; white-space: normal; &:hover { background: #6d28d9; } }
    .ag-pensando { color: var(--text-muted); font-style: italic; }
    .ag-error { color: #dc3c3d; margin: 0 0 0.5rem; font-size: 0.85rem; }
    .ag-form { display: flex; gap: 0.5rem; flex-wrap: wrap;
      input { flex: 1; min-width: 200px; padding: 0.6rem 0.8rem; border-radius: 0.7rem; border: 1px solid var(--border-color);
        background: var(--surface-color); color: var(--text-main); font: inherit; }
      button { padding: 0.6rem 1rem; border-radius: 0.7rem; border: none; background: #7c3aed; color: #fff; font: inherit; font-weight: 700; cursor: pointer;
        &:disabled { opacity: 0.55; cursor: not-allowed; } }
      .ag-sec { background: transparent; border: 1px solid var(--border-color); color: var(--text-main); } }
    .ag-nota { display: block; margin-top: 0.5rem; color: var(--text-muted); font-size: 0.72rem; }
  `]
})
export class AsistenteGuiaComponent implements OnInit {
  readonly ia = inject(IaService);
  @ViewChild('chat') chat?: ElementRef<HTMLElement>;
  readonly ejemplos = ['¿Cómo alquilo un potrero?', '¿Cómo muevo mis reses a otra finca?', '¿Cómo registro una res nueva?', '¿Dónde pago mi cuota?', '¿Por qué una res sale en naranja?'];
  pregunta = signal('');
  mensajes = signal<Mensaje[]>([]);
  cargando = signal(false);
  error = signal('');

  ngOnInit(): void { if (this.ia.activa() === null) void this.ia.cargarEstado(); }

  /** Los 6 pasos de la guía con más palabras en común con la conversación. */
  private contexto(texto: string): { id: string; titulo: string; texto: string; ruta: string | null }[] {
    const buscadas = new Set(palabras(texto));
    return TODOS_LOS_PASOS
      .map(p => {
        const enTitulo = palabras(p.titulo + ' ' + p.resumen);
        const enTexto = palabras(textoPaso(p));
        const puntos = enTitulo.filter(w => buscadas.has(w)).length * 3 + enTexto.filter(w => buscadas.has(w)).length;
        return { p, puntos };
      })
      .filter(x => x.puntos > 0)
      .sort((a, b) => b.puntos - a.puntos)
      .slice(0, 6)
      .map(({ p }) => ({ id: p.id, titulo: p.titulo, texto: textoPaso(p), ruta: p.ruta || null }));
  }

  async preguntar(texto?: string): Promise<void> {
    const q = (texto ?? this.pregunta()).trim();
    if (q.length < 3 || this.cargando()) return;
    const historial = this.mensajes();
    const ultimasDelUsuario = historial.filter(m => m.role === 'user').slice(-2).map(m => m.content).join(' ');
    this.mensajes.set([...historial, { role: 'user', content: q }]);
    this.pregunta.set(''); this.error.set(''); this.cargando.set(true);
    this.bajar();
    try {
      const r = await this.ia.guia(q, this.contexto(q + ' ' + ultimasDelUsuario), historial);
      this.mensajes.update(m => [...m, { role: 'assistant', content: r.respuesta, paso: r.paso }]);
    } catch (e: any) {
      this.error.set(e?.message || 'No se pudo consultar a la IA.');
      this.mensajes.set(historial); this.pregunta.set(q);
    } finally {
      this.cargando.set(false); this.bajar();
    }
  }
  limpiar(): void { this.mensajes.set([]); this.error.set(''); }
  private bajar(): void { setTimeout(() => this.chat?.nativeElement.scrollTo({ top: 1e6, behavior: 'smooth' }), 50); }
}
